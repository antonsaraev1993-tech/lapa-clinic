// HTTP-приложение: статика интерфейса и JSON API. Только стандартная библиотека Node.
import { createServer } from 'node:http';
import { readFile, stat, rm } from 'node:fs/promises';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { tx, DEFAULT_SERVICES } from './db.js';
import { DRUGS, ALLERGY_GROUPS, checkAllergy, findDrug } from './drugs.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SESSION_DAYS = 14;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json' };

/* ============ Права ролей ============ */
const PERMS = {
  owner: ['staff', 'settings', 'backup', 'clinical.write', 'finance.read', 'finance.write', 'schedule.write', 'patients.write', 'notes.write'],
  doctor: ['clinical.write', 'finance.read', 'schedule.write', 'patients.write', 'notes.write'],
  reception: ['finance.read', 'finance.write', 'schedule.write', 'patients.write', 'notes.write'],
  intern: ['notes.write'],
};
export const can = (user, perm) => !!user && PERMS[user.role]?.includes(perm);
export const ROLE_LABEL = { owner: 'Руководитель', doctor: 'Врач', reception: 'Администратор', intern: 'Стажёр' };

/* ============ Утилиты ============ */
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };
const pad = n => String(n).padStart(2, '0');
export function nowLocal(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
export const today = () => nowLocal().slice(0, 10);
function addMonths(isoDate, months) {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}
const str = (v, max = 2000) => (v == null ? '' : String(v).trim().slice(0, max));
const int = v => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const isDateTime = v => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v || '');

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(pw, salt, 32).toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  const a = scryptSync(String(pw), Buffer.from(salt, 'hex'), 32), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ============ Приложение ============ */
export function createApp(db) {
  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const audit = (user, action, entity, id) => run('INSERT INTO audit (user_id, action, entity, entity_id, at) VALUES (?,?,?,?,?)', user?.id ?? null, action, entity, id ?? null, nowLocal());
  const setting = k => one('SELECT value FROM settings WHERE key = ?', k)?.value ?? '';
  const needsSetup = () => !one('SELECT 1 FROM users LIMIT 1');

  /* ---------- Сессии ---------- */
  function userFromReq(req) {
    const m = /(?:^|;\s*)lapa_session=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (!m) return null;
    const row = one(`SELECT u.id, u.name, u.login, u.role, u.specialty, u.room, u.photo FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`, m[1], nowLocal());
    if (row) row.token = m[1];
    return row || null;
  }
  function startSession(res, userId) {
    const token = randomBytes(32).toString('hex');
    const exp = new Date(Date.now() + SESSION_DAYS * 864e5);
    run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)', token, userId, nowLocal(exp));
    res.setHeader('Set-Cookie', `lapa_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
  }

  /* ---------- Данные ---------- */
  const balanceOf = clientId => {
    const r = one(`SELECT COALESCE(SUM(i.total),0) AS billed, COALESCE((SELECT SUM(p.amount) FROM payments p JOIN invoices i2 ON i2.id = p.invoice_id WHERE i2.client_id = ?),0) AS paid
                   FROM invoices i WHERE i.client_id = ?`, clientId, clientId);
    return r.billed - r.paid;
  };
  const unpaidInvoices = clientId => q(`SELECT i.*, COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id),0) AS paid, p.name AS patient_name
      FROM invoices i LEFT JOIN patients p ON p.id = i.patient_id WHERE i.client_id = ? ORDER BY i.created_at`, clientId)
    .map(i => ({ ...i, due: i.total - i.paid })).filter(i => i.due > 0);

  function vaccinationStatus(v) {
    if (!v.next_due) return 'none';
    const t = today();
    if (v.next_due < t) return 'overdue';
    const soon = new Date(); soon.setDate(soon.getDate() + 14);
    return v.next_due <= nowLocal(soon).slice(0, 10) ? 'soon' : 'ok';
  }
  // Актуальные записи: по каждому препарату последняя
  function currentVaccinations(patientId) {
    const all = q('SELECT * FROM vaccinations WHERE patient_id = ? ORDER BY done_at DESC, id DESC', patientId);
    const seen = new Set(), cur = [];
    for (const v of all) { const k = v.kind + '|' + v.name.toLowerCase(); if (!seen.has(k)) { seen.add(k); cur.push(v); } }
    const booked = q(`SELECT starts_at, service FROM appointments WHERE patient_id = ? AND status = 'planned' AND starts_at >= ? ORDER BY starts_at`, patientId, nowLocal());
    // Запись считается записью на эту прививку, если в услуге есть полное название препарата или то, от чего он защищает
    const stem = s => s.toLowerCase().replace(/ё/g, 'е').trim();
    const matches = (service, v) => {
      const s = stem(service);
      if (s.includes(stem(v.name))) return true;
      const prot = stem(v.protects || '').split(/[,;]/)[0].trim();
      return prot.length >= 5 && !prot.includes(' ') && s.includes(prot.slice(0, -2));
    };
    return { all, current: cur.map(v => ({ ...v, status: vaccinationStatus(v), booked: booked.find(a => matches(a.service, v))?.starts_at || null })) };
  }

  function patientCard(id, user) {
    const p = one('SELECT * FROM patients WHERE id = ?', id) || fail(404, 'Пациент не найден');
    const client = one('SELECT * FROM clients WHERE id = ?', p.client_id);
    const pets = q('SELECT id, name, species, species_label, breed, birth_date, archived_at, photo FROM patients WHERE client_id = ? ORDER BY name', p.client_id);
    const alerts = q(`SELECT * FROM alerts WHERE patient_id = ? ORDER BY CASE level WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id`, id);
    const visits = q(`SELECT v.*, u.name AS doctor_name FROM visits v JOIN users u ON u.id = v.doctor_id WHERE v.patient_id = ? ORDER BY v.started_at DESC, v.id DESC`, id);
    const rx = q(`SELECT pr.* FROM prescriptions pr JOIN visits v ON v.id = pr.visit_id WHERE v.patient_id = ? ORDER BY pr.id`, id);
    const finance = can(user, 'finance.read');
    const inv = finance ? q('SELECT i.id, i.visit_id, i.total, COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id),0) AS paid FROM invoices i WHERE i.patient_id = ?', id) : [];
    for (const v of visits) {
      v.prescriptions = rx.filter(r => r.visit_id === v.id);
      if (finance) { const i = inv.find(x => x.visit_id === v.id); v.invoice = i ? { id: i.id, total: i.total, due: i.total - i.paid } : null; }
    }
    const done = visits.filter(v => v.status === 'done');
    const t = today();
    const activeRx = done.length ? done[0].prescriptions.filter(r => !r.until_date || r.until_date >= t) : [];
    const upcoming = q(`SELECT a.*, u.name AS doctor_name, u.room FROM appointments a JOIN users u ON u.id = a.doctor_id
                        WHERE a.patient_id = ? AND a.status = 'planned' AND a.starts_at >= ? ORDER BY a.starts_at`, id, t);
    const notes = q('SELECT n.*, u.name AS author FROM notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.patient_id = ? ORDER BY n.created_at DESC', id);
    const weights = done.filter(v => v.weight_kg).map(v => ({ date: v.started_at.slice(0, 10), kg: v.weight_kg })).reverse();
    const yearAgo = `${Number(t.slice(0, 4)) - 1}${t.slice(4)}`;
    return {
      patient: p, client, pets, alerts, visits, notes, weights, upcoming,
      vaccinations: currentVaccinations(id),
      activeRx, lastDiagnosis: done.find(v => v.diagnosis) || null,
      openVisit: visits.find(v => v.status === 'open') || null,
      finance: finance ? { balance: balanceOf(p.client_id), unpaid: unpaidInvoices(p.client_id) } : null,
      stats: { visitsYear: done.filter(v => v.started_at >= yearAgo).length },
      reminders: q('SELECT r.*, u.name AS sent_by_name FROM reminders r LEFT JOIN users u ON u.id = r.sent_by WHERE r.patient_id = ? ORDER BY r.sent_at DESC LIMIT 20', id),
    };
  }

  function messageFor(topic, patient, client) {
    const clinic = setting('clinic_name') || 'Ветклиника';
    const phone = setting('clinic_phone');
    return `Здравствуйте, ${client.name.split(' ')[0]}! Это ${clinic}. Напоминаем: ${patient.name} — ${topic}. Записаться можно, ответив на это сообщение${phone ? ` или по телефону ${phone}` : ''}.`;
  }
  function contactLink(channel, phone, text) {
    const digits = String(phone).replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1');
    if (channel === 'whatsapp' && digits) return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    if (channel === 'telegram') return `https://t.me/share/url?url=%20&text=${encodeURIComponent(text)}`;
    if (channel === 'sms' && digits) return `sms:+${digits}?body=${encodeURIComponent(text)}`;
    if (channel === 'call' && digits) return `tel:+${digits}`;
    return null;
  }

  /* ---------- Маршруты API ---------- */
  const routes = [];
  const route = (method, path, perm, handler) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
    routes.push({ method, re, keys, perm, handler });
  };
  const PUBLIC_ROUTE = 'public', ANY = 'any';

  route('GET', '/api/status', PUBLIC_ROUTE, () => ({ needsSetup: needsSetup(), clinic: setting('clinic_name') }));

  route('POST', '/api/setup', PUBLIC_ROUTE, ({ body, res }) => {
    if (!needsSetup()) fail(409, 'Клиника уже настроена');
    const clinic = str(body.clinic, 120), name = str(body.name, 120), login = str(body.login, 60), password = String(body.password || '');
    if (!clinic || !name || !login) fail(400, 'Заполните название клиники, имя и логин');
    if (password.length < 8) fail(400, 'Пароль должен быть не короче 8 символов');
    const id = tx(db, () => {
      run('INSERT INTO settings (key, value) VALUES (?,?), (?,?)', 'clinic_name', clinic, 'clinic_phone', str(body.phone, 40));
      const s = db.prepare('INSERT INTO services (title, price, vaccine_name, vaccine_protects, vaccine_months, vaccine_kind) VALUES (?,?,?,?,?,?)');
      for (const row of DEFAULT_SERVICES) s.run(...row);
      return run('INSERT INTO users (name, login, pass_hash, role, specialty) VALUES (?,?,?,?,?)', name, login, hashPassword(password), 'owner', str(body.specialty, 80)).lastInsertRowid;
    });
    startSession(res, id);
    return { ok: true };
  });

  route('POST', '/api/login', PUBLIC_ROUTE, ({ body, res }) => {
    const u = one('SELECT * FROM users WHERE login = ? AND active = 1', str(body.login, 60));
    if (!u || !verifyPassword(body.password || '', u.pass_hash)) fail(401, 'Неверный логин или пароль');
    startSession(res, u.id);
    audit(u, 'login', 'user', u.id);
    return { ok: true };
  });
  route('POST', '/api/logout', ANY, ({ user, res }) => {
    run('DELETE FROM sessions WHERE token = ?', user.token);
    res.setHeader('Set-Cookie', 'lapa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return { ok: true };
  });
  route('GET', '/api/me', ANY, ({ user }) => ({
    user: { ...user, token: undefined, roleLabel: ROLE_LABEL[user.role], perms: PERMS[user.role] },
    clinic: { name: setting('clinic_name'), phone: setting('clinic_phone') },
    doctors: q(`SELECT id, name, specialty, room FROM users WHERE role IN ('doctor','owner') AND active = 1 ORDER BY name`),
  }));
  route('POST', '/api/me/password', ANY, ({ user, body }) => {
    const u = one('SELECT * FROM users WHERE id = ?', user.id);
    if (!verifyPassword(body.current || '', u.pass_hash)) fail(400, 'Текущий пароль указан неверно');
    if (String(body.password || '').length < 8) fail(400, 'Новый пароль должен быть не короче 8 символов');
    run('UPDATE users SET pass_hash = ? WHERE id = ?', hashPassword(body.password), user.id);
    run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', user.id, user.token);
    return { ok: true };
  });

  /* Поиск */
  route('GET', '/api/search', ANY, ({ query }) => {
    const raw = str(query.q, 80);
    if (!raw) return { results: q(`SELECT p.id, p.name, p.species, p.species_label, p.breed, p.photo, p.archived_at, c.name AS client_name, c.phone,
        (SELECT COUNT(*) FROM alerts a WHERE a.patient_id = p.id AND a.level = 'critical') AS critical
        FROM patients p JOIN clients c ON c.id = p.client_id ORDER BY p.id DESC LIMIT 8`) };
    const digits = raw.replace(/\D/g, '');
    const rows = q(`SELECT p.id, p.name, p.species, p.species_label, p.breed, p.photo, p.chip, p.archived_at, c.name AS client_name, c.phone,
        (SELECT COUNT(*) FROM alerts a WHERE a.patient_id = p.id AND a.level = 'critical') AS critical
        FROM patients p JOIN clients c ON c.id = p.client_id`);
    const lc = s => String(s || '').toLowerCase().replace(/ё/g, 'е');
    const needle = lc(raw);
    return { results: rows.filter(r => lc(r.name).includes(needle) || lc(r.client_name).includes(needle) || (digits.length >= 3 && r.phone.replace(/\D/g, '').includes(digits)) || String(r.chip || '').includes(digits || '~'))
      .sort((a, b) => (a.archived_at ? 1 : 0) - (b.archived_at ? 1 : 0) || a.name.localeCompare(b.name, 'ru')).slice(0, 20) };
  });

  /* Клиенты и пациенты */
  const clientFields = b => [str(b.name, 120), str(b.phone, 40), ['call', 'telegram', 'whatsapp', 'sms'].includes(b.contact_pref) ? b.contact_pref : 'call', str(b.email, 120), str(b.note, 1000)];
  const patientFields = b => {
    const species = ['cat', 'dog', 'other'].includes(b.species) ? b.species : 'other';
    return [str(b.name, 80), species, str(b.species_label, 40), str(b.breed, 80), b.sex === 'female' ? 'female' : 'male', b.neutered ? 1 : 0, isDate(b.birth_date) ? b.birth_date : null, str(b.chip, 40)];
  };
  route('POST', '/api/patients', 'patients.write', ({ user, body }) => {
    const pf = patientFields(body.patient || {});
    if (!pf[0]) fail(400, 'Укажите кличку');
    return tx(db, () => {
      let clientId = int(body.client_id);
      if (clientId) one('SELECT id FROM clients WHERE id = ?', clientId) || fail(404, 'Владелец не найден');
      else {
        const cf = clientFields(body.client || {});
        if (!cf[0]) fail(400, 'Укажите имя владельца');
        if (!cf[1]) fail(400, 'Укажите телефон владельца');
        clientId = run('INSERT INTO clients (name, phone, contact_pref, email, note, created_at) VALUES (?,?,?,?,?,?)', ...cf, nowLocal()).lastInsertRowid;
        audit(user, 'create', 'client', clientId);
      }
      const card = (one('SELECT MAX(card_no) AS m FROM patients').m || 1000) + 1;
      const id = run('INSERT INTO patients (client_id, name, species, species_label, breed, sex, neutered, birth_date, chip, card_no, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', clientId, ...pf, card, nowLocal()).lastInsertRowid;
      for (const a of (body.alerts || []).slice(0, 10)) addAlert(user, id, a);
      audit(user, 'create', 'patient', id);
      return { id };
    });
  });
  route('GET', '/api/patients/:id', ANY, ({ user, params }) => patientCard(params.id, user));
  route('PATCH', '/api/patients/:id', 'patients.write', ({ user, params, body }) => {
    const p = one('SELECT * FROM patients WHERE id = ?', params.id) || fail(404, 'Пациент не найден');
    const pf = patientFields({ ...p, ...body });
    if (!pf[0]) fail(400, 'Укажите кличку');
    run('UPDATE patients SET name=?, species=?, species_label=?, breed=?, sex=?, neutered=?, birth_date=?, chip=? WHERE id = ?', ...pf, p.id);
    audit(user, 'update', 'patient', p.id);
    return patientCard(p.id, user);
  });
  route('POST', '/api/patients/:id/archive', 'patients.write', ({ user, params, body }) => {
    const p = one('SELECT * FROM patients WHERE id = ?', params.id) || fail(404, 'Пациент не найден');
    if (body.restore) run("UPDATE patients SET archived_at = NULL, archive_reason = '' WHERE id = ?", p.id);
    else {
      run('UPDATE patients SET archived_at = ?, archive_reason = ? WHERE id = ?', nowLocal(), str(body.reason, 200), p.id);
      run("UPDATE appointments SET status = 'cancelled' WHERE patient_id = ? AND status = 'planned'", p.id);
    }
    audit(user, body.restore ? 'restore' : 'archive', 'patient', p.id);
    return patientCard(p.id, user);
  });
  route('PATCH', '/api/clients/:id', 'patients.write', ({ user, params, body }) => {
    const c = one('SELECT * FROM clients WHERE id = ?', params.id) || fail(404, 'Владелец не найден');
    const cf = clientFields({ ...c, ...body });
    if (!cf[0] || !cf[1]) fail(400, 'Имя и телефон владельца обязательны');
    run('UPDATE clients SET name=?, phone=?, contact_pref=?, email=?, note=? WHERE id = ?', ...cf, c.id);
    audit(user, 'update', 'client', c.id);
    return { ok: true };
  });

  /* Предупреждения и заметки */
  function addAlert(user, patientId, b) {
    const level = ['critical', 'warning', 'info'].includes(b.level) ? b.level : 'info';
    const text = str(b.text, 120) || fail(400, 'Опишите предупреждение');
    const group = b.allergy_group && ALLERGY_GROUPS[b.allergy_group] ? b.allergy_group : null;
    return run('INSERT INTO alerts (patient_id, level, text, allergy_group, created_by, created_at) VALUES (?,?,?,?,?,?)', patientId, level, text, group, user.id, nowLocal()).lastInsertRowid;
  }
  route('POST', '/api/patients/:id/alerts', 'patients.write', ({ user, params, body }) => {
    one('SELECT id FROM patients WHERE id = ?', params.id) || fail(404, 'Пациент не найден');
    const id = addAlert(user, params.id, body);
    audit(user, 'create', 'alert', id);
    return patientCard(params.id, user);
  });
  route('DELETE', '/api/alerts/:id', 'clinical.write', ({ user, params }) => {
    const a = one('SELECT * FROM alerts WHERE id = ?', params.id) || fail(404, 'Предупреждение не найдено');
    run('DELETE FROM alerts WHERE id = ?', a.id);
    audit(user, 'delete', 'alert', a.id);
    return patientCard(a.patient_id, user);
  });
  route('POST', '/api/patients/:id/notes', 'notes.write', ({ user, params, body }) => {
    one('SELECT id FROM patients WHERE id = ?', params.id) || fail(404, 'Пациент не найден');
    const text = str(body.text, 2000) || fail(400, 'Пустая заметка');
    run('INSERT INTO notes (patient_id, author_id, text, created_at) VALUES (?,?,?,?)', params.id, user.id, text, nowLocal());
    return patientCard(params.id, user);
  });

  /* Препараты и проверка аллергий */
  route('GET', '/api/drugs', ANY, () => ({ drugs: DRUGS, groups: ALLERGY_GROUPS }));
  route('GET', '/api/services', ANY, () => ({ services: q('SELECT * FROM services WHERE active = 1 ORDER BY id') }));
  route('POST', '/api/services', 'settings', ({ body }) => {
    const title = str(body.title, 120) || fail(400, 'Название услуги обязательно');
    const months = int(body.vaccine_months);
    const id = run('INSERT INTO services (title, price, vaccine_name, vaccine_protects, vaccine_months, vaccine_kind) VALUES (?,?,?,?,?,?)', title, Math.max(0, int(body.price) || 0), str(body.vaccine_name, 80) || null, str(body.vaccine_protects, 120), months, body.vaccine_kind === 'parasite' ? 'parasite' : 'vaccine').lastInsertRowid;
    return { id };
  });
  route('PATCH', '/api/services/:id', 'settings', ({ params, body }) => {
    const s = one('SELECT * FROM services WHERE id = ?', params.id) || fail(404, 'Услуга не найдена');
    run('UPDATE services SET title = ?, price = ?, active = ? WHERE id = ?', str(body.title ?? s.title, 120), Math.max(0, int(body.price ?? s.price) || 0), body.active === false ? 0 : 1, s.id);
    return { ok: true };
  });

  /* Приёмы */
  route('POST', '/api/visits', 'clinical.write', ({ user, body }) => {
    const p = one('SELECT * FROM patients WHERE id = ?', int(body.patient_id)) || fail(404, 'Пациент не найден');
    if (p.archived_at) fail(409, 'Карточка в архиве');
    const open = one("SELECT id FROM visits WHERE patient_id = ? AND status = 'open'", p.id);
    if (open) return { id: open.id };
    const appt = int(body.appointment_id) ? one("SELECT * FROM appointments WHERE id = ? AND patient_id = ?", int(body.appointment_id), p.id) : null;
    const prev = one("SELECT COUNT(*) AS n FROM visits WHERE patient_id = ? AND status = 'done'", p.id).n;
    const id = run('INSERT INTO visits (patient_id, doctor_id, appointment_id, visit_type, reason, started_at) VALUES (?,?,?,?,?,?)', p.id, user.id, appt?.id ?? null, prev ? 'Повторный' : 'Первичный', str(appt?.service || body.reason, 200), nowLocal()).lastInsertRowid;
    audit(user, 'start', 'visit', id);
    return { id };
  });
  function visitFor(id) { return one('SELECT * FROM visits WHERE id = ?', id) || fail(404, 'Приём не найден'); }
  route('PATCH', '/api/visits/:id', 'clinical.write', ({ user, params, body }) => {
    const v = visitFor(params.id);
    if (v.status !== 'open') fail(409, 'Приём уже завершён');
    const w = body.weight_kg === undefined ? v.weight_kg : body.weight_kg === '' || body.weight_kg === null ? null : Number(String(body.weight_kg).replace(',', '.'));
    run('UPDATE visits SET reason=?, anamnesis=?, exam=?, weight_kg=?, diagnosis=?, recommendations=? WHERE id = ?',
      str(body.reason ?? v.reason, 200), str(body.anamnesis ?? v.anamnesis), str(body.exam ?? v.exam), Number.isFinite(w) && w > 0 && w < 200 ? w : null,
      str(body.diagnosis ?? v.diagnosis, 300), str(body.recommendations ?? v.recommendations), v.id);
    if (Array.isArray(body.prescriptions)) {
      run('DELETE FROM prescriptions WHERE visit_id = ?', v.id);
      const ins = db.prepare('INSERT INTO prescriptions (visit_id, drug_code, text, until_date, allergy_override) VALUES (?,?,?,?,?)');
      for (const r of body.prescriptions.slice(0, 40)) {
        const text = str(r.text, 300); if (!text) continue;
        ins.run(v.id, findDrug(r.drug_code) ? r.drug_code : null, text, isDate(r.until_date) ? r.until_date : null, r.allergy_override ? 1 : 0);
      }
    }
    return { ok: true, savedAt: nowLocal() };
  });
  route('POST', '/api/allergy-check', ANY, ({ body }) => {
    const alerts = q('SELECT * FROM alerts WHERE patient_id = ?', int(body.patient_id));
    return checkAllergy(alerts, body);
  });
  route('POST', '/api/visits/:id/finish', 'clinical.write', ({ user, params, body }) => {
    const v = visitFor(params.id);
    if (v.status !== 'open') fail(409, 'Приём уже завершён');
    if (!v.diagnosis) fail(400, 'Укажите диагноз, без него приём не закрыть', { field: 'diagnosis' });
    const alerts = q('SELECT * FROM alerts WHERE patient_id = ?', v.patient_id);
    for (const r of q('SELECT * FROM prescriptions WHERE visit_id = ?', v.id)) {
      const c = checkAllergy(alerts, r);
      if (c.level === 'block' && !r.allergy_override) fail(409, `«${r.text}» нельзя назначить: ${c.reasons[0].why}. Уберите препарат или подтвердите под свою ответственность`, { field: 'prescriptions', check: c });
    }
    const p = one('SELECT * FROM patients WHERE id = ?', v.patient_id);
    const serviceIds = (body.services || []).map(int).filter(Boolean).slice(0, 30);
    const services = serviceIds.map(id => one('SELECT * FROM services WHERE id = ?', id)).filter(Boolean);
    return tx(db, () => {
      const t = nowLocal();
      run("UPDATE visits SET status = 'done', finished_at = ? WHERE id = ?", t, v.id);
      if (v.appointment_id) run("UPDATE appointments SET status = 'done' WHERE id = ?", v.appointment_id);
      let invoiceId = null;
      if (services.length) {
        const total = services.reduce((s, x) => s + x.price, 0);
        invoiceId = run('INSERT INTO invoices (client_id, patient_id, visit_id, title, total, created_at) VALUES (?,?,?,?,?,?)', p.client_id, p.id, v.id, `Приём ${t.slice(0, 10)}`, total, t).lastInsertRowid;
        const ii = db.prepare('INSERT INTO invoice_items (invoice_id, title, price) VALUES (?,?,?)');
        for (const s of services) ii.run(invoiceId, s.title, s.price);
      }
      for (const s of services.filter(s => s.vaccine_name)) {
        run('INSERT INTO vaccinations (patient_id, kind, name, protects, done_at, next_due, done_by, visit_id) VALUES (?,?,?,?,?,?,?,?)',
          p.id, s.vaccine_kind, s.vaccine_name, s.vaccine_protects, t.slice(0, 10), s.vaccine_months ? addMonths(t, s.vaccine_months) : null, user.name, v.id);
      }
      audit(user, 'finish', 'visit', v.id);
      return { ok: true, invoiceId, total: services.reduce((s, x) => s + x.price, 0) };
    });
  });

  /* Расписание */
  route('GET', '/api/schedule', ANY, ({ query }) => {
    const date = isDate(query.date) ? query.date : today();
    const doctors = q(`SELECT id, name, specialty, room FROM users WHERE role IN ('doctor','owner') AND active = 1 ORDER BY name`);
    const appts = q(`SELECT a.*, p.name AS patient_name, p.species, p.species_label, p.breed, c.name AS client_name, c.phone,
        (SELECT COUNT(*) FROM alerts al WHERE al.patient_id = p.id AND al.level = 'critical') AS critical,
        (SELECT id FROM visits v WHERE v.appointment_id = a.id AND v.status = 'open') AS open_visit
      FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN clients c ON c.id = p.client_id
      WHERE substr(a.starts_at, 1, 10) = ? AND a.status <> 'cancelled' ORDER BY a.starts_at`, date);
    return { date, doctors, appointments: appts, hours: { from: setting('day_start') || '09:00', to: setting('day_end') || '20:00' } };
  });
  function checkSlot(doctorId, startsAt, duration, ignoreId = 0) {
    const end = new Date(startsAt.replace(' ', 'T')); end.setMinutes(end.getMinutes() + duration);
    const clash = q(`SELECT * FROM appointments WHERE doctor_id = ? AND status = 'planned' AND id <> ? AND substr(starts_at,1,10) = ?`, doctorId, ignoreId, startsAt.slice(0, 10))
      .find(a => { const s = new Date(a.starts_at.replace(' ', 'T')), e = new Date(s); e.setMinutes(e.getMinutes() + a.duration_min); return s < end && e > new Date(startsAt.replace(' ', 'T')); });
    if (clash) fail(409, `У врача в это время уже есть запись (${clash.starts_at.slice(11)})`);
  }
  route('POST', '/api/appointments', 'schedule.write', ({ user, body }) => {
    const p = one('SELECT * FROM patients WHERE id = ?', int(body.patient_id)) || fail(404, 'Пациент не найден');
    if (p.archived_at) fail(409, 'Карточка в архиве, записать нельзя');
    const doctor = one(`SELECT * FROM users WHERE id = ? AND role IN ('doctor','owner') AND active = 1`, int(body.doctor_id)) || fail(400, 'Выберите врача');
    if (!isDateTime(body.starts_at)) fail(400, 'Выберите день и время');
    if (body.starts_at < nowLocal().slice(0, 10)) fail(400, 'Нельзя записать на прошедший день');
    const dur = Math.min(240, Math.max(15, int(body.duration_min) || 30));
    checkSlot(doctor.id, body.starts_at, dur);
    const id = run('INSERT INTO appointments (patient_id, doctor_id, starts_at, duration_min, service, note, confirmed, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      p.id, doctor.id, body.starts_at, dur, str(body.service, 120), str(body.note, 300), body.confirmed ? 1 : 0, user.id, nowLocal()).lastInsertRowid;
    audit(user, 'create', 'appointment', id);
    return { id };
  });
  route('PATCH', '/api/appointments/:id', 'schedule.write', ({ user, params, body }) => {
    const a = one('SELECT * FROM appointments WHERE id = ?', params.id) || fail(404, 'Запись не найдена');
    const status = ['planned', 'done', 'cancelled', 'no_show'].includes(body.status) ? body.status : a.status;
    const startsAt = isDateTime(body.starts_at) ? body.starts_at : a.starts_at;
    const doctorId = int(body.doctor_id) || a.doctor_id;
    if (status === 'planned' && (startsAt !== a.starts_at || doctorId !== a.doctor_id)) checkSlot(doctorId, startsAt, a.duration_min, a.id);
    run('UPDATE appointments SET status = ?, starts_at = ?, doctor_id = ?, confirmed = ? WHERE id = ?', status, startsAt, doctorId, body.confirmed == null ? a.confirmed : body.confirmed ? 1 : 0, a.id);
    audit(user, 'update', 'appointment', a.id);
    return { ok: true };
  });
  route('GET', '/api/slots', ANY, ({ query }) => {
    const doctorId = int(query.doctor_id), date = isDate(query.date) ? query.date : today();
    const from = setting('day_start') || '09:00', to = setting('day_end') || '20:00';
    const taken = q(`SELECT starts_at, duration_min FROM appointments WHERE doctor_id = ? AND status = 'planned' AND substr(starts_at,1,10) = ?`, doctorId, date);
    const slots = [];
    const [fh, fm] = from.split(':').map(Number), [th, tm] = to.split(':').map(Number);
    const now = nowLocal();
    for (let m = fh * 60 + fm; m + 30 <= th * 60 + tm; m += 30) {
      const t = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, at = `${date} ${t}`;
      const busy = taken.some(a => { const s = Number(a.starts_at.slice(11, 13)) * 60 + Number(a.starts_at.slice(14, 16)); return m < s + a.duration_min && m + 30 > s; });
      slots.push({ time: t, busy: busy || at < now });
    }
    return { date, slots };
  });

  /* Прививки */
  route('POST', '/api/patients/:id/vaccinations', 'patients.write', ({ user, params, body }) => {
    one('SELECT id FROM patients WHERE id = ?', params.id) || fail(404, 'Пациент не найден');
    const name = str(body.name, 80) || fail(400, 'Укажите препарат');
    if (!isDate(body.done_at)) fail(400, 'Укажите дату');
    run('INSERT INTO vaccinations (patient_id, kind, name, protects, done_at, next_due, done_by) VALUES (?,?,?,?,?,?,?)',
      params.id, body.kind === 'parasite' ? 'parasite' : 'vaccine', name, str(body.protects, 120), body.done_at, isDate(body.next_due) ? body.next_due : null, str(body.done_by, 80) || 'Внесено со слов владельца');
    audit(user, 'create', 'vaccination', params.id);
    return patientCard(params.id, user);
  });

  /* Оплата */
  route('POST', '/api/payments', 'finance.write', ({ user, body }) => {
    const client = one('SELECT * FROM clients WHERE id = ?', int(body.client_id)) || fail(404, 'Владелец не найден');
    const method = ['card', 'cash', 'sbp'].includes(body.method) ? body.method : fail(400, 'Выберите способ оплаты');
    let amount = int(body.amount);
    const unpaid = unpaidInvoices(client.id);
    const due = unpaid.reduce((s, i) => s + i.due, 0);
    if (!amount || amount <= 0) fail(400, 'Укажите сумму');
    if (amount > due) fail(400, `Сумма больше долга (${due} ₽)`);
    tx(db, () => {
      for (const i of unpaid) {
        if (amount <= 0) break;
        const part = Math.min(amount, i.due);
        run('INSERT INTO payments (invoice_id, amount, method, received_by, created_at) VALUES (?,?,?,?,?)', i.id, part, method, user.id, nowLocal());
        amount -= part;
      }
    });
    audit(user, 'payment', 'client', client.id);
    return { ok: true, balance: balanceOf(client.id) };
  });

  /* Напоминания */
  route('GET', '/api/reminders/due', ANY, () => {
    const soon = new Date(); soon.setDate(soon.getDate() + 14);
    const limit = nowLocal(soon).slice(0, 10);
    const pats = q(`SELECT p.*, c.name AS client_name, c.phone, c.contact_pref FROM patients p JOIN clients c ON c.id = p.client_id WHERE p.archived_at IS NULL`);
    const items = [];
    for (const p of pats) {
      for (const v of currentVaccinations(p.id).current) {
        if (!v.next_due || v.next_due > limit || v.booked) continue;
        const last = one('SELECT sent_at FROM reminders WHERE vaccination_id = ? ORDER BY sent_at DESC LIMIT 1', v.id);
        items.push({ patient_id: p.id, patient_name: p.name, species: p.species, photo: p.photo, client_name: p.client_name, phone: p.phone, contact_pref: p.contact_pref, vaccination: v, last_reminded: last?.sent_at || null });
      }
    }
    items.sort((a, b) => a.vaccination.next_due.localeCompare(b.vaccination.next_due));
    return { items };
  });
  route('POST', '/api/reminders', 'patients.write', ({ user, body }) => {
    const p = one('SELECT * FROM patients WHERE id = ?', int(body.patient_id)) || fail(404, 'Пациент не найден');
    const c = one('SELECT * FROM clients WHERE id = ?', p.client_id);
    const v = int(body.vaccination_id) ? one('SELECT * FROM vaccinations WHERE id = ? AND patient_id = ?', int(body.vaccination_id), p.id) : null;
    const channel = ['call', 'telegram', 'whatsapp', 'sms'].includes(body.channel) ? body.channel : c.contact_pref;
    const due = v?.next_due ? `${v.next_due.slice(8, 10)}.${v.next_due.slice(5, 7)}.${v.next_due.slice(0, 4)}` : '';
    const topic = str(body.topic, 200) || (v ? `${v.kind === 'parasite' ? 'обработка' : 'прививка'} ${v.name}${due ? (v.next_due < today() ? `, срок прошёл ${due}` : ` до ${due}`) : ''}` : 'пора на приём');
    const text = messageFor(topic, p, c);
    run('INSERT INTO reminders (patient_id, vaccination_id, topic, channel, sent_by, sent_at) VALUES (?,?,?,?,?,?)', p.id, v?.id ?? null, topic, channel, user.id, nowLocal());
    audit(user, 'remind', 'patient', p.id);
    return { text, link: contactLink(channel, c.phone, text), channel };
  });

  /* Сотрудники и настройки */
  route('GET', '/api/users', 'staff', () => ({ users: q('SELECT id, name, login, role, specialty, room, active FROM users ORDER BY active DESC, name') }));
  route('POST', '/api/users', 'staff', ({ user, body }) => {
    const name = str(body.name, 120), login = str(body.login, 60);
    if (!name || !login) fail(400, 'Имя и логин обязательны');
    if (!PERMS[body.role]) fail(400, 'Выберите роль');
    if (String(body.password || '').length < 8) fail(400, 'Пароль должен быть не короче 8 символов');
    if (one('SELECT id FROM users WHERE login = ?', login)) fail(409, 'Такой логин уже занят');
    const id = run('INSERT INTO users (name, login, pass_hash, role, specialty, room) VALUES (?,?,?,?,?,?)', name, login, hashPassword(body.password), body.role, str(body.specialty, 80), str(body.room, 40)).lastInsertRowid;
    audit(user, 'create', 'user', id);
    return { id };
  });
  route('PATCH', '/api/users/:id', 'staff', ({ user, params, body }) => {
    const u = one('SELECT * FROM users WHERE id = ?', params.id) || fail(404, 'Сотрудник не найден');
    const role = PERMS[body.role] ? body.role : u.role;
    const active = body.active == null ? u.active : body.active ? 1 : 0;
    if (u.role === 'owner' && (role !== 'owner' || !active) && one("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1").n <= 1) fail(409, 'Нельзя убрать последнего руководителя');
    run('UPDATE users SET name = ?, role = ?, specialty = ?, room = ?, active = ? WHERE id = ?', str(body.name ?? u.name, 120), role, str(body.specialty ?? u.specialty, 80), str(body.room ?? u.room, 40), active, u.id);
    if (body.password) {
      if (String(body.password).length < 8) fail(400, 'Пароль должен быть не короче 8 символов');
      run('UPDATE users SET pass_hash = ? WHERE id = ?', hashPassword(body.password), u.id);
      run('DELETE FROM sessions WHERE user_id = ?', u.id);
    }
    if (!active) run('DELETE FROM sessions WHERE user_id = ?', u.id);
    audit(user, 'update', 'user', u.id);
    return { ok: true };
  });
  route('GET', '/api/settings', 'settings', () => ({ settings: Object.fromEntries(q('SELECT key, value FROM settings').map(r => [r.key, r.value])) }));
  route('PUT', '/api/settings', 'settings', ({ body }) => {
    const allowed = { clinic_name: 120, clinic_phone: 40, clinic_address: 200, day_start: 5, day_end: 5 };
    for (const [k, max] of Object.entries(allowed)) {
      if (body[k] == null) continue;
      const v = str(body[k], max);
      if ((k === 'day_start' || k === 'day_end') && !/^\d{2}:\d{2}$/.test(v)) fail(400, 'Время работы в формате ЧЧ:ММ');
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
    }
    return { ok: true };
  });

  /* Резервная копия: целостный снимок базы */
  route('GET', '/api/backup', 'backup', async ({ user, res }) => {
    const file = join(tmpdir(), `lapa-backup-${Date.now()}.sqlite`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const data = await readFile(file); await rm(file, { force: true });
    audit(user, 'backup', 'db', null);
    res.writeHead(200, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Disposition': `attachment; filename="lapa-${today()}.sqlite"`, 'Content-Length': data.length });
    res.end(data);
    return undefined;
  });

  /* ---------- Обработчик запросов ---------- */
  async function handleApi(req, res, url) {
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) fail(404, 'Неизвестный адрес API');
    const user = userFromReq(req);
    if (r.perm !== PUBLIC_ROUTE) {
      if (!user) fail(401, 'Войдите в систему');
      if (r.perm !== ANY && !can(user, r.perm)) fail(403, 'Недостаточно прав для этого действия');
    }
    // Защита от CSRF: изменяющие запросы только с того же адреса
    if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) fail(403, 'Запрос с чужого сайта');
    let body = {};
    if (req.method !== 'GET') {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 1e6) fail(413, 'Слишком большой запрос'); chunks.push(c); }
      if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'Неверный JSON'); } }
    }
    const m = r.re.exec(url.pathname);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
    const out = await r.handler({ req, res, user, body: body || {}, params, query: Object.fromEntries(url.searchParams) });
    if (out !== undefined) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out)); }
  }

  async function serveStatic(res, pathname) {
    let file = normalize(join(PUBLIC, decodeURIComponent(pathname)));
    if (!file.startsWith(PUBLIC)) fail(403, 'Нет доступа');
    let info = await stat(file).catch(() => null);
    if (!info || info.isDirectory()) { file = join(PUBLIC, 'index.html'); info = await stat(file); }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://local');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(res, url.pathname);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: status === 500 ? 'Ошибка сервера. Подробности в журнале сервера' : e.message, ...(e.extra || {}) })); }
    }
  };
}

export function startServer(db, port = Number(process.env.PORT) || 3000, host = process.env.HOST || '0.0.0.0') {
  const server = createServer(createApp(db));
  return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}

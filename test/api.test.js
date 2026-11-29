import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { startServer, nowLocal } from '../server/app.js';

let server, base;
before(async () => { server = await startServer(openDb('.', ':memory:'), 0, '127.0.0.1'); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());

// Мини-клиент с cookie-сессией
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data };
  };
}
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return nowLocal(d).slice(0, 10); };

const owner = client(), doctor = client(), reception = client(), intern = client(), anon = client();
let patientId, clientId, doctorId;

test('первая настройка создаёт клинику и руководителя', async () => {
  assert.equal((await anon('GET', '/api/status')).data.needsSetup, true);
  assert.equal((await owner('POST', '/api/setup', { clinic: 'Тест', name: 'Руководитель', login: 'boss', password: 'short' })).status, 400);
  assert.equal((await owner('POST', '/api/setup', { clinic: 'Тест', name: 'Руководитель', login: 'boss', password: 'boss-pass-1' })).status, 200);
  assert.equal((await anon('POST', '/api/setup', { clinic: 'X', name: 'Y', login: 'z', password: '12345678' })).status, 409);
  assert.equal((await anon('GET', '/api/me')).status, 401);
});

test('руководитель заводит сотрудников, они входят по логину', async () => {
  const mk = (name, login, role) => owner('POST', '/api/users', { name, login, role, password: 'pass-1234' });
  doctorId = (await mk('Кузнецова Е. В.', 'doc', 'doctor')).data.id;
  await mk('Морозова О.', 'rec', 'reception');
  await mk('Петров И.', 'int', 'intern');
  assert.equal((await doctor('POST', '/api/login', { login: 'doc', password: 'wrong' })).status, 401);
  assert.equal((await doctor('POST', '/api/login', { login: 'doc', password: 'pass-1234' })).status, 200);
  await reception('POST', '/api/login', { login: 'rec', password: 'pass-1234' });
  await intern('POST', '/api/login', { login: 'int', password: 'pass-1234' });
  assert.equal((await doctor('GET', '/api/me')).data.user.role, 'doctor');
  assert.equal((await reception('GET', '/api/users')).status, 403);
});

test('администратор регистрирует владельца и пациента с аллергией', async () => {
  const r = await reception('POST', '/api/patients', {
    client: { name: 'Анна Смирнова', phone: '+7 912 345-67-89', contact_pref: 'telegram' },
    patient: { name: 'Бублик', species: 'cat', species_label: 'Кот', breed: 'британская', sex: 'male', neutered: true, birth_date: '2019-03-12' },
    alerts: [{ level: 'critical', text: 'Аллергия на пенициллин', allergy_group: 'penicillins' }],
  });
  assert.equal(r.status, 200);
  patientId = r.data.id;
  const card = (await reception('GET', `/api/patients/${patientId}`)).data;
  clientId = card.client.id;
  assert.equal(card.alerts[0].level, 'critical');
  assert.equal(card.patient.card_no, 1001);
  const found = (await doctor('GET', '/api/search?q=смирн')).data.results;
  assert.equal(found[0].name, 'Бублик');
  assert.equal(found[0].critical, 1);
  assert.equal((await doctor('GET', '/api/search?q=345-67')).data.results.length, 1);
});

test('запись на приём и защита от двойной записи', async () => {
  const at = `${day(1)} 10:30`;
  assert.equal((await reception('POST', '/api/appointments', { patient_id: patientId, doctor_id: doctorId, starts_at: at, service: 'Контроль ХБП' })).status, 200);
  const clash = await reception('POST', '/api/appointments', { patient_id: patientId, doctor_id: doctorId, starts_at: `${day(1)} 10:45` });
  assert.equal(clash.status, 409);
  const slots = (await reception('GET', `/api/slots?doctor_id=${doctorId}&date=${day(1)}`)).data.slots;
  assert.equal(slots.find(s => s.time === '10:30').busy, true);
  assert.equal(slots.find(s => s.time === '11:00').busy, false);
  assert.equal((await intern('POST', '/api/appointments', { patient_id: patientId, doctor_id: doctorId, starts_at: `${day(1)} 12:00` })).status, 403);
  const sched = (await doctor('GET', `/api/schedule?date=${day(1)}`)).data;
  assert.equal(sched.appointments.length, 1);
  assert.equal(sched.appointments[0].critical, 1);
});

test('аллергия на пенициллин блокирует амоксиклав, цефалоспорины дают предупреждение', async () => {
  const check = b => doctor('POST', '/api/allergy-check', { patient_id: patientId, ...b });
  assert.equal((await check({ drug_code: 'amoxiclav' })).data.level, 'block');
  assert.equal((await check({ drug_code: 'cefovecin' })).data.level, 'warn');
  assert.equal((await check({ drug_code: 'doxycycline' })).data.level, 'ok');
  assert.equal((await check({ text: 'Пенициллин G внутримышечно' })).data.level, 'block');
});

test('врач проводит приём: без диагноза и с опасным препаратом не закрыть', async () => {
  assert.equal((await reception('POST', '/api/visits', { patient_id: patientId })).status, 403);
  const visitId = (await doctor('POST', '/api/visits', { patient_id: patientId })).data.id;
  assert.equal((await doctor('POST', '/api/visits', { patient_id: patientId })).data.id, visitId, 'второй открытый приём не создаётся');
  await doctor('PATCH', `/api/visits/${visitId}`, { anamnesis: 'Аппетит хороший', weight_kg: '6,1', prescriptions: [{ drug_code: 'amoxiclav', text: 'Амоксиклав 12,5 мг/кг × 2 р/д' }] });
  let fin = await doctor('POST', `/api/visits/${visitId}/finish`, {});
  assert.equal(fin.status, 400); assert.equal(fin.data.field, 'diagnosis');
  await doctor('PATCH', `/api/visits/${visitId}`, { diagnosis: 'ХБП, 2 стадия. Стабильно' });
  fin = await doctor('POST', `/api/visits/${visitId}/finish`, {});
  assert.equal(fin.status, 409); assert.equal(fin.data.field, 'prescriptions');
  await doctor('PATCH', `/api/visits/${visitId}`, { prescriptions: [{ drug_code: 'doxycycline', text: 'Доксициклин 5 мг/кг × 2 р/д', until_date: day(7) }] });
  const services = (await doctor('GET', '/api/services')).data.services;
  const rabies = services.find(s => s.vaccine_name === 'Nobivac Rabies'), visitSvc = services.find(s => s.title.startsWith('Повторный'));
  fin = await doctor('POST', `/api/visits/${visitId}/finish`, { services: [visitSvc.id, rabies.id] });
  assert.equal(fin.status, 200);
  assert.equal(fin.data.total, visitSvc.price + rabies.price);
  const card = (await doctor('GET', `/api/patients/${patientId}`)).data;
  assert.equal(card.visits[0].status, 'done');
  assert.equal(card.visits[0].weight_kg, 6.1);
  assert.equal(card.activeRx[0].drug_code, 'doxycycline');
  const rab = card.vaccinations.current.find(v => v.name === 'Nobivac Rabies');
  assert.equal(rab.status, 'ok');
  assert.equal(card.finance.balance, visitSvc.price + rabies.price);
});

test('стажёр не видит финансы', async () => {
  const card = (await intern('GET', `/api/patients/${patientId}`)).data;
  assert.equal(card.finance, null);
  assert.equal(card.visits[0].invoice, undefined);
  assert.equal((await intern('POST', '/api/payments', { client_id: clientId, amount: 100, method: 'cash' })).status, 403);
});

test('администратор принимает оплату, долг обнуляется', async () => {
  const before = (await reception('GET', `/api/patients/${patientId}`)).data.finance.balance;
  assert.equal((await reception('POST', '/api/payments', { client_id: clientId, amount: before + 1, method: 'card' })).status, 400);
  const pay = await reception('POST', '/api/payments', { client_id: clientId, amount: before, method: 'sbp' });
  assert.equal(pay.status, 200); assert.equal(pay.data.balance, 0);
});

test('напоминания: просроченная обработка попадает в список и уходит владельцу', async () => {
  await reception('POST', `/api/patients/${patientId}/vaccinations`, { kind: 'parasite', name: 'Бравекто Плюс', done_at: day(-95), next_due: day(-5) });
  const due = (await reception('GET', '/api/reminders/due')).data.items;
  const item = due.find(i => i.vaccination.name === 'Бравекто Плюс');
  assert.ok(item);
  assert.equal(item.vaccination.status, 'overdue');
  const sent = await reception('POST', '/api/reminders', { patient_id: patientId, vaccination_id: item.vaccination.id });
  assert.equal(sent.data.channel, 'telegram');
  assert.match(sent.data.text, /Бублик/);
  assert.match(sent.data.link, /^https:\/\/t\.me\/share/);
  const again = (await reception('GET', '/api/reminders/due')).data.items.find(i => i.vaccination.name === 'Бравекто Плюс');
  assert.ok(again.last_reminded);
});

test('архив закрывает запись и отменяет будущие визиты', async () => {
  const card = (await reception('POST', `/api/patients/${patientId}/archive`, { reason: 'Переезд' })).data;
  assert.ok(card.patient.archived_at);
  assert.equal(card.upcoming.length, 0);
  assert.equal((await reception('POST', '/api/appointments', { patient_id: patientId, doctor_id: doctorId, starts_at: `${day(2)} 10:00` })).status, 409);
  await reception('POST', `/api/patients/${patientId}/archive`, { restore: true });
});

test('резервная копия доступна только руководителю', async () => {
  assert.equal((await doctor('GET', '/api/backup')).status, 403);
  const b = await owner('GET', '/api/backup');
  assert.equal(b.status, 200);
  assert.equal(Buffer.from(b.data).subarray(0, 15).toString(), 'SQLite format 3');
});

test('нельзя отключить последнего руководителя', async () => {
  const me = (await owner('GET', '/api/me')).data.user;
  assert.equal((await owner('PATCH', `/api/users/${me.id}`, { active: false })).status, 409);
});

test('запрос с чужого сайта отклоняется', async () => {
  const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('запись на прививку отмечает только эту прививку, а не все с похожим названием', async () => {
  const r = await reception('POST', '/api/patients', { client: { name: 'Тест Тестов', phone: '+7 900 000-00-01' }, patient: { name: 'Пушок', species: 'cat' } });
  const pid = r.data.id;
  await reception('POST', `/api/patients/${pid}/vaccinations`, { name: 'Nobivac Rabies', protects: 'Бешенство', done_at: day(-380), next_due: day(-15) });
  await reception('POST', `/api/patients/${pid}/vaccinations`, { name: 'Nobivac Tricat Trio', protects: 'Панлейкопения, калицивироз', done_at: day(-380), next_due: day(-15) });
  await reception('POST', '/api/appointments', { patient_id: pid, doctor_id: doctorId, starts_at: `${day(3)} 15:00`, service: 'Вакцинация от бешенства (Nobivac Rabies)' });
  const cur = (await reception('GET', `/api/patients/${pid}`)).data.vaccinations.current;
  assert.ok(cur.find(v => v.name === 'Nobivac Rabies').booked);
  assert.equal(cur.find(v => v.name === 'Nobivac Tricat Trio').booked, null);
});

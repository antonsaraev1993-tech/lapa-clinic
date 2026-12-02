#!/usr/bin/env node
// Демо-клиника для знакомства с программой. Создаёт отдельную базу demo.sqlite,
// рабочую базу не трогает. Запуск: npm run demo
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, tx, DEFAULT_SERVICES } from './db.js';
import { startServer, hashPassword, nowLocal } from './app.js';

const dir = process.env.LAPA_DATA_DIR || './data';
for (const f of ['demo.sqlite', 'demo.sqlite-wal', 'demo.sqlite-shm']) rmSync(join(dir, f), { force: true });
const db = openDb(dir, 'demo.sqlite');
const run = (sql, ...p) => db.prepare(sql).run(...p);

const d = (offsetDays, time = '') => { const x = new Date(); x.setDate(x.getDate() + offsetDays); return nowLocal(x).slice(0, 10) + (time ? ' ' + time : ''); };
const PASSWORD = 'demo-lapa';

tx(db, () => {
  run('INSERT INTO settings (key, value) VALUES (?,?), (?,?)', 'clinic_name', 'Ветклиника на Гагарина', 'clinic_phone', '+7 343 200-10-20');
  const s = db.prepare('INSERT INTO services (title, price, vaccine_name, vaccine_protects, vaccine_months, vaccine_kind) VALUES (?,?,?,?,?,?)');
  for (const row of DEFAULT_SERVICES) s.run(...row);
  const u = db.prepare('INSERT INTO users (name, login, pass_hash, role, specialty, room) VALUES (?,?,?,?,?,?)');
  const h = hashPassword(PASSWORD);
  const owner = u.run('Андрей Волков', 'owner', h, 'owner', 'Главный врач', '').lastInsertRowid;
  const kuz = u.run('Кузнецова Е. В.', 'doctor', h, 'doctor', 'Терапевт, нефролог', 'каб. 2').lastInsertRowid;
  const orl = u.run('Орлов Д. С.', 'surgeon', h, 'doctor', 'Хирург', 'каб. 1').lastInsertRowid;
  u.run('Ольга Морозова', 'reception', h, 'reception', '', '');
  u.run('Илья Петров', 'intern', h, 'intern', '', '');

  const client = (name, phone, pref) => run('INSERT INTO clients (name, phone, contact_pref, created_at) VALUES (?,?,?,?)', name, phone, pref, d(-400, '10:00')).lastInsertRowid;
  let card = 2416;
  const pet = (c, name, species, label, breed, sex, neutered, born, chip = '') => run('INSERT INTO patients (client_id, name, species, species_label, breed, sex, neutered, birth_date, chip, card_no, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', c, name, species, label, breed, sex, neutered, born, chip, ++card, d(-400, '10:00')).lastInsertRowid;
  const alert = (p, level, text, group = null) => run('INSERT INTO alerts (patient_id, level, text, allergy_group, created_by, created_at) VALUES (?,?,?,?,?,?)', p, level, text, group, kuz, d(-300));
  const visit = (p, doc, days, o) => {
    const id = run(`INSERT INTO visits (patient_id, doctor_id, status, visit_type, reason, anamnesis, exam, weight_kg, diagnosis, recommendations, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      p, doc, 'done', o.type, o.reason, o.anamnesis || '', o.exam || '', o.weight ?? null, o.dx, o.rec || '', d(days, '10:30'), d(days, '11:00')).lastInsertRowid;
    for (const [code, text, until] of o.rx || []) run('INSERT INTO prescriptions (visit_id, drug_code, text, until_date) VALUES (?,?,?,?)', id, code, text, until ?? null);
    return id;
  };
  const invoice = (c, p, v, total, paid, days) => {
    const id = run('INSERT INTO invoices (client_id, patient_id, visit_id, title, total, created_at) VALUES (?,?,?,?,?,?)', c, p, v, 'Приём', total, d(days, '11:00')).lastInsertRowid;
    run('INSERT INTO invoice_items (invoice_id, title, price) VALUES (?,?,?)', id, 'Приём и анализы', total);
    if (paid) run('INSERT INTO payments (invoice_id, amount, method, created_at) VALUES (?,?,?,?)', id, paid, 'card', d(days, '11:05'));
  };

  // Анна Смирнова: кот Бублик и собака Лайма
  const anna = client('Анна Смирнова', '+7 912 345-67-89', 'telegram');
  const bublik = pet(anna, 'Бублик', 'cat', 'Кот', 'британская короткошёрстная', 'male', 1, '2019-03-12', '643094100123456');
  const laima = pet(anna, 'Лайма', 'dog', 'Собака', 'бигль', 'female', 1, '2022-06-01');
  // Фото из Wikimedia Commons, CC0 и общественное достояние (источники в public/demo/README.md)
  run('UPDATE patients SET photo = ? WHERE id = ?', '/demo/bublik.jpg', bublik);
  run('UPDATE patients SET photo = ? WHERE id = ?', '/demo/laima.jpg', laima);
  run('UPDATE clients SET photo = ? WHERE id = ?', '/demo/anna.jpg', anna);
  alert(bublik, 'critical', 'Аллергия на пенициллин', 'penicillins');
  alert(bublik, 'warning', 'ХБП 2 стадии');
  alert(bublik, 'info', 'Стрессует, нужен второй ассистент');
  const v1 = visit(bublik, orl, -350, { type: 'Первичный', reason: 'Абсцесс в области шеи', exam: 'T 39,6 °C · абсцесс 2 см слева', weight: 5.6, dx: 'Абсцесс. Реакция на амоксициллин: отёк морды, крапивница', rec: 'В карту внесена аллергия на пенициллины.', rx: [['doxycycline', 'Доксициклин 5 мг/кг × 2 р/д, 7 дней']] });
  invoice(anna, bublik, v1, 5300, 5300, -350);
  const v2 = visit(bublik, kuz, -220, { type: 'Первичный', reason: 'Много пьёт, частое мочеиспускание', exam: 'T 38,4 °C · почки уменьшены', weight: 5.4, dx: 'ХБП, 2 стадия по IRIS. Впервые', rec: 'Перевести на ренальный корм за 7–10 дней.', rx: [['renal-diet', 'Ренальная диета, постоянно']] });
  invoice(anna, bublik, v2, 6450, 6450, -220);
  const v3 = visit(bublik, kuz, -17, { type: 'Повторный', reason: 'Контроль ХБП', anamnesis: 'Аппетит хороший, пьёт умеренно.', exam: 'T 38,4 °C · ЧСС 180 · слизистые розовые', weight: 6.2, dx: 'ХБП, 2 стадия по IRIS. Стабильно', rec: 'Контроль креатинина через 3 недели.', rx: [['renal-diet', 'Ренальная диета, постоянно'], ['ipakitine', 'Ипакитине 1 г × 2 р/д', d(14)]] });
  invoice(anna, bublik, v3, 3650, 1800, -17);
  run('INSERT INTO vaccinations (patient_id, kind, name, protects, done_at, next_due, done_by) VALUES (?,?,?,?,?,?,?)', bublik, 'vaccine', 'Nobivac Rabies', 'Бешенство', d(-375), d(-10), 'Орлов Д. С.');
  run('INSERT INTO vaccinations (patient_id, kind, name, protects, done_at, next_due, done_by) VALUES (?,?,?,?,?,?,?)', bublik, 'vaccine', 'Nobivac Tricat Trio', 'Панлейкопения, калицивироз, ринотрахеит', d(-86), d(279), 'Орлов Д. С.');
  run('INSERT INTO vaccinations (patient_id, kind, name, protects, done_at, next_due, done_by) VALUES (?,?,?,?,?,?,?)', bublik, 'parasite', 'Бравекто Плюс', 'Блохи, клещи, гельминты', d(-86), d(5), 'Орлов Д. С.');
  run('INSERT INTO notes (patient_id, author_id, text, created_at) VALUES (?,?,?,?)', bublik, kuz, 'Владелец просит присылать результаты анализов в Telegram, а не звонить.', d(-17, '11:10'));

  // Расписание на сегодня
  const others = [['Мурка', 'cat', 'Кошка', 'метис', 'Ирина Белова', '+7 908 112-40-71'], ['Рекс', 'dog', 'Собака', 'овчарка', 'Павел Гусев', '+7 919 300-15-62'], ['Тоша', 'dog', 'Собака', 'шпиц', 'Наталья Ким', '+7 932 774-08-19'], ['Граф', 'dog', 'Собака', 'доберман', 'Олег Седых', '+7 951 640-27-33'], ['Ника', 'cat', 'Кошка', 'сиамская', 'Мария Лебедева', '+7 922 610-44-17']];
  const ids = others.map(([n, sp, lab, br, cn, ph]) => pet(client(cn, ph, 'call'), n, sp, lab, br, sp === 'cat' ? 'female' : 'male', 0, '2021-05-01'));
  // Фото остальных пациентов и их владельцев (по порядку others)
  const petPhotos = ['murka', 'rex', 'tosha', 'graf', 'nika'], ownerPhotos = ['irina', 'pavel', 'natalia', 'oleg', 'maria'];
  ids.forEach((id, i) => {
    run('UPDATE patients SET photo = ? WHERE id = ?', `/demo/${petPhotos[i]}.jpg`, id);
    run('UPDATE clients SET photo = ? WHERE id = (SELECT client_id FROM patients WHERE id = ?)', `/demo/${ownerPhotos[i]}.jpg`, id);
  });
  // Фото сотрудников
  for (const [login, f] of [['owner', 'volkov'], ['doctor', 'kuznetsova'], ['surgeon', 'orlov'], ['reception', 'olga'], ['intern', 'ilya']]) run('UPDATE users SET photo = ? WHERE login = ?', `/demo/${f}.jpg`, login);
  const appt = (p, doc, time, service) => run('INSERT INTO appointments (patient_id, doctor_id, starts_at, duration_min, service, confirmed, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', p, doc, d(0, time), 30, service, 1, owner, d(-3));
  appt(ids[0], kuz, '09:00', 'Вакцинация');
  appt(ids[1], kuz, '09:30', 'Осмотр');
  appt(bublik, kuz, '10:30', 'Контроль креатинина');
  appt(ids[2], kuz, '11:30', 'Чистка зубов');
  appt(ids[3], orl, '09:00', 'Снятие швов');
  appt(ids[4], orl, '12:30', 'Стерилизация');
});

const server = await startServer(db);
console.log(`Демо-клиника: http://localhost:${server.address().port}`);
console.log(`Логины: owner, doctor, surgeon, reception, intern. Пароль у всех: ${PASSWORD}`);

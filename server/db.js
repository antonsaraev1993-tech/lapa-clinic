// База данных: встроенный SQLite из Node (node:sqlite), без внешних зависимостей.
// Файл базы лежит в каталоге данных (LAPA_DATA_DIR, по умолчанию ./data).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = [
  // 1. Начальная схема
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    login TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','doctor','reception','intern')),
    specialty TEXT NOT NULL DEFAULT '',
    room TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    contact_pref TEXT NOT NULL DEFAULT 'call' CHECK (contact_pref IN ('call','telegram','whatsapp','sms')),
    email TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE patients (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    name TEXT NOT NULL,
    species TEXT NOT NULL DEFAULT 'cat' CHECK (species IN ('cat','dog','other')),
    species_label TEXT NOT NULL DEFAULT '',
    breed TEXT NOT NULL DEFAULT '',
    sex TEXT NOT NULL DEFAULT 'male' CHECK (sex IN ('male','female')),
    neutered INTEGER NOT NULL DEFAULT 0,
    birth_date TEXT,
    chip TEXT NOT NULL DEFAULT '',
    card_no INTEGER NOT NULL UNIQUE,
    archived_at TEXT,
    archive_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('critical','warning','info')),
    text TEXT NOT NULL,
    allergy_group TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE appointments (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    doctor_id INTEGER NOT NULL REFERENCES users(id),
    starts_at TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 30,
    service TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','cancelled','no_show')),
    note TEXT NOT NULL DEFAULT '',
    confirmed INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX appointments_day ON appointments(starts_at);

  CREATE TABLE visits (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    doctor_id INTEGER NOT NULL REFERENCES users(id),
    appointment_id INTEGER REFERENCES appointments(id),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
    visit_type TEXT NOT NULL DEFAULT 'Повторный',
    reason TEXT NOT NULL DEFAULT '',
    anamnesis TEXT NOT NULL DEFAULT '',
    exam TEXT NOT NULL DEFAULT '',
    weight_kg REAL,
    diagnosis TEXT NOT NULL DEFAULT '',
    recommendations TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
  );

  CREATE TABLE prescriptions (
    id INTEGER PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
    drug_code TEXT,
    text TEXT NOT NULL,
    until_date TEXT,
    allergy_override INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE vaccinations (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'vaccine' CHECK (kind IN ('vaccine','parasite')),
    name TEXT NOT NULL,
    protects TEXT NOT NULL DEFAULT '',
    done_at TEXT NOT NULL,
    next_due TEXT,
    done_by TEXT NOT NULL DEFAULT '',
    visit_id INTEGER REFERENCES visits(id)
  );

  CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    vaccine_name TEXT,
    vaccine_protects TEXT NOT NULL DEFAULT '',
    vaccine_months INTEGER,
    vaccine_kind TEXT NOT NULL DEFAULT 'vaccine',
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    patient_id INTEGER REFERENCES patients(id),
    visit_id INTEGER REFERENCES visits(id),
    title TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE invoice_items (
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    price INTEGER NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    method TEXT NOT NULL CHECK (method IN ('card','cash','sbp')),
    received_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE reminders (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    vaccination_id INTEGER REFERENCES vaccinations(id),
    topic TEXT NOT NULL,
    channel TEXT NOT NULL,
    sent_by INTEGER REFERENCES users(id),
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users(id),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE audit (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id INTEGER,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 2. Фото пациента: путь к снимку, пусто — показываем иконку вида
  `ALTER TABLE patients ADD COLUMN photo TEXT NOT NULL DEFAULT '';`,
  // 3. Фото владельцев и сотрудников
  `ALTER TABLE clients ADD COLUMN photo TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN photo TEXT NOT NULL DEFAULT '';`,
];

export function openDb(dataDir = process.env.LAPA_DATA_DIR || './data', file = 'lapa.sqlite') {
  const path = file === ':memory:' ? ':memory:' : (mkdirSync(dataDir, { recursive: true }), join(dataDir, file));
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  db.path = path;
  return db;
}

// Выполнить функцию в транзакции
export function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const DEFAULT_SERVICES = [
  ['Первичный приём терапевта', 1500, null, '', null, 'vaccine'],
  ['Повторный приём терапевта', 1200, null, '', null, 'vaccine'],
  ['Биохимический анализ крови', 1850, null, '', null, 'vaccine'],
  ['Вакцинация от бешенства (Nobivac Rabies)', 1450, 'Nobivac Rabies', 'Бешенство', 12, 'vaccine'],
  ['Комплексная вакцинация кошки (Nobivac Tricat Trio)', 1900, 'Nobivac Tricat Trio', 'Панлейкопения, калицивироз, ринотрахеит', 12, 'vaccine'],
  ['Комплексная вакцинация собаки (Nobivac DHPPi)', 1900, 'Nobivac DHPPi', 'Чума, гепатит, парвовироз, парагрипп', 12, 'vaccine'],
  ['Обработка от паразитов (Бравекто Плюс)', 1700, 'Бравекто Плюс', 'Блохи, клещи, гельминты', 3, 'parasite'],
];

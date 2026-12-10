import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const filename = resolve(process.env.DATABASE_PATH || 'data/cura.sqlite');
mkdirSync(dirname(filename), { recursive: true });
export const db = new DatabaseSync(filename);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
// Preserve accounts from the first local prototype when upgrading its schema.
if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='doctors'").get()) {
  db.exec('BEGIN; ALTER TABLE doctors RENAME TO accounts; ALTER TABLE sessions RENAME COLUMN doctor_id TO account_id; COMMIT;');
}
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    specialty TEXT NOT NULL,
    workplace TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
`);
const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map((column) => column.name));
for (const [name, definition] of Object.entries({
  role: "TEXT NOT NULL DEFAULT 'doctor' CHECK(role IN ('doctor','patient'))",
  consent_at: 'TEXT', email_verified_at: 'TEXT', accepting_patients: 'INTEGER NOT NULL DEFAULT 1',
  description: "TEXT NOT NULL DEFAULT ''",
})) {
  if (!columns.has(name)) db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS email_tokens (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS email_tokens_account ON email_tokens(account_id);
  CREATE TABLE IF NOT EXISTS account_codes (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset','change')),
    code_hash TEXT NOT NULL,
    issued_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    remaining INTEGER NOT NULL,
    PRIMARY KEY (account_id, purpose)
  );
  CREATE TABLE IF NOT EXISTS doctor_links (
    patient_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    doctor_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted')),
    requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS local_mail (
    id TEXT PRIMARY KEY, recipient TEXT NOT NULL, subject TEXT NOT NULL, link TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS used_cameras (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    view TEXT NOT NULL CHECK(view IN ('front','side')), name TEXT NOT NULL,
    used_at TEXT NOT NULL, PRIMARY KEY (account_id,view,name)
  );
`);
const mailColumns = new Set(db.prepare('PRAGMA table_info(local_mail)').all().map(column => column.name));
if (!mailColumns.has('code')) db.exec('ALTER TABLE local_mail ADD COLUMN code TEXT');
if (!mailColumns.has('purpose')) db.exec('ALTER TABLE local_mail ADD COLUMN purpose TEXT');

export const specialties = [
  'Фізична та реабілітаційна медицина',
  'Фізична терапія',
  'Ортопедія і травматологія',
  'Неврологія',
  'Сімейна медицина',
  'Інша спеціальність',
];

export function publicDoctor(row) {
  const link = row.role === 'patient' ? db.prepare(`SELECT doctor_links.status, accounts.full_name, accounts.email
    FROM doctor_links JOIN accounts ON accounts.id = doctor_links.doctor_id WHERE patient_id = ?`).get(row.id) : null;
  return {
    id: row.id, fullName: row.full_name, email: row.email,
    specialty: row.specialty, workplace: row.workplace, description: row.description, createdAt: row.created_at, role: row.role,
    emailVerified: !!row.email_verified_at,
    doctorLink: link ? { status: link.status, name: link.full_name, email: link.email } : null,
  };
}

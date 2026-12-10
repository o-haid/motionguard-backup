import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { sendAccountCode } from './mail.js';
import { transaction } from './service.js';

const lifetime = 15 * 60_000;
const cooldown = 60_000;
const attempts = 5;
const secret = process.env.MG_INTERNAL_TOKEN || randomBytes(32);
const codeHash = (id, purpose, code) => createHmac('sha256', secret).update(`account-code:${id}:${purpose}:${code}`).digest('hex');
const find = (id, purpose) => db.prepare('SELECT * FROM account_codes WHERE account_id = ? AND purpose = ?').get(id, purpose);

export async function issueAccountCode(account, purpose) {
  const code = transaction(db, () => {
    const now = Date.now();
    const previous = find(account.id, purpose);
    const live = previous?.expires_at > now;
    if (live && (!previous.remaining || now - previous.issued_at < cooldown)) return null;
    let code, hash;
    do {
      code = String(randomInt(1_000_000)).padStart(6, '0');
      hash = codeHash(account.id, purpose, code);
    } while (hash === previous?.code_hash);
    db.prepare(`INSERT INTO account_codes VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, purpose) DO UPDATE SET code_hash = excluded.code_hash, issued_at = excluded.issued_at,
      expires_at = excluded.expires_at, remaining = excluded.remaining`)
      .run(account.id, purpose, hash, now, now + lifetime, live ? previous.remaining : attempts);
    return code;
  });
  if (!code) return 'limited';
  try {
    await sendAccountCode(account.email, purpose, code);
    return 'sent';
  } catch (error) {
    console.error('Account code mail failed:', purpose, error.code || error.name);
    return 'failed';
  }
}

export function checkAccountCode(id, purpose, code) {
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return null;
  return transaction(db, () => {
    const entry = find(id, purpose);
    if (!entry || entry.expires_at <= Date.now() || !entry.remaining) return null;
    const candidate = codeHash(id, purpose, code);
    if (timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(entry.code_hash, 'hex'))) return candidate;
    db.prepare('UPDATE account_codes SET remaining = remaining - 1 WHERE account_id = ? AND purpose = ?').run(id, purpose);
    return null;
  });
}

// Call within the transaction that applies the account change.
export function consumeAccountCode(account, purpose, proof) {
  const removed = db.prepare(`DELETE FROM account_codes
    WHERE account_id = ? AND purpose = ? AND code_hash = ? AND expires_at > ? AND remaining > 0`)
    .run(account.id, purpose, proof, Date.now()).changes;
  if (removed) db.prepare('DELETE FROM local_mail WHERE recipient = ? AND purpose = ?').run(account.email, purpose);
  return !!removed;
}

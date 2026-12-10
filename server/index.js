import { proxyApi, proxyCameraSocket } from './gateway.js';
import { relationshipRoutes, requestRelationship } from './relationships.js';
import { serviceUrl, transaction } from './service.js';
import express from 'express';
import bcrypt from 'bcryptjs';
import { localMailbox, mailReady } from './mail.js';
import { checkAccountCode, consumeAccountCode, issueAccountCode } from './account-codes.js';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { db, publicDoctor, specialties } from './db.js';
import { azureSpeechEnabled, ukrainianSpeech } from './ukrainian-speech.js';

const app = express();
if (process.env.MG_PROXY === 'true') app.set('trust proxy', 1);
const deriveKey = promisify(scrypt);
const port = Number(process.env.PORT || 3001);
const lifetime = 7 * 24 * 60 * 60 * 1000;
const cookieName = 'cura_session';
const secureCookies = process.env.COOKIE_SECURE === 'true';
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };
const digest = (value) => createHash('sha256').update(value).digest('hex');
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const dummyHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);

app.disable('x-powered-by');
app.use(helmet({
  strictTransportSecurity: secureCookies ? undefined : false,
  contentSecurityPolicy: { directives: {
    'upgrade-insecure-requests': secureCookies ? [] : null,
    'media-src': ["'self'", 'blob:'],
  } },
}));
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    // A custom header and JSON content type prevent cross-origin form submission.
    // CORS is deliberately not enabled; the browser UI and API share an origin.
    if (req.get('X-MotionGuard-Client') !== 'web' || req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.status(403).json({ message: 'Запит не дозволено. Оновіть сторінку та спробуйте ще раз.' });
    }
  }
  next();
});
app.use('/api/library', ...proxyApi('exercises', '/api/library', requireDoctor));
app.use('/api/training', ...proxyApi('sessions', '/api/training', requireDoctor));
app.use('/api/cameras', ...proxyApi('cameras', '/api/cameras', requireDoctor));
app.use(express.json({ limit: '16kb' }));
relationshipRoutes(app, requireDoctor);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { message: 'Забагато спроб. Спробуйте знову через 15 хвилин.' },
});
app.use(['/api/auth/login', '/api/auth/register'], authLimiter);
app.use(['/api/auth/resend-verification', '/api/auth/request-password-reset', '/api/profile/password/code'],
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { message: 'Забагато запитів на код. Спробуйте через 15 хвилин.' } }));
app.use(['/api/auth/verify-email', '/api/auth/reset-password'], authLimiter);

function getSession(req) {
  const cookie = (req.headers.cookie || '').split(';').map((item) => item.trim()).find((item) => item.startsWith(`${cookieName}=`));
  const token = cookie?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return db.prepare(`SELECT accounts.* FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND accounts.email_verified_at IS NOT NULL`).get(digest(token), Date.now());
}
function requireDoctor(req, res, next) {
  const doctor = getSession(req);
  if (!doctor) return res.status(401).json({ message: 'Увійдіть до кабінету, щоб продовжити.' });
  req.doctor = doctor;
  next();
}
function storeSession(doctorId) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)').run(digest(token), doctorId, Date.now() + lifetime);
  return token;
}
function setSessionCookie(res, token) {
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: lifetime });
}
function text(value) { return typeof value === 'string' ? value.trim() : ''; }
const emailAddress = value => text(value).toLowerCase();
function validEmail(email) {
  if (email.length > 254 || /\s/.test(email)) return false;
  const [local, domain, extra] = email.split('@');
  if (!local || !domain || extra !== undefined) return false;
  const dot = domain.lastIndexOf('.', domain.length - 2);
  return dot > 0 && domain.length > 2;
}
const validPassword = value => typeof value === 'string' && value.length >= 8 &&
  Buffer.byteLength(value) <= 72 && /\p{L}/u.test(value) && /\d/.test(value);
const accountByEmail = email => db.prepare('SELECT * FROM accounts WHERE email = ?').get(email);
const speechLimiter=rateLimit({windowMs:60_000,limit:90,keyGenerator:req=>req.doctor.id,
  standardHeaders:'draft-8',legacyHeaders:false,message:{message:'Забагато запитів на озвучення. Спробуйте за хвилину.'}});
app.post('/api/speech/uk',requireDoctor,speechLimiter,async(req,res)=>{
  const phrase=text(req.body?.text);
  if (!phrase||phrase.length>2000) return res.status(400).json({message:'Додайте текст для озвучення завдовжки до 2000 символів.'});
  const useAzure=azureSpeechEnabled();
  if (!useAzure&&req.body?.hasLocalVoice===true) return res.status(204).end();
  const run=new AbortController();
  res.once('close',()=>run.abort());
  try {return res.type('audio/wav').send(await ukrainianSpeech(phrase,run.signal));}
  catch(error) {
    if (run.signal.aborted) return;
    if (useAzure) console.error('Azure Speech:',error.message);
    return res.status(503).json({message:'Серверне озвучення тимчасово недоступне.'});
  }
});
const invalidCode = 'Код неправильний, прострочений або вже використаний. Після п’яти невдалих спроб дочекайтеся завершення строку дії коду.';
const mailUnavailable = 'Надсилання листів зараз недоступне. Спробуйте пізніше.';
function queueAccountCode(account, purpose) {
  issueAccountCode(account, purpose).catch(error => console.error('Account code request failed:', error.code || error.name));
}
function profileErrors(body) {
  const fields = {};
  if (text(body.fullName).length < 2 || text(body.fullName).length > 100) fields.fullName = 'Вкажіть ім’я та прізвище: від 2 до 100 символів.';
  if (body.role !== 'patient' && !specialties.includes(body.specialty)) fields.specialty = 'Оберіть спеціальність зі списку.';
  if (body.workplace !== undefined && (typeof body.workplace !== 'string' || body.workplace.length > 160)) fields.workplace = 'До 160 символів.';
  return fields;
}

app.get('/api/health', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ status: 'ok', database: 'sqlite' });
});
app.get('/api/ready', async (_req,res) => {
  const services=['exercises','sessions','cameras','analysis'];
  const results=await Promise.allSettled(services.map(async service =>
    (await fetch(serviceUrl(service)+'/health',{signal:AbortSignal.timeout(2500)})).ok));
  const readiness=Object.fromEntries(services.map((service,i)=>[service,results[i].status==='fulfilled'&&results[i].value]));
  const ready=Object.values(readiness).every(Boolean);
  res.status(ready?200:503).json({status:ready?'ready':'unavailable',services:readiness});
});
app.get('/api/specialties', (_req, res) => res.json({ specialties }));
app.get('/api/config', (_req, res) => res.json({ localMailbox }));
app.get('/api/dev/mailbox', (_req, res) => {
  if (!localMailbox) return res.status(404).json({ message: 'Сторінку не знайдено.' });
  res.json({ messages: db.prepare('SELECT id, recipient, subject, link, code, purpose, created_at AS createdAt FROM local_mail ORDER BY rowid DESC LIMIT 30').all() });
});
app.post('/api/auth/resend-verification', async (req, res) => {
  const email = emailAddress(req.body?.email);
  if (!validEmail(email)) return res.status(400).json({ message: 'Вкажіть коректну електронну адресу.' });
  if (!mailReady) return res.status(503).json({ message: mailUnavailable });
  const account = accountByEmail(email);
  if (account && !account.email_verified_at) queueAccountCode(account, 'verify');
  res.json({ message: 'Якщо адреса очікує підтвердження, перевірте пошту. Повторно запитати код можна за хвилину.', localMailbox });
});
app.post('/api/auth/verify-email', (req, res) => {
  if (req.body?.code !== undefined) {
    const email = emailAddress(req.body.email);
    const account = validEmail(email) && accountByEmail(email);
    const proof = account && !account.email_verified_at && checkAccountCode(account.id, 'verify', req.body.code);
    if (!proof) return res.status(400).json({ message: invalidCode });
    const session = transaction(db, () => {
      if (!consumeAccountCode(account, 'verify', proof)) return null;
      db.prepare('UPDATE accounts SET email_verified_at = ? WHERE id = ?').run(new Date().toISOString(), account.id);
      db.prepare('DELETE FROM email_tokens WHERE account_id = ?').run(account.id);
      return storeSession(account.id);
    });
    if (!session) return res.status(400).json({ message: invalidCode });
    setSessionCookie(res, session);
    return res.json({ doctor: publicDoctor(accountByEmail(email)) });
  }
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ message: 'Некоректне посилання підтвердження.' });
  const entry = db.prepare('SELECT account_id FROM email_tokens WHERE token_hash = ? AND expires_at > ?').get(digest(token), Date.now());
  if (!entry) return res.status(400).json({ message: 'Посилання вже використане або минуло 15 хвилин. Запросіть новий лист.' });
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE accounts SET email_verified_at = ? WHERE id = ?').run(new Date().toISOString(), entry.account_id);
    db.prepare('DELETE FROM email_tokens WHERE account_id = ?').run(entry.account_id);
    db.prepare("DELETE FROM account_codes WHERE account_id = ? AND purpose = 'verify'").run(entry.account_id);
    db.prepare('DELETE FROM local_mail WHERE recipient = (SELECT email FROM accounts WHERE id = ?)').run(entry.account_id);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const account = db.prepare('SELECT role FROM accounts WHERE id = ?').get(entry.account_id);
  res.json({ message: 'Електронну адресу підтверджено. Можна увійти до кабінету.', role: account.role });
});
app.post('/api/auth/register', async (req, res) => {
  const body = req.body || {};
  const email = emailAddress(body.email);
  const fields = profileErrors(body);
  if (!validEmail(email)) fields.email = 'Вкажіть коректну електронну адресу.';
  if (!validPassword(body.password)) fields.password = 'Від 8 символів, щонайменше одна літера й одна цифра. До 72 байтів.';
  if (body.password !== body.passwordConfirm) fields.passwordConfirm = 'Паролі не збігаються.';
  if (!['doctor','patient'].includes(body.role)) fields.role = 'Оберіть роль.';
  if (body.acceptedTerms !== true) fields.acceptedTerms = 'Потрібна згода на обробку даних профілю.';
  if (Object.keys(fields).length) return res.status(400).json({ message: 'Перевірте заповнення форми.', fields });
  if (db.prepare('SELECT id FROM accounts WHERE email = ?').get(email)) return res.status(409).json({ message: 'Ця адреса вже зареєстрована. Увійдіть до свого кабінету.', fields: { email: 'Адреса вже використовується.' } });
  if (!mailReady) return res.status(503).json({ message: 'Надсилання листів ще не налаштовано.' });
  const doctorEmail = text(body.doctorEmail).toLowerCase();
  const linkedDoctor = body.role === 'patient' && doctorEmail ? db.prepare("SELECT id FROM accounts WHERE email = ? AND role = 'doctor' AND email_verified_at IS NOT NULL AND accepting_patients = 1").get(doctorEmail) : null;
  if (body.role === 'patient' && doctorEmail && !linkedDoctor) return res.status(400).json({ message: 'Лікаря не знайдено або він не приймає нових пацієнтів.', fields: { doctorEmail: 'Вкажіть адресу зареєстрованого лікаря або залиште поле порожнім.' } });
  const passwordHash = await bcrypt.hash(body.password, 12);
  const id = randomUUID();
  try {
    transaction(db, () => {
      db.prepare('INSERT INTO accounts (id, full_name, email, password_hash, specialty, workplace, role, consent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, text(body.fullName), email, passwordHash, body.role === 'doctor' ? body.specialty : '', body.role === 'doctor' ? text(body.workplace) : '', body.role, new Date().toISOString());
      if (linkedDoctor) requestRelationship(id,linkedDoctor.id);
    });
  } catch (error) {
    if (error.message.includes('UNIQUE')) return res.status(409).json({ message: 'Ця адреса вже зареєстрована.' });
    throw error;
  }
  if (await issueAccountCode({ id, email }, 'verify') === 'failed') {
    return res.status(503).json({ message: 'Профіль створено, але лист не вдалося надіслати. Спробуйте надіслати його ще раз.', code: 'VERIFICATION_PENDING' });
  }
  res.status(201).json({ requiresVerification: true, email, localMailbox });
});
app.post('/api/auth/login', async (req, res) => {
  const email = emailAddress(req.body?.email);
  const password = req.body?.password;
  if (typeof password !== 'string' || password.length > 128 || email.length > 254) return res.status(400).json({ message: 'Перевірте електронну адресу та пароль.' });
  const doctor = accountByEmail(email);
  const matches = await matchesPassword(password,doctor?.password_hash || dummyHash);
  if (!doctor || !matches || accountByEmail(email)?.password_hash !== doctor.password_hash)
    return res.status(401).json({ message: 'Неправильна електронна адреса або пароль.' });
  if (!doctor.email_verified_at) return res.status(403).json({ message: 'Спочатку підтвердьте електронну адресу.', code: 'EMAIL_UNVERIFIED' });
  setSessionCookie(res, storeSession(doctor.id));
  res.json({ doctor: publicDoctor(doctor) });
});
app.get('/api/auth/me', requireDoctor, (req, res) => res.json({ doctor: publicDoctor(req.doctor) }));
app.post('/api/auth/logout', (req, res) => {
  const cookie = (req.headers.cookie || '').split(';').map((item) => item.trim()).find((item) => item.startsWith(`${cookieName}=`));
  if (cookie) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(cookie.slice(cookieName.length + 1)));
  res.clearCookie(cookieName, cookieOptions).json({ message: 'Ви вийшли з кабінету.' });
});
app.patch('/api/profile', requireDoctor, (req, res) => {
  const fields = profileErrors({ ...req.body, role: req.doctor.role });
  if (req.body?.description !== undefined && (typeof req.body.description !== 'string' || req.body.description.length > 1500))
    fields.description = 'До 1500 символів.';
  if (Object.keys(fields).length) return res.status(400).json({ message: 'Перевірте заповнення форми.', fields });
  db.prepare('UPDATE accounts SET full_name = ?, specialty = ?, workplace = ?, description = COALESCE(?, description) WHERE id = ?')
    .run(text(req.body.fullName), req.doctor.role === 'doctor' ? req.body.specialty : '', req.doctor.role === 'doctor' ? text(req.body.workplace) : '',
      req.body.description === undefined ? null : text(req.body.description), req.doctor.id);
  res.json({ doctor: publicDoctor(db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.doctor.id)) });
});
app.get('/api/profile/cameras', requireDoctor, (req,res) => {
  const items=db.prepare('SELECT view,name,used_at AS usedAt FROM used_cameras WHERE account_id=? ORDER BY used_at DESC LIMIT 30').all(req.doctor.id);
  res.json({items});
});
app.post('/api/profile/cameras', requireDoctor, (req,res) => {
  const {view}=req.body||{};
  const name=text(req.body?.name);
  if (!['front','side'].includes(view)||!name||name.length>160) return res.status(400).json({message:'Вкажіть ракурс і назву камери.'});
  db.prepare(`INSERT INTO used_cameras VALUES (?,?,?,?) ON CONFLICT(account_id,view,name) DO UPDATE SET used_at=excluded.used_at`)
    .run(req.doctor.id,view,name,new Date().toISOString());
  res.sendStatus(204);
});
async function matchesPassword(password, hash) {
  if (hash.startsWith('scrypt:')) {
    const [,salt,expected] = hash.split(':');
    const key = await deriveKey(password,salt,64,scryptOptions);
    return timingSafeEqual(Buffer.from(expected,'hex'),key);
  }
  return Buffer.byteLength(password) <= 72 && bcrypt.compare(password,hash);
}
async function updatePassword(account, password, purpose, proof, keepSession = false) {
  const hash = await bcrypt.hash(password, 12);
  return transaction(db, () => {
    const current = accountByEmail(account.email);
    if (current?.password_hash !== account.password_hash) return null;
    if (proof && !consumeAccountCode(account, purpose, proof)) return null;
    db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hash, account.id);
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM account_codes WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM local_mail WHERE recipient = ?').run(account.email);
    return keepSession ? storeSession(account.id) : true;
  });
}

const passwordError = 'Перевірте повторення пароля. Новий пароль має містити щонайменше 8 символів, літеру й цифру.';
db.exec(`CREATE TABLE IF NOT EXISTS password_grants(token TEXT PRIMARY KEY, account TEXT NOT NULL, purpose TEXT NOT NULL, proof TEXT NOT NULL, expires INTEGER NOT NULL)`);
function passwordGrant(account,purpose,code) {
  const proof=account&&checkAccountCode(account.id,purpose,code);
  if (!proof) return null;
  const token=randomBytes(32).toString('hex');
  db.prepare('DELETE FROM password_grants WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO password_grants VALUES (?,?,?,?,?)').run(digest(token),account.id,purpose,proof,Date.now()+300000);
  return token;
}
function grantProof(account,purpose,token) {
  if (!account||typeof token!=='string') return null;
  return db.prepare('SELECT proof FROM password_grants WHERE token=? AND account=? AND purpose=? AND expires>?')
    .get(digest(token),account.id,purpose,Date.now())?.proof;
}
const passwordVerifyLimiter=rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false});
app.post('/api/auth/verify-password-reset',passwordVerifyLimiter,(req,res)=>{
  const account=accountByEmail(emailAddress(req.body?.email));
  const grant=passwordGrant(account?.email_verified_at?account:null,'reset',req.body?.code);
  if (!grant) return res.status(400).json({message:invalidCode});
  res.json({grant});
});
app.post('/api/profile/password/verify',passwordVerifyLimiter,requireDoctor,(req,res)=>{
  const grant=passwordGrant(req.doctor,'change',req.body?.code);
  if (!grant) return res.status(400).json({message:invalidCode});
  res.json({grant});
});
app.post('/api/auth/request-password-reset', async (req, res) => {
  const email = emailAddress(req.body?.email);
  if (!validEmail(email)) return res.status(400).json({ message: 'Вкажіть коректну електронну адресу.' });
  if (!mailReady) return res.status(503).json({ message: mailUnavailable });
  const account = accountByEmail(email);
  if (account?.email_verified_at) queueAccountCode(account, 'reset');
  res.json({ message: 'Якщо адреса належить підтвердженому профілю, перевірте пошту. Повторно запитати код можна за хвилину.', localMailbox });
});
app.post('/api/auth/reset-password', async (req, res) => {
  const { email: address, code, password, passwordConfirm } = req.body || {};
  if (!validPassword(password) || password !== passwordConfirm) return res.status(400).json({ message: passwordError });
  const email = emailAddress(address);
  const account = validEmail(email) && accountByEmail(email);
  const proof = req.body?.grant?grantProof(account,'reset',req.body.grant):account?.email_verified_at && checkAccountCode(account.id, 'reset', code);
  if (!proof || !await updatePassword(account, password, 'reset', proof)) return res.status(400).json({ message: invalidCode });
  res.clearCookie(cookieName, cookieOptions).json({ ok: true });
});
app.post('/api/profile/password/code', requireDoctor, async (req, res) => {
  if (!mailReady) return res.status(503).json({ message: mailUnavailable });
  const result = await issueAccountCode(req.doctor, 'change');
  if (result === 'failed') return res.status(503).json({ message: mailUnavailable });
  if (result === 'limited') return res.status(429).json({ message: 'Новий код можна запросити за хвилину. Якщо спроби вичерпано, дочекайтеся завершення строку дії коду.' });
  res.json({ message: 'Код надіслано на адресу вашого профілю. Він дійсний 15 хвилин.', localMailbox });
});
app.post('/api/profile/password', authLimiter, requireDoctor, async (req, res) => {
  const { currentPassword, code, password, passwordConfirm } = req.body || {};
  if (!validPassword(password) || password !== passwordConfirm) return res.status(400).json({ message: passwordError });
  let proof;
  if (code !== undefined||req.body?.grant) {
    proof = req.body?.grant?grantProof(req.doctor,'change',req.body.grant):checkAccountCode(req.doctor.id, 'change', code);
    if (!proof) return res.status(400).json({ message: invalidCode });
  } else if (typeof currentPassword !== 'string' || currentPassword.length > 128 ||
      !await matchesPassword(currentPassword, req.doctor.password_hash)) {
    return res.status(400).json({ message: 'Поточний пароль неправильний.' });
  }
  const session = await updatePassword(req.doctor, password, 'change', proof, true);
  if (!session) return res.status(409).json({ message: proof ? invalidCode : 'Пароль уже змінено. Увійдіть повторно.' });
  setSessionCookie(res, session);
  res.json({ ok: true });
});
app.use('/api', (_req, res) => res.status(404).json({ message: 'Сторінку не знайдено.' }));

const dist = resolve('dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve(dist, 'index.html')));
}
app.use((error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Некоректний формат запиту.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Запит завеликий.' });
  if (error.status && error.status < 500) return res.status(error.status).json({message:error.message});
  console.error('Request failed:', error.code || error.name);
  res.status(500).json({ message: 'Не вдалося виконати запит. Спробуйте ще раз.' });
});

const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`MotionGuard API: http://${process.env.HOST || '127.0.0.1'}:${port}`);
});
proxyCameraSocket(server);
function shutdown() { server.close(() => { db.close(); process.exit(0); }); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

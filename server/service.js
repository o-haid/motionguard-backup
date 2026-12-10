import { timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

const ports = { accounts: 3001, exercises: 3011, sessions: 3012, cameras: 3013, analysis: 3014 };
export const serviceUrl = (name) => process.env[`${name.toUpperCase()}_URL`] ||
  `${name === 'analysis' ? 'https' : 'http'}://127.0.0.1:${ports[name]}`;
export const serviceToken = process.env.MG_INTERNAL_TOKEN;
export const internalHeaders = () => ({ 'X-MG-Internal': serviceToken || '' });
export function internalOnly(req, res, next) {
  const supplied = Buffer.from(req.get('X-MG-Internal') || '');
  const expected = Buffer.from(serviceToken || '');
  if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({message: 'Недоступно.'});
  }
  next();
}
export function openDb(name, schema) {
  const filename = resolve(process.env.MG_DATA_DIR || 'data', `${name}.sqlite`);
  mkdirSync(dirname(filename), {recursive: true});
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(schema);
  return db;
}
export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; }
  catch (err) { db.exec('ROLLBACK'); throw err; }
}
export function fail(status, message) { throw Object.assign(new Error(message), {status}); }
export function requiredText(value, limit = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) fail(400, `Поле обов’язкове, максимум ${limit} символів.`);
  return value.trim();
}
export function number(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(400, `Вкажіть число від ${min} до ${max}.`);
  return value;
}
export function integer(value, min, max) {
  number(value, min, max);
  if (!Number.isInteger(value)) fail(400, 'Потрібне ціле число.');
  return value;
}
export function actor(req, role) {
  const id = req.get('X-MG-User');
  const actualRole = req.get('X-MG-Role');
  if (!id || !['doctor','patient'].includes(actualRole) || (role && role !== actualRole)) fail(403, 'Недостатньо прав.');
  return { id, role: actualRole };
}
export async function call(name, path, {method = 'GET', body, timeout = 15000, signal} = {}) {
  let result;
  try {
    const origin = new URL(serviceUrl(name));
    const target = new URL(path, origin);
    if (!path.startsWith('/') || target.origin !== origin.origin || target.pathname !== path.split(/[?#]/, 1)[0]) {
      throw new Error('Invalid internal request path');
    }
    result = await fetch(target, {
      method, headers: {...internalHeaders(), 'Content-Type':'application/json'},
      redirect:'error',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    });
  } catch { fail(503, 'Внутрішній сервіс тимчасово недоступний.'); }
  const data = await result.json();
  if (!result.ok) fail(result.status, data.message || 'Запит до сервісу не виконано.');
  return data;
}
export async function requireLink(doctor, patient) {
  const {active,name} = await call('accounts', '/internal/relationship', {method:'POST', body:{doctor, patient}});
  if (!active) fail(403, 'Потрібна активна співпраця з пацієнтом.');
  return name;
}
export function serviceApp(name) {
  if (!serviceToken) throw new Error('MG_INTERNAL_TOKEN is required');
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_req,res) => res.json({status:'ok', service:name}));
  app.use(internalOnly);
  app.use(express.json({limit:'4mb'}));
  return app;
}
export function listen(app, name) {
  app.use((_req,_res) => fail(404, 'Сторінку не знайдено.'));
  app.use((error,_req,res,_next) => {
    const status = error.status || 500;
    if (status >= 500) console.error(name, error.code || error.name);
    if (res.headersSent) return res.destroy();
    res.status(status).json({message: status === 500 ? 'Помилка внутрішнього сервісу.' : error.message});
  });
  return app.listen(Number(process.env.PORT || ports[name]), process.env.HOST || '127.0.0.1');
}

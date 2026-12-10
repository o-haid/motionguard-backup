import { db } from './db.js';
import { fail, internalOnly, transaction } from './service.js';
import { rateLimit } from 'express-rate-limit';
import { accommodationPoints, jointAccommodation, limbKeys } from './limb-accommodations.js';

db.exec(`CREATE TABLE IF NOT EXISTS relationship_history (
  id INTEGER PRIMARY KEY, patient_id TEXT NOT NULL, doctor_id TEXT NOT NULL,
  action TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patient_notes (
  doctor_id TEXT NOT NULL, patient_id TEXT NOT NULL, notes TEXT NOT NULL,
  PRIMARY KEY (doctor_id, patient_id)
);`);
if (!db.prepare('PRAGMA table_info(patient_notes)').all().some(column=>column.name==='accommodations'))
  db.exec("ALTER TABLE patient_notes ADD COLUMN accommodations TEXT NOT NULL DEFAULT '{}'");
const record = (patient,doctor,action) => db.prepare('INSERT INTO relationship_history(patient_id,doctor_id,action,created_at) VALUES (?,?,?,?)')
  .run(patient,doctor,action,new Date().toISOString());

export function requestRelationship(patient, doctor) {
  const existing = db.prepare('SELECT status FROM doctor_links WHERE patient_id=?').get(patient);
  if (existing) fail(409, 'Спочатку завершіть попередню співпрацю або скасуйте запит.');
  db.prepare('INSERT INTO doctor_links(patient_id,doctor_id) VALUES (?,?)').run(patient,doctor);
  record(patient,doctor,'requested');
}
function active(doctor,patient) {
  return !!db.prepare("SELECT 1 FROM doctor_links WHERE patient_id=? AND doctor_id=? AND status='accepted'").get(patient,doctor);
}
function role(req, value) { if (req.doctor.role !== value) fail(403,'Дія недоступна для цієї ролі.'); }

export function relationshipRoutes(app, auth) {
  app.post('/internal/relationship', internalOnly, (req,res) => {
    if (typeof req.body.doctor !== 'string' || typeof req.body.patient !== 'string') return res.json({active:false});
    const person=db.prepare(`SELECT p.full_name AS name,n.accommodations FROM doctor_links l JOIN accounts p ON p.id=l.patient_id
      LEFT JOIN patient_notes n ON n.doctor_id=l.doctor_id AND n.patient_id=l.patient_id
      WHERE l.patient_id=? AND l.doctor_id=? AND l.status='accepted'`).get(req.body.patient,req.body.doctor);
    res.json({active:!!person,name:person?.name,accommodations:JSON.parse(person?.accommodations??'{}')});
  });
  app.post('/internal/relationship/patients', internalOnly, (req,res) => {
    if (typeof req.body?.doctor !== 'string') return res.json({people:[]});
    const people=db.prepare(`SELECT p.id,p.full_name AS name FROM doctor_links l
      JOIN accounts p ON p.id=l.patient_id WHERE l.doctor_id=? AND l.status='accepted'`).all(req.body.doctor);
    res.json({people});
  });
  app.get('/api/cooperation', auth, (req,res) => {
    const id = req.doctor.id;
    if (req.doctor.role === 'patient') {
      const link = db.prepare(`SELECT d.id,d.full_name AS name,d.email,l.status,l.requested_at AS date
        FROM doctor_links l JOIN accounts d ON d.id=l.doctor_id WHERE l.patient_id=?`).get(id);
      const history = db.prepare(`SELECT h.id,d.full_name AS name,h.action,h.created_at AS date
        FROM relationship_history h JOIN accounts d ON d.id=h.doctor_id WHERE patient_id=? ORDER BY h.id DESC`).all(id);
      return res.json({link,history});
    }
    const people = db.prepare(`SELECT p.id,p.full_name AS name,p.email,l.status,l.requested_at AS date,
      CASE WHEN l.status='accepted' THEN COALESCE(n.notes,'') ELSE '' END AS notes,
      CASE WHEN l.status='accepted' THEN n.accommodations END AS accommodations
      FROM doctor_links l JOIN accounts p ON p.id=l.patient_id
      LEFT JOIN patient_notes n ON n.doctor_id=l.doctor_id AND n.patient_id=l.patient_id
      WHERE l.doctor_id=? AND p.email_verified_at IS NOT NULL ORDER BY l.requested_at DESC`).all(id);
    res.json({people:people.map(person=>({...person,accommodations:JSON.parse(person.accommodations??'{}')})), accepting:!!req.doctor.accepting_patients});
  });
  app.post('/api/cooperation/request', auth, rateLimit({windowMs:900000,limit:10,message:{message:'Забагато запитів. Спробуйте пізніше.'}}), (req,res) => {
    role(req,'patient');
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const doctor = db.prepare("SELECT id FROM accounts WHERE email=? AND role='doctor' AND email_verified_at IS NOT NULL AND accepting_patients=1").get(email);
    if (!doctor) fail(404, 'Лікаря не знайдено або він зараз не приймає пацієнтів.');
    transaction(db, () => requestRelationship(req.doctor.id,doctor.id));
    res.status(201).json({status:'pending'});
  });
  app.patch('/api/cooperation/settings', auth, (req,res) => {
    role(req,'doctor');
    if (typeof req.body?.accepting !== 'boolean') fail(400,'Оберіть стан прийому.');
    db.prepare('UPDATE accounts SET accepting_patients=? WHERE id=?').run(Number(req.body.accepting),req.doctor.id);
    res.json({ok:true});
  });
  app.post('/api/cooperation/decision', auth, (req,res) => {
    role(req,'doctor');
    const { patient, action } = req.body || {};
    if (typeof patient !== 'string' || !['accepted','rejected','ended'].includes(action)) fail(400,'Оберіть дію.');
    transaction(db, () => {
      const current = db.prepare(`SELECT l.status FROM doctor_links l JOIN accounts p ON p.id=l.patient_id
        WHERE patient_id=? AND doctor_id=? AND p.email_verified_at IS NOT NULL`).get(patient,req.doctor.id);
      if (!current || current.status !== (action === 'ended' ? 'accepted' : 'pending')) fail(404,'Запит або співпрацю не знайдено.');
      if (action === 'accepted') db.prepare("UPDATE doctor_links SET status='accepted' WHERE patient_id=?").run(patient);
      else db.prepare('DELETE FROM doctor_links WHERE patient_id=?').run(patient);
      record(patient,req.doctor.id,action);
    });
    res.json({ok:true});
  });
  app.delete('/api/cooperation/link', auth, (req,res) => {
    role(req,'patient');
    transaction(db, () => {
      const link = db.prepare('SELECT doctor_id,status FROM doctor_links WHERE patient_id=?').get(req.doctor.id);
      if (!link) return;
      db.prepare('DELETE FROM doctor_links WHERE patient_id=?').run(req.doctor.id);
      record(req.doctor.id,link.doctor_id,link.status === 'pending' ? 'withdrawn' : 'ended');
    });
    res.json({ok:true});
  });
  app.patch('/api/cooperation/patients/:id', auth, (req,res) => {
    role(req,'doctor');
    const {notes,accommodations} = req.body || {};
    if (!active(req.doctor.id,req.params.id)) fail(403,'Потрібна активна співпраця.');
    if (typeof notes !== 'string' || notes.length > 4000) fail(400,'До 4000 символів.');
    if (accommodations!==undefined&&(!accommodations||typeof accommodations!=='object'||Array.isArray(accommodations)||
      Object.entries(accommodations).some(([key,value])=>!limbKeys.includes(key)||!['absent','optional'].includes(value))))
      fail(400,'Перевірте налаштування кінцівок.');
    db.prepare(`INSERT INTO patient_notes(doctor_id,patient_id,notes,accommodations) VALUES (?,?,?,COALESCE(?,'{}'))
      ON CONFLICT(doctor_id,patient_id) DO UPDATE SET notes=excluded.notes,accommodations=COALESCE(?,patient_notes.accommodations)`)
      .run(req.doctor.id,req.params.id,notes.trim(),accommodations===undefined?null:JSON.stringify(accommodations),
        accommodations===undefined?null:JSON.stringify(accommodations));
    res.json({ok:true});
  });
  app.patch('/api/cooperation/patients/:id/point', auth, (req,res)=>{
    role(req,'doctor');
    const doctor=req.doctor.id,patient=req.params.id;
    const {point,mode}=req.body??{};
    if (!accommodationPoints.includes(point)||![null,'absent','optional'].includes(mode)) fail(400,'Перевірте точку й режим.');
    const accommodations=transaction(db,()=>{
      if (!active(doctor,patient)) fail(403,'Потрібна активна співпраця.');
      const row=db.prepare('SELECT accommodations FROM patient_notes WHERE doctor_id=? AND patient_id=?').get(doctor,patient);
      const settings=JSON.parse(row?.accommodations??'{}');
      delete settings[point];
      if (mode) settings[point]=mode;
      else if (jointAccommodation(point,settings)) settings[point]='standard';
      db.prepare(`INSERT INTO patient_notes(doctor_id,patient_id,notes,accommodations) VALUES (?,?,'',?)
        ON CONFLICT(doctor_id,patient_id) DO UPDATE SET accommodations=excluded.accommodations`)
        .run(doctor,patient,JSON.stringify(settings));
      return settings;
    });
    res.json({accommodations});
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { prunePatientLibrary, withoutExercises } from '../server/library-removal.js';

const plan={id:'complex-a',exercises:[{id:'a'},{id:'b'},{id:'a',entryId:'duplicate-a'}],
  steps:[{exercise:'a'},{restSeconds:10},{exercise:'b'},{exercise:'a',entryId:'duplicate-a'}],
  configurations:{a:{repetitions:3},b:{repetitions:5},'duplicate-a':{repetitions:2}},
  assignmentConfigurations:{a:{tempo:'slow'},b:{tempo:'normal'}}};
function database() {
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE assignments(id TEXT PRIMARY KEY,doctor TEXT,plan TEXT);
    CREATE TABLE training(id TEXT PRIMARY KEY,assignment TEXT REFERENCES assignments(id),plan TEXT,state TEXT,report TEXT,status TEXT,archived INTEGER,ended TEXT,error TEXT,mode TEXT,created TEXT);
    CREATE TABLE offline_drafts(assignment TEXT PRIMARY KEY REFERENCES assignments(id),draft TEXT);
    CREATE TABLE training_feedback(session TEXT REFERENCES training(id),exercise TEXT);
    CREATE TABLE removed_report_archives(id TEXT PRIMARY KEY);`);
  return db;
}
function seed(db,id,doctor,source=plan,status='completed') {
  db.prepare('INSERT INTO assignments VALUES (?,?,?)').run(id,doctor,JSON.stringify(source));
  const results=source.exercises.map(item=>({exercise:item.id,...(item.entryId?{entryId:item.entryId}:{}),target:1,counted:1,correct:1,errors:[],stages:[]}));
  db.prepare('INSERT INTO training VALUES (?,?,?,?,?,?,?,?,?,?,?)').run('session-'+id,id,JSON.stringify(source),JSON.stringify({results,videoIds:['video-a'],viewFragments:[{exercise:0}]}),
    JSON.stringify({exercises:results,needsAttention:true}),status,1,null,null,'live','2026-12-10');
  db.prepare('INSERT INTO offline_drafts VALUES (?,?)').run(id,'old-cuts');
  for(const item of source.exercises)db.prepare('INSERT INTO training_feedback VALUES (?,?)').run('session-'+id,item.entryId??item.id);
}

test('exercise removal clears every duplicate and its configuration, retaining other exercises and rests',()=>{
  const next=withoutExercises(plan,['a']);
  assert.deepEqual(next.exercises,[{id:'b'}]);
  assert.deepEqual(next.steps,[{restSeconds:10},{exercise:'b'}]);
  assert.deepEqual(next.configurations,{b:{repetitions:5}});
  assert.deepEqual(next.assignmentConfigurations,{b:{tempo:'normal'}});
  assert.equal(plan.exercises.length,3);
});

test('patient pruning preserves unrelated results and feedback, resets drafts, stops active sessions and is idempotent',()=>{
  const db=database();
  try {
    seed(db,'done','doctor');seed(db,'active','doctor',plan,'active');seed(db,'other','stranger');
    const result=prunePatientLibrary(db,{doctor:'doctor',exercises:['a']});
    assert.deepEqual(result,{assignments:2,sessions:2});
    for(const id of ['done','active']) {
      const row=db.prepare('SELECT * FROM training WHERE id=?').get('session-'+id);
      assert.deepEqual(JSON.parse(row.report).exercises.map(item=>item.exercise),['b']);
      assert.deepEqual(JSON.parse(row.plan).exercises,[{id:'b'}]);
      assert.deepEqual(JSON.parse(row.state).videoIds,[]);
      assert.equal(row.archived,0);
      assert.equal(row.status,id==='active'?'interrupted':'completed');
      assert.equal(db.prepare('SELECT * FROM offline_drafts WHERE assignment=?').get(id),undefined);
      assert.deepEqual(db.prepare('SELECT exercise FROM training_feedback WHERE session=?').all(row.id).map(r=>r.exercise),['b']);
    }
    assert.equal(JSON.parse(db.prepare("SELECT plan FROM assignments WHERE id='other'").get().plan).exercises.length,3);
    assert.deepEqual(prunePatientLibrary(db,{doctor:'doctor',exercises:['a']}),{assignments:0,sessions:0});
  } finally {db.close();}
});

test('complex removal deletes its assignments, sessions, feedback and drafts for this doctor only',()=>{
  const db=database();
  try {
    seed(db,'deleted','doctor');seed(db,'retained','doctor',{...plan,id:'other-complex'});seed(db,'other','stranger');
    assert.deepEqual(prunePatientLibrary(db,{doctor:'doctor',complexes:['complex-a']}),{assignments:1,sessions:1});
    assert.equal(db.prepare("SELECT id FROM assignments WHERE id='deleted'").get(),undefined);
    assert.equal(db.prepare("SELECT id FROM training WHERE id='session-deleted'").get(),undefined);
    assert.ok(db.prepare("SELECT id FROM removed_report_archives WHERE id='session-deleted'").get());
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assignments').get().n,2);
  } finally {db.close();}
});

test('removing the last exercise removes the empty assignment and queues report archive removal',()=>{
  const db=database();
  try {
    seed(db,'single','doctor',{...plan,exercises:[{id:'a'}]});
    assert.deepEqual(prunePatientLibrary(db,{doctor:'doctor',exercises:['a']}),{assignments:1,sessions:1});
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assignments').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM removed_report_archives').get().n,1);
  } finally {db.close();}
});

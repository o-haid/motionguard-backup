import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { aaosComplexes, librarySchema, seedAAOSLibrary, referenceReady } from '../server/library-catalog.js';

test('AAOS catalog imports exactly three ordered complexes and twelve exercises without fabricated references',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(librarySchema);
    assert.equal(seedAAOSLibrary(db,'doctor-a'),true);
    assert.equal(seedAAOSLibrary(db,'doctor-a'),false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n,12);
    const groups=db.prepare('SELECT definition FROM complex_versions ORDER BY rowid').all().map(row=>JSON.parse(row.definition));
    assert.deepEqual(groups.map(x=>x.name),aaosComplexes.map(x=>x.name));
    assert.ok(groups.every(x=>x.exercises.length===4));
    const exercises=db.prepare('SELECT definition FROM exercise_versions').all().map(row=>JSON.parse(row.definition));
    assert.ok(exercises.every(x=>x.status==='needs-reference'&&!referenceReady(x)&&x.phases.length===0&&x.videoIds.length===0));
    assert.ok(exercises.every(x=>x.source.url.startsWith('https://www.orthoinfo.org/')&&x.instruction&&x.dosageText&&x.englishName));
    assert.deepEqual(exercises.find(x=>x.englishName==='Bird Dog').dosage,{sets:1,repetitions:5,holdSeconds:15});
    assert.deepEqual(exercises.find(x=>x.englishName==='Elbow Flexion').dosage,{sets:3,repetitions:8,holdSeconds:2});
  } finally {db.close();}
});

test('catalog preserves user versions and separates doctors',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(librarySchema);seedAAOSLibrary(db,'doctor-a');
    const {id}=db.prepare('SELECT id FROM exercises LIMIT 1').get();
    db.prepare('INSERT INTO exercise_versions VALUES (?,?,?)').run(id,2,JSON.stringify({name:'Власна версія'}));
    assert.equal(seedAAOSLibrary(db,'doctor-a'),false);
    assert.equal(JSON.parse(db.prepare('SELECT definition FROM exercise_versions WHERE exercise=? AND version=2').get(id).definition).name,'Власна версія');
    seedAAOSLibrary(db,'doctor-b');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM exercises').get().n,24);
    const other=new Set(db.prepare('SELECT id FROM exercises WHERE doctor=?').all('doctor-b').map(x=>x.id));
    assert.ok(db.prepare('SELECT id FROM exercises WHERE doctor=?').all('doctor-a').every(x=>!other.has(x.id)));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM exercise_versions WHERE exercise=?').get(id).n,2);
  } finally {db.close();}
});

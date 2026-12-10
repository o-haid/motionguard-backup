import { randomUUID } from 'node:crypto';
import { actor, call, transaction } from './service.js';
import { discardMedia } from './media.js';
import { withoutExercises } from './library-removal.js';

export function installLibraryDeletion(app,db,{exercise,complex}) {
  db.exec(`CREATE TABLE IF NOT EXISTS library_removals (
    id TEXT PRIMARY KEY, doctor TEXT NOT NULL, payload TEXT NOT NULL, objects TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0
  )`);
  const running=new Map();
  function deliver(id) {
    if(running.has(id)) return running.get(id);
    const task=(async()=>{
      const event=db.prepare('SELECT * FROM library_removals WHERE id=?').get(id);
      if(!event||event.done) return true;
      await call('sessions','/internal/library-removal',{method:'POST',body:JSON.parse(event.payload)});
      if(process.env.OCI_BUCKET) for(const key of JSON.parse(event.objects)) await discardMedia(key);
      db.prepare('UPDATE library_removals SET done=1 WHERE id=?').run(id);
      return true;
    })().finally(()=>running.delete(id));
    running.set(id,task);
    return task;
  }
  setInterval(()=>{
    for(const event of db.prepare('SELECT id FROM library_removals WHERE done=0 LIMIT 10').all())
      void deliver(event.id).catch(()=>{});
  },5000).unref();

  for(const kind of ['exercise','complex']) app.delete(`/api/library/${kind==='exercise'?'exercises':'complexes'}/:id`,async(req,res)=>{
    const doctor=actor(req,'doctor').id,id=req.params.id;
    (kind==='exercise'?exercise:complex)(id,doctor);
    const event=randomUUID();
    const affected=transaction(db,()=>{
      const objects=[],complexes=new Set(kind==='complex'?[id]:[]),changedGroups=new Set();
      if(kind==='exercise') {
        const rows=db.prepare(`SELECT v.* FROM complex_versions v JOIN complexes c ON c.id=v.complex WHERE c.doctor=?`).all(doctor);
        for(const row of rows) {
          const definition=JSON.parse(row.definition);
          const next=withoutExercises(definition,[id]);
          if(next.exercises.length===definition.exercises.length) continue;
          changedGroups.add(row.complex);
          db.prepare('UPDATE complex_versions SET definition=? WHERE complex=? AND version=?')
            .run(JSON.stringify(next),row.complex,row.version);
          db.prepare("UPDATE library_sync SET status='pending',error=NULL,next_attempt=0 WHERE kind='complex' AND entity=? AND version=?").run(row.complex,row.version);
        }
        for(const row of db.prepare(`SELECT c.id,v.definition FROM complexes c JOIN complex_versions v ON c.id=v.complex
          WHERE c.doctor=? AND v.version=(SELECT MAX(version) FROM complex_versions WHERE complex=c.id)`).all(doctor))
          if(changedGroups.has(row.id)&&!JSON.parse(row.definition).exercises.length) complexes.add(row.id);
        for(const row of db.prepare('SELECT version FROM exercise_versions WHERE exercise=?').all(id))
          objects.push(`library/${doctor}/exercise/${id}/${row.version}.json`);
        for(const row of db.prepare('SELECT id FROM drafts WHERE exercise=? AND doctor=?').all(id,doctor))
          objects.push(`reference-analysis/${row.id}.json`);
        db.prepare('DELETE FROM drafts WHERE exercise=? AND doctor=?').run(id,doctor);
        db.prepare('DELETE FROM exercise_versions WHERE exercise=?').run(id);
        db.prepare("DELETE FROM library_sync WHERE kind='exercise' AND entity=?").run(id);
        db.prepare('DELETE FROM exercises WHERE id=? AND doctor=?').run(id,doctor);
      }
      for(const group of complexes) {
        for(const row of db.prepare('SELECT version FROM complex_versions WHERE complex=?').all(group))
          objects.push(`library/${doctor}/complex/${group}/${row.version}.json`);
        db.prepare('DELETE FROM complex_versions WHERE complex=?').run(group);
        db.prepare("DELETE FROM library_sync WHERE kind='complex' AND entity=?").run(group);
        db.prepare('DELETE FROM complexes WHERE id=? AND doctor=?').run(group,doctor);
      }
      const payload={doctor,exercises:kind==='exercise'?[id]:[],complexes:[...complexes]};
      db.prepare('INSERT INTO library_removals(id,doctor,payload,objects) VALUES (?,?,?,?)')
        .run(event,doctor,JSON.stringify(payload),JSON.stringify(objects));
      return payload;
    });
    let pending=false;
    try {await deliver(event);} catch {pending=true;}
    res.status(pending?202:200).json({ok:true,pending,removed:affected,
      message:pending?'Видалено з бібліотеки. Очищення призначень, сесій і хмарних копій буде повторено автоматично.':'Видалено з бібліотеки, призначень і сесій.'});
  });
}

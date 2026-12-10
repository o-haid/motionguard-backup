import { archiveJson, discardMedia } from './media.js';

export function librarySync(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS library_sync (
    kind TEXT NOT NULL, entity TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    error TEXT, next_attempt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind,entity,version)
  )`);
  let running=false;
  function discover() {
    for (const kind of ['exercise','complex']) db.exec(`INSERT OR IGNORE INTO library_sync(kind,entity,version)
      SELECT '${kind}',${kind},version FROM ${kind}_versions`);
  }
  async function flush() {
    if (running||!process.env.OCI_BUCKET) return;
    running=true;
    try {
      discover();
      const rows=db.prepare('SELECT * FROM library_sync WHERE status<>? AND next_attempt<=? LIMIT 20').all('synced',Date.now());
      for (const row of rows) {
        const source=db.prepare(`SELECT v.definition,e.doctor FROM ${row.kind}_versions v JOIN ${row.kind==='exercise'?'exercises':'complexes'} e ON e.id=v.${row.kind}
          WHERE v.${row.kind}=? AND v.version=?`).get(row.entity,row.version);
        if (!source) continue;
        try {
          await archiveJson(`library/${source.doctor}/${row.kind}/${row.entity}/${row.version}.json`,
            {id:row.entity,version:row.version,definition:JSON.parse(source.definition)});
          const current=db.prepare(`SELECT definition FROM ${row.kind}_versions WHERE ${row.kind}=? AND version=?`).get(row.entity,row.version);
          if(!current) {await discardMedia(`library/${source.doctor}/${row.kind}/${row.entity}/${row.version}.json`);continue;}
          if(current.definition!==source.definition) {db.prepare("UPDATE library_sync SET status='pending',next_attempt=0 WHERE kind=? AND entity=? AND version=?").run(row.kind,row.entity,row.version);continue;}
          db.prepare("UPDATE library_sync SET status='synced',error=NULL WHERE kind=? AND entity=? AND version=?").run(row.kind,row.entity,row.version);
        } catch {
          db.prepare("UPDATE library_sync SET status='error',error='Не вдалося передати копію',next_attempt=? WHERE kind=? AND entity=? AND version=?")
            .run(Date.now()+60000,row.kind,row.entity,row.version);
        }
      }
    } finally {running=false;}
  }
  const timer=setInterval(()=>void flush(),5000);timer.unref();
  return {status(doctor) {
    discover();
    return db.prepare(`SELECT s.* FROM library_sync s WHERE
      (kind='exercise' AND entity IN (SELECT id FROM exercises WHERE doctor=?)) OR
      (kind='complex' AND entity IN (SELECT id FROM complexes WHERE doctor=?))`).all(doctor,doctor);
  },retry(doctor) {
    for (const row of this.status(doctor)) if(row.status!=='synced')
      db.prepare('UPDATE library_sync SET next_attempt=0 WHERE kind=? AND entity=? AND version=?').run(row.kind,row.entity,row.version);
    void flush();
  }};
}

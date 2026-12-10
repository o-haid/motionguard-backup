import { exerciseEntry } from './complex-sequence.js';
import { reportAssessment } from './stage-training.js';
import { transaction } from './service.js';

export function withoutExercises(plan,ids) {
  const removed=new Set(ids),old=plan.exercises??[];
  const entries=new Set(old.filter(item=>removed.has(item.id)).map(exerciseEntry));
  const exercises=old.filter(item=>!removed.has(item.id));
  const settings=value=>value&&Object.fromEntries(Object.entries(value).filter(([id])=>!entries.has(id)&&!removed.has(id)));
  return {...plan,exercises,
    ...(plan.steps?{steps:plan.steps.filter(step=>!removed.has(step.exercise))}:{}),
    ...(plan.configurations?{configurations:settings(plan.configurations)}:{}),
    ...(plan.assignmentConfigurations?{assignmentConfigurations:settings(plan.assignmentConfigurations)}:{}),
  };
}

export function prunePatientLibrary(db,{doctor,exercises=[],complexes=[]}) {
  const removed=new Set(exercises),groups=new Set(complexes);
  let assignments=0,sessions=0;
  return transaction(db,()=>{
    const eraseSession=id=>{
      db.prepare('DELETE FROM training_feedback WHERE session=?').run(id);
      db.prepare('DELETE FROM training WHERE id=?').run(id);
      db.prepare('INSERT OR IGNORE INTO removed_report_archives(id) VALUES (?)').run(id);
      sessions++;
    };
    for(const item of db.prepare('SELECT * FROM assignments WHERE doctor=?').all(doctor)) {
      const original=JSON.parse(item.plan),plan=withoutExercises(original,exercises);
      const changed=plan.exercises.length!==(original.exercises??[]).length;
      const erase=groups.has(original.id)||changed&&!plan.exercises.length;
      const rows=db.prepare('SELECT * FROM training WHERE assignment=?').all(item.id);
      if(erase) {
        rows.forEach(row=>eraseSession(row.id));
        db.prepare('DELETE FROM offline_drafts WHERE assignment=?').run(item.id);
        db.prepare('DELETE FROM assignments WHERE id=?').run(item.id);
        assignments++;
        continue;
      }
      if(changed) {
        db.prepare('UPDATE assignments SET plan=? WHERE id=?').run(JSON.stringify(plan),item.id);
        // Cut indices in a patient draft refer to the previous exercise order.
        db.prepare('DELETE FROM offline_drafts WHERE assignment=?').run(item.id);
        assignments++;
      }
      for(const row of rows) {
        const snapshot=row.plan?JSON.parse(row.plan):original;
        const next=withoutExercises(snapshot,exercises);
        if(groups.has(snapshot.id)||!next.exercises.length) {eraseSession(row.id);continue;}
        if(next.exercises.length===(snapshot.exercises??[]).length) continue;
        const oldReport=row.report?JSON.parse(row.report):null;
        const oldState=JSON.parse(row.state);
        const results=(oldReport?.exercises??oldState.results??[]).filter(result=>!removed.has(result.exercise));
        const active=['active','queued'].includes(row.status);
        const status=active?'interrupted':row.status;
        const report=oldReport||active?{
          ...(oldReport??{model:'SpinePose v2 small',mode:row.mode,startedAt:row.created,finishedAt:new Date().toISOString()}),
          status,exercises:results,needsAttention:results.some(result=>result.reliability?.score<60),
          assessment:reportAssessment(results,{missingAsZero:status==='interrupted'}),
        }:null;
        // Remove stale index-based cuts, hints and video access along with the old live state.
        const state={results,index:next.exercises.length,stage:'demo',phase:0,repeats:[],videoIds:[],
          libraryRemoval:true,revision:(oldState.revision??0)+1};
        for(const entry of snapshot.exercises.filter(exercise=>removed.has(exercise.id)))
          for(const key of new Set([entry.id,exerciseEntry(entry)])) db.prepare('DELETE FROM training_feedback WHERE session=? AND exercise=?').run(row.id,key);
        db.prepare('UPDATE training SET plan=?,state=?,report=?,status=?,archived=0,ended=COALESCE(ended,?),error=? WHERE id=?')
          .run(JSON.stringify(next),JSON.stringify(state),report?JSON.stringify(report):null,status,new Date().toISOString(),
            active?'Лікар видалив вправу. Сесію завершено; доступні результати інших вправ збережено.':row.error,row.id);
        sessions++;
      }
    }
    return {assignments,sessions};
  });
}

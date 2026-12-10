import { useEffect, useState } from 'react';
import { Pause, Play, Plus, Rotate3D } from 'lucide-react';
import { jointLabel, viewKeys, viewLabels } from './MotionViews';
import { jointAngle, ReferenceSkeleton } from './ReferenceSkeleton';
import { limbGroups, hasJoints } from './reference-annotations';
import { ReferenceIntroduction } from './ReferenceIntroduction';
import { hasAccentPoints, mirrorAccents, startingPositions } from '../../server/reference-options.js';

const outline='button button-outline button-small';
const primary='button button-dark button-small';
const formatTime=value=>`${value.toFixed(2).replace('.',',')} с`;
const sameGroup=(a,b)=>a.length===b.length&&a.every((joint,index)=>joint===b[index]);
const noteId=(note,index)=>note.id??`accent-${index+1}`;
function pointLabel(joint,paired=false) {
  const name=jointLabel(joint);
  if (!paired) return name;
  const neutral=name.replace(/^(?:Лів|Прав)\p{L}+\s/u,'');
  return neutral.charAt(0).toUpperCase()+neutral.slice(1);
}
const inContext=(note,range)=>range.scope==='pose'?note.scope!=='interval'&&note.frame===range.frame:
  note.scope==='interval'&&note.frame===range.frame&&note.endFrame===range.endFrame;

function correctedPoints(track,view,frame) {
  const points={...track.frames[frame]};
  for (const edit of view.edits) if (edit.frame===frame) points[edit.joint]=edit.point;
  return points;
}

export function ReferenceReview({name,tracks,onPublish,onSaveDraft,onReanalyze,busy,initialReview,initialInstruction='',initialPosition='standing',initialMirror=false,initialType='dynamic',editExisting=false,savedDraft=false}) {
  const [exerciseType,setExerciseType]=useState(initialType);
  const first=tracks[0];
  const end=first.frames.length-1;
  const neutral=first.stageZero?first.stageFrames[0]:0;
  const [frame,setFrame]=useState(neutral);
  const [scope,setScope]=useState('pose');
  const [playing,setPlaying]=useState(false);
  const [rotating,setRotating]=useState(false);
  const [editPlane,setEditPlane]=useState('XY');
  const [selectedView,setSelectedView]=useState(0);
  const [views,setViews]=useState(()=> (initialReview?.views??tracks.map(()=>({edits:[],accents:[]}))).map(view=>({
    ...view,edits:view.edits??[],accents:view.accents??[],mirrorIntervals:view.mirrorIntervals??(initialMirror?(view.accents??[]).filter((note,index,notes)=>note.scope==='interval'&&
      notes.findIndex(other=>inContext(other,note))===index).map(({frame,endFrame})=>({frame,endFrame})):[]),
  })));
  const [stages,setStages]=useState((initialReview?.stages??[{frame:8,name:'Початок руху'},{frame:16,name:'Основний рух'},{frame:end,name:'Повернення'}]).map((s,i)=>initialType==='static'?{...s,holdSeconds:s.holdSeconds??(i===0&&first.stageZero?0:10)}:s));
  const [extra,setExtra]=useState(initialReview?.keyFrames??[]);
  const [instruction,setInstruction]=useState(initialInstruction);
  const [startingPosition,setStartingPosition]=useState(initialPosition);
  const [exerciseName,setExerciseName]=useState(name??'');
  const [target,setTarget]=useState(null);
  const [preview,setPreview]=useState(false);
  const [saved,setSaved]=useState(null);
  const reviewBody={exerciseType,views,instruction,stages,keyFrames:extra,startingPosition,mirror:false,...(editExisting?{name:exerciseName}:{})};
  const currentSnapshot=JSON.stringify(reviewBody);
  const at=frame=>first.frameTimes?.[frame]??first.duration*frame/end;
  const elapsed=frame=>at(frame)-at(neutral);
  const percent=frame=>100*elapsed(frame)/(elapsed(end)||1);
  const stageEnds=stages.filter(stage=>stage.frame>neutral);
  const phaseLabels=stageEnds.map((stage,index)=>({...stage,from:stageEnds[index-1]?.frame??neutral}));
  const keys=[...new Set([neutral,end,...stageEnds.map(stage=>stage.frame),...extra.filter(key=>key>neutral),
    ...views.flatMap(view=>view.accents.filter(note=>!note.scope&&note.frame>=neutral).map(note=>note.frame))])].sort((a,b)=>a-b);
  const intervalStart=keys.findLast(key=>key<=frame&&key<end)??neutral;
  const intervalEnd=keys.find(key=>key>intervalStart)??end;
  const stage=stageEnds.find(item=>item.frame>intervalStart)??stageEnds.at(-1);
  const context=scope==='pose'?{scope,frame}:{scope,frame:intervalStart,endFrame:intervalEnd};
  const editable=scope==='interval'||keys.includes(frame);
  const active=views[selectedView].accents.filter(note=>inContext(note,context));
  const points=correctedPoints(tracks[selectedView],views[selectedView],frame);
  const hasDepth=Object.keys(tracks[selectedView].spatialFrames?.[frame]??{}).length>0;
  const adjusted=views[selectedView].edits.filter(edit=>edit.frame===frame);
  const missingAccent=views.some(view=>view.accents.some(note=>note.label?.trim()&&!hasAccentPoints(note,view.accents)))||exerciseType==='static'&&stageEnds.some((stage,index)=>!views.some(view=>view.accents.some(note=>note.joints.length&&(note.scope==='interval'?note.frame<stage.frame&&note.endFrame>(stageEnds[index-1]?.frame??neutral):note.frame===stage.frame))));
  const mirroredInterval=scope==='interval'&&views[selectedView].mirrorIntervals.some(range=>range.frame===intervalStart&&range.endFrame===intervalEnd);
  const expanded=(track,index)=>mirrorAccents(views[index].accents,track.frames,views[index].mirrorIntervals);
  const mirrors=expanded(tracks[selectedView],selectedView).filter(note=>note.mirrorOf&&inContext(note,context));
  const targets=active.filter(note=>note.joints.length).map(note=>{
    const mirror=mirrors.find(item=>item.mirrorOf===noteId(note,views[selectedView].accents.indexOf(note)));
    const name=note.checkAngle?`Кут · ${pointLabel(note.joints[1],!!mirror)}`:note.joints.map(joint=>pointLabel(joint,!!mirror)).join(' · ');
    return {note,mirror,name};
  });
  const general=active.find(note=>!note.joints.length);
  const pointOptions=targets.map(item=>item.note.joints);
  const options=mirroredInterval?[...pointOptions,...(general?[[]]:[])]:[[],...pointOptions];
  const currentTarget=target&&options.some(group=>sameGroup(group,target))?target:options[0];
  const currentNote=currentTarget&&active.find(note=>sameGroup(note.joints,currentTarget));
  const keyRows=[];
  const markers=keys.map(key=>{
    const position=percent(key);
    const free=keyRows.findIndex(last=>position-last>=18);
    const row=free<0?keyRows.length:free;
    keyRows[row]=position;
    return {key,position,row};
  });

  useEffect(()=>{
    if (!playing) return;
    const next=frame<end?frame+1:neutral;
    const nextTime=first.frameTimes?.[next]??first.duration*next/end;
    const currentTime=first.frameTimes?.[frame]??first.duration*frame/end;
    const timer=setTimeout(()=>setFrame(next),Math.max(45,(nextTime-currentTime)*1000));
    return ()=>clearTimeout(timer);
  },[playing,frame,neutral,end,first]);

  function seek(next,mode=keys.includes(next)?'pose':'interval') {
    setPlaying(false);setFrame(next);setScope(mode);setTarget(null);
  }
  function selectInterval(start,finish) {
    seek(frame>=start&&frame<finish?frame:Math.floor((start+finish)/2),'interval');
  }
  function update(view,field,change) {
    setViews(current=>current.map((item,index)=>index===view?{...item,[field]:change(item[field])}:item));
  }
  function removeTarget(view,target) {
    setTarget(null);
    update(view,'accents',notes=>notes.flatMap(note=>{
      if (!inContext(note,context)) return [note];
      if (note===target) return [];
      if (target.joints.length!==1||!note.joints.includes(target.joints[0])) return [note];
      return note.checkAngle||note.joints.length===1?[]:[{...note,joints:note.joints.filter(joint=>joint!==target.joints[0])}];
    }));
  }
  function toggleJoint(view,joint,notes) {
    if (!editable||!tracks[view].frames[frame]?.[joint]||!tracks[view].frames[context.frame]?.[joint]) return;
    setSelectedView(view);
    const authored=views[view].accents;
    const existing=authored.filter(note=>inContext(note,context));
    const copy=notes.find(note=>note.mirrorOf&&note.joints.includes(joint));
    const source=copy&&authored.find((note,index)=>noteId(note,index)===copy.mirrorOf);
    if (source) {setTarget(source.joints);return;}
    const selected=existing.find(note=>!note.checkAngle&&note.joints.length===1&&note.joints[0]===joint);
    if (selected) {removeTarget(view,selected);return;}
    setTarget([joint]);
    update(view,'accents',notes=>{
      const next=[...notes,{...context,joints:[joint],label:''}];
      const set=new Set(next.filter(note=>inContext(note,context)&&!note.checkAngle).flatMap(note=>note.joints));
      for (const group of limbGroups) if (group.every(key=>set.has(key))&&!next.some(note=>inContext(note,context)&&note.checkAngle&&sameGroup(note.joints,group))) {
        next.push({...context,joints:group,checkAngle:true,tolerance:15,label:''});
      }
      return next;
    });
  }
  function changeHint(label) {
    if (!currentTarget) return;
    update(selectedView,'accents',notes=>{
      if (currentNote) return notes.flatMap(note=>note!==currentNote?[note]:!currentTarget.length&&!label.trim()?[]:[{...note,label}]);
      return label.trim()?[...notes,{...context,joints:currentTarget,label}]:notes;
    });
  }
  function addKey() {
    if (exerciseType==='static') {
      if(stages.length>=7)return;
      setStages(current=>[...current,{frame,name:'Утримання',holdSeconds:10}].sort((a,b)=>a.frame-b.frame));
    }
    setExtra(values=>[...values,frame]);
    setViews(current=>current.map((view,index)=>({...view,mirrorIntervals:view.mirrorIntervals.flatMap(range=>
      range.frame<frame&&frame<range.endFrame?[{...range,endFrame:frame},{...range,frame}]:[range]),accents:view.accents.flatMap(note=>{
      if (note.scope!=='interval'||note.frame>=frame||note.endFrame<=frame) return [note];
      const firstPart={...note,endFrame:frame};
      return note.joints.length&&hasJoints(tracks[index].frames[frame]??{},note.joints)?[firstPart,{...note,frame,label:''}]:[firstPart];
    })})));
    seek(frame,'pose');
  }
  function submit(event) {
    event.preventDefault();
    if (!busy&&!missingAccent) onPublish(reviewBody);
  }

  return <form className="reference-review" onSubmit={submit}>
    <header className="reference-review-header">
      <div className="reference-editor-brand"><img src="/favicon.svg" alt=""/><div>MotionGuard<small>Бібліотека вправ</small></div></div>
      <div className="reference-editor-tabs" role="group" aria-label="Екран еталона">
        <button type="button" aria-pressed={!preview} onClick={()=>setPreview(false)}>Ключові пози</button>
        <button type="button" aria-pressed={preview} onClick={()=>{setPlaying(false);setPreview(true);}}>Перед вправою</button>
      </div>
    </header>
    <div className="reference-review-content">
    <div className="motion-section-head reference-review-heading">
      <div>{!preview&&<><h1>Ключові пози</h1>{exerciseName&&<p>{exerciseName}</p>}</>}</div>
      {!preview&&<div className="reference-tools">
        {onReanalyze&&<button type="button" className={outline} disabled={busy} onClick={onReanalyze}>Переобробити з 3D</button>}
        <button type="button" className={primary} disabled={busy||keys.includes(frame)||exerciseType==='static'&&stages.length>=7} onClick={addKey}><Plus size={16}/>{exerciseType==='static'?'Додати контрольну точку':'Додати ключову точку'}</button>
      </div>}
    </div>
    {preview?<ReferenceIntroduction exercise={{name:exerciseName,exerciseType,instruction,stages,startingPosition,views:Array.from({length:Math.max(...tracks.map((track,index)=>track.viewIndex??index))+1},(_,view)=>{
      const index=tracks.findIndex((track,i)=>(track.viewIndex??i)===view);
      if(index<0)return {...first,frames:first.frames.map(()=>({})),accents:[]};
      const track=tracks[index];
      return {...track,previewFrames:track.frames.map((_,frame)=>correctedPoints(track,views[index],frame)),accents:expanded(track,index)};
    })}}/>:<>
      <div className="work-actions reference-review-settings">
        <label>Тип вправи<select value={exerciseType} onChange={event=>{setExerciseType(event.target.value);if(event.target.value==='static')setStages(current=>current.map((s,i)=>({...s,holdSeconds:i===0&&first.stageZero?0:s.holdSeconds||10})));}}><option value="dynamic">Динамічна</option><option value="static">Статична</option></select></label><label>Вихідне положення для демонстрації<select value={startingPosition} onChange={event=>setStartingPosition(event.target.value)}>
          {Object.entries(startingPositions).map(([key,label])=><option value={key} key={key}>{label}</option>)}
        </select></label>
      </div>
      <div className="reference-review-figures">
        <div className="reference-tools reference-plane-tools" role="group" aria-label="Керування скелетами">
          <button type="button" className={outline} aria-pressed={rotating} onClick={()=>{setPlaying(false);setRotating(value=>!value);}}>
            <Rotate3D size={16}/>Поворот Z</button>
          <label>Площина редагування<select value={hasDepth?editPlane:'XY'} onChange={event=>{
            setPlaying(false);setRotating(false);setEditPlane(event.target.value);
          }}>
            <option value="XY">XY</option>
            {['XZ','ZY'].map(plane=><option key={plane} value={plane} disabled={!hasDepth}>{plane}</option>)}
          </select></label>
          <small className="motion-subtle">{rotating?'Перетягніть скелет. Для осі Z утримуйте Shift або перетягніть кнопку Z.':'Натисніть точку для акценту або перетягніть, щоб скоригувати.'}</small>
        </div>
          <div className="motion-views" data-single={tracks.length===1}>{tracks.map((track,view)=>{
            const allNotes=expanded(track,view);
            const notes=allNotes.filter(note=>inContext(note,context));
            return <ReferenceSkeleton key={view} track={track} view={track.viewIndex??view} frame={frame} points={correctedPoints(track,views[view],frame)}
              joints={[...new Set(notes.flatMap(note=>note.joints))]} angleGroups={notes.filter(note=>note.checkAngle).map(note=>note.joints)}
              selected={selectedView===view} rotating={rotating} editPlane={editPlane}
              onActivate={()=>{setPlaying(false);setSelectedView(view);if(selectedView!==view)setTarget(null);}}
              onJoint={joint=>toggleJoint(view,joint,notes)} onMove={(joint,point)=>update(view,'edits',edits=>[
                ...edits.filter(edit=>edit.frame!==frame||edit.joint!==joint),{frame,joint,point},
              ])}/>;
          })}</div>
        <aside className="motion-edit-card reference-review-inspector">
          <div><span className="motion-subtle">{frame===neutral&&scope==='pose'?(exerciseType==='static'?'Початкове положення':'Етап 0 · Вихідна поза'):stage?.name}</span>
            <h3>{scope==='pose'?`${exerciseType==='static'?'Контрольна точка':'Ключова поза'} · ${formatTime(elapsed(frame))}`:(exerciseType==='static'?'Утримання':'Проміжок')}</h3>
            <span className="motion-subtle">{viewLabels[viewKeys[tracks[selectedView].viewIndex??selectedView]]}{scope==='interval'&&` · ${formatTime(elapsed(intervalStart))} – ${formatTime(elapsed(intervalEnd))}`}</span></div>
          {exerciseType==='static'&&stage&&stage.frame>neutral&&<label>Утримання між контрольними позами, с<input type="number" min="1" max="3600" value={stage.holdSeconds??10} onChange={event=>setStages(current=>current.map(item=>item.frame===stage.frame?{...item,holdSeconds:Number(event.target.value)}:item))}/><small>Позначте проміжок утримання. Переходи не оцінюються без окремих акцентів.</small></label>}
          {stage&&<label>{exerciseType==='static'?'Назва утримання':'Назва етапу'}<input required maxLength={80} value={stage.name} onChange={event=>{
            const name=event.target.value;
            setStages(current=>current.map(item=>item.frame===stage.frame?{...item,name}:item));
          }}/></label>}
          {stage&&<label>{exerciseType==='static'?'Опис утримання':'Загальний опис етапу'}<textarea rows={2} maxLength={300} value={stage.description??''} onChange={event=>{
            const description=event.target.value;
            setStages(current=>current.map(item=>item.frame===stage.frame?{...item,description}:item));
          }}/></label>}
          {scope==='interval'&&<label className="work-checkbox"><input type="checkbox" checked={mirroredInterval}
            onChange={event=>update(selectedView,'mirrorIntervals',ranges=>event.target.checked?
              [...ranges,{frame:intervalStart,endFrame:intervalEnd}]:ranges.filter(range=>range.frame!==intervalStart||range.endFrame!==intervalEnd))}/>
            Віддзеркалити цей проміжок</label>}
          <div className="reference-tracked"><strong>Точки відстеження</strong>
          {!active.some(note=>note.joints.length)&&<small>Оберіть точки на скелеті</small>}
          <ul className="reference-review-accents" aria-label="Точки відстеження">{targets.map(({note,mirror,name})=><li key={note.joints.join(' ')}>
            <button type="button" className={outline} aria-pressed={!!currentTarget&&sameGroup(note.joints,currentTarget)} onClick={()=>setTarget(note.joints)}>
              {name}{note.checkAngle&&` · ${jointAngle(points,note.joints)??'—'}°${mirror?` / ${jointAngle(points,mirror.joints)??'—'}°`:''}`}
            </button>
            <button type="button" className={outline} aria-label={'Прибрати · '+name} onClick={()=>removeTarget(selectedView,note)}>×</button>
            {!hasJoints(points,note.joints)&&<small>Не видно на кадрі</small>}
          </li>)}</ul></div>
          {!!mirrors.length&&<small className="motion-subtle">Позначені парні точки діють для обох сторін.</small>}
          {!!options.length&&<><label>Підказка для<select disabled={!editable} value={currentTarget.join(' ')} onChange={event=>setTarget(event.target.value.split(' ').filter(Boolean))}>
            {options.map(group=><option key={group.join(' ')} value={group.join(' ')}>{group.length?
              targets.find(item=>sameGroup(item.note.joints,group))?.name:scope==='pose'?'Уся поза':mirroredInterval?'Збережена підказка для проміжку':'Увесь проміжок'}</option>)}
          </select></label>
          <label>Текст підказки<textarea disabled={!editable} rows={2} maxLength={120} value={currentNote?.label??''} onChange={event=>changeHint(event.target.value)}/></label></>}
          {!active.some(note=>note.joints.length)&&<small className="motion-subtle">Позначте хоча б одну точку для цієї підказки.</small>}
          <ul className="reference-part-legend" aria-label="Кольори частин тіла"><li data-part="arms">Руки</li><li data-part="torso">Тулуб</li><li data-part="legs">Ноги</li></ul>
          {!!adjusted.length&&<div className="reference-tracked">
            <strong>Переміщені точки на кадрі</strong>
            <ul className="reference-review-accents" aria-label="Скидання правок точок">{adjusted.map(edit=><li key={edit.joint}>
              <button type="button" className={outline} onClick={()=>update(selectedView,'edits',edits=>edits.filter(item=>item.frame!==frame||item.joint!==edit.joint))}>
                Скинути · {jointLabel(edit.joint)}</button>
            </li>)}</ul>
            {adjusted.length>1&&<button type="button" className={outline} onClick={()=>update(selectedView,'edits',edits=>edits.filter(edit=>edit.frame!==frame))}>
              Скинути всі правки кадру</button>}
          </div>}
        </aside>
      </div>
      <section className="motion-edit-card reference-review-time" aria-label="Часова шкала">
        <div className="motion-section-head"><h3>Часова шкала</h3><div className="reference-tools">
          <button type="button" className={outline} aria-pressed={scope==='pose'&&frame===neutral} onClick={()=>seek(neutral,'pose')}>{exerciseType==='static'?'Початкова контрольна точка':'Етап 0 · Вихідна поза'}</button>
          <button type="button" className={outline} aria-label={playing?'Пауза':'Програти еталон'} onClick={()=>{setScope('interval');setPlaying(value=>!value);}}>{playing?<Pause size={16}/>:<Play size={16}/>}</button>
        </div></div>
        <div className="reference-review-ruler" style={{'--position':`${percent(frame)}%`}}>
          <div className="reference-review-bands">{keys.slice(0,-1).map((key,index)=>{
            const phase=stageEnds.findIndex(item=>item.frame>key);
            return <span key={key} data-phase={(phase+3)%3} data-active={scope==='interval'&&key===intervalStart}
              style={{flexBasis:`${percent(keys[index+1])-percent(key)}%`}}/>;
          })}</div>
          {keys.map(key=><i key={key} className="reference-review-edge" style={{left:`${percent(key)}%`}}/>)}
          <i className="reference-review-playhead" aria-hidden="true"/>
          <input type="range" aria-label="Курсор еталона" aria-valuetext={formatTime(elapsed(frame))} min={0} max={1000} value={Math.round(percent(frame)*10)}
            onChange={event=>{
              const value=Number(event.target.value)/10;
              const nearest=Array.from({length:end-neutral+1},(_,i)=>i+neutral).reduce((best,key)=>Math.abs(percent(key)-value)<Math.abs(percent(best)-value)?key:best,neutral);
              seek(nearest,'interval');
            }} onKeyDown={event=>{
              const step={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1}[event.key];
              if (step) {event.preventDefault();seek(Math.max(neutral,Math.min(end,frame+step)),'interval');}
            }}/>
        </div>
        <div className="reference-stage-labels" aria-label="Етапи на шкалі">{phaseLabels.map(item=>{
          return <button key={item.frame} type="button" style={{flexBasis:`${percent(item.frame)-percent(item.from)}%`}}
            aria-pressed={scope==='interval'&&stage?.frame===item.frame} onClick={()=>selectInterval(item.from,item.frame)}>
            {item.name}{exerciseType==='static'&&` · ${item.holdSeconds??10} с`}<small>{formatTime(elapsed(item.from))} – {formatTime(elapsed(item.frame))}</small>
          </button>;
        })}</div>
        <output className="reference-review-clock">{formatTime(elapsed(frame))} <small>/ {formatTime(elapsed(end))}</small></output>
        <div className="reference-key-ruler" aria-label="Ключові пози" style={{'--rows':keyRows.length}}>
          {markers.map(({key,position,row})=><button type="button" key={key} style={{'--at':`${position}%`,'--row':row}}
            aria-pressed={scope==='pose'&&frame===key} onClick={()=>seek(key,'pose')} aria-label={`Ключова поза ${formatTime(elapsed(key))}`}>
            <span aria-hidden="true"/><small>{formatTime(elapsed(key))}</small>
          </button>)}
        </div>
      </section>
      {editExisting&&<label>Назва вправи<input required maxLength={120} value={exerciseName} onChange={event=>setExerciseName(event.target.value)}/></label>}
      <label>Опис вправи для пацієнта<textarea rows={3} maxLength={2000} value={instruction} onChange={event=>setInstruction(event.target.value)}/></label>
    </>}
    {missingAccent&&<p role="status" className="work-alert">Для кожної підказки позначте хоча б одну точку на відповідній позі або проміжку.</p>}
    <div className="motion-publish reference-tools">
      {saved===currentSnapshot&&<span role="status">Чернетку збережено</span>}
      {saved===null&&savedDraft&&<span role="status">Чернетку відновлено</span>}
      {onSaveDraft&&<button type="button" className={outline} disabled={busy} onClick={()=>onSaveDraft(reviewBody,()=>setSaved(currentSnapshot))}>Зберегти чернетку</button>}
      <button type="submit" className={primary} disabled={busy||missingAccent||editExisting&&!exerciseName.trim()||!stages.every(stage=>stage.name.trim())}>
      {editExisting?'Зберегти нову версію':'Опублікувати еталон'}</button></div>
    </div>
  </form>;
}

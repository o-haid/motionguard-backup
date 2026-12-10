import { PasswordRecovery } from './PasswordRecovery';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Plus, Upload, Video } from 'lucide-react';
import { api, uploadRecording } from './api';
import { EmailCodeInput, NewPasswordFields } from './EmailCodeInput';
import { download, EDGES, SPINE } from './camera-utils';
import { Lace } from './VintageDetails';
import { dateLabel, localDay, localDate } from './schedule';
import { exerciseTempos, isMovementStage, stageCountAnnouncement, stageTempoDuration, tempoAnnouncement, tempoDurationFactor } from '../../server/exercise-tempo.js';
import { mirrorBodyWords } from '../../server/reference-options.js';
import { complexSteps, defaultHintAttemptLimit, exerciseEntry, numberedExerciseNames, reportEntry } from '../../server/complex-sequence.js';
import { jointAccommodation, withoutAbsentTrack } from '../../server/limb-accommodations.js';
import { offlineExerciseViews, offlinePlanViews } from '../../server/offline-views.js';
import { PatientNeedsEditor } from './PatientNeedsEditor';
import { ReferenceTimeline, offlineRepeats } from './ReferenceTimeline';
import { SkeletonPlayer, StageRail, jointLabel, viewLabels } from './MotionViews';
import { ReferenceReview } from './ReferenceReview';
import { MotionProcessing } from './MotionProcessing';
import { ReferenceIntroduction, ReferenceStageExample } from './ReferenceIntroduction';
import { enableReferenceAudio, speakReferenceRule } from './reference-speech';
import './workflows.css';

const LiveCameras = lazy(() => import('./LiveCameras').then(module=>({default:module.LiveCameras})));
const PairedReferenceCapture = lazy(() => import('./PairedReferenceCapture'));

const statuses = {active:'Триває',queued:'Аналізується',pending:'Очікує відповіді',accepted:'Активна співпраця',completed:'Завершено',interrupted:'Перервано',failed:'Помилка',cancelled:'Скасовано',missing:'Відсутня у записі',skipped:'Пропущено',analyzed:'Проаналізовано','time-limit':'Вичерпано час','error-limit':'Досягнуто ліміту помилок','not-started':'Не розпочато'};
const eventLabels = {requested:'Надіслано запит',accepted:'Розпочато співпрацю',rejected:'Запит відхилено',withdrawn:'Запит скасовано',ended:'Співпрацю завершено'};

function useQuery(path, revision) {
  const [value,setValue]=useState(null);
  const [error,setError]=useState('');
  const [version,refresh]=useState(0);
  useEffect(()=>{
    setValue(null); setError('');
    if (!path) return;
    const controller=new AbortController();
    api(path,{signal:controller.signal}).then(setValue).catch(err=>{if(err.name!=='AbortError')setError(err.message);});
    return ()=>controller.abort();
  },[path,version,revision]);
  return {value,error,reload:()=>refresh(v=>v+1)};
}
function useAction() {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function run(action) {
    setBusy(true); setError('');
    try { await action(); }
    catch(err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return {busy,error,run,clearError:()=>setError('')};
}
const Alert = ({message}) => message && <p className="work-alert" role="alert">{message}</p>;
const button = 'button button-dark button-small';
const outline = 'button button-outline button-small';
const exerciseLimits=[['repetitions','Повторів',1,30],['tempoTolerance','Допуск темпу, %',10,100],
  ['hintAttemptLimit','Невдалих спроб до підказки',1,100]];
const exerciseDefaults={repetitions:5,errorLimit:10,tempoTolerance:35,hintAttemptLimit:defaultHintAttemptLimit};
const stageHelpActions={retry:'Спробувати ще раз',example:'Переглянути приклад',skip:'Пропустити вправу'};
const catalogCategories={spine:'Спина',shoulder:'Плечовий пояс',knee:'Коліна'};
const complexCategory=item=>item.category??catalogCategories[item.catalog?.slug]??'';
const categoryLabels=item=>item.categories??(complexCategory(item)?[complexCategory(item)]:[]);
const categoryGroups=item=>categoryLabels(item).length?categoryLabels(item):[''];
const complexCategories=items=>[...new Set(items.flatMap(categoryGroups))].sort((a,b)=>a.localeCompare(b,'uk'));
const complexPalette={rose:'Рожевий',peach:'Персиковий',sand:'Пісочний',sage:'Шавлієвий',blue:'Блакитний',lavender:'Лавандовий'};
const categoryColorKey=value=>value.trim().toLocaleLowerCase('uk');
const categoryColorMap=items=>new Map(items.flatMap(item=>Object.entries(item.categoryColors??{}).map(([label,color])=>[categoryColorKey(label),color])));
const degrees=value=>value.toLocaleString('uk',{maximumFractionDigits:1})+'°';
function ComplexCategoryMenu({items,filter,onFilter,onSaved}) {
  const [palette,setPalette]=useState(null);
  const action=useAction();
  const colors=categoryColorMap(items);
  const label=filter==='all'?'Усі категорії':filter.slice('category:'.length)||'Без категорії';
  function choose(event,value) {
    onFilter(value);
    setPalette(null);
    event.currentTarget.closest('details').open=false;
  }
  return <details className="complex-category-menu">
    <summary className={outline}>{label}</summary>
    <ul aria-label="Категорії комплексів">
      <li><button type="button" className="complex-category-filter" aria-pressed={filter==='all'} onClick={event=>choose(event,'all')}>Усі категорії</button></li>
      {complexCategories(items).map(category=>{
        const color=colors.get(categoryColorKey(category))??null;
        return <li key={category}>
          <button type="button" className="complex-category-filter" aria-pressed={filter==='category:'+category} onClick={event=>choose(event,'category:'+category)}>{category||'Без категорії'}</button>
          {category&&<button type="button" className="complex-category-swatch" data-category-color={color||undefined}
            aria-label={'Змінити колір · '+category} aria-expanded={palette===category} onClick={()=>{action.clearError();setPalette(palette===category?null:category);}}/>}
          {palette===category&&<div className="complex-palette-options" role="group" aria-label={'Палітра · '+category}>
            {[...Object.entries(complexPalette),['','Без кольору']].map(([value,name])=><button key={name} type="button" className="complex-color-option"
              data-category-color={value||undefined} aria-pressed={(color??'')===value} disabled={action.busy} onClick={()=>action.run(async()=>{
                await api('/library/complex-categories/color',{method:'PATCH',body:{category,color:value||null}});
                setPalette(null);onSaved();
              })}><span aria-hidden="true"/>{name}</button>)}
            <Alert message={action.error}/>
          </div>}
        </li>;
      })}
    </ul>
  </details>;
}
function TempoSelect({value='normal',onChange}) {
  return <label>Темп<select value={value} onChange={e=>onChange(e.target.value)}>
    {Object.entries(exerciseTempos).map(([key,{label}])=><option key={key} value={key}>{label}</option>)}
  </select></label>;
}
function TrainingSettings({exercise,configuration,onChange}) {
  const hasAngles=exercise.hasAngleAccents??[...(exercise.phases??[]),...(exercise.views??[]).flatMap(view=>view.phases??[])]
    .some(phase=>phase?.criteria?.some(rule=>rule.joints?.length===3));
  return <div className="work-fields">
    {exerciseLimits.map(([key,label,min,max])=><label key={key}>{label}<input required type="number" min={min} max={max}
      value={configuration?.[key]??exercise[key]??exerciseDefaults[key]} onChange={event=>onChange(key,event.target.value===''?'':Number(event.target.value))}/></label>)}
    {exercise.exerciseType!=='static'&&<TempoSelect value={configuration?.tempo??exercise.tempo} onChange={value=>onChange('tempo',value)}/>}
    {hasAngles&&<label>Допуск позначених кутів, °<input type="number" min={1} max={90} step="any" placeholder="За еталоном"
      value={configuration?.angleTolerance??exercise.angleTolerance??''} onChange={event=>onChange('angleTolerance',event.target.value===''?null:Number(event.target.value))}/></label>}
  </div>;
}
const modes=[
  {id:'live',title:'Онлайн',Icon:Video,doctor:'Записати еталон з камери',patient:'Займатися з камерою'},
  {id:'offline',title:'Офлайн',Icon:Upload,doctor:'Завантажити готове відео',patient:'Завантажити запис заняття'},
];
function ModeSwitch({mode,onChange,id,disabled}) {
  return <div className="work-choice session-modes" aria-label="Спосіб виконання" role="group">
    {modes.map(({id:key,title,Icon,doctor,patient})=>{
      const copy=<><Icon size={20} aria-hidden="true"/><span><strong>{title}</strong><small>{id?patient:doctor}</small></span></>;
      return id ? <NavLink key={key} to={`/cabinet/${key}/${id}`}>{copy}</NavLink>
        : <button key={key} type="button" aria-pressed={mode===key} disabled={disabled} onClick={()=>onChange(key)}>{copy}</button>;
    })}
  </div>;
}

export function Workflow({ account, page }) {
  const doctor=account.role==='doctor';
  const {id,patientId}=useParams();
  let content;
  if (page==='report') content=<TrainingReport id={id} account={account}/>;
  else if (doctor) content=page==='library' ? <Library/> : page==='patients' ? <Patients patientId={patientId}/> : null;
  else if (page==='calendar') content=<Calendar/>;
  else if (page==='cooperation') content=<Cooperation/>;
  else if (page==='history') content=<History/>;
  else if (page==='offline') content=<Offline key={id} id={id}/>;
  else if (page==='live') content=<LiveStart id={id}/>;
  return <div className="work-space cabinet-work">
    {content || <p className="work-alert">Цей розділ недоступний для вашої ролі.</p>}
  </div>;
}
function Title({title,children}) { return <div className="work-title"><h1>{title}</h1>{children && <p>{children}</p>}</div>; }
function Panel({title,children,heading:Heading='h2'}) { return <section className="work-panel">{title&&<Heading>{title}</Heading>}{children}</section>; }

function startOfMonth(day) {
  const date=localDate(day);
  return new Date(date.getFullYear(),date.getMonth(),1,12);
}
function assignmentDone(item) {
  return item.plan.exercises.every(exercise=>item.completedExercises.includes(exerciseEntry(exercise)));
}
const scoreLabel=value=>Number.isFinite(value)?`${value} / 100`:'—';
function assignmentStatus(item,today) {
  if (assignmentDone(item)) return 'done';
  if (item.inProgress) return 'active';
  return item.day<today?'late':item.day===today?'due':'scheduled';
}
const scheduleStatuses={done:'Виконано',active:'Триває',late:'Пропущено',due:'На сьогодні',scheduled:'Заплановано'};

export function Calendar({overview=false,patient,revision,onEdit,onAdd,defaultDay}) {
  const today=localDay();
  const [search]=useSearchParams();
  const requested=patient?defaultDay:search.get('day');
  const initialDay=requested&&/^\d{4}-\d{2}-\d{2}$/.test(requested)&&!Number.isNaN(localDate(requested).getTime())?requested:today;
  const [selected,setSelected]=useState(initialDay);
  const [month,setMonth]=useState(()=>startOfMonth(initialDay));
  useEffect(()=>{setSelected(initialDay);setMonth(startOfMonth(initialDay));},[initialDay]);
  const end=new Date(month.getFullYear(),month.getMonth()+1,0,12);
  const query=useQuery(`/training/assignments?from=${localDay(month)}&to=${localDay(end)}${patient?`&patient=${encodeURIComponent(patient)}`:''}`,revision);
  const restAction=useAction();
  const restDays=new Set(query.value?.restDays??[]);
  const items=query.value?.items||[];
  const selectedItems=items.filter(item=>item.day===selected);
  const days=Array.from({length:end.getDate()},(_,i)=>localDay(new Date(month.getFullYear(),month.getMonth(),i+1,12)));
  function move(change) {
    const next=new Date(month.getFullYear(),month.getMonth()+change,1,12);
    setMonth(next); setSelected(localDay(next));
  }
  return <>{!overview&&<Title title="Мій календар"/>}<div className="patient-schedule">
    <section className="patient-calendar" aria-labelledby="calendar-title"><Lace className="patient-calendar-lace" variant="cutout"/><div className="patient-calendar-sheet">
      <div className="patient-section-title"><h2 id="calendar-title">Календар</h2><CalendarDays size={20} aria-hidden="true"/></div>
      <div className="calendar-head"><button className="patient-month-button" aria-label="Попередній місяць" onClick={()=>move(-1)}><ChevronLeft size={18}/></button><strong aria-live="polite">{month.toLocaleDateString('uk-UA',{month:'long',year:'numeric'})}</strong><button className="patient-month-button" aria-label="Наступний місяць" onClick={()=>move(1)}><ChevronRight size={18}/></button></div>
      <div className="calendar-grid">{['Пн','Вт','Ср','Чт','Пт','Сб','Нд'].map(day=><span key={day}>{day}</span>)}
        {Array.from({length:(month.getDay()+6)%7},(_,i)=><span key={`blank-${i}`}/>)}
        {days.map(day=>{
          const group=items.filter(item=>item.day===day);
          const state=group.length&&['late','due','active','scheduled','done'].find(status=>group.some(item=>assignmentStatus(item,today)===status));
          const dayDone=group.length>0&&group.every(assignmentDone);
          return <button key={day} type="button" data-schedule={state||undefined} data-past={day<today||undefined} data-rest={restDays.has(day)||undefined}
            aria-label={`${dateLabel.format(localDate(day))}, комплексів: ${group.length}${restDays.has(day)?' · Відпочинок':''}${dayDone?' · Усі комплекси виконано':state?` · ${scheduleStatuses[state]}`:''}`}
            aria-pressed={day===selected} aria-current={day===today?'date':undefined} onClick={()=>setSelected(day)}>
            {dayDone&&<svg className="calendar-done-leaf" viewBox="0 0 20 20" aria-hidden="true">
              <path fill="currentColor" d="M1 9.6c2.8-.6 5.1.1 6.9 2.4C10 6 13.5 2.8 19.3 1.8c-1.3 6.9-5.1 11.9-11.1 15.5C5.1 15.7 2.3 13 1 9.6Z"/>
              <path className="calendar-leaf-vein" d="M3.8 11.6l4.2 3.5c2.5-4.5 5-7.2 8.2-9.8"/>
            </svg>}
            {Number(day.slice(-2))}{!!group.length&&<span aria-hidden="true" className="calendar-complex-dots">{group.slice(0,3).map(item=>
              <b key={item.id} data-category-color={(Object.hasOwn(item,'categoryColor')?item.categoryColor:item.plan.categoryColor)||undefined}/>)}</span>}
          </button>;
        })}
      </div>
      <div className="patient-calendar-foot"><button className="patient-text-button" onClick={()=>{setMonth(startOfMonth(today));setSelected(today);}}>Сьогодні</button></div>
    </div></section>
      <section className="patient-day patient-complexes"><Lace className="patient-complexes-lace" variant="cutout"/><span className="patient-corner" aria-hidden="true"/><div className="patient-section-title"><h2>{patient?'Комплекси':'Мої комплекси'}</h2>{onAdd&&
        <button type="button" className={outline} aria-label="Додати комплекс на обраний день" onClick={()=>onAdd(selected)}><Plus size={18}/></button>}</div><p className="patient-day-label">{selected===today?'Сьогодні · ':''}{dateLabel.format(localDate(selected))}</p>
        <Alert message={query.error||restAction.error}/>
        {patient?<label className="calendar-rest-toggle"><input type="checkbox" checked={restDays.has(selected)} disabled={!query.value||restAction.busy} onChange={event=>{
          const rest=event.target.checked;
          void restAction.run(async()=>{await api('/training/rest-days',{method:'PUT',body:{patient,day:selected,rest}});query.reload();});
        }}/> Відпочинок</label>:restDays.has(selected)&&<p className="calendar-rest-label">Відпочинок</p>}
        {!query.value&&!query.error&&<p>Завантажуємо призначення…</p>}
        {query.value&&!selectedItems.length&&<p>На цей день немає призначень.</p>}
        {selectedItems.map(item=><article className="work-item" key={item.id}>
          <div className="assignment-heading"><h3>{item.plan.name}</h3>
            {Number.isFinite(item.score)&&<span className="assignment-score" aria-label={`Загальна оцінка ${scoreLabel(item.score)}`}>{scoreLabel(item.score)}</span>}
          </div>
          <p className="schedule-status" data-schedule={assignmentStatus(item,today)}>{scheduleStatuses[assignmentStatus(item,today)]}</p>
          <ComplexStepsList plan={item.plan} note={exercise=>item.completedExercises.includes(exerciseEntry(exercise))?' · виконано':
            item.day<=today&&!item.inProgress?' · ще не виконано':''}/>
          {patient ? <div className="work-actions">
            {item.reportId&&<Link className={outline} to={`/cabinet/reports/${item.reportId}`}>Переглянути звіт</Link>}
            {!item.hasSessions&&<button className={outline} onClick={()=>onEdit(item)}>Змінити налаштування вправ</button>}
            <button className={outline} disabled={restAction.busy} onClick={()=>{
              if (!window.confirm(`Видалити «${item.plan.name}» з календаря пацієнта за ${dateLabel.format(localDate(item.day))}?`)) return;
              void restAction.run(async()=>{await api(`/training/assignments/${item.id}`,{method:'DELETE'});query.reload();});
            }}>Видалити призначення</button>
          </div>
            : <div className="work-actions"><Link className={button} to={`/cabinet/${item.plan.exercises.every(x=>[2,3].includes(x.dimension))?'live':'offline'}/${item.id}`}>
              {assignmentDone(item)?'Повторити сесію':'Відкрити сесію'}</Link>
              {item.reportId&&<Link className={outline} to={`/cabinet/reports/${item.reportId}`}>Переглянути звіт</Link>}</div>}
        </article>)}
      </section>
  </div></>;
}
function RestStepDescription({step}) {
  return <><strong>Відпочинок</strong> · {step.restSeconds} с{step.description&&<p>{step.description}</p>}</>;
}
function ComplexStepsList({plan,note,renderPreview}) {
  const names=numberedExerciseNames(plan.exercises);
  return <ol className={renderPreview?'session-exercise-list':undefined}>{complexSteps(plan).map((step,index)=>{
    if (!step.exercise) return <li key={`rest-${index}`}><RestStepDescription step={step}/></li>;
    const key=step.entryId??step.exercise;
    const exercise=plan.exercises.find(item=>exerciseEntry(item)===key);
    return <li key={key}>{names.get(key)} · {exercise.repetitions} повт.{note?.(exercise)}{renderPreview?.(exercise,names.get(key))}</li>;
  })}</ol>;
}
function SessionExerciseList({plan,assignment,session}) {
  const [selected,setSelected]=useState(null);
  return <ComplexStepsList plan={plan} renderPreview={(exercise,name)=>{
    const key=exerciseEntry(exercise);
    const expanded=selected===key;
    const model=exercise.views?.some(track=>track?.frames?.length);
    const videoId=exercise.videoIds?.[0];
    if (!model&&!videoId) return null;
    const url=`/api/training/assignments/${assignment}/reference/${videoId}${session?`?session=${session}`:''}`;
    return <div className="session-exercise-preview">
      <button type="button" className={outline} aria-label={`${expanded?'Закрити перегляд':'Переглянути'} · ${name}`}
        aria-expanded={expanded} onClick={()=>setSelected(expanded?null:key)}>
        {expanded?'Закрити перегляд':'Переглянути вправу'}
      </button>
      {expanded&&(model?<ReferenceIntroduction exercise={{...exercise,displayName:name}} fullExercise silentPreview/>:
        <SessionReferenceVideo src={url} clip={exercise.windows?.[0]?.[0]} controls/>)}
    </div>;
  }}/>;
}
export function PatientSummary({account}) {
  const query=useQuery('/training/sessions');
  const link=account.doctorLink;
  return <div className="patient-summary">
    <section className="patient-day"><div className="patient-section-title"><h2>Останні сесії</h2><ClipboardList size={20} aria-hidden="true"/></div>
      <Alert message={query.error}/>
      {!query.error&&!query.value&&<p>Завантажуємо сесії…</p>}
      {query.value&&!query.value.items.length&&<p>Сесій ще немає.</p>}
      <ul className="work-list">{query.value?.items.slice(0,3).map(item=><li key={item.id}><Link to={`/cabinet/reports/${item.id}`}>{item.name}</Link><span>{dateLabel.format(localDate(item.day))} · {statuses[item.status]||item.status}</span></li>)}</ul>
      <Link className="patient-text-link" to="/cabinet/history">Історія тренувань</Link>
    </section>
    <section className="patient-day patient-doctor"><span className="patient-corner" aria-hidden="true"/><div className="patient-section-title"><h2>Мій лікар</h2></div>
      {link ? <><h3>{link.name}</h3><p>{statuses[link.status]}</p></> : <p>Лікаря ще не додано.</p>}
      <Link className="patient-text-link" to="/cabinet/cooperation">{link?'Переглянути співпрацю':'Знайти лікаря за email'}</Link>
    </section>
  </div>;
}
export function PatientOverview({account}) {
  return <><Calendar overview/><PatientSummary account={account}/></>;
}
export function DoctorOverview() {
  const sessions=useQuery('/training/sessions');
  const library=useQuery('/library');
  return <div className="doctor-dashboard">
    <section className="patient-day doctor-activity">
      <Lace className="doctor-activity-lace" variant="cutout"/>
      <div className="patient-section-title"><h2>Останні сесії пацієнтів</h2><ClipboardList size={21} aria-hidden="true"/></div>
      <Alert message={sessions.error}/>
      {!sessions.error&&<SessionList items={sessions.value?.items.slice(0,5)} showPatient/>}
      <Link className="button button-outline button-small" to="/cabinet/patients">Детальна статистика</Link>
    </section>
    <div className="patient-summary">
      <section className="patient-day"><div className="patient-section-title"><h2>Бібліотека комплексів</h2></div>
        <Alert message={library.error}/>
        {library.value?.complexes.length===0&&<p>Комплексів ще немає.</p>}
        <ul className="work-list">{library.value?.complexes.slice(0,4).map(item=><li key={item.id}>
          <Link className="complex-color-title" data-category-color={item.categoryColor||undefined} to={`/cabinet/library?complex=${encodeURIComponent(item.id)}`}>{item.name}</Link>
          <span>Вправ: {item.exercises.length}</span>
          {item.description&&<small className="complex-summary">{item.description}</small>}
        </li>)}</ul>
        <Link className="patient-text-link" to="/cabinet/library">Усі комплекси</Link>
      </section>
      <section className="patient-day patient-doctor"><span className="patient-corner" aria-hidden="true"/>
        <div className="patient-section-title"><h2>Вправи</h2></div>
        <Alert message={library.error}/>
        {library.value?.exercises.length===0&&<p>Вправ ще немає.</p>}
        <ul className="work-list">{library.value?.exercises.slice(0,4).map(item=><li key={item.id}>
          <Link to={`/cabinet/library?exercise=${encodeURIComponent(item.id)}`}>{item.name}</Link>
        </li>)}</ul>
        <div className="work-actions"><Link className={button} to="/cabinet/library?exercise=new">Додати вправу</Link><Link className="patient-text-link" to="/cabinet/library#doctor-exercises">Усі вправи</Link></div>
      </section>
    </div>
  </div>;
}
function Cooperation() {
  const query=useQuery('/cooperation');
  const action=useAction();
  const [email,setEmail]=useState('');
  const change=(path,options)=>action.run(async()=>{await api(path,options);query.reload();window.dispatchEvent(new Event('motionguard:cooperation'));});
  return <><Title title="Мій лікар">Запити, активна співпраця та її історія.</Title><Alert message={query.error||action.error}/>
    <div className="work-grid"><Panel title="Поточна співпраця">
      {query.value?.link ? <><h3>{query.value.link.name}</h3><p>{statuses[query.value.link.status]}</p><button className={outline} disabled={action.busy} onClick={()=>change('/cooperation/link',{method:'DELETE'})}>{query.value.link.status==='pending'?'Скасувати запит':'Завершити співпрацю'}</button></> :
        <form onSubmit={e=>{e.preventDefault();void change('/cooperation/request',{method:'POST',body:{email}});}}><label>Email лікаря<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><button type="submit" className={button} disabled={action.busy||!query.value}>Надіслати запит</button></form>}
    </Panel><Panel title="Історія співпраці">{query.value?.history?.length ? <ul className="work-list">{query.value.history.map(item=><li key={item.id}><strong>{item.name}</strong><span>{eventLabels[item.action]} · {dateLabel.format(new Date(item.date))}</span></li>)}</ul> : <p>Подій поки немає.</p>}</Panel></div>
  </>;
}
function Patients({patientId}) {
  const query=useQuery('/cooperation');
  const action=useAction();
  const person=query.value?.people.find(item=>item.id===patientId && item.status==='accepted');
  const change=(path,body,method='POST')=>action.run(async()=>{await api(path,{method,body});query.reload();window.dispatchEvent(new Event('motionguard:cooperation'));});
  if (person) return <PatientDetails key={person.id} person={person}/>;
  return <><Title title="Пацієнти"/><Alert message={query.error||action.error}/>
    {patientId&&query.value&&<p className="work-notice">Цей профіль недоступний.</p>}
    <Panel title="Запити та пацієнти">
      <label className="work-checkbox"><input type="checkbox" disabled={!query.value||action.busy} checked={query.value?.accepting||false} onChange={e=>change('/cooperation/settings',{accepting:e.target.checked},'PATCH')}/> Приймаю нових пацієнтів</label>
      {query.value?.people.length===0&&<p>Активних пацієнтів і запитів поки немає.</p>}
      {query.value?.people.map(item=><article className="work-item" key={item.id}><h3>{item.name}</h3><p>{item.email} · {statuses[item.status]}</p><div className="work-actions">{item.status==='pending'?<>
        <button className={button} disabled={action.busy} onClick={()=>change('/cooperation/decision',{patient:item.id,action:'accepted'})}>Прийняти</button>
        <button className={outline} disabled={action.busy} onClick={()=>change('/cooperation/decision',{patient:item.id,action:'rejected'})}>Відхилити</button></>:<>
        <Link className={button} to={`/cabinet/patients/${item.id}`}>Детальна статистика</Link>
        <button className={outline} disabled={action.busy} onClick={()=>{if(window.confirm('Завершити співпрацю з цим пацієнтом?'))void change('/cooperation/decision',{patient:item.id,action:'ended'});}}>Завершити співпрацю</button>
      </>}</div></article>)}
    </Panel>
  </>;
}
function PatientDetails({person}) {
  const library=useQuery('/library');
  const [notes,setNotes]=useState(()=>person.notes.split(/\r?\n/).filter(Boolean).map((text,id)=>({id,text})));
  const [accommodations,setAccommodations]=useState(person.accommodations??{});
  const noteId=useRef(notes.length);
  const [complex,setComplex]=useState('');
  const [from,setFrom]=useState(localDay());
  const [to,setTo]=useState('');
  const [notice,setNotice]=useState('');
  const [view,setView]=useState('stats');
  const [revision,refresh]=useState(0);
  const [editing,setEditing]=useState(null);
  const [calendarDay,setCalendarDay]=useState(localDay());
  const [configurations,setConfigurations]=useState({});
  const action=useAction();
  const definition=library.value?.complexes.find(item=>item.id===complex);
  const assignmentNames=numberedExerciseNames((editing?.plan??definition)?.exercises??[]);
  function openAssignment(day,item=null) {
    action.clearError();setEditing(item);setFrom(day);setTo('');setComplex('');setCalendarDay(day);
    setConfigurations({});setNotice('');setView('assign');
  }
  function assign(e) {
    e.preventDefault();
    void action.run(async()=>{
      if (editing) {
        await api(`/training/assignments/${editing.id}`,{method:'PATCH',body:{configurations}});
        setNotice('Налаштування призначення збережено.');
      } else {
        const data=await api('/training/assignments',{method:'POST',body:{patient:person.id,complex,from,to:to||from,configurations}});
        setNotice(`Днів із призначенням: ${data.items.length}.`);
      }
      setCalendarDay(editing?.day??from);refresh(value=>value+1); setView('stats'); setEditing(null); setConfigurations({});
    });
  }
  return <><Link className="patient-text-link" to="/cabinet/patients">Усі пацієнти</Link><Title title={person.name}/>
    <div className="work-choice" role="group" aria-label="Дані пацієнта">
      <button type="button" aria-pressed={view==='stats'} onClick={()=>setView('stats')}>Детальна статистика</button>
      <button type="button" aria-pressed={view==='edit'} onClick={()=>{action.clearError();setNotice('');setView('edit');}}>Редагувати дані</button>
      <button type="button" aria-pressed={view==='assign'} onClick={()=>openAssignment(localDay())}>Додати комплекс</button>
    </div>
    <Alert message={action.error||library.error}/>{notice&&<p className="work-notice" role="status">{notice}</p>}
    {view==='stats'&&<div className="work-stack">
      <Calendar overview patient={person.id} revision={revision} defaultDay={calendarDay} onEdit={item=>openAssignment(item.day,item)} onAdd={openAssignment}/>
      <History patient={person.id} embedded/>
    </div>}
    {view==='edit'&&<Panel title="Особливі потреби">
    <PatientNeedsEditor patient={person.id} accommodations={accommodations} onChange={setAccommodations}/>
    <form onSubmit={e=>{
      e.preventDefault();
      void action.run(async()=>{
        const description=notes.map(note=>note.text.trim()).filter(Boolean).join('\n');
        await api(`/cooperation/patients/${person.id}`,{method:'PATCH',body:{notes:description}});
        setNotice('Нотатки збережено.');
      });
    }}>
      <h3>Нотатки</h3>
      {notes.map((note,index)=><div className="patient-need" key={note.id}>
        <label>Потреба {index+1}<input value={note.text} maxLength={4000} onChange={e=>{
          const value=e.target.value;
          setNotes(current=>current.map(item=>item.id===note.id?{...item,text:value}:item));
        }}/></label>
        <button type="button" className={outline} aria-label={`Прибрати потребу ${index+1}`}
          onClick={()=>setNotes(current=>current.filter(item=>item.id!==note.id))}>Прибрати</button>
      </div>)}
      <div className="work-actions">
        <button type="button" className={outline} onClick={()=>{
          const id=noteId.current++;
          setNotes(current=>[...current,{id,text:''}]);
        }}>Додати потребу</button>
        <button type="submit" className={button} disabled={action.busy}>Зберегти нотатки</button>
      </div>
    </form>
    </Panel>}
    {view==='assign'&&<Panel title={editing?'Налаштування призначення':'Призначити комплекс'}>
    <form onSubmit={assign} onInvalidCapture={e=>{const details=e.target.closest('details');if(details)details.open=true;}}>
      {editing ? <p>{editing.plan.name} · {dateLabel.format(localDate(editing.day))}</p> : <>
        <label>Комплекс<select required value={complex} onChange={e=>{setComplex(e.target.value);setConfigurations({});}}><option value="">Оберіть комплекс</option>{complexCategories(library.value?.complexes??[]).map(category=><optgroup key={category} label={category||'Без категорії'}>
          {library.value.complexes.filter(item=>categoryGroups(item).includes(category)).map(x=><option key={x.id} value={x.id} disabled={x.ready===false}>{x.name}{x.ready===false?' · потрібні відеоеталони':''}</option>)}</optgroup>)}</select></label>
        <div className="work-fields"><label>Початкова дата<input required type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Кінцева дата<input type="date" min={from} value={to} onChange={e=>setTo(e.target.value)}/></label></div>
      </>}
      {(editing?.plan||definition)?.exercises.map((exercise,index)=><details className="assignment-configuration" key={exerciseEntry(exercise)}>
        <summary>{index+1}. {assignmentNames.get(exerciseEntry(exercise))}</summary>
        <TrainingSettings exercise={exercise} configuration={configurations[exerciseEntry(exercise)]}
          onChange={(key,value)=>updateConfiguration(exerciseEntry(exercise),key,value)}/>
      </details>)}
      <button type="submit" className={button} disabled={action.busy||(!editing&&!definition?.ready)}>{editing?'Зберегти налаштування':'Призначити комплекс'}</button>
    </form>
    </Panel>}
  </>;
  function updateConfiguration(id,key,value) {
    setConfigurations(current=>({...current,[id]:{...current[id],[key]:value}}));
  }
}
function SessionList({items,showPatient,manageErrors}) {
  if (!items?.length) return <p>{items?'Сесій поки немає.':'Завантажуємо сесії…'}</p>;
  return <ul className="work-list session-list">{items.map(item=><li key={item.id}>
    <Link to={`/cabinet/reports/${item.id}`}>{item.name}</Link>
    <span>{showPatient&&`${item.patientName} · `}{dateLabel.format(localDate(item.day))} · {item.mode==='live'?'онлайн':'офлайн'} · {statuses[item.status]||item.status}</span>
    {(showPatient||manageErrors)&&Boolean(item.needsAttention)&&<strong className="report-attention">Потребує уваги</strong>}
    {manageErrors&&['completed','interrupted'].includes(item.status)&&<Link to={`/cabinet/reports/${item.id}?view=errors`}>Помилки пацієнта</Link>}
  </li>)}</ul>;
}
function History({patient,embedded=false}) {
  const query=useQuery(`/training/sessions${patient?`?patient=${encodeURIComponent(patient)}`:''}`);
  return <>{!embedded&&<Title title="Історія тренувань">Виконані й перервані сесії та їхні звіти.</Title>}<Panel title={embedded?'Сесії пацієнта':'Сесії'}>
    <Alert message={query.error}/>
    {!query.error&&<SessionList items={query.value?.items} manageErrors={embedded&&Boolean(patient)}/>}
  </Panel></>;
}

function ExerciseSyncTag({exercise,query}) {
  const action=useAction();
  const row=query.value?.items?.find(item=>item.kind==='exercise'&&item.entity===exercise.id&&item.version===exercise.version);
  const label={pending:'Очікує синхронізації',synced:'Синхронізовано',error:'Помилка синхронізації'}[row?.status]??'Статус синхронізації недоступний';
  return <details className="exercise-sync-tag" data-status={row?.status}><summary>{label}</summary><p>Версія {exercise.version}. {row?.error??(row?.status==='synced'?'Повну копію збережено у хмарі.':'Передавання відбувається у фоні.')}</p>
    {row?.status==='error'&&<button type="button" className={outline} disabled={action.busy} onClick={()=>action.run(async()=>{await api('/library/sync',{method:'POST',body:{}});query.reload();})}>Повторити передавання</button>}<Alert message={query.error||action.error}/></details>;
}
function LibrarySynchronization() {
  const query=useQuery('/library/sync');
  const action=useAction();
  useEffect(()=>{const timer=setInterval(query.reload,5000);return ()=>clearInterval(timer);},[]);
  return <details><summary>Копії бібліотеки у хмарі</summary>
    <Alert message={query.error||action.error}/>
    <ul>{query.value?.items.map(row=><li key={`${row.kind}:${row.entity}:${row.version}`}>
      {row.kind==='exercise'?'Вправа':'Комплекс'} · {row.entity} · версія {row.version} · {{pending:'Очікує',synced:'Синхронізовано',error:'Помилка'}[row.status]}
    </li>)}</ul>
    <button className={outline} disabled={action.busy} onClick={()=>action.run(async()=>{await api('/library/sync',{method:'POST',body:{}});query.reload();})}>Повторити передавання</button>
  </details>;
}
function LibraryDeleteDialog({target,onClose,onDeleted}) {
  const dialog=useRef(null);
  const action=useAction();
  useEffect(()=>{dialog.current.showModal();},[]);
  const isExercise=target.kind==='exercise';
  return <dialog className="library-delete-dialog" ref={dialog} onCancel={event=>{event.preventDefault();if(!action.busy)onClose();}}>
    <form onSubmit={event=>{event.preventDefault();void action.run(async()=>{
      const result=await api(`/library/${isExercise?'exercises':'complexes'}/${target.item.id}`,{method:'DELETE'});
      onDeleted(result);
    });}}>
      <h2>Видалити {isExercise?'вправу':'комплекс'}?</h2><strong>{target.item.name}</strong>
      <p>{isExercise?'Усі входження цієї вправи буде прибрано з комплексів, призначень і результатів сесій пацієнтів. Інші вправи та їхні результати залишаться. Порожні комплекси й призначення буде видалено.':'Комплекс, його призначення, сесії та звіти буде видалено в пацієнтів. Самі вправи залишаться у вашій бібліотеці.'}</p>
      <p>Зачеплені активні сесії завершаться. Чернетки нарізання для змінених призначень буде скинуто. Перегляд відео сесій, у яких була видалена вправа, стане недоступним. Цю дію не можна скасувати з інтерфейсу.</p>
      <Alert message={action.error}/><div className="work-actions">
        <button type="button" className={outline} disabled={action.busy} onClick={onClose}>Скасувати</button>
        <button type="submit" className="button button-dark button-danger" disabled={action.busy}>{action.busy?'Видаляємо…':'Видалити'}</button>
      </div>
    </form>
  </dialog>;
}
function Library() {
  const [deleting,setDeleting]=useState(null);
  const [deletionNotice,setDeletionNotice]=useState('');
  const query=useQuery('/library');
  const synchronization=useQuery('/library/sync');
  useEffect(()=>{const timer=setInterval(synchronization.reload,10000);return ()=>clearInterval(timer);},[]);
  const {hash}=useLocation();
  const [search,setSearch]=useSearchParams();
  const [editor,setEditor]=useState(null);
  const [reference,setReference]=useState(null);
  const [selected,setSelected]=useState(null);
  const [draft,setDraft]=useState(null);
  const [categoryFilter,setCategoryFilter]=useState('all');
  const editorArea=useRef(null);
  const opened=useRef(null);
  const clearSelection=()=>{if(search.has('exercise')||search.has('complex'))setSearch({}, {replace:true,preventScrollReset:true});};
  const close=()=>{setEditor(null);setReference(null);setDraft(null);clearSelection();query.reload();};
  const cut=item=>{setEditor(item);setReference(null);setDraft(null);setSelected(null);};
  const edit=item=>{
    if (item.referenceReady&&item.windows&&item.views?.length) {
      setReference(item);setEditor(null);setDraft(null);setSelected(null);
    } else cut(item);
  };
  useEffect(()=>{
    const exerciseId=search.get('exercise'), complexId=search.get('complex');
    const request=exerciseId||complexId;
    if (!request) { opened.current=null; return; }
    if (opened.current===request) return;
    if (exerciseId==='new') { opened.current=request; edit({}); return; }
    if (!query.value) return;
    opened.current=request;
    if (exerciseId) {
      const item=query.value.exercises.find(x=>x.id===exerciseId);
      if (item) edit(item);
    } else {
      const item=query.value.complexes.find(x=>x.id===complexId);
      if (item) { setSelected(item);setEditor(null);setReference(null);setDraft(null); }
    }
  },[search,query.value]);
  useEffect(()=>{if(editor||reference||draft||selected)editorArea.current?.scrollIntoView({behavior:'smooth',block:'start'});},[editor,reference,draft,selected]);
  useEffect(()=>{
    if (hash==='#doctor-exercises'&&query.value) document.getElementById('doctor-exercises')?.scrollIntoView();
  },[hash,query.value]);
  if (editor||reference||draft||selected) return <div ref={editorArea} className="work-editor-area">
    {editor&&<ExerciseEditor key={editor.id||'new'} exercise={editor} onDraft={id=>{setDraft(id);setEditor(null);}} onClose={close}/>}
    {reference&&<PublishedReference key={reference.id} exercise={reference} onCut={()=>cut(reference)} onClose={close}/>}
    {draft&&<Draft key={draft} id={draft} onClose={close} onDraft={setDraft}/>}
    {selected&&<ComplexEditor key={selected.id||'new'} complex={selected} exercises={query.value?.exercises||[]} complexes={query.value?.complexes??[]}
      close={()=>{setSelected(null);clearSelection();}} saved={()=>{setSelected(null);clearSelection();query.reload();}}/>}
  </div>;
  return <><Title title="Бібліотека вправ"/><LibrarySynchronization/><Alert message={query.error}/>
    {deletionNotice&&<p className="work-notice" role="status">{deletionNotice}</p>}
    {deleting&&<LibraryDeleteDialog target={deleting} onClose={()=>setDeleting(null)} onDeleted={result=>{
      setDeleting(null);setDeletionNotice(result.message);query.reload();synchronization.reload();
      window.dispatchEvent(new Event('motionguard:library'));
    }}/>}
    {!query.value&&!query.error&&<p role="status">Завантажуємо бібліотеку…</p>}
    <Panel title="Комплекси"><div className="work-actions"><button className={button} onClick={()=>{setSelected({});setEditor(null);setDraft(null);}}>Створити комплекс</button>
      <ComplexCategoryMenu items={query.value?.complexes??[]} filter={categoryFilter} onFilter={setCategoryFilter} onSaved={query.reload}/></div>
      <p>У добірках AAOS збережені описи та дозування з джерел. Для автоматичного оцінювання підготуйте відеоеталон кожної вправи, перевірте критерії й збережіть оновлену версію комплексу. Навантаження для пацієнта визначає фахівець.</p>
      <div className="work-complex-grid">{query.value?.complexes.filter(group=>categoryFilter==='all'||categoryGroups(group).some(label=>categoryFilter==='category:'+label)).map(group=><article className="work-complex-card" key={group.id}>
        <div className="work-library-badges">{categoryLabels(group).map(label=><span key={label} className="work-library-badge complex-category-chip" data-category-color={group.categoryColors?.[label]||undefined}>{label}</span>)}{group.catalog&&<span className="work-library-badge">Добірка AAOS</span>}<span className={`work-library-badge ${group.ready?'ready':'pending'}`}>{group.ready?'Еталони готові':'Потрібні відеоеталони'}</span></div>
        <h3 className="complex-color-title" data-category-color={group.categoryColor||undefined}>{group.name}</h3>{group.description&&<p>{group.description}</p>}<p className="work-library-meta">Версія {group.version} · відеоеталони {group.readyCount??group.exercises.length}/{group.exercises.length}</p>
        {group.equipment&&<p><strong>Обладнання:</strong> {group.equipment}</p>}
        <ol className="work-complex-exercises">{complexSteps(group).map((step,index)=>{
          if (!step.exercise) return <li key={`rest-${index}`}><RestStepDescription step={step}/></li>;
          const item=group.exercises.find(exercise=>exerciseEntry(exercise)===(step.entryId??step.exercise));
          const latest=query.value.exercises.find(x=>x.id===item.id);
          return <li key={exerciseEntry(item)}><details><summary>{numberedExerciseNames(group.exercises).get(exerciseEntry(item))}</summary><ExerciseDescription exercise={item}/>
            {latest&&<button className={outline} onClick={()=>edit(latest)}>{latest.referenceReady?'Редагувати еталон':'Підготувати відеоеталон'}</button>}
          </details></li>;
        })}</ol>
        {group.source&&<p><a href={group.source.url} target="_blank" rel="noreferrer">Джерело: {group.source.publisher}</a></p>}
        <div className="work-actions"><button className={outline} onClick={()=>{setSelected(group);setEditor(null);setDraft(null);}}>Редагувати комплекс</button><button type="button" className={outline+' button-danger'} onClick={()=>setDeleting({kind:'complex',item:group})}>Видалити комплекс</button></div>
      </article>)}</div>
    </Panel>
    <div id="doctor-exercises"><Panel title="Усі вправи"><button className={button} onClick={()=>edit({})}>Додати вправу</button>
      <ul className="work-list work-exercise-list">{query.value?.exercises.map(item=><li key={item.id}>
        <details><summary><strong>{item.name}</strong><span className={`work-library-badge ${item.referenceReady?'ready':'pending'}`}>{item.referenceReady?`${item.dimension}D · версія ${item.version}`:'Потрібен відеоеталон'}</span></summary><ExerciseDescription exercise={item}/></details><ExerciseSyncTag exercise={item} query={synchronization}/>
        <div className="work-actions"><button className={outline} onClick={()=>edit(item)}>{item.referenceReady?'Редагувати еталон':'Підготувати відеоеталон'}</button><button type="button" className={outline+' button-danger'} onClick={()=>setDeleting({kind:'exercise',item})}>Видалити вправу</button></div>
      </li>)}</ul>
      {!!query.value?.drafts.length&&<><h3>Чернетки еталонів</h3><ul className="work-list">{query.value.drafts.map(x=><li key={x.id}><button className={outline} onClick={()=>{setDraft(x.id);setEditor(null);setSelected(null);}}>{x.name}</button></li>)}</ul></>}
    </Panel></div>
  </>;
}
function PublishedReference({exercise,onCut,onClose}) {
  const path=`/library/exercises/${exercise.id}/reference`;
  const query=useQuery(path);
  const action=useAction();
  const value=query.value;
  return <Panel>
    <Alert message={query.error||action.error}/>
    {!value&&!query.error&&<p role="status">Відкриваємо еталон…</p>}
    {value&&<ReferenceReview name={value.name} tracks={value.tracks} busy={action.busy} initialReview={value.review} savedDraft={value.savedDraft}
      onSaveDraft={(body,done)=>action.run(async()=>{await api(path,{method:'PATCH',body:{...body,version:value.version}});done();})}
      initialInstruction={value.instruction} initialType={value.exerciseType} initialPosition={value.startingPosition} initialMirror={value.mirror} editExisting onPublish={body=>action.run(async()=>{
        await api(path,{method:'POST',body:{...body,version:value.version}});onClose();
      })}/>}
    <div className="work-actions"><button className={outline} disabled={action.busy} onClick={onCut}>Змінити запис або нарізку</button>
      <button className={outline} disabled={action.busy} onClick={onClose}>Закрити</button></div>
  </Panel>;
}
function ExerciseDescription({exercise}) {
  return <div className="work-exercise-description">
    {exercise.englishName&&<p className="work-library-meta">{exercise.englishName}</p>}
    <p>{exercise.instruction}</p>
    {exercise.exerciseType==='static'&&<p><strong>Статична вправа.</strong> {(exercise.stages??[]).filter(stage=>stage.holdSeconds>0).map(stage=>`${stage.name} — ${stage.holdSeconds} с`).join(' · ')}</p>}
    {exercise.dosageText&&<p><strong>Дозування AAOS:</strong> {exercise.dosageText}.</p>}
    {exercise.equipment&&<p><strong>Обладнання:</strong> {exercise.equipment}.</p>}
    {exercise.source&&<p><a href={exercise.source.url} target="_blank" rel="noreferrer">{exercise.source.title}</a></p>}
  </div>;
}
function ComplexEditor({complex,exercises,complexes,close,saved}) {
  const [name,setName]=useState(complex.name||'');
  const [chosenCategories,setChosenCategories]=useState(()=>categoryLabels(complex));
  const [category,setCategory]=useState('');
  const [activeCategory,setActiveCategory]=useState(()=>categoryLabels(complex)[0]??'');
  const [description,setDescription]=useState(complex.description||'');
  const [steps,setSteps]=useState(()=>complexSteps({...complex,exercises:complex.exercises??[]}).map((step,index)=>({
    ...step,key:step.entryId??step.exercise??`rest-${index}`,
  })));
  const selection=steps.flatMap(step=>step.exercise?[step.exercise]:[]);
  const names=numberedExerciseNames(steps.flatMap(step=>step.exercise?[{
    id:step.exercise,entryId:step.key,name:exercises.find(item=>item.id===step.exercise)?.name??'Вправа',
  }]:[]));
  const [configurations,setConfigurations]=useState(complex.configurations??{});
  const [active,setActive]=useState(steps[0]?.key??'');
  const [search,setSearch]=useState('');
  const action=useAction();
  const categories=complexCategories(complexes);
  const existingColors=categoryColorMap(complexes);
  const colorFor=label=>existingColors.get(categoryColorKey(label))??null;
  const canAddCategory=category.trim()&&chosenCategories.length<12&&!chosenCategories.some(label=>categoryColorKey(label)===categoryColorKey(category));
  function addCategory() {
    if (!canAddCategory) return;
    const label=categories.find(item=>categoryColorKey(item)===categoryColorKey(category))??category.trim();
    setChosenCategories([...chosenCategories,label]);setActiveCategory(label);setCategory('');
  }
  const activeStep=steps.find(step=>step.key===active);
  const selected=exercises.find(item=>item.id===activeStep?.exercise);
  const selectedRest=steps.find(step=>step.key===active&&!step.exercise);
  const available=exercises.filter(item=>item.name.toLocaleLowerCase('uk').includes(search.trim().toLocaleLowerCase('uk')));
  function move(index,step) {
    const copy=[...steps];
    [copy[index],copy[index+step]]=[copy[index+step],copy[index]];
    setSteps(copy);
  }
  function remove(id,index) {
    const remaining=steps.filter(item=>item.key!==id);
    setSteps(remaining);
    if (active===id) setActive(remaining[Math.min(index,remaining.length-1)]?.key??'');
  }
  function changeRest(field,value) {
    setSteps(current=>current.map(step=>step.key===active?{...step,[field]:value}:step));
  }
  function submit(event) {
    event.preventDefault();
    const chosen=Object.fromEntries(Object.entries(configurations).filter(([id])=>steps.some(step=>step.exercise&&step.key===id)));
    void action.run(async()=>{
      const sequence=steps.map(step=>step.exercise?{exercise:step.exercise,...(step.entryId?{entryId:step.entryId}:{})}:
        {restSeconds:Number(step.restSeconds),description:step.description});
      await api('/library/complexes',{method:'POST',body:{id:complex.id,name,categories:chosenCategories,description,steps:sequence,exercises:selection,configurations:chosen}});
      saved();
    });
  }
  return <Panel heading="h1" title={complex.id?'Редагувати комплекс':'Новий комплекс'}>
    <Alert message={action.error}/>
    <form className="complex-builder" onSubmit={submit}>
      <section className="complex-builder-card" aria-label="Дані комплексу">
        <div className="complex-builder-fields">
          <label>Назва комплексу<input required value={name} onChange={event=>setName(event.target.value)} maxLength={120}/></label>
          <div className="complex-category-input"><label>Додати категорію<input value={category} list="complex-category-options" onChange={event=>setCategory(event.target.value)} maxLength={60}
            onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();addCategory();}}}/></label>
          <button type="button" className={outline} disabled={!canAddCategory} onClick={addCategory}>Додати</button>
          <datalist id="complex-category-options">{categories.filter(Boolean).map(value=><option key={value} value={value}/>)}</datalist></div>
        </div>
        {!!chosenCategories.length&&<ul className="complex-category-tags" aria-label="Категорії комплексу">{chosenCategories.map(label=><li key={label}>
          <button type="button" className="complex-category-chip" data-category-color={colorFor(label)||undefined} aria-pressed={label===activeCategory}
            onClick={()=>setActiveCategory(label)}>{label}{label===chosenCategories[0]?' · Основна':''}</button>
          <button type="button" className="complex-category-remove" aria-label={'Прибрати категорію '+label} onClick={()=>{
            const remaining=chosenCategories.filter(item=>item!==label);
            setChosenCategories(remaining);if(activeCategory===label)setActiveCategory(remaining[0]??'');
          }}>×</button></li>)}</ul>}
        {activeCategory&&activeCategory!==chosenCategories[0]&&<button type="button" className={outline} onClick={()=>
          setChosenCategories([activeCategory,...chosenCategories.filter(label=>label!==activeCategory)])}>Зробити основною</button>}
        <label>Опис комплексу<textarea rows={3} maxLength={1000} value={description} onChange={event=>setDescription(event.target.value)}/></label>
      </section>
      <div className="complex-builder-columns">
        <section className="complex-builder-card">
          <div className="complex-builder-heading"><h2>У комплексі</h2><span>Вправ {selection.length} / 12</span></div>
          <button type="button" className={outline} disabled={steps.length>=24} onClick={()=>{
            const key='rest-'+crypto.randomUUID();
            setSteps([...steps,{key,restSeconds:30,description:''}]);setActive(key);
          }}>Додати відпочинок</button>
          {!steps.length&&<p>Знайдіть вправу в бібліотеці та додайте її.</p>}
          <ol className="complex-builder-order">{steps.map((step,index)=>{
            const id=step.key;
            const item=exercises.find(exercise=>exercise.id===step.exercise);
            const label=step.exercise?names.get(id):'Відпочинок';
            return <li key={id} data-active={id===active}>
              <button type="button" className="complex-builder-exercise" aria-pressed={id===active} onClick={()=>setActive(id)}>
                <span>{index+1}</span><strong>{label}</strong>{step.exercise?!item?.referenceReady&&<small>Потрібен відеоеталон</small>:
                  <small>{step.restSeconds} с</small>}</button>
              <div className="complex-builder-row-actions">
                <button className={outline} type="button" aria-label={'Перемістити вище · '+label} disabled={index===0} onClick={()=>move(index,-1)}>↑</button>
                <button className={outline} type="button" aria-label={'Перемістити нижче · '+label} disabled={index===steps.length-1} onClick={()=>move(index,1)}>↓</button>
                <button className={outline} type="button" onClick={()=>remove(id,index)}>Прибрати</button>
              </div>
            </li>;
          })}</ol>
          {selectedRest&&<section className="complex-builder-config" aria-label="Налаштування відпочинку">
            <h3>Відпочинок</h3>
            <label>Тривалість, с<input type="number" min="1" max="600" required value={selectedRest.restSeconds}
              onChange={event=>changeRest('restSeconds',event.target.value)}/></label>
            <label>Опис відпочинку<textarea rows={2} maxLength={500} value={selectedRest.description}
              onChange={event=>changeRest('description',event.target.value)}/></label>
          </section>}
          {selected&&<section className="complex-builder-config" aria-label="Налаштування вибраної вправи">
            <h3>{names.get(active)}</h3>
            <TrainingSettings exercise={selected} configuration={configurations[active]}
              onChange={(key,value)=>setConfigurations(current=>({...current,[active]:{...current[active],[key]:value}}))}/>
          </section>}
        </section>
        <section className="complex-builder-card">
          <h2>Додати з бібліотеки</h2>
          <label>Пошук вправи<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Назва вправи"/></label>
          {!available.length&&<p>Вправ не знайдено.</p>}
          <ul className="complex-builder-picker">{available.map(item=><li key={item.id}>
            <div><strong>{item.name}</strong>{!item.referenceReady&&<small>Потрібен відеоеталон</small>}</div>
            <button type="button" className={outline} aria-label={'Додати · '+item.name} disabled={selection.length>=12||steps.length>=24}
              onClick={()=>{
                const entryId=selection.includes(item.id)?'entry-'+crypto.randomUUID():undefined;
                const key=entryId??item.id;
                setSteps([...steps,{key,exercise:item.id,entryId}]);setActive(key);
              }}>Додати</button>
          </li>)}</ul>
        </section>
      </div>
      <div className="work-actions"><button type="submit" className={button} disabled={action.busy||!selection.length}>Зберегти комплекс</button><button type="button" className={outline} onClick={close}>Закрити</button></div>
    </form>
  </Panel>;
}

function ExerciseEditor({exercise,onDraft,onClose}) {
  const uploadedFiles=useRef(new Map());
  const uploading=useRef(false);
  const action=useAction();
  const details=useRef(null);
  const marking=useRef(null);
  const [mode,setMode]=useState(exercise.id&&exercise.videoIds?.length?'offline':'');
  const [files,setFiles]=useState([null,null]);
  const [status,setStatus]=useState('');
  const [name,setName]=useState(exercise.name||'');
  const sourceVideos=exercise.videoIds??[];
  const existing=mode==='offline'?[0,1].map(view=>sourceVideos[(exercise.viewIndices??sourceVideos.map((_,index)=>index)).indexOf(view)]):[];
  const capturing=mode==='live'&&!files[0];
  function changeMode(next) {
    if (next===mode) return;
    setMode(next);
    setFiles([null,null]);
  }
  function recorded(clips) {
    setFiles([clips[0]??null,clips[1]??null]);
    requestAnimationFrame(()=>marking.current?.scrollIntoView({block:'start'}));
  }
  function analyze({repeats,viewOffsets,viewIndices,stageZero,exerciseType,holdDurations}) {
    if (!details.current.reportValidity()||action.busy||uploading.current) return;
    uploading.current=true;
    void action.run(async()=>{
      setStatus('Завантажуємо відео…');
      try {
        const results=await Promise.allSettled(viewIndices.map(index=>
          files[index]?(uploadedFiles.current.get(files[index])??uploadRecording('/library/media',files[index]).then(id=>{
            uploadedFiles.current.set(files[index],id);return id;
          })):existing[index]));
        const failure=results.find(result=>result.status==='rejected');
        if (failure) throw failure.reason;
        const videoIds=results.map(result=>result.value);
        setStatus('Запускаємо аналіз відео…');
        const draft=await api('/library/references',{method:'POST',body:{
          name,exercise:exercise.id,videoIds,repeats,viewOffsets,viewIndices,stageZero,exerciseType,holdDurations,
        }});
        onDraft(draft.id);
      } finally {uploading.current=false;setStatus('');}
    });
  }
  return <Panel heading="h1" title={exercise.id?'Редагувати вправу':'Нова вправа'}>
    <ModeSwitch mode={mode} onChange={changeMode} disabled={action.busy}/>
    {mode&&<>
      <form ref={details} onSubmit={event=>event.preventDefault()}>
        <label>Назва<input required maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></label>
      </form>
      {capturing?<Suspense fallback={<p>Відкриваємо камери…</p>}><PairedReferenceCapture onRecorded={recorded} onCancel={onClose}/></Suspense>:
        <div ref={marking} className="reference-marking"><ReferenceTimeline key={mode} exercise={mode==='offline'?exercise:{}}
          files={files} urls={existing.map(id=>id?'/api/library/media/'+id:null)} live={mode==='live'} disabled={action.busy}
          onFile={(view,file)=>setFiles(current=>current.map((item,index)=>index===view?file:item))}
          onAnalyze={analyze} onReset={()=>setFiles([null,null])}/></div>}
    </>}
    <Alert message={action.error}/>{status&&<p role="status"><span className="upload-spinner" aria-hidden="true"/>{status}</p>}
    {!capturing&&<button type="button" className={outline} onClick={onClose} disabled={action.busy}>Закрити</button>}
  </Panel>;
}
function useProgress(path,shouldPoll) {
  const [value,setValue]=useState(null);
  const [error,setError]=useState('');
  const [version,refresh]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    let timer;
    async function tick() {
      try {
        const next=await api(path,{signal:ctrl.signal});
        if (ctrl.signal.aborted) return;
        setValue(next); setError('');
        if (shouldPoll(next)) timer=setTimeout(tick,1700);
      } catch(err) {
        if (err.name!=='AbortError') {
          setError(err.message);
          if (err.status >= 500 || !err.status) timer=setTimeout(tick,3500);
        }
      }
    }
    void tick();
    return()=>{ctrl.abort();clearTimeout(timer);};
  },[path,shouldPoll,version]);
  return {value,error,reload:()=>refresh(current=>current+1)};
}
const draftPending=x=>['queued','running'].includes(x.status);
const reportPending=x=>['active','queued'].includes(x.status);
function Draft({id,onClose,onDraft}) {
  const {value,error}=useProgress('/library/references/'+id,draftPending);
  const action=useAction();
  function publish(body) {
    void action.run(async()=>{await api('/library/references/'+id+'/publish',{method:'POST',body});onClose();});
  }
  function reanalyze() {
    void action.run(async()=>{const next=await api(`/library/references/${id}/reanalyze`,{method:'POST',body:{}});onDraft(next.id);});
  }
  return <Panel heading="h1" title={value?.tracks?undefined:'Редактор еталона'}>
    <Alert message={error||action.error||value?.error}/>
    {!value&&!error&&<p>Завантажуємо записи…</p>}
    {value&&draftPending(value)&&<MotionProcessing progress={value.progress}/>}
    {value?.status==='done'&&(value.tracks ? <ReferenceReview name={value.name} tracks={value.tracks} busy={action.busy} onPublish={publish} savedDraft={value.savedDraft}
      onSaveDraft={(body,done)=>action.run(async()=>{await api('/library/references/'+id,{method:'PATCH',body});done();})}
      onReanalyze={value.canReanalyze?reanalyze:undefined} initialReview={value.review} initialInstruction={value.instruction}
      initialType={value.exerciseType} initialPosition={value.startingPosition} initialMirror={value.mirror}/>
      : <button className={button} disabled={action.busy} onClick={()=>publish({})}>Опублікувати еталон</button>)}
    {action.error&&<p className="work-alert" role="status">{action.error}</p>}
    <div className="work-actions"><button className={outline} disabled={action.busy} onClick={onClose}>Закрити</button>{value&&value.status!=='published'&&
      <button className={outline} disabled={action.busy} onClick={()=>action.run(async()=>{await api('/library/references/'+id,{method:'DELETE'});onClose();})}>Скасувати чернетку</button>}</div>
  </Panel>;
}
function offlinePhases(exercise,view) {
  const needed=offlineExerciseViews(exercise);
  if (needed.length&&!needed.includes(view)) return [];
  return (exercise.views?.[view]?.phases??(view?exercise.sidePlanarPhases:
    exercise.dimension===2?exercise.phases:exercise.planarPhases)??[]).filter(Boolean);
}
function Offline({id}) {
  const query=useQuery('/training/assignments/'+id);
  const draftPath=`/training/assignments/${id}/offline-draft`;
  const saved=useQuery(draftPath);
  const navigate=useNavigate();
  const plan=query.value?.item.plan;
  const action=useAction();
  const [files,setFiles]=useState([null,null]);
  const [uploads,setUploads]=useState([null,null]);
  const [tab,setTab]=useState('upload');
  const uploading=useRef(false);
  const [generations,setGenerations]=useState([0,0]);
  const [durations,setDurations]=useState([0,0]);
  const [offsets,setOffsets]=useState([0,0]);
  const [markings,setMarkings]=useState([{},{}]);
  const [open,setOpen]=useState(0);
  const [view,setView]=useState(null);
  const [status,setStatus]=useState('');
  const [notice,setNotice]=useState('');
  const [chosenViews,setChosenViews]=useState([0,1]);
  const views=offlinePlanViews(plan).filter(view=>chosenViews.includes(view));
  const exercises=plan?.exercises??[];
  const uploaded=views.every(index=>uploads[index]);
  const readyToUpload=views.every(index=>uploads[index]||files[index]);

  function changeFile(index,file) {
    setFiles(current=>current.map((item,i)=>i===index?file:item));
    setUploads(current=>current.map((item,i)=>i===index?null:item));
    setGenerations(current=>current.map((item,i)=>i===index?item+1:item));
    setDurations(current=>current.map((item,i)=>i===index?0:item));
    setOffsets(current=>current.map((item,i)=>i===index?0:item));
    setMarkings(current=>current.map((item,i)=>i===index?{}:item));
    action.clearError();
  }
  function upload(event) {
    event.preventDefault();
    if (uploading.current||!readyToUpload) return;
    uploading.current=true;
    void action.run(async()=>{
      setStatus('Завантажуємо відео…');
      try {
        const results=await Promise.allSettled(views.map(index=>uploads[index]??uploadRecording('/training/media',files[index])));
        setUploads(current=>current.map((item,index)=>{
          const result=results[views.indexOf(index)];
          return result?.status==='fulfilled'?result.value:item;
        }));
        const failure=results.find(result=>result.status==='rejected');
        if (failure) throw failure.reason;
        setTab('cut');
      } finally {uploading.current=false;setStatus('');}
    });
  }
  function saveDraft() {
    if (!uploaded||action.busy) return;
    void action.run(async()=>{
      await api(draftPath,{method:'PUT',body:{
        planKey:query.value.planKey,videoIds:views.map(index=>uploads[index]),viewIndices:views,
        offsets:views.map(index=>offsets[index]),markings:views.map(index=>markings[index]),
      }});
      saved.reload();
      setNotice('Чернетку збережено.');
    });
  }
  function resumeDraft(draft) {
    const samePlan=draft.planKey===query.value.planKey;
    const savedViews=draft.viewIndices??draft.videoIds.map((_,index)=>index);
    setChosenViews(savedViews);
    const restored=values=>[0,1].map(view=>values?.[savedViews.indexOf(view)]);
    setFiles([null,null]);
    setUploads(restored(draft.videoIds).map(value=>value??null));
    setDurations([0,0]);
    setOffsets(restored(draft.offsets).map(value=>value??0));
    setMarkings(samePlan?restored(draft.markings).map(value=>value??{}):[{},{}]);
    setGenerations(current=>current.map(value=>value+1));
    setOpen(0);setView(null);
    action.clearError();
    setNotice(samePlan?'Чернетку відкрито.':'Комплекс змінився. Відео відкрито, межі потрібно розмітити заново.');
    if (savedViews.length) setTab('cut');
  }
  function rowsFor(exercise,index,phases) {
    return markings[index][exerciseEntry(exercise)]??Array.from({length:exercise.repetitions},()=>Array(phases.length+1).fill(null));
  }
  const exercise=exercises[open];
  const names=numberedExerciseNames(exercises);
  const eligible=exercise?views.filter(index=>offlinePhases(exercise,index).length):[];
  const activeView=eligible.includes(view)?view:eligible[0];
  const entry=exercise&&exerciseEntry(exercise);
  const trackRows=[0,1].map(index=>exercise?rowsFor(exercise,index,offlinePhases(exercise,index)):[]);
  const linked=views.length===2&&view===null;
  function updateRows(snapshot) {
    setMarkings(current=>current.map((item,index)=>snapshot[index]?{...item,[entry]:snapshot[index]}:item));
  }
  const tracks=views.map(index=>{
    const fragments=[];
    let partial=false,unfinished=false;
    exercises.forEach((exercise,exerciseIndex)=>{
      const phases=offlinePhases(exercise,index);
      if (!phases.length) return;
      const repeats=offlineRepeats(rowsFor(exercise,index,phases),durations[index]);
      if (repeats===null) {unfinished=true;return;}
      partial ||= repeats.length<exercise.repetitions;
      fragments.push(...repeats.map(repeat=>({...repeat,exercise:exerciseIndex})));
    });
    fragments.sort((a,b)=>a.start-b.start);
    return {fragments,partial,unfinished,overlaps:fragments.some((item,i)=>i>0&&item.start<fragments[i-1].end)};
  });
  const overlap=tracks.some(track=>track.overlaps);
  const markedDuration=tracks.flatMap(track=>track.fragments).reduce((sum,item)=>sum+item.end-item.start,0);
  const canAnalyze=!overlap&&markedDuration<=1200.0001&&tracks.every((track,index)=>
    uploads[views[index]]&&track.fragments.length>0&&!track.unfinished);
  function start(event) {
    event.preventDefault();
    if (!canAnalyze||action.busy) return;
    if (tracks.some(track=>track.partial)&&!window.confirm('Деякі заплановані повтори не розмічено. Проаналізувати завершені фрагменти?')) return;
    void action.run(async()=>{
      setStatus('Запускаємо аналіз…');
      try {
        const {id:session}=await api('/training/sessions',{method:'POST',body:{
          assignment:id,mode:'offline',videoIds:views.map(index=>uploads[index]),views:tracks.map(track=>track.fragments),viewIndices:views,planKey:query.value.planKey,
        }});
        navigate('/cabinet/reports/'+session);
      } finally {setStatus('');}
    });
  }
  const picker=exercise&&<header className="offline-exercise-header">
    <label>Вправа<select value={open} disabled={action.busy} onChange={event=>{setOpen(Number(event.target.value));setView(null);}}>
      {exercises.map((item,index)=><option key={exerciseEntry(item)} value={index}>{names.get(exerciseEntry(item))}</option>)}
    </select></label>
    {views.length===2&&<label>Нарізка доріжок<select value={linked?'both':view??0} disabled={action.busy}
      onChange={event=>setView(event.target.value==='both'?null:Number(event.target.value))}>
      <option value="both">Разом</option>
      {views.map(index=><option key={index} value={index}>{viewLabels[index===0?'front':'side']}</option>)}
    </select></label>}
  </header>;
  return <><Title title={plan?.name||'Сесія'}/><ModeSwitch id={id}/><Alert message={query.error}/>{plan&&<>
    <div className="work-choice" role="group" aria-label="Крок офлайн-сесії">
      <button type="button" aria-pressed={tab==='upload'} disabled={action.busy} onClick={()=>{action.clearError();setTab('upload');}}>Відео</button>
      <button type="button" aria-pressed={tab==='cut'} disabled={action.busy||!uploaded}
        onClick={()=>{action.clearError();setTab('cut');}}>Нарізка</button>
    </div>
    {notice&&<p className="work-notice" role="status">{notice}</p>}
    {tab==='upload'?<>
      <Panel title="Порядок вправ"><SessionExerciseList plan={plan} assignment={id}/></Panel>
      <Panel title="Завантаження відео"><form onSubmit={upload} className="offline-marking">
        {offlinePlanViews(plan).map(view=><label key={view}><input type="checkbox" checked={views.includes(view)} onChange={event=>{
          if(event.target.checked)setChosenViews(current=>[...current,view]);
          else if(views.length>1)setChosenViews(current=>current.filter(item=>item!==view));
        }}/>{viewLabels[view===0?'front':'side']}</label>)}
        {saved.value?.draft&&<div className="work-actions">
          <button type="button" className={outline} disabled={action.busy} onClick={()=>resumeDraft(saved.value.draft)}>
            Відкрити чернетку
          </button>
          <small>Збережено {new Date(saved.value.draft.updated).toLocaleString('uk-UA')}</small>
        </div>}
        <div className="reference-files">{views.map(index=><label key={index}>{viewLabels[index===0?'front':'side']}
        <input type="file" accept="video/mp4,video/webm,.mp4,.webm" disabled={action.busy}
          onChange={event=>changeFile(index,event.target.files[0]??null)}/>
        {files[index]?<small>{files[index].name}</small>:uploads[index]&&<small>Відео з чернетки</small>}
        </label>)}</div>
        <Alert message={action.error||saved.error}/>
        {status&&<p role="status">{status}</p>}
        <button type="submit" className={button} disabled={action.busy||!readyToUpload}>
          {uploaded?'До нарізки':'Завантажити й перейти до нарізки'}
        </button>
      </form></Panel>
    </>:<Panel title="Нарізка записів">
    <form onSubmit={start} className="offline-marking">
      {exercise&&(eligible.length?<ReferenceTimeline key={generations.join('-')} exercise={{}}
        files={files} urls={uploads.map(video=>video?`/api${draftPath}/video/${video}`:null)} disabled={action.busy}
        marking={{exerciseType:exercise.exerciseType,entry,view:activeView,linked,modeView:view,rows:trackRows[activeView],trackRows,offsets,onOffsets:setOffsets,
          trackPhases:[0,1].map(index=>offlinePhases(exercise,index)),active:views,edited:linked?eligible:eligible.filter(index=>index===(view??activeView)),
          repeatHeader:<>{picker}<div className="offline-exercise-progress">{eligible.map(item=>{
            const repeatCount=offlineRepeats(rowsFor(exercise,item,offlinePhases(exercise,item)),durations[item])?.length;
            return <span key={item}>{viewLabels[item===0?'front':'side']} · {repeatCount===undefined?'перевірте межі':`${repeatCount} / ${exercise.repetitions}`}</span>;
          })}</div></>,
          onDuration:(index,duration)=>setDurations(current=>current[index]===duration?current:
            current.map((value,i)=>i===index?duration:value)),
          onChange:updateRows,
        }}/>:<section>{picker}<p>Для вправи потрібен відеоеталон.</p></section>)}
      <Alert message={action.error||(overlap?'Фрагменти різних вправ на одному відео перетинаються. Уточніть їхні межі.':
        markedDuration>1200.0001?'Сумарна тривалість розмітки має бути до 20 хв.':'')}/>
      {status&&<p role="status">{status}</p>}
      <div className="work-actions">
        <button type="button" className={outline} disabled={action.busy||!uploaded} onClick={saveDraft}>Зберегти чернетку</button>
        <button type="submit" className={button} disabled={action.busy||!canAnalyze}>Проаналізувати заняття</button>
      </div>
    </form>
  </Panel>}</>}</>;
}
function LiveStart({id}) {
  const query=useQuery(`/training/assignments/${id}`);
  const navigate=useNavigate(), action=useAction();
  const plan=query.value?.item.plan;
  return <><Title title={plan?.name||'Сесія'}/><ModeSwitch id={id}/><Alert message={query.error||action.error}/>{plan&&<Panel title="Перед початком">
    <SessionExerciseList plan={plan} assignment={id}/>
    <button className={button} disabled={action.busy} onClick={()=>{
      void action.run(async()=>{const result=await api('/training/sessions',{method:'POST',body:{assignment:id,mode:'live',planKey:query.value.planKey}});navigate(`/cabinet/reports/${result.id}`);});
    }}>Відкрити сесію</button></Panel>}</>;
}
function TrainingReport({id,account}) {
  const [search]=useSearchParams();
  const {value,error,reload}=useProgress(`/training/sessions/${id}`,reportPending);
  const [showLive,setShowLive]=useState(false);
  useEffect(()=>{
    if (value?.mode!=='live'||account.role!=='patient') return;
    if (value.status==='active') {setShowLive(true);return;}
    const timer=setTimeout(()=>setShowLive(false),value.status==='completed'?4800:0);
    return ()=>clearTimeout(timer);
  },[value?.status,value?.mode,account.role]);
  if (!value) return <><Title title="Сесія"/><Alert message={error}/>{!error&&<p>Завантажуємо сесію…</p>}</>;
  if (value.report&&!showLive) return <><Alert message={error||value.error}/><ReportDetails key={id} data={value}
    doctor={account.role==='doctor'} managing={account.role==='doctor'&&search.get('view')==='errors'}/></>;
  return <><Title title={value.planName}>{[value.patientName,value.mode==='live'?'Онлайн-сесія':'Офлайн-сесія',statuses[value.status]].filter(Boolean).join(' · ')}</Title><Alert message={error||value.error}/>
    {value.day&&<p className="report-scheduled">Заплановано на {dateLabel.format(localDate(value.day))}{value.ended&&` · Завершено ${new Date(value.ended).toLocaleString('uk-UA')}`}</p>}
    {account.role==='doctor'&&<Link className="patient-text-link" to={`/cabinet/patients/${value.patient}`}>Детальна статистика пацієнта</Link>}
    {showLive && <LiveRun key={id} initial={value} onStop={reload}/>}
    {value.status==='queued' && <Panel title="Аналіз відео"><MotionProcessing progress={value.progress} label="Формуємо звіт"/>
      {account.role==='patient'&&<Stop id={id} mode={value.mode} onStop={reload}/>}</Panel>}
    {['failed','cancelled','interrupted'].includes(value.status)&&account.role==='patient'&&<div className="work-actions"><Link to="/cabinet/calendar" className={outline}>До календаря</Link></div>}
  </>;
}
function Stop({id,mode,onStop}) {
  const action=useAction();
  return <><button className={outline} disabled={action.busy} onClick={()=>{if(window.confirm(mode==='live'?'Достроково завершити сесію?':'Скасувати аналіз?'))void action.run(async()=>{await api(`/training/sessions/${id}/stop`,{method:'POST',body:{}});onStop?.();});}}>{mode==='live'?'Завершити достроково':'Скасувати аналіз'}</button><Alert message={action.error}/></>;
}
function LiveRun({initial,onStop}) {
  const [activeViews,setActiveViews]=useState(initial.live?.activeViews??[]);
  const [status,setStatus]=useState(initial);
  const [ready,setReady]=useState(false);
  const [audio,setAudio]=useState(true);
  const [showBounds,setShowBounds]=useState(false);
  const [setupConfirmed,setSetupConfirmed]=useState(Boolean(initial.live&&
    (initial.live.stage!=='demo'||initial.live.index>0||initial.live.restUntil)));
  const [demoComplete,setDemoComplete]=useState(null);
  const [toast,setToast]=useState('');
  const [history,setHistory]=useState(false);
  const starting=useRef(false);
  const spoken=useRef(initial.stageNotices?.at(-1)?.id??0), timer=useRef(null), cueSpeech=useRef(null);
  const action=useAction();
  function accept(next) {
    setStatus(old=>old.status!=='active'||next.status==='active'&&(old.live?.revision||0)>(next.live?.revision||0)?old:next);
  }
  useEffect(()=>{accept(initial);},[initial]);
  const live=status.live,exercise=live?.current,stage=live?.keyStages;
  const pause=stage?.pause;
  const help=stage?.help;
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{
    if (!live?.restUntil&&!pause?.resumeAt) return;
    const update=()=>setClock(Date.now());
    update();
    const timer=setInterval(update,150);
    return ()=>clearInterval(timer);
  },[live?.restUntil,pause?.resumeAt]);
  const remaining=Math.max(0,(live?.restUntil??0)-clock);
  const resting=Boolean(live?.restUntil&&live.rest);
  const progress=stage?.steps?.length||0,demonstration=live?.stage==='demo';
  const setup=demonstration&&!resting&&(!ready||!setupConfirmed);
  const previewPlan=useQuery(setup?`/training/assignments/${status.assignment}?session=${status.id}`:null);
  const setupPlan=previewPlan.value?.item?.plan;
  const planViews=setupPlan?offlinePlanViews(setupPlan).map(index=>index?'side':'front'):[];
  const planViewKey=planViews.join(',');
  useEffect(()=>{if(setup&&planViews.length)setActiveViews(current=>{
    const next=current.filter(view=>planViews.includes(view));
    return initial.live?.activeViews?.length&&next.length?next:planViews;
  });},[planViewKey,setup]);
  const practice=Boolean(live&&!demonstration&&!resting);
  const evaluatedViews=stage?.attempts?.filter(item=>item.evaluated).map(item=>item.view)??[];
  const visibleViews=practice&&evaluatedViews.length?activeViews.filter(view=>evaluatedViews.includes(view)):activeViews;
  const awaitingCue=practice&&Boolean(stage?.awaitingCue);
  const walkthrough=awaitingCue&&stage.repeat===1;
  const stageRules=[0,1].map(view=>{
    const track=exercise?.views?.[view],phases=track?.phases;
    const from=phases?.[progress-1]?.frame??-1,end=phases?.[progress]?.frame??24;
    return (track?.accents||[]).filter(note=>note.scope==='interval'?note.frame<end&&note.endFrame>from:note.frame>=from&&note.frame<=end);
  });
  const accommodations=exercise?.accommodations;
  const accents=stageRules.map(notes=>notes.map(note=>({...note,joints:note.joints.filter(joint=>
    jointAccommodation(joint,accommodations)!=='absent')})).filter(note=>note.joints.length));
  const showStageExample=!demonstration&&exercise?.views?.some((track,view)=>track.frames?.length&&accents[view]?.length);
  const phase=exercise?.views?.[0]?.phases?.[progress]??exercise?.planarPhases?.[progress]??exercise?.phases?.[progress];
  const tempoView=stage?.attempts.find(attempt=>attempt.evaluated&&isMovementStage(exercise,attempt.view==='side'?1:0,progress))?.view;
  const tempoPhase=tempoView==='side'?(exercise.views?.[1]?.phases?.[progress]??exercise.sidePlanarPhases?.[progress]):tempoView?phase:null;
  const expectedSeconds=stageTempoDuration(tempoPhase,exercise?.tempo);
  const stageName=phase?.name??`Етап ${progress+1}`;
  const stageDescription=exercise?.stages?.find(item=>item.frame===phase?.frame)?.description??phase?.description;
  const stageHints=stageRules.flat().filter(note=>note.label&&!note.mirrorOf&&
    note.joints.every(joint=>!jointAccommodation(joint,accommodations))).map(note=>note.label.trim());
  const cue=[stageName,...(phase?.holdSeconds>0?[`Утримуйте положення ${phase.holdSeconds} секунд.`]:[]),...(walkthrough?[stageDescription,...stageHints,stageCountAnnouncement(expectedSeconds)]:[])].filter(Boolean);
  const cueText=[...new Set(cue.map(line=>mirrorBodyWords(line)))].map(line=>/[.!?]$/.test(line)?line:line+'.').join(' ');
  const stageDuration=Math.max(0,stageTempoDuration(phase,exercise?.tempo)||0,...(exercise?.views??[]).map((track,view)=>accents[view]?.length?
    stageTempoDuration(track?.phases?.[progress],exercise.tempo)||0:0));
  const [cueError,setCueError]=useState('');
  const [cueRetry,setCueRetry]=useState(0);
  const [repeatPrompt,setRepeatPrompt]=useState(false);
  useEffect(()=>{
    if (!audio||setup||awaitingCue||demonstration||resting) cueSpeech.current?.abort();
    const notices=(status.stageNotices||[]).filter(item=>item.id>spoken.current);
    if (notices.length) spoken.current=notices.at(-1).id;
    if (setup||awaitingCue||demonstration&&!resting) {clearTimeout(timer.current);setToast('');return;}
    const lines=notices.map(item=>item.text);
    const boundary=notices.some(item=>!item.warning||item.priority);
    if (!lines.length) return;
    const message=lines.join(' ');
    clearTimeout(timer.current);setToast(message);
    timer.current=setTimeout(()=>setToast(''),5500);
    if (audio&&(boundary||!cueSpeech.current)) {
      cueSpeech.current?.abort();
      const cue=new AbortController();
      cueSpeech.current=cue;
      speakReferenceRule(message,cue.signal).catch(()=>{}).finally(()=>{
        if (cueSpeech.current===cue) cueSpeech.current=null;
      });
    }
  },[status.stageNotices,audio,resting,setup,awaitingCue,demonstration]);
  useEffect(()=>()=>{clearTimeout(timer.current);cueSpeech.current?.abort();},[]);
  function start(prepareOnly=false){
    if (starting.current) return;
    starting.current=true;
    void action.run(async()=>{
      try {
        const result=await api('/training/sessions/'+status.id+'/begin',{method:'POST',body:{separate:true,guided:true,prepareOnly,exerciseIndex:live.index,activeViews}});
        setSetupConfirmed(true);accept(result);
      } finally {starting.current=false;}
    });
  }
  const demoReady=ready&&setupConfirmed&&!resting&&demonstration&&Boolean(exercise);
  useEffect(()=>{
    if (demoReady&&demoComplete===live.index) start();
  },[demoReady,demoComplete,live?.index]);
  useEffect(()=>{
    if (!awaitingCue) return;
    setCueError('');setRepeatPrompt(false);
    const controller=new AbortController(), {signal}=controller;
    let delay;
    async function guide() {
      await Promise.all([
        new Promise(resolve=>{delay=setTimeout(resolve,walkthrough?Math.max(1200,stageDuration*1000):550);}),
        audio?speakReferenceRule(cueText,signal).catch(()=>{}):null,
      ]);
      if (signal.aborted) return;
      if (walkthrough&&stage.evaluated) {
        setRepeatPrompt(true);
        if (audio) await speakReferenceRule('Тепер повторіть рух.',signal).catch(()=>{});
      }
      if (signal.aborted) return;
      try {
        const next=await api('/training/sessions/'+status.id+'/stage-ready',{method:'POST',signal,
          body:{exerciseIndex:live.index,stageIndex:progress,repeat:stage.repeat}});
        accept(next);
        if (walkthrough&&stage.evaluated) {
          clearTimeout(timer.current);
          setToast('Тепер повторіть рух.');
          timer.current=setTimeout(()=>setToast(''),2400);
        }
      } catch (error) {if (!signal.aborted) setCueError(error.message);}
    }
    void guide();
    return ()=>{controller.abort();clearTimeout(delay);};
  },[awaitingCue,walkthrough,stageDuration,audio,cueText,status.id,live?.index,progress,stage?.repeat,stage?.evaluated,cueRetry]);
  if ((!exercise&&!resting)||status.status!=='active') return <><MotionProcessing label="Формуємо звіт"/>
    {toast&&<p className="session-toast" role="status">{toast}</p>}</>;
  const videoId=exercise?.videoIds?.[0];
  const clip=exercise?.windows?.[0]?.[0];
  const referenceUrl=videoId&&`/api/training/assignments/${status.assignment}/reference/${videoId}?session=${status.id}`;
  const hasModel=exercise?.views?.some(track=>track?.frames?.length);
  const completeDemo=()=>setDemoComplete(live.index);
  const stageClip=clip&&!demonstration&&Number.isFinite(phase?.end)?
    [clip[0]+(exercise.views?.[0]?.phases?.[progress-1]?.end??exercise.planarPhases?.[progress-1]?.end??
      exercise.phases?.[progress-1]?.end??0),Math.min(clip[1],clip[0]+phase.end)]:clip;
  const stageExample=showStageExample?<ReferenceStageExample key={`${live.index}:${stage?.repeat}:${progress}`} exercise={exercise}
    index={progress} accents={accents} once={walkthrough}/>:
    referenceUrl?<SessionReferenceVideo key={`${referenceUrl}:${progress}`} src={referenceUrl} clip={stageClip}
      playbackRate={1/tempoDurationFactor(exercise.tempo)} autoPlay loop/>:
      exercise?.views?.some(track=>track?.frames?.length)&&<SkeletonPlayer tracks={exercise.views.map(track=>withoutAbsentTrack(track,accommodations))} autoPlay/>;
  const helpExample=help?.choices.includes('example');
  function chooseHelp(choice) {
    void action.run(async()=>{
      const result=await api(`/training/sessions/${status.id}/stage-help`,{method:'POST',body:{exerciseIndex:live.index,id:help.id,choice}});
      if (choice!=='example') {cueSpeech.current?.abort();clearTimeout(timer.current);setToast('');}
      accept(result);
    });
  }
  return <section className={`session-studio${setup?'':' in-practice'}${resting?' is-resting':''}`}>
    <header className="session-bar"><h2>{resting?'Онлайн-сесія':setup?'Під’єднання камер':exercise.displayName??exercise.name}</h2>
      {!resting&&!setup&&exercise&&<span>Вправа {live.index+1} · Повтор {stage?.repeat||1} із {exercise.repetitions}</span>}
      {!demonstration&&stageName&&<strong>{stageName}</strong>}
      {practice&&!awaitingCue&&!help&&stage?.targets.some(Boolean)&&<small>Сумістіть точки тіла з колами на камері</small>}
      {stage?.targets.some(target=>target?.optionalJoints?.length>0)&&<small className="session-optional-legend">Фіолетовий контур · необов’язкова ціль</small>}
    </header>
    {setup&&initial.live?.index===live.index&&!!initial.live.feedback?.length&&<aside className="report-doctor-hint">
      <strong>Зауваження лікаря до цієї вправи</strong>
      <ul>{initial.live.feedback.map((item,index)=><li key={index}>{item.hint||item.description}</li>)}</ul>
    </aside>}
    {practice&&stage?.hold&&<div className="static-hold" role="progressbar" aria-label="Утримання пози" aria-valuemin={0} aria-valuemax={stage.hold.required} aria-valuenow={Math.min(stage.hold.required,stage.hold.elapsed)}>
      <strong>{stage.hold.valid?'Утримуйте позу':'Сумістіть точки з цілями'}</strong>
      <span>{stage.hold.elapsed.toFixed(1)} / {stage.hold.required} с</span>
      <div className="static-hold-stem"><i style={{width:`${Math.min(100,100*stage.hold.elapsed/stage.hold.required)}%`}}>{[1,2,3,4,5].map(n=><b key={n} style={{left:`${n*16}%`}}>❧</b>)}</i></div>
    </div>}
    {stage?.restartAtStart&&<p className="session-toast" role="status">Сумістіть точки з вихідною позою етапу.</p>}
    <div className="session-camera-layer" inert={resting||Boolean(help)}><Suspense fallback={<p>Відкриваємо камери…</p>}><LiveCameras frontEnabled={activeViews.includes('front')} sideEnabled={activeViews.includes('side')} visibleViews={setup?activeViews:visibleViews} keepStreams training={{
      id:status.id,index:live.index,active:practice&&!awaitingCue&&!help,previewPose:!resting&&(demonstration||awaitingCue),
      stageKey:`${live.index}:${stage?.repeat}:${progress}`,
      accents,targets:stage?.targets,attempts:stage?.attempts,
      accommodations,requiredViews:activeViews,showBounds,paused:Boolean(pause),ready:setReady,onResult:accept,
    }}/></Suspense></div>
    {setup&&<div className="session-setup-controls">
      {planViews.map(view=><label key={view}><input type="checkbox" checked={activeViews.includes(view)} onChange={event=>{
        setActiveViews(current=>event.target.checked?[...current,view]:current.length>1?current.filter(item=>item!==view):current);
        setReady(false);
      }}/>{viewLabels[view]}</label>)}
      <label className="work-checkbox"><input type="checkbox" checked={showBounds} onChange={event=>setShowBounds(event.target.checked)}/> Показувати межі кутового допуску</label>
      {showBounds&&<small>Суцільна лінія — потрібне положення. Пунктир — межі допуску з обох боків.</small>}
      <button type="button" className={button} disabled={!ready||!activeViews.length||action.busy} onClick={()=>{if(audio)enableReferenceAudio();start(true);}}>Камери готові · Почати сесію</button>
    </div>}
    {help?<section className="session-help" aria-labelledby="session-help-title">
      <h3 id="session-help-title">{helpExample?'Приклад виконання':'Потрібна допомога з етапом?'}</h3>
      <p role="status">{help.stage} · Повтор {help.repeat} · Невдалих спроб: {help.failures}</p>
      {helpExample&&<div className="session-help-example">{stageExample||<p>{cueText}</p>}</div>}
      <div className="work-actions">
        <button type="button" className={button} disabled={action.busy} onClick={()=>chooseHelp('retry')}>{stageHelpActions.retry}</button>
        {!helpExample&&<button type="button" className={outline} disabled={action.busy} onClick={()=>chooseHelp('example')}>{stageHelpActions.example}</button>}
        <button type="button" className={outline} disabled={action.busy} onClick={()=>chooseHelp('skip')}>{stageHelpActions.skip}</button>
      </div>
      <Alert message={action.error}/>
    </section>:pause?<TrackingPause pause={pause} clock={clock}/>:resting?<ExerciseRest remaining={remaining} rest={live.rest} next={exercise?.displayName??exercise?.name}/>:
      setup?<section className="session-preview" aria-label="Попередній перегляд вправ"><h3>Переглянути вправи комплексу</h3>
        <Alert message={previewPlan.error}/>
        {previewPlan.value?<SessionExerciseList plan={previewPlan.value.item.plan} assignment={status.assignment} session={status.id}/>:
          !previewPlan.error&&<p role="status">Завантажуємо вправи…</p>}
      </section>:demoReady&&(hasModel||referenceUrl)?<div className="session-demo">
        {hasModel?<ReferenceIntroduction key={live.index} exercise={exercise} fullExercise sessionDemo autoSpeak={audio} onFinished={completeDemo}/>:
          <VideoIntroduction key={live.index} src={referenceUrl} clip={clip} audio={audio} instruction={exercise.instruction}
            tempo={exercise.tempo} onFinished={completeDemo}/>}
      </div>:
      practice&&<aside className="session-example" data-stage-views={showStageExample?accents.filter(notes=>notes.length).length:undefined}><strong>Приклад виконання</strong>
      {stageExample}</aside>}
    {toast&&!help&&!pause&&!setup&&!stage?.restartAtStart&&<p key={toast} className="session-toast" role="status">{toast}</p>}
    {awaitingCue&&<p className="session-toast" role="status">{repeatPrompt?'Тепер повторіть рух.':cueText}</p>}
    <footer className="session-controls">
      {demoReady&&(!hasModel&&!referenceUrl||action.error)&&<button className={button} disabled={action.busy} onClick={()=>start()}>Почати вправу</button>}
      {cueError&&awaitingCue&&<button className={button} onClick={()=>setCueRetry(value=>value+1)}>Повторити запуск етапу</button>}
      <button type="button" className={outline} aria-pressed={audio} onClick={()=>{if(!audio)enableReferenceAudio();setAudio(!audio);}}>Озвучення {audio?'увімкнено':'вимкнено'}</button>
      <button className={outline} aria-expanded={history} onClick={()=>setHistory(!history)}>Зауваження</button>
      <Stop id={status.id} mode="live" onStop={()=>{setStatus(current=>({...current,status:'interrupted'}));onStop();}}/>
      {history&&<div className="session-history">{(status.stageNotices||[]).filter(x=>x.warning).length?
        status.stageNotices.filter(x=>x.warning).map(x=><p key={x.id}>{x.text}</p>):'Поки що зауважень немає.'}</div>}
      {!help&&<Alert message={action.error||cueError}/>}
    </footer>
  </section>;
}

function SessionReferenceVideo({src,clip,onFinished,autoPlay=false,loop=false,controls=false,playbackRate=1}) {
  return <video src={src} muted playsInline autoPlay={autoPlay} loop={loop&&!clip} controls={controls}
    onVolumeChange={event=>{if(!event.currentTarget.muted)event.currentTarget.muted=true;}}
    onLoadedMetadata={event=>{
      event.currentTarget.playbackRate=playbackRate;
      if(clip)event.currentTarget.currentTime=clip[0];
    }}
    onEnded={onFinished}
    onTimeUpdate={event=>{
      const video=event.currentTarget;
      if (!clip||video.currentTime<clip[1]) return;
      if (loop) video.currentTime=clip[0];
      else {video.pause();onFinished?.();}
    }}/>;
}

function VideoIntroduction({src,clip,audio,instruction,tempo,onFinished}) {
  const [watched,setWatched]=useState(false);
  const [narrated,setNarrated]=useState(!audio);
  const finished=useRef(onFinished);
  finished.current=onFinished;
  useEffect(()=>{
    setNarrated(!audio);
    if (!audio) return;
    const controller=new AbortController();
    speakReferenceRule([tempoAnnouncement(tempo),'Подивіться, як виконувати вправу.',mirrorBodyWords(instruction??'')].filter(Boolean).join(' '),controller.signal)
      .catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setNarrated(true);});
    return ()=>controller.abort();
  },[audio,instruction,tempo]);
  useEffect(()=>{if (watched&&narrated) finished.current();},[watched,narrated]);
  return <section className="session-demo-video"><h2>Демонстрація вправи</h2>
    <SessionReferenceVideo src={src} clip={clip} controls autoPlay playbackRate={1/tempoDurationFactor(tempo)} onFinished={()=>setWatched(true)}/>
  </section>;
}

function TrackingPause({pause,clock}) {
  const seconds=Math.min(5,Math.max(0,Math.ceil((pause.resumeAt-clock)/1000)));
  return <section className="session-tracking-pause" aria-label="Пауза через видимість точок">
    <div role="status">
      <strong>Виконання призупинено</strong>
      {pause.unavailable.length?<><p>Перемістіться так, щоб потрібні точки було видно в кадрі.</p>
        <ul>{pause.unavailable.map(({view,missing,stream})=><li key={view}>{viewLabels[view]} · {
          stream?'Перевірте з’єднання з камерою':missing.length?missing.map(point=>mirrorBodyWords(jointLabel(point))).join(', '):'Покажіть тулуб повністю'}</li>)}</ul></>:
        <p>Точки видно. Залишайтеся в кадрі, щоб почати етап спочатку.</p>}
    </div>
    {pause.resumeAt&&<span className="session-tracking-count" role="timer">{seconds||'…'}</span>}
  </section>;
}

function ExerciseRest({remaining,rest,next}) {
  const seconds=Math.ceil(remaining/1000);
  const timer=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  const elapsed=Math.max(0,1-remaining/(rest.restSeconds*1000));
  return <section className="session-rest" aria-label="Перерва між вправами">
    <h2>Відпочинок</h2>
    <div className="session-rest-flower" aria-hidden="true">
      {Array.from({length:16},(_,index)=><i key={index} style={{
        '--petal-angle':index*22.5+'deg','--petal-growth':Math.max(0,Math.min(1,elapsed*16-index)),
      }}/>)}
      <span/>
    </div>
    <p className="session-rest-clock" role="timer" aria-label={seconds+' секунд до кінця відпочинку'}>{timer}</p>
    {rest.description&&<p>{rest.description}</p>}
    {next&&<p>Далі · {next}</p>}
  </section>;
}

const evidenceEdges=[...EDGES,...SPINE.slice(1).map((joint,i)=>[SPINE[i],joint])];
function PoseEvidence({evidence,view}) {
  const points=evidence?.points;
  if (!points||!Object.keys(points).length) return null;
  const goals=evidence.reference??evidence.target??{};
  const coords=[...Object.values(points),...Object.values(goals)];
  const xs=coords.map(point=>point[0]),ys=coords.map(point=>point[1]);
  const left=Math.min(...xs),top=Math.min(...ys);
  const width=Math.max(...xs)-left,height=Math.max(...ys)-top;
  const span=Math.max(width,height)||1;
  return <figure className="report-pose">
    <svg role="img" aria-label="Поза пацієнта з накладенням еталона, якщо він доступний" viewBox={[left-span*.12,top-span*.12,width+span*.24,height+span*.24].join(' ')}>
      {[[goals,'target'],[points,'actual']].map(([joints,kind])=><g key={kind} data-pose={kind}>
        {evidenceEdges.map(([a,b])=>joints[a]&&joints[b]&&<line key={a+':'+b} x1={joints[a][0]} y1={joints[a][1]} x2={joints[b][0]} y2={joints[b][1]}/>)}
        {Object.entries(joints).map(([joint,[x,y]])=><circle key={joint} cx={x} cy={y} r={span*.014}/>)}
      </g>)}
    </svg>
    <figcaption>{viewLabels[view]}<small>Скелет пацієнта</small>{Object.keys(goals).length>0&&<small className="report-shadow-key">{evidence.reference?'Тінь · еталон':'Тінь · цільові точки'}</small>}</figcaption>
  </figure>;
}

function ErrorFeedback({data,exercise,errorIndex,feedback}) {
  const [carry,setCarry]=useState(Boolean(feedback?.carry));
  const [hint,setHint]=useState(feedback?.hint??'');
  const [saved,setSaved]=useState(false);
  const action=useAction();
  return <form className="report-feedback" onSubmit={event=>{
    event.preventDefault();
    void action.run(async()=>{
      const result=await api(`/training/sessions/${data.id}/feedback`,{method:'PUT',body:{exercise,errorIndex,hint,carry}});
      setHint(result.hint);setSaved(true);
    });
  }}>
    <label className="report-carry"><input type="checkbox" checked={carry} disabled={action.busy} onChange={event=>{setCarry(event.target.checked);setSaved(false);}}/> Врахувати у наступній сесії</label>
    <label>Підказка пацієнту<textarea value={hint} rows={2} maxLength={1000} disabled={action.busy}
      onChange={event=>{setHint(event.target.value);setSaved(false);}}/></label>
    <button type="submit" className={button} disabled={action.busy}>Зберегти підказку</button>
    {saved&&<span role="status">Підказку збережено</span>}
    <Alert message={action.error}/>
  </form>;
}

const missingJointNames={left_shoulder:'лівого плеча',right_shoulder:'правого плеча',left_elbow:'лівого ліктя',right_elbow:'правого ліктя',
  left_wrist:'лівого зап’ястя',right_wrist:'правого зап’ястя',left_knee:'лівого коліна',right_knee:'правого коліна',
  left_ankle:'лівої щиколотки',right_ankle:'правої щиколотки',left_hip:'лівого кульшового суглоба',right_hip:'правого кульшового суглоба',
  left_heel:'лівої п’яти',right_heel:'правої п’яти',left_foot_front:'передньої частини лівої стопи',right_foot_front:'передньої частини правої стопи',
  neck:'шиї',hip:'таза'};

function reliabilityReason({code,view,joints}) {
  const angle=viewLabels[view];
  switch (code) {
    case 'visibility': return 'У частині кадрів не видно '+joints.map(joint=>missingJointNames[joint]??`точки «${jointLabel(joint)}»`).join(', ');
    case 'perspective': return `${angle} не вдалося підтвердити за вихідною позою еталона`;
    case 'missing-view': return `${angle} · немає кадрів для оцінювання`;
    case 'light': return 'Частина кадрів надто темна або пересвічена';
    case 'crop': return 'У частині кадрів потрібні точки біля краю або за межами кадру';
    case 'framing': return 'У частині кадрів не вдалося перевірити положення потрібних точок у кадрі';
    case 'confidence': return 'Модель невпевнено визначила потрібні точки';
    default: return null;
  }
}

function ResultReliability({result}) {
  if (!result) return <p className="report-reliability">Достовірність недоступна</p>;
  const low=result.score<60;
  const level=low?'Низька':result.score<80?'Середня':'Висока';
  const noData=result.reasons.some(reason=>reason.code==='no-data');
  const reasons=result.reasons.map(reliabilityReason).filter(Boolean);
  return <section className="report-reliability" aria-label="Достовірність результату">
    <strong>Достовірність — {result.score}/100 · {level}{noData?' — немає даних для оцінювання':''}</strong>
    {low&&<strong className="report-attention">Потребує уваги</strong>}
    {!noData&&<dl>
      <div><dt>Видимість точок</dt><dd>{Math.round(result.visibility)}%</dd></div>
      <div><dt>Якість відео</dt><dd>{Math.round(result.videoQuality)}%</dd></div>
      <div><dt>Впевненість моделі</dt><dd>{Math.round(result.confidence)}%</dd></div>
    </dl>}
    {!!reasons.length&&<ul>{reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>}
  </section>;
}

function ReportDetails({data,doctor,managing}) {
  const [videoIndex,setVideoIndex]=useState(0);
  const [showPoints,setShowPoints]=useState(false);
  const video=useRef(null);
  const canvas=useRef(null);
  const skeleton=useQuery(showPoints && data.status==='completed' && data.videoIds.length ? `/training/sessions/${data.id}/skeleton` : null);
  const results=data.report.exercises;
  const videoViews=data.videoViews??data.videoIds.map((_,index)=>index);
  const {overall,execution,quality,tempo}=data.report.assessment??{};
  const errorCount=results.reduce((total,item)=>total+item.errors.reduce((count,error)=>count+(error.count??1),0),0);
  useEffect(()=>{
    const player=video.current, surface=canvas.current, track=skeleton.value;
    const set=track?.views?.[videoIndex];
    const raw=set?.samples||track?.samples;
    const size=set?.size||track?.sizes?.[videoIndex];
    if (!player||!surface||!size||!raw?.length) return;
    let frame;
    function draw() {
      const [width,height]=size;
      if (surface.width!==width || surface.height!==height) {surface.width=width;surface.height=height;}
      const context=surface.getContext('2d');
      context.clearRect(0,0,width,height);
      const seconds=player.currentTime-(videoIndex&&!set?(track.offset||0):0);
      let left=0,right=raw.length-1;
      while (left<right) {
        const middle=(left+right+1)>>1;
        if(raw[middle].time<=seconds)left=middle;else right=middle-1;
      }
      const sample=raw[left];
      const points=sample && Math.abs(sample.time-seconds)<.24 && (set?sample.points:sample.poses[videoIndex]);
      if (points) {
        context.lineWidth=3;
        for (const [a,b] of [...EDGES,...SPINE.slice(1).map((p,i)=>[SPINE[i],p])]) {
          if (!points[a]||!points[b]) continue;
          context.strokeStyle=SPINE.includes(a)&&SPINE.includes(b)?'#ffcf86':'#80f8c2';
          context.beginPath(); context.moveTo(...points[a]); context.lineTo(...points[b]); context.stroke();
        }
        context.fillStyle='#ffd499';
        for (const point of Object.values(points)) {context.beginPath();context.arc(...point,3.5,0,2*Math.PI);context.fill();}
      }
      frame=requestAnimationFrame(draw);
    }
    draw();
    return ()=>cancelAnimationFrame(frame);
  },[skeleton.value,videoIndex]);
  return <section className="motion-report">
    <header className="report-heading">
      <div><span>{managing?'Кабінет пацієнта':'Результати сесії'}</span><h1>{managing?'Помилки пацієнта':doctor?'Звіт пацієнта':'Ваш звіт'}</h1>
        <p>{[data.patientName,data.planName,dateLabel.format(localDate(data.day)),data.mode==='live'?'Онлайн':'Офлайн',
          data.status==='interrupted'?'Завершено достроково':null].filter(Boolean).join(' · ')}</p>
        {data.report.needsAttention&&<strong className="report-attention">Потребує уваги</strong>}</div>
      <div className="report-actions">
        {!managing&&<><button className={outline} onClick={()=>window.print()}>Зберегти PDF</button>
          <button className={outline} onClick={()=>download(`motionguard-${data.id}.json`,JSON.stringify(data.report,null,2))}>Завантажити JSON</button></>}
        {doctor&&<Link className={outline} to={`/cabinet/patients/${data.patient}`}>До картки пацієнта</Link>}
        {managing&&<Link className={outline} to={`/cabinet/reports/${data.id}`}>До звіту</Link>}
      </div>
    </header>
    {!managing&&<dl className="report-summary">
      <div><dt>Загальна оцінка</dt><dd>{scoreLabel(overall)}</dd></div>
      <div><dt>Виконання</dt><dd>{scoreLabel(execution)}</dd></div>
      <div><dt>Якість руху</dt><dd>{scoreLabel(quality)}</dd></div>
      <div><dt>Темп</dt><dd>{scoreLabel(tempo)}</dd></div>
      <div><dt>Виконано вправ</dt><dd>{results.filter(item=>item.target>0&&item.counted>=item.target).length} / {results.length}</dd></div>
      <div><dt>Зауважень</dt><dd>{errorCount}</dd></div>
    </dl>}
    {!!data.videoIds.length&&<details className="report-video" open={showPoints||undefined}><summary>Відеозапис сесії</summary><div className="work-actions">{data.videoIds.map((id,i)=><button key={id} className={outline} aria-pressed={i===videoIndex} onClick={()=>setVideoIndex(i)}>{viewLabels[videoViews[i]===0?'front':'side']}</button>)}</div>
      {data.status==='completed'&&<label className="work-checkbox"><input type="checkbox" checked={showPoints} onChange={e=>setShowPoints(e.target.checked)}/> Показати точки скелета</label>}
      <Alert message={skeleton.error}/>
      <div className="work-player"><video ref={video} controls playsInline preload="metadata" src={`/api/training/sessions/${data.id}/video/${data.videoIds[videoIndex]}`}/>{skeleton.value&&<canvas ref={canvas} aria-label="Точки тіла й спини"/>}</div></details>}
    {!results.length&&<p>До завершення робочих повторів результатів не було.</p>}
    {managing&&!errorCount&&<p>У цій сесії зауважень немає.</p>}
    {results.map((x,exerciseIndex)=>{
      if (managing&&!x.errors.length&&!(x.reliability?.score<60)) return null;
      const passed=x.stages?.filter(stage=>stage.status==='passed')??[];
      const scores=x.assessment??{};
      return <article className="report-exercise" key={reportEntry(x)}><header className="report-heading"><div><span>Вправа {exerciseIndex+1}</span><h2>{x.displayName??x.name}</h2>
        {x.status==='skipped-by-patient'&&<strong>Пропущено пацієнтом</strong>}</div>
        <span className="report-score" aria-label={`Оцінка вправи ${scoreLabel(scores.overall)}`}>{scoreLabel(scores.overall)}</span></header>
      <ResultReliability result={x.reliability}/>
      {x.unassessedViews?.map(view=><p key={view}>{viewLabels[view]} · Не оцінено</p>)}
      <dl className="report-metrics"><div><dt>Виконання</dt><dd>{scoreLabel(scores.execution)}</dd></div>
        <div><dt>Якість руху</dt><dd>{scoreLabel(scores.quality)}</dd></div>
        <div><dt>Темп</dt><dd>{scoreLabel(scores.tempo)}</dd></div>
        <div><dt>Повтори</dt><dd>{x.counted} із {x.target}</dd></div></dl>
      {!!x.helpHistory?.length&&<section className="report-stage-help"><h3>Підказки після невдалих спроб</h3>
        <ul>{x.helpHistory.map(event=><li key={event.id}>
          <strong>{event.choices.includes('skip')?'Етап зупинки — ':''}{event.stage} · Повтор {event.repeat}</strong>
          <span>Невдалі спроби на етапі — {event.failures}, поріг лікаря — {event.threshold}</span>
          {!!event.choices.length&&<span>Вибір пацієнта — {event.choices.map(choice=>stageHelpActions[choice]).join(' → ')}</span>}
          {event.passed&&<strong>Продовжив після підказки</strong>}
        </li>)}</ul>
      </section>}
      {x.viewNotice&&<p>{x.viewNotice}</p>}
      {data.previousFeedback?.filter(item=>item.exercise===x.exercise).map((item,index)=>
        <p className="report-doctor-hint" key={index}><strong>Зауваження з попередньої сесії</strong> {item.hint||item.description}</p>)}
      {x.errors.map((err,i)=>{
        const feedback=data.feedback?.find(item=>item.exercise===reportEntry(x)&&item.errorIndex===i);
        return <section className="report-error" key={i}>
          <header><span>{[err.repeat&&`Повтор ${err.repeat}`,err.phase,viewLabels[err.view]].filter(Boolean).join(' · ')}</span><h3>Зауваження {i+1}</h3></header>
          <p>{err.hint}{err.count>1&&` · Зауважень цього типу: ${err.count}`}</p>
          {err.evidence?<PoseEvidence evidence={err.evidence} view={err.view}/>:
            err.views?.map(view=><PoseEvidence key={view.view} evidence={view.evidence} view={view.view}/>)}
          {!!err.angles?.length&&<ul className="report-angle-details">{err.angles.map(({joint,target,measured,tolerance},index)=>
            <li key={index}>{jointLabel(joint)} · виміряно {degrees(measured)} · еталон {degrees(target)} · допуск ±{degrees(tolerance)}</li>)}</ul>}
          {Number.isFinite(err.time)&&videoViews.includes(err.view==='side'?1:0)&&<button type="button" className={outline} onClick={()=>{
            const index=videoViews.indexOf(err.view==='side'?1:0);
            setVideoIndex(index);
            if (video.current) {
              const player=video.current;
              player.closest('details').open=true;
              if (index===videoIndex&&player.readyState) player.currentTime=err.time;
              else player.addEventListener('loadedmetadata',()=>{player.currentTime=err.time;},{once:true});
              player.scrollIntoView({block:'nearest'});
            }
          }}>Відео · {err.time.toFixed(1)} с</button>}
          {doctor?<ErrorFeedback data={data} exercise={reportEntry(x)} errorIndex={i} feedback={feedback}/>:
            feedback?.hint&&<p className="report-doctor-hint"><strong>Підказка лікаря</strong> {feedback.hint}</p>}
        </section>;
      })}
      <section className="report-success"><h3>Що виконано правильно</h3>
        <p>{x.status==='unscored'?'Для цієї вправи не було обов’язкових точок.':`${x.correct} із ${x.attempted} повторів виконано правильно.`}</p>
        {!!passed.length&&<p>{[...new Set(passed.map(stage=>stage.name))].map(name=>'✓ '+name).join(' · ')}</p>}
        {x.stages?.some(stage=>(stage.views??[stage]).some(view=>Number.isFinite(view.holdSeconds)))&&<details open><summary>Статичні утримання</summary>{x.stages.map((stage,i)=>(stage.views??[stage]).filter(view=>Number.isFinite(view.holdSeconds)).map((view,n)=><p key={`${i}:${n}`}>{stage.name} · повтор {stage.repeat??1} · {viewLabels[view.view]}: {view.holdSeconds.toFixed(1)} с{view.requiredHoldSeconds?` із ${view.requiredHoldSeconds} с`:''} · {view.status==='passed'?'Зараховано':'Не зараховано'}</p>))}</details>}
        {!!passed.length&&<details><summary>Скелети правильних етапів</summary><ul className="work-list">{passed.map((stage,index)=>{
        const limbs=(stage.views??[stage]).flatMap(view=>(view.limbs??[]).map(limb=>({...limb,view:view.view})));
        const frames=(stage.views??[stage]).filter(view=>view.evidence);
        return <li key={index}><strong>{stage.name}{stage.repeat?' · повтор '+stage.repeat:''}</strong><span>{stage.status==='passed'?'✓ Пройдено':'Не пройдено'}</span>
          {(stage.views??[stage]).filter(view=>Number.isFinite(view.holdSeconds)).map((view,n)=><p key={n}>Безперервне утримання · {viewLabels[view.view]} · {view.holdSeconds.toFixed(1)} с{view.requiredHoldSeconds?` із ${view.requiredHoldSeconds} с`:''}</p>)}
          {!!frames.length&&<details className="report-evidence"><summary>Показати скелет етапу</summary>
            <div className="report-poses">{frames.map(view=><PoseEvidence key={view.view} evidence={view.evidence} view={view.view}/>)}</div>
          </details>}
          {!!limbs.length&&<ul className="report-angle-details">{limbs.map(({joint,bend,referenceBend,view},n)=><li key={n}>
            {jointLabel(joint)}{viewLabels[view]?' · '+viewLabels[view].toLowerCase():''} · згинання від прямої {degrees(bend)} · в еталоні {degrees(referenceBend)}
          </li>)}</ul>}
        </li>;
      })}</ul></details>}
      </section>
      {!!x.trial?.errors?.length&&<p>Тестовий повтор · {x.trial.errors.map(err=>err.phase ? `${err.phase}: ${err.hint}` : err.hint).join(' ')}</p>}
    </article>;
    })}
    <p className="report-model">Модель {data.report.model} · {new Date(data.report.finishedAt).toLocaleString('uk-UA')}</p>
  </section>;
}

export function ChangePassword() {
  const [notice,setNotice]=useState('');
  const recoveryDialog=useRef(null);
  const action=useAction();
  function submit(event) {
    event.preventDefault();
    const form=event.currentTarget;
    const body=Object.fromEntries(new FormData(form));
    setNotice('');
    void action.run(async()=>{
      await api('/profile/password',{method:'POST',body});
      setNotice('Пароль змінено. Інші сеанси завершено.');
      form.reset();
    });
  }
  return <div className="work-password"><Panel title="Змінити пароль">
    <button type="button" className="auth-recovery" onClick={()=>recoveryDialog.current.showModal()}>Не пам’ятаєте поточний пароль?</button>
    <dialog ref={recoveryDialog} className="password-recovery-dialog">
      <h2>Відновлення пароля</h2>
      <PasswordRecovery profile onDone={()=>{recoveryDialog.current.close();setNotice('Пароль змінено.');}}/>
      <button type="button" className={outline} onClick={()=>recoveryDialog.current.close()}>Закрити</button>
    </dialog>
    <Alert message={action.error}/>{notice&&<p role="status">{notice}</p>}
    <form onSubmit={submit}><fieldset className="account-code-fields" disabled={action.busy}>
      <label>Поточний пароль<input name="currentPassword" required type="password" autoComplete="current-password"/></label>
      <NewPasswordFields/>
      <button type="submit" className={button}>Зберегти новий пароль</button>
    </fieldset></form>
  </Panel></div>;
}

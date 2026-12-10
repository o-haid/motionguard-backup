import { useRef, useState } from 'react';
import { jointAccommodation } from '../../server/limb-accommodations.js';
import { api } from './api';

const joints=[
  ['neck_03','Верхня точка шиї',187.5,47],['neck_02','Середня точка шиї',187.5,69],['neck','Основа шиї',187.5,91],
  ['right_shoulder','Праве плече',143,104],['left_shoulder','Ліве плече',232,104],
  ['right_elbow','Правий лікоть',87,121],['left_elbow','Лівий лікоть',288,121],
  ['right_wrist','Праве зап’ястя',44,139],['left_wrist','Ліве зап’ястя',331,139],
  ['spine_05','Хребець 5',187.5,115],['spine_04','Хребець 4',187.5,140],
  ['spine_03','Хребець 3',187.5,165],['spine_02','Хребець 2',187.5,190],['spine_01','Хребець 1',187.5,215],
  ['hip','Таз',187.5,240],['right_hip','Правий кульшовий суглоб',151,240],['left_hip','Лівий кульшовий суглоб',224,240],
  ['right_knee','Праве коліно',144,303],['left_knee','Ліве коліно',231,303],
  ['right_ankle','Права щиколотка',138,362],['left_ankle','Ліва щиколотка',237,362],
  ['right_heel','Права п’ята',124,390],['right_foot_front','Права стопа',93,396],
  ['left_heel','Ліва п’ята',251,390],['left_foot_front','Ліва стопа',282,396],
];
const labels={absent:'Точка відсутня',optional:'Точку не враховувати'};
const explanations={
  absent:'Приховати зі скелета та пропустити під час оцінювання.',
  optional:'Показувати ціль фіолетовим контуром. Пропустити під час оцінювання.',
};

export function PatientNeedsEditor({patient,accommodations,onChange}) {
  const [selected,setSelected]=useState('left_wrist');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const options=useRef(null);
  const mode=jointAccommodation(selected,accommodations);
  const configured=joints.filter(([key])=>jointAccommodation(key,accommodations));
  function select(point) {
    setSelected(point);
    setMessage('');
    setError('');
  }
  async function update(value) {
    setBusy(true);
    setError('');
    setMessage('Зберігаємо…');
    try {
      const result=await api(`/cooperation/patients/${patient}/point`,{method:'PATCH',body:{point:selected,mode:value}});
      onChange(result.accommodations);
      setMessage('Збережено');
    } catch(reason) {
      setMessage('');
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="needs-editor">
    <div className="needs-workspace">
      <section className="needs-skeleton" aria-label="Вибір точки на скелеті">
        <div className="needs-sides"><span>Права сторона</span><span>Ліва сторона</span></div>
        <div className="needs-diagram">
          <svg viewBox="0 0 375 416" aria-hidden="true">
            <ellipse cx="187.5" cy="26" rx="23" ry="24"/>
            <path d="M187.5 47V240 M44 139L87 121 143 104 187.5 91 232 104 288 121 331 139
              M187.5 240H151L144 303 138 362 124 390 93 396
              M187.5 240H224L231 303 237 362 251 390 282 396"/>
          </svg>
          {joints.map(([key,name,x,y])=>{
            const state=jointAccommodation(key,accommodations);
            return <button key={key} type="button" className="needs-point" aria-pressed={selected===key} disabled={busy}
              aria-label={[name,labels[state]].filter(Boolean).join(' · ')} title={name} data-state={state}
              style={{'--x':x/375*100+'%','--y':y/416*100+'%'}} onClick={()=>select(key)}/>;
          })}
        </div>
      </section>
      <section className="needs-setting" aria-labelledby="needs-selected-point">
        <p className="needs-caption">Вибрана точка</p>
        <h3 id="needs-selected-point" aria-live="polite">{joints.find(([key])=>key===selected)[1]}</h3>
        <div className="needs-options" ref={options}>
          {Object.entries(labels).map(([value,label])=><label key={value} data-option={value}>
            <input type="checkbox" aria-label={label} value={value} checked={mode===value} disabled={busy||Boolean(mode&&mode!==value)}
              onChange={event=>update(event.target.checked?value:null)}/>
            <span><strong>{label}</strong><small>{explanations[value]}</small></span>
          </label>)}
        </div>
        {message&&<p className="needs-caption" role="status">{message}</p>}
        {error&&<p className="work-alert" role="alert">{error}</p>}
      </section>
    </div>
    <section className="needs-summary">
      <h3>Налаштовані особливості</h3>
      {configured.length?<ul>{configured.map(([key,name])=>{
        const state=jointAccommodation(key,accommodations);
        return <li key={key}><button type="button" disabled={busy} data-state={state} onClick={()=>{
          select(key);
          requestAnimationFrame(()=>options.current?.querySelector(`input[value="${state}"]`)?.focus());
        }}><strong>{name}</strong><span>{labels[state]}</span></button></li>;
      })}</ul>:<p>Особливостей ще не додано.</p>}
    </section>
  </div>;
}

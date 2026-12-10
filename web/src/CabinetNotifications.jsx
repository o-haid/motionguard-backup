import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { api } from './api';
import { dateLabel, localDate, localDay } from './schedule';

function readKeys(key) {
  try {
    const values=JSON.parse(localStorage.getItem(key));
    return new Set(Array.isArray(values)?values:[]);
  } catch { return new Set(); }
}

export default function CabinetNotifications({account}) {
  const professional=account.role==='doctor';
  const {pathname,search}=useLocation();
  const key=`motionguard-notifications-${account.id}`;
  const [read,setRead]=useState(()=>readKeys(key));
  const [data,setData]=useState({events:[],reminders:[],total:0});
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  const disclosure=useRef(null);
  const trigger=useRef(null);

  useEffect(()=>{
    let controller;
    async function refresh() {
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      try {
        const [cooperation,reminders]=await Promise.all([
          api('/cooperation',{signal}),
          professional?null:api(`/training/reminders?today=${localDay()}`,{signal}),
        ]);
        if (signal.aborted) return;
        const events=professional
          ? cooperation.people.filter(item=>item.status==='pending').map(item=>({
            id:`request-${item.id}-${item.date}`,title:`${item.name} надіслав(-ла) запит на співпрацю`,url:'/cabinet/patients',
          }))
          : cooperation.history.filter(item=>item.action==='accepted').slice(0,10).map(item=>({
            id:`accept-${item.id}`,title:`Лікар підтвердив запит · ${item.name}`,url:'/cabinet/cooperation',
          }));
        setData({events,reminders:reminders?.items||[],total:reminders?.total||0});
        setError('');
      } catch (reason) { if (!signal.aborted) setError(reason.message); }
    }
    void refresh();
    const timer=setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    window.addEventListener('motionguard:cooperation',refresh);
    return ()=>{
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener('focus',refresh);
      window.removeEventListener('motionguard:cooperation',refresh);
    };
  },[professional,pathname,search]);

  useEffect(()=>{
    if (!open) return;
    function closeOutside(event) { if (!disclosure.current?.contains(event.target)) setOpen(false); }
    function closeOnEscape(event) {
      if (event.key==='Escape') { setOpen(false); trigger.current?.focus(); }
    }
    document.addEventListener('pointerdown',closeOutside);
    document.addEventListener('keydown',closeOnEscape);
    return ()=>{
      document.removeEventListener('pointerdown',closeOutside);
      document.removeEventListener('keydown',closeOnEscape);
    };
  },[open]);

  function mark(ids) {
    const next=new Set([...read,...ids]);
    setRead(next);
    try { localStorage.setItem(key,JSON.stringify([...next].slice(-200))); } catch { /* Storage can be disabled. */ }
  }

  const unread=data.events.filter(item=>!read.has(item.id));
  const count=unread.length+data.total;
  return <div className="cabinet-notifications" ref={disclosure}>
    <button ref={trigger} type="button" className="cabinet-bell" aria-controls="cabinet-notification-list"
      aria-label={count?`Сповіщення (${count})`:'Сповіщення'} aria-expanded={open} onClick={()=>setOpen(value=>!value)}>
      <Bell size={21} aria-hidden="true"/>{count>0&&<span aria-hidden="true">{count>99?'99+':count}</span>}
    </button>
    {open&&<section className="cabinet-inbox" id="cabinet-notification-list" aria-label="Сповіщення">
      <header><h2>Сповіщення</h2>{!!unread.length&&<button type="button" className="patient-text-button" onClick={()=>mark(unread.map(item=>item.id))}>Позначити прочитаними</button>}</header>
      {error&&<p role="status" className="field-error">{error}</p>}
      {!data.events.length&&!data.reminders.length&&!error&&<p>Нових сповіщень немає.</p>}
      <ul>
        {data.events.map(item=><li key={item.id}><Link data-unread={!read.has(item.id)} to={item.url} onClick={()=>{mark([item.id]);setOpen(false);}}>{item.title}</Link></li>)}
        {data.reminders.map(item=><li key={item.id}><Link to={`/cabinet/calendar?day=${item.day}`} onClick={()=>setOpen(false)}>
          <strong>{item.day===localDay()?'Заплановано на сьогодні':'Ще не виконано'}</strong>
          <span>{item.name} · {dateLabel.format(localDate(item.day))}</span>
        </Link></li>)}
      </ul>
      {data.total>data.reminders.length&&<Link className="patient-text-link" to="/cabinet/calendar" onClick={()=>setOpen(false)}>Усі призначення в календарі</Link>}
    </section>}
  </div>;
}

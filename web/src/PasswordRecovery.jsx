import { useEffect, useState } from 'react';
import { api } from './api';
import { EmailCodeInput, NewPasswordFields } from './EmailCodeInput';

export function PasswordRecovery({profile=false,onDone}) {
  const [email,setEmail]=useState('');
  const [code,setCode]=useState('');
  const [grant,setGrant]=useState(null);
  const [sent,setSent]=useState(false);
  const [remaining,setRemaining]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if (!remaining) return;
    const timer=setTimeout(()=>setRemaining(value=>Math.max(0,value-1)),1000);
    return ()=>clearTimeout(timer);
  },[remaining]);
  async function send() {
    setBusy(true);setError('');
    try {
      await api(profile?'/profile/password/code':'/auth/request-password-reset',{method:'POST',body:{email}});
      setSent(true);setRemaining(60);setCode('');
    } catch(error) {setError(error.message);} finally {setBusy(false);}
  }
  async function submit(event) {
    event.preventDefault();setBusy(true);setError('');
    try {
      if (!sent) {await send();return;}
      if (!grant) {
        const result=await api(profile?'/profile/password/verify':'/auth/verify-password-reset',{method:'POST',body:{email,code}});
        setGrant(result.grant);return;
      }
      await api(profile?'/profile/password':'/auth/reset-password',{method:'POST',body:{email,grant,...Object.fromEntries(new FormData(event.currentTarget))}});
      onDone(email);
    } catch(error) {setError(error.message);} finally {setBusy(false);}
  }
  return <form onSubmit={submit} className="account-code-fields">
    {!grant&&!profile&&<label>Електронна адреса<input type="email" value={email} required autoComplete="email" onChange={event=>{
      setEmail(event.target.value);setSent(false);setCode('');setError('');
    }}/></label>}
    {sent&&!grant&&<EmailCodeInput value={code} onChange={setCode}/>}
    {grant&&<NewPasswordFields/>}
    {error&&<p role="alert">{error}</p>}
    <button className="button button-dark" disabled={busy||!sent&&remaining>0}>
      {busy?'Зачекайте…':grant?'Зберегти новий пароль':sent?'Підтвердити код':remaining?`Отримати код через ${remaining} с`:'Отримати код'}
    </button>
    {sent&&!grant&&<button type="button" className="button button-outline" disabled={busy||remaining>0} onClick={send}>
      {remaining?`Надіслати повторно через ${remaining} с`:'Надіслати повторно'}
    </button>}
  </form>;
}

import { PasswordRecovery } from './PasswordRecovery';
import React, { createContext, useContext, useEffect, useRef, useState, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Check, CheckCheck, Eye, EyeOff, Heart, LoaderCircle, LogOut, Menu, Settings, ShieldCheck, UserRound, Mail, X } from 'lucide-react';
import { api } from './api';
import { EmailCodeInput, NewPasswordFields } from './EmailCodeInput';
import './styles.css';

import DoctorLanding from './DoctorLanding';
import VintageLanding from './Landing';
import './vintage.css';
import './patient.css';
import { Botanical } from './VintageDetails';
import CabinetNotifications from './CabinetNotifications';
const Workflow = lazy(() => import('./workflows').then(module => ({default:module.Workflow})));
const PatientOverview = lazy(() => import('./workflows').then(module => ({default:module.PatientOverview})));
const DoctorOverview = lazy(() => import('./workflows').then(module => ({default:module.DoctorOverview})));
const PasswordForm = lazy(() => import('./workflows').then(module => ({default:module.ChangePassword})));
function ChangePassword() {
  return <Suspense fallback={null}><PasswordForm/></Suspense>;
}
const PhoneCamera = lazy(() => import('./PhoneCamera'));

const AuthContext = createContext(null);
const useAuth = () => useContext(AuthContext);

function AuthProvider({ children }) {
  const [doctor, setDoctor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try { setDoctor((await api('/auth/me')).doctor); }
    catch (error) { if (error.status !== 401) setError(error.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function logout() {
    await api('/auth/logout', { method: 'POST', body: {} });
    setDoctor(null);
  }
  return <AuthContext.Provider value={{ doctor, setDoctor, loading, error, reload: load, logout }}>{children}</AuthContext.Provider>;
}

function Brand({ light = false, portal }) {
  return <Link to={portal && portal !== 'patient' ? '/doctors' : '/'} className={`brand ${light ? 'brand-light' : ''}`} aria-label="MotionGuard — головна"><span className="brand-mark" aria-hidden="true"/><span>Motion<span className="brand-accent">Guard</span></span>{portal && <small>{portal === 'patient' ? 'для пацієнтів' : 'для лікарів'}</small>}</Link>;
}

function RouteEffects() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.documentElement.classList.add('motion-enabled');
    const titles = { '/': 'MotionGuard — простір турботи та руху', '/register': 'Реєстрація пацієнта — MotionGuard', '/doctors': 'Простір лікаря — MotionGuard', '/doctors/register': 'Реєстрація лікаря — MotionGuard', '/doctors/login': 'Вхід для лікаря — MotionGuard', '/login': 'Вхід — MotionGuard', '/check-email': 'Підтвердіть пошту — MotionGuard', '/verify-email': 'Підтвердження адреси — MotionGuard', '/dev/mailbox': 'Локальна пошта — MotionGuard', '/privacy': 'Дані вашого профілю — MotionGuard' };
    document.title = pathname.endsWith('/forgot-password') ? 'Відновлення пароля — MotionGuard'
      : pathname.startsWith('/cabinet') ? 'Особистий кабінет — MotionGuard' : (titles[pathname] || 'Сторінку не знайдено — MotionGuard');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) { entry.target.classList.add('visible'); observer.unobserve(entry.target); } });
    }, { threshold: 0.12 });
    document.querySelectorAll('[data-reveal]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [pathname]);
  return null;
}

function Header() {
  const [open, setOpen] = useState(false);
  const { doctor } = useAuth();
  const links=<><a href="#approach">Можливості</a><Link to="/doctors">Для лікарів</Link><a href="#start">Як почати</a></>;
  return <header className="site-header">
    <div className="header-inner">
      <Brand/>
      <nav className="desktop-nav" aria-label="Головна навігація">{links}</nav>
      <div className="header-actions">
        {doctor ? <Link className="button button-dark button-small" to="/cabinet">Мій кабінет</Link> : <>
          <Link className="login-link" to="/login">Увійти</Link>
          <Link className="button button-dark button-small" to="/doctors">Для лікарів</Link>
        </>}
        <button className="icon-button menu-button" type="button" onClick={()=>setOpen(!open)} aria-label={open?'Закрити меню':'Відкрити меню'} aria-expanded={open}>{open?<X/>:<Menu/>}</button>
      </div>
    </div>
    {open&&<nav className="mobile-nav" aria-label="Мобільна навігація" onClick={()=>setOpen(false)}>{links}{!doctor&&<Link to="/login">Увійти</Link>}</nav>}
  </header>;
}

function MovementArt({ small = false }) {
  return <svg className={`movement-art ${small ? 'small-art' : ''}`} viewBox="0 0 560 600" fill="none" aria-hidden="true">
    <defs><linearGradient id={small ? 'bodySmall' : 'body'} x1="190" y1="150" x2="380" y2="530" gradientUnits="userSpaceOnUse"><stop stopColor="#96C1C5"/><stop offset="1" stopColor="#694A47"/></linearGradient><pattern id={small ? 'gridSmall' : 'grid'} width="35" height="35" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#694A47" opacity=".15"/></pattern></defs>
    <rect width="560" height="600" fill={`url(#${small ? 'gridSmall' : 'grid'})`}/>
    <g className="orbit-lines" stroke="#96C1C5" strokeWidth="1"><ellipse cx="285" cy="320" rx="216" ry="216" opacity=".22"/><ellipse cx="285" cy="320" rx="165" ry="165" opacity=".19"/><ellipse cx="285" cy="320" rx="111" ry="111" opacity=".16"/><path d="M58 320h450M285 95v450" strokeDasharray="3 7" opacity=".25"/></g>
    <g className="figure-echo" stroke="#694A47" strokeWidth="25" strokeLinecap="round" strokeLinejoin="round" opacity=".09"><path d="m263 229-57 75-92 24m149-99 82 32 87-63m-169 31 39 120-75 89-66 76m141-165 64 83 74 19"/></g>
    <g className="human-figure"><circle cx="305" cy="158" r="29" fill={`url(#${small ? 'bodySmall' : 'body'})`}/><path d="M281 202c-14 5-26 20-28 40l-8 62c-3 23 9 52 30 61l31-2c13-18 17-39 10-63l-13-74c-3-16-10-27-22-24Z" fill={`url(#${small ? 'bodySmall' : 'body'})`}/><g stroke="#8E6B65" strokeLinecap="round" strokeLinejoin="round"><path d="m276 223-64 52-71-51" strokeWidth="22"/><path d="m298 222 60 39 52-68" strokeWidth="22"/><path d="m272 351-46 91-35 88" strokeWidth="29"/><path d="m298 351 59 73 69 14" strokeWidth="29"/></g><g stroke="#FFF0DE" strokeWidth="1.4" opacity=".8"><path d="m300 184-20 44 1 69 5 48-60 97-35 88m95-185 71 79 69 14M141 224l71 51 68-47 78 33 52-68"/></g><g fill="#C4DDDD" stroke="#694A47" strokeWidth="2">{[[280,228],[212,275],[358,261],[281,297],[286,345],[226,442],[357,424]].map(([cx,cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="5"/>)}</g></g>
    <g fill="#694A47"><circle cx="93" cy="320" r="4"/><circle cx="285" cy="104" r="4"/><circle cx="465" cy="435" r="4"/></g><path d="m440 126 8 8m0-8-8 8M111 458l8 8m0-8-8 8" stroke="#96C1C5" strokeWidth="1.5"/>
  </svg>;
}

function Landing() {
  const { doctor } = useAuth();
  return <VintageLanding account={doctor} Header={Header} Brand={Brand}/>;
}

function InputField({ label, name, error, hint, ...props }) {
  return <div className="field"><label htmlFor={name}>{label}</label><input id={name} name={name} aria-invalid={!!error} aria-describedby={error ? `${name}-error` : hint ? `${name}-hint` : undefined} {...props}/>{error ? <span className="field-error" id={`${name}-error`}>{error}</span> : hint ? <span className="field-hint" id={`${name}-hint`}>{hint}</span> : null}</div>;
}

function PasswordField({ error, value, onChange, login = false }) {
  const [visible, setVisible] = useState(false);
  return <div className="field"><label htmlFor="password">Пароль</label><div className="password-wrap"><input id="password" name="password" type={visible ? 'text' : 'password'} value={value} onChange={onChange} required minLength={login ? undefined : 8} maxLength={72} autoComplete={login ? 'current-password' : 'new-password'} placeholder={login ? 'Ваш пароль' : 'Від 8 символів, літера та цифра'} aria-invalid={!!error} aria-describedby={error ? 'password-error' : !login ? 'password-hint' : undefined}/><button type="button" className="password-toggle" onClick={() => setVisible(!visible)} aria-label={visible ? 'Приховати пароль' : 'Показати пароль'}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div>{error ? <span className="field-error" id="password-error">{error}</span> : !login && <span className="field-hint" id="password-hint">Щонайменше 8 символів, одна літера та одна цифра.</span>}</div>;
}

function SpecialtyField({ value, onChange, specialties, error, disabled }) {
  return <div className="field"><label htmlFor="specialty">Спеціальність</label><select id="specialty" name="specialty" required value={value} onChange={onChange} disabled={disabled} aria-invalid={!!error} aria-describedby={error ? 'specialty-error' : undefined}><option value="">Оберіть вашу спеціальність</option>{specialties.map((item) => <option key={item}>{item}</option>)}</select>{error && <span id="specialty-error" className="field-error">{error}</span>}</div>;
}

function useSpecialties(enabled = true) {
  const [specialties, setSpecialties] = useState([]);
  const [loadError, setLoadError] = useState('');
  async function load() {
    setLoadError('');
    try { setSpecialties((await api('/specialties')).specialties); }
    catch (error) { setLoadError(error.message); }
  }
  useEffect(() => { if (enabled) void load(); }, [enabled]);
  return { specialties, loadError, retry: load };
}

function AuthPage({ login = false, role = 'patient' }) {
  const { doctor, setDoctor, loading } = useAuth();
  const navigate = useNavigate();
  const {state}=useLocation();
  const cabinetPath=state?.cabinetPath||'/cabinet';
  const isDoctor = role === 'doctor';
  const homePath = isDoctor ? '/doctors' : '/';
  const signupPath = isDoctor ? '/doctors/register' : '/register';
  const loginPath = isDoctor ? '/doctors/login' : '/login';
  const { specialties, loadError, retry } = useSpecialties(!login && isDoctor);
  const [values, setValues] = useState({ fullName: '', email: state?.email || '', password: '', specialty: '', workplace: '', acceptedTerms: false, passwordConfirm: '', doctorEmail: '' });
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alert = useRef(null);
  function change(event) {
    const { name, value, checked, type } = event.target;
    setValues((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
    setFields((current) => ({ ...current, [name]: undefined }));
  }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setFields({});
    try {
      const data = await api(`/auth/${login ? 'login' : 'register'}`, { method: 'POST', body: { ...values, role } });
      if (login) { setDoctor(data.doctor); navigate(cabinetPath, { replace: true }); }
      else navigate('/check-email', { state: { email: values.email, role, localMailbox: data.localMailbox } });
    } catch (error) {
      if (['EMAIL_UNVERIFIED','VERIFICATION_PENDING'].includes(error.code)) {
        navigate('/check-email', { state: { email: values.email, role, notice: error.message, cabinetPath } }); return;
      }
      setError(error.message); setFields(error.fields || {}); requestAnimationFrame(() => alert.current?.focus());
    } finally { setBusy(false); }
  }
  if (!loading && doctor?.role === role) return <Navigate to={cabinetPath} replace/>;
  return <main className={`auth-layout ${isDoctor ? 'auth-doctor' : 'auth-patient'}`}>
    <aside className="auth-aside">
      <Brand light={isDoctor} portal={role}/>
      <div className="auth-aside-copy">
        <p className="eyebrow">{isDoctor ? 'ПРОСТІР ДЛЯ ТИХ, ХТО ТУРБУЄТЬСЯ' : 'ВАШ ШЛЯХ ДО ВІЛЬНОГО РУХУ'}</p>
        {isDoctor ? <h2>Ваша турбота.<span className="auth-line"> Ваша практика.</span><span className="serif-word auth-line"> Ваш простір.</span></h2> : <h2>Ваш рух.<span className="auth-line"> Ваша впевненість.</span><span className="serif-word auth-line"> Ваш початок.</span></h2>}
        <p>{isDoctor ? 'Для фахівців, які допомагають повертатися до руху.' : 'Крок за кроком до знайомства з можливостями свого тіла.'}</p>
      </div>
      <div className="auth-art"><MovementArt small/></div>
      <div className="auth-aside-bottom"><Heart size={17}/><span>{isDoctor ? 'З увагою до вашої роботи.' : 'З увагою до кожного вашого кроку.'}</span></div>
    </aside>
    <section className="auth-main">
      <div className="auth-top"><Link className="back-link" to={homePath}>{isDoctor ? 'До простору лікаря' : 'На головну'}</Link><span>{login ? 'Ще немає профілю?' : 'Уже з нами?'} <Link to={login ? signupPath : loginPath}>{login ? 'Зареєструватися' : 'Увійти'}</Link></span></div>
      <div className="auth-form-container">
        <div className="form-heading"><span className="form-icon">{isDoctor ? <ShieldCheck size={24}/> : <Heart size={24}/>}</span><p className="eyebrow">{isDoctor ? 'ПОРТАЛ ЛІКАРЯ' : 'ОСОБИСТИЙ ПРОСТІР ПАЦІЄНТА'}</p><h1>{login ? (isDoctor ? 'З поверненням, лікарю.' : 'Раді бачити вас знову.') : (isDoctor ? 'Познайомимося, лікарю.' : 'Почнемо ваш шлях.')}</h1><p>{login ? 'Увійдіть, щоб повернутися до свого кабінету.' : isDoctor ? 'Створіть професійний профіль для своєї практики.' : 'Створіть особистий профіль. Починаємо з вас.'}</p></div>
        {error && <div className="form-alert" role="alert" tabIndex={-1} ref={alert}>{error}</div>}
        {login && state?.passwordReset && <p className="success-alert" role="status">Пароль оновлено. Увійдіть із новим паролем.</p>}
        {!login && isDoctor && loadError && <div className="form-alert" role="alert">{loadError} <button type="button" onClick={retry}>Спробувати ще раз</button></div>}
        <form onSubmit={submit} className="auth-form" aria-label={login ? 'Вхід до кабінету' : isDoctor ? 'Реєстрація лікаря' : 'Реєстрація пацієнта'}>
          <fieldset disabled={busy || loading}>
            {!login && <><div className="auth-role-caption">{isDoctor ? <ShieldCheck size={14}/> : <UserRound size={14}/>} {isDoctor ? 'Професійний профіль лікаря' : 'Особистий профіль пацієнта'}</div><InputField label="Ім’я та прізвище" name="fullName" value={values.fullName} onChange={change} error={fields.fullName} placeholder="Як до вас звертатися?" required minLength={2} maxLength={100} autoComplete="name"/></>}
            <InputField label="Електронна адреса" name="email" type="email" value={values.email} onChange={change} error={fields.email} placeholder={isDoctor ? 'doctor@example.com' : 'name@example.com'} required maxLength={254} autoComplete="email"/>
            <PasswordField value={values.password} onChange={change} error={fields.password} login={login}/>
            {login && <Link className="auth-recovery" to={isDoctor ? '/doctors/forgot-password' : '/forgot-password'}
              state={{ email: values.email }}>Забули пароль?</Link>}
            {!login && <>
              <InputField label="Повторіть пароль" name="passwordConfirm" type="password" value={values.passwordConfirm} onChange={change} error={fields.passwordConfirm} required autoComplete="new-password" maxLength={72} placeholder="Введіть пароль ще раз"/>
              {isDoctor ? <><SpecialtyField value={values.specialty} onChange={change} specialties={specialties} error={fields.specialty} disabled={!specialties.length}/><InputField label={<>Місце роботи <span className="optional">необов’язково</span></>} name="workplace" value={values.workplace} onChange={change} error={fields.workplace} placeholder="Клініка або приватна практика" maxLength={160} autoComplete="organization"/></> : <InputField label={<>Email вашого лікаря <span className="optional">необов’язково</span></>} name="doctorEmail" type="email" value={values.doctorEmail} onChange={change} error={fields.doctorEmail} maxLength={254} placeholder="doctor@example.com" hint="Можна залишити порожнім і користуватися MotionGuard самостійно."/>}
              <label className="checkbox-label"><input type="checkbox" name="acceptedTerms" checked={values.acceptedTerms} onChange={change} required aria-invalid={!!fields.acceptedTerms}/><span>Погоджуюся з <Link to="/privacy" target="_blank">умовами обробки даних</Link> для створення та роботи мого облікового запису.</span></label>
              {fields.acceptedTerms && <span className="field-error">{fields.acceptedTerms}</span>}
            </>}
            <button className="button button-dark submit-button" disabled={busy || loading || (!login && isDoctor && !specialties.length)} type="submit">{busy ? <><LoaderCircle className="spin" size={18}/> Зачекайте…</> : <>{login ? 'Увійти до кабінету' : isDoctor ? 'Створити профіль лікаря' : 'Створити особистий профіль'}</>}</button>
          </fieldset>
        </form>
        <div className="auth-security"><ShieldCheck size={16}/><span>{login ? 'Ваш кабінет доступний після входу.' : 'Введіть код із листа, щоб відкрити кабінет.'}</span></div>
        {isDoctor && <p className="local-note">Локальна версія · Кваліфікація лікаря ще не перевіряється.</p>}
        <p className="auth-other-role">{isDoctor ? <>Шукаєте власний простір відновлення? <Link to="/register">Реєстрація пацієнта</Link></> : <>Ви фахівець із реабілітації? <Link to="/doctors">До простору лікаря</Link></>}</p>
      </div>
      <div className="auth-copyright">© {new Date().getFullYear()} MotionGuard <span>Турбота в кожному кроці.</span></div>
    </section>
  </main>;
}

function ProtectedRoute({ children, page }) {
  const { doctor, loading, error, reload } = useAuth();
  const {pathname,search,hash}=useLocation();
  if (loading) return <div className="loading-screen"><LoaderCircle className="spin"/><p>Відкриваємо ваш простір…</p></div>;
  if (error) return <div className="loading-screen"><p role="alert">{error}</p><button className="button button-dark" onClick={reload}>Спробувати ще раз</button></div>;
  if (!doctor) return <Navigate to={page==='library'||page==='patients'?'/doctors/login':'/login'}
    state={{cabinetPath:pathname+search+hash}} replace/>;
  if (page==='settings') return <CabinetShell settings><CabinetSettings/></CabinetShell>;
  if (children) return <Suspense fallback={<div className="loading-screen">Відкриваємо камери…</div>}>{children}</Suspense>;
  return <CabinetShell>
    <Suspense fallback={<p role="status">Завантажуємо кабінет…</p>}>
      {page ? <Workflow account={doctor} page={page}/> : <CabinetOverview account={doctor}/>}
    </Suspense>
  </CabinetShell>;
}

function CabinetOverview({account}) {
  return <>
    <div className="patient-intro">
      <div><p className="patient-today">{new Date().toLocaleDateString('uk-UA',{weekday:'long',day:'numeric',month:'long'})}</p>
        <h1>Вітаємо, {account.fullName.split(/\s+/)[0]}.</h1></div>
      <Botanical className="patient-intro-flower" variant="front"/>
    </div>
    {account.role==='doctor' ? <DoctorOverview/> : <PatientOverview account={account}/>}
  </>;
}

function Profile() {
  const {doctor,setDoctor}=useAuth();
  const professional=doctor.role==='doctor';
  const {specialties,loadError,retry}=useSpecialties(professional);
  const fieldsFrom=account=>({
    fullName:account.fullName,description:account.description||'',
    ...(professional?{specialty:account.specialty,workplace:account.workplace}:{}),
  });
  const [values,setValues]=useState(()=>fieldsFrom(doctor));
  const [fields,setFields]=useState({});
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  const dirty=Object.keys(values).some(key=>values[key] !== (doctor[key]??''));
  function change(event) {
    const {name,value}=event.target;
    setValues(current=>({...current,[name]:value}));
    setSaved(false);
    setFields(current=>({...current,[name]:undefined}));
  }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setSaved(false);
    try {
      const data=await api('/profile',{method:'PATCH',body:values});
      setDoctor(data.doctor); setValues(fieldsFrom(data.doctor)); setSaved(true);
    } catch (reason) {
      setError(reason.message); setFields(reason.fields||{});
    } finally { setBusy(false); }
  }
  return <section className="patient-day settings-panel" id="account-profile">
    <div className="patient-section-title"><h2>Профіль</h2></div>
    {error&&<div className="form-alert" role="alert">{error}</div>}
    {loadError&&<div className="form-alert" role="alert">{loadError} <button type="button" onClick={retry}>Спробувати ще раз</button></div>}
    {saved&&<div className="success-alert" role="status">Зміни збережено.</div>}
    <form onSubmit={submit}><fieldset disabled={busy}>
      <InputField label="Ім’я та прізвище" name="fullName" value={values.fullName} onChange={change} error={fields.fullName} required minLength={2} maxLength={100} autoComplete="name"/>
      <InputField label="Електронна адреса" name="profileEmail" type="email" value={doctor.email} readOnly/>
      {professional&&<>
        <SpecialtyField value={values.specialty} onChange={change} specialties={specialties} error={fields.specialty} disabled={!specialties.length}/>
        <InputField label="Місце роботи" name="workplace" value={values.workplace} onChange={change} error={fields.workplace} maxLength={160} autoComplete="organization"/>
      </>}
      <div className="field"><label htmlFor="profile-description">Про себе</label>
        <textarea id="profile-description" name="description" rows={3} maxLength={1500} value={values.description} onChange={change}
          aria-invalid={!!fields.description} aria-describedby={fields.description?'profile-description-error':undefined}/>
        {fields.description&&<span className="field-error" id="profile-description-error">{fields.description}</span>}
      </div>
      <button type="submit" className="button button-dark" disabled={busy||!dirty||(professional&&!specialties.length)}>Зберегти профіль</button>
    </fieldset></form>
  </section>;
}

function SimplePage({ children, title, description }) {
  return <main className="simple-page"><Brand/><section><span className="form-icon"><Mail size={24}/></span><h1>{title}</h1>{description && <p className="simple-description">{description}</p>}{children}</section><Link to="/" className="back-link">На головну</Link></main>;
}

function useCodeDelivery(endpoint, initialLocal) {
  const [local, setLocal] = useState(!!initialLocal);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(email) {
    setBusy(true); setMessage('');
    try {
      const data = await api(endpoint, { method: 'POST', body: { email } });
      setMessage(data.message); setLocal(data.localMailbox);
    }
    finally { setBusy(false); }
  }
  return { local, message, busy, send };
}

function LocalCodeLink() {
  return <Link className="auth-recovery" to="/dev/mailbox" target="_blank" rel="noopener">Відкрити локальну пошту</Link>;
}

function CheckEmail() {
  const { state } = useLocation();
  const { setDoctor } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState(state?.email || '');
  const [code, setCode] = useState('');
  const [error, setError] = useState(state?.notice || '');
  const [verifying, setVerifying] = useState(false);
  const form = useRef(null);
  const confirming = useRef(false);
  const delivery = useCodeDelivery('/auth/resend-verification', state?.localMailbox);
  const busy = verifying || delivery.busy;
  async function verify(value) {
    if (confirming.current || delivery.busy) return;
    confirming.current = true;
    setVerifying(true); setError('');
    try {
      const { doctor } = await api('/auth/verify-email', { method: 'POST', body: { email, code: value } });
      setDoctor(doctor);
      navigate(state?.cabinetPath || '/cabinet', { replace: true });
    } catch (error) {
      setError(error.message);
      requestAnimationFrame(() => form.current?.elements.code.select());
    }
    finally { confirming.current = false; setVerifying(false); }
  }
  async function resend() {
    if (!form.current.elements.email.reportValidity()) return;
    setCode(''); setError('');
    try { await delivery.send(email); }
    catch (error) { setError(error.message); }
  }
  return <SimplePage title="Підтвердьте електронну адресу" description="Введіть шестизначний код із листа MotionGuard. Він дійсний 15 хвилин.">
    <form ref={form} onSubmit={event => { event.preventDefault(); void verify(code); }}>
      <fieldset className="account-code-fields" disabled={busy}>
        <InputField label="Електронна адреса" name="email" type="email" value={email} onChange={event => { setEmail(event.target.value); setCode(''); }}
          required maxLength={254} autoComplete="email"/>
        <EmailCodeInput value={code} onChange={value => {
          setCode(value);
          if (value.length === 6 && form.current.elements.email.validity.valid) void verify(value);
        }}/>
        <div className="account-code-actions">
          <button type="submit" className="button button-dark" disabled={code.length !== 6}>{verifying ? 'Перевіряємо…' : 'Підтвердити код'}</button>
          <button type="button" className="button button-outline" onClick={resend}>{delivery.busy ? 'Надсилаємо…' : 'Надіслати код ще раз'}</button>
        </div>
      </fieldset>
    </form>
    {error && <p className="form-alert" role="alert">{error}</p>}
    {delivery.message && <p className="success-alert" role="status">{delivery.message}</p>}
    {delivery.local && <LocalCodeLink/>}
    <Link className="card-link" to={state?.role === 'doctor' ? '/doctors/login' : '/login'}>Перейти до входу</Link>
  </SimplePage>;
}

function ForgotPassword({ role }) {
  const navigate=useNavigate();
  const loginPath=role==='doctor'?'/doctors/login':'/login';
  return <SimplePage title="Відновлення пароля" description="Підтвердьте адресу та задайте новий пароль.">
    <PasswordRecovery onDone={email=>navigate(loginPath,{replace:true,state:{email,passwordReset:true}})}/>
    <Link className="card-link" to={loginPath}>Повернутися до входу</Link>
  </SimplePage>;
}

function VerifyEmail() {
  const [verifiedRole, setVerifiedRole] = useState('patient');
  const { search } = useLocation();
  const token = new URLSearchParams(search).get('token');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function verify() {
    setBusy(true); setError('');
    try { const data = await api('/auth/verify-email', {method:'POST', body:{token}}); setVerifiedRole(data.role); setDone(true); }
    catch(error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <SimplePage title={done ? 'Адресу підтверджено.' : 'Підтвердимо знайомство?'} description={done ? 'Тепер можна увійти й відкрити особистий кабінет.' : 'Підтвердьте електронну адресу для свого облікового запису MotionGuard.'}>{done ? <Link className="button button-dark" to={verifiedRole === 'doctor' ? '/doctors/login' : '/login'}>Увійти до кабінету</Link> : <button className="button button-dark" disabled={busy || !token} onClick={verify}>{busy ? 'Зачекайте…' : 'Підтвердити адресу'} <Check size={17}/></button>}{error && <div className="form-alert" role="alert">{error}</div>}<Link className="card-link" to="/check-email">Потрібен новий лист?</Link></SimplePage>;
}

function LocalMailbox() {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try { setMessages((await api('/dev/mailbox')).messages); }
    catch(error) { setError(error.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  return <SimplePage title="Локальна пошта" description="Скринька для перевірки реєстрації та зміни пароля на цьому комп’ютері.">
    <button className="button button-outline" onClick={load} disabled={loading}>{loading ? 'Завантаження…' : 'Оновити скриньку'}</button>
    {error && <p className="form-alert" role="alert">{error}</p>}
    {!loading && !messages.length && !error && <p className="empty-message">Листів поки немає. Зареєструйтеся або запросіть код.</p>}
    <div className="mail-list">{messages.map(message => <article key={message.id}>
      <small>Для {message.recipient}</small><h2>{message.subject}</h2>
      {message.code ? <p><strong className="mail-code">{message.code}</strong></p> :
        <Link className="button button-dark" to={new URL(message.link).pathname + new URL(message.link).search}>Відкрити лист</Link>}
    </article>)}</div>
  </SimplePage>;
}

function Privacy() {
  return <SimplePage title="Обробка персональних даних" description="Положення для тестового середовища MotionGuard">
    <div className="privacy-copy">
      <p>Для реєстрації та входу зберігаються ім’я, електронна адреса, роль, хеш пароля, дата реєстрації та час згоди. Для профілю лікаря також зберігаються спеціальність і вказане під час реєстрації місце роботи.</p>
      <p>Для роботи кабінету зберігаються запити на співпрацю, особливі потреби, призначення та результати сесій. Лікар отримує доступ до профілю, призначень і звітів пацієнта на час активної співпраці.</p>
      <p>Відео, які ви завантажуєте, аналізуються для визначення скелетних точок і порівняння рухів з еталоном. MotionGuard зберігає завантажені записи й сформовані звіти. У локальному режимі файли зберігаються на диску, а в хмарному режимі — у приватному сховищі. Дані облікового запису зберігаються в базі SQLite.</p>
      <p>У тестовому середовищі використовуйте вигадані профілі й записи, на обробку яких маєте згоду. Для видалення даних зверніться до адміністратора цього середовища.</p>
    </div>
  </SimplePage>;
}

function CabinetShell({settings=false,children}) {
  const {doctor}=useAuth();
  const professional=doctor.role==='doctor';
  return <div className="patient-space">
    <div className="patient-frame">
      <header className="patient-header">
        <Brand portal={doctor.role}/>
        <nav aria-label={professional?'Кабінет лікаря':'Кабінет пацієнта'}>
          <NavLink to="/cabinet" end>Огляд</NavLink>
          {professional ? <>
            <NavLink to="/cabinet/patients">Пацієнти</NavLink>
            <NavLink to="/cabinet/library">Бібліотека</NavLink>
          </> : <>
            <NavLink to="/cabinet/cooperation">Мій лікар</NavLink>
            <NavLink to="/cabinet/history">Історія</NavLink>
          </>}
        </nav>
        <div className="cabinet-header-actions">
          <CabinetNotifications key={doctor.id} account={doctor}/>
          <Link to="/cabinet/settings" className="patient-settings-flower" aria-label="Налаштування" title="Налаштування" aria-current={settings?'page':undefined}>
            <span className="patient-vine" aria-hidden="true"><i/><i/><i/><i/></span>
            <span className="patient-flower-head" aria-hidden="true"/>
            <span className="patient-gear"><Settings size={16} aria-hidden="true"/></span>
          </Link>
        </div>
      </header>
      <main className="patient-main">{children}</main>
      <footer className="patient-footer"><span>MotionGuard</span><Link to={professional?'/doctors':'/'}>На головну</Link></footer>
    </div>
  </div>;
}

function CabinetSettings() {
  const {doctor,logout}=useAuth();
  const navigate=useNavigate();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function leave() {
    setBusy(true); setError('');
    try {
      await logout();
      navigate(doctor.role==='doctor'?'/doctors/login':'/login',{replace:true});
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="patient-intro cabinet-settings-title"><h1>Налаштування</h1></div>
    <nav className="cabinet-local-nav" aria-label="Розділи налаштувань">
      <a href="#account-profile">Профіль</a><a href="#account-password">Пароль</a><a href="#account-cameras">Камери</a>
    </nav>
    <div className="patient-settings-grid">
      <Profile/>
      <div className="settings-password" id="account-password"><ChangePassword/></div>
      <section className="patient-day settings-panel" id="account-cameras">
        <div className="patient-section-title"><h2>Камери</h2></div>
        <UsedCameraList/>
      </section>
    </div>
    <button type="button" className="patient-text-button patient-logout" onClick={leave} disabled={busy}><LogOut size={16}/> Вийти з кабінету</button>
    {error&&<p role="alert" className="field-error">{error}</p>}
  </>;
}

function UsedCameraList() {
  const [items,setItems]=useState(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    api('/profile/cameras',{signal:controller.signal}).then(data=>setItems(data.items))
      .catch(reason=>{if (reason.name!=='AbortError') setError(reason.message);});
    return ()=>controller.abort();
  },[]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">Завантажуємо список камер…</p>;
  if (!items.length) return <p>Камери, які ви використовуєте у вправах, з’являться тут.</p>;
  return <ul className="used-camera-list">{items.map(item=><li key={item.view+item.name}><strong>{item.name}</strong>
    <span>{item.view==='front'?'Фронтальний ракурс':'Бічний ракурс'}</span></li>)}</ul>;
}

function NotFound() { return <main className="not-found"><Brand/><p className="eyebrow">404 · НЕ ТУДИ ЗВЕРНУЛИ</p><h1>Знайдемо <span className="serif-word">новий шлях.</span></h1><p>Цієї сторінки немає. Повернімося до знайомого простору.</p><Link className="button button-dark" to="/">На головну</Link></main>; }

function DoctorWelcome() {
  const { doctor } = useAuth();
  return <DoctorLanding account={doctor?.role==='doctor'?doctor:null} Brand={Brand}/>;
}

function App() {
  if (window.location.pathname === "/camera") return <Suspense fallback={<div className="loading-screen">Відкриваємо камеру…</div>}><PhoneCamera/></Suspense>;
  return <BrowserRouter><AuthProvider><RouteEffects/><Routes><Route path="/" element={<Landing/>}/><Route path="/register" element={<AuthPage key="patient-register" role="patient"/>}/><Route path="/doctors" element={<DoctorWelcome/>}/><Route path="/doctors/register" element={<AuthPage key="doctor-register" role="doctor"/>}/><Route path="/doctors/login" element={<AuthPage key="doctor-login" role="doctor" login/>}/><Route path="/login" element={<AuthPage key="patient-login" role="patient" login/>}/><Route path="/cabinet" element={<ProtectedRoute/>}/><Route path="/cabinet/cameras" element={<Navigate to="/cabinet/settings#account-cameras" replace/>}/><Route path="/cabinet/profile" element={<Navigate to="/cabinet/settings#account-profile" replace/>}/>
      <Route path="/cabinet/calendar" element={<ProtectedRoute page="calendar"/>}/>
      <Route path="/cabinet/settings" element={<ProtectedRoute page="settings"/>}/>
      <Route path="/cabinet/cooperation" element={<ProtectedRoute page="cooperation"/>}/>
      <Route path="/cabinet/history" element={<ProtectedRoute page="history"/>}/>
      <Route path="/cabinet/patients" element={<ProtectedRoute page="patients"/>}/>
      <Route path="/cabinet/patients/:patientId" element={<ProtectedRoute page="patients"/>}/>
      <Route path="/cabinet/library" element={<ProtectedRoute page="library"/>}/>
      <Route path="/cabinet/offline/:id" element={<ProtectedRoute page="offline"/>}/>
      <Route path="/cabinet/live/:id" element={<ProtectedRoute page="live"/>}/>
      <Route path="/cabinet/reports/:id" element={<ProtectedRoute page="report"/>}/><Route path="/check-email" element={<CheckEmail/>}/><Route path="/verify-email" element={<VerifyEmail/>}/>
      <Route path="/forgot-password" element={<ForgotPassword key="patient-recovery" role="patient"/>}/>
      <Route path="/doctors/forgot-password" element={<ForgotPassword key="doctor-recovery" role="doctor"/>}/>
      <Route path="/dev/mailbox" element={<LocalMailbox/>}/><Route path="/privacy" element={<Privacy/>}/><Route path="*" element={<NotFound/>}/></Routes></AuthProvider></BrowserRouter>;
}

createRoot(document.getElementById('root')).render(<App/>);

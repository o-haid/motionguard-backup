import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Menu, ShieldCheck, UserRound, X } from 'lucide-react';
import { Botanical, Lace, usePageMotion } from './VintageDetails';
import './doctors.css';

export default function DoctorLanding({ account, Brand }) {
  const [menuOpen,setMenuOpen] = useState(false);
  const root = usePageMotion();
  const destination = account ? '/cabinet' : '/doctors/register';
  const navigation = <><a href="#doctor-space">Можливості</a><a href="#doctor-start">Як долучитися</a><Link to="/">Для пацієнтів</Link></>;

  return <div className="doctor-landing vintage-page" ref={root}>
    <div className="scroll-progress" aria-hidden="true"/>
    <header className="site-header doctor-site-header">
      <div className="header-inner">
        <Brand portal="doctor"/>
        <nav className="desktop-nav" aria-label="Навігація порталу лікарів">{navigation}</nav>
        <div className="header-actions">
          {account ? <Link className="button button-dark button-small" to="/cabinet">Мій кабінет</Link> : <>
            <Link className="login-link" to="/doctors/login">Увійти</Link>
            <Link className="button button-dark button-small" to="/doctors/register">Створити профіль</Link>
          </>}
          <button className="icon-button menu-button" type="button" aria-label={menuOpen?'Закрити меню':'Відкрити меню'} aria-expanded={menuOpen} onClick={()=>setMenuOpen(!menuOpen)}>{menuOpen?<X/>:<Menu/>}</button>
        </div>
      </div>
      {menuOpen&&<nav className="mobile-nav" aria-label="Мобільна навігація лікарів" onClick={()=>setMenuOpen(false)}>
        {navigation}{!account&&<Link to="/doctors/login">Увійти до кабінету лікаря</Link>}
      </nav>}
    </header>

    <main id="top">
      <section className="v-hero doctor-hero" aria-labelledby="doctor-hero-title">
        <div className="v-hero-media"><img src="/images/doctor-guided-exercise.webp" alt="Лікарка допомагає пацієнтці скоригувати рух руки під час вправи" width="1672" height="941" fetchPriority="high" decoding="async"/></div>
        <div className="v-hero-wash doctor-hero-wash" aria-hidden="true"/>
        <div className="v-hero-ornament" aria-hidden="true"><Lace className="doctor-hero-lace" variant="cutout"/></div>
        <div className="v-hero-copy doctor-hero-copy">
          <h1 id="doctor-hero-title">Ви повертаєте<br/><em>до руху.</em></h1>
          <p className="doctor-lead">Ведіть пацієнтів, призначайте вправи й переглядайте звіти в одному кабінеті.</p>
          <div className="v-hero-actions"><Link className="button button-dark" to={account?'/cabinet':'/doctors/login'}>Відкрити кабінет</Link></div>
        </div>
        <Botanical className="doctor-hero-flower"/>
      </section>

      <section className="doctor-space page-width" id="doctor-space" aria-labelledby="doctor-space-title">
        <div className="doctor-section-heading">
          <h2 id="doctor-space-title" data-reveal>Вправи, призначення <em>та звіти</em></h2>
          <Botanical className="doctor-space-flower" variant="front"/>
        </div>
        <div className="doctor-feature-grid">
          <article data-reveal><UserRound size={25} strokeWidth={1.4} aria-hidden="true"/><h3>Пацієнти</h3><p>Приймайте запити на співпрацю та зазначайте особливі потреби пацієнтів.</p></article>
          <article data-reveal><ShieldCheck size={25} strokeWidth={1.4} aria-hidden="true"/><h3>Бібліотека вправ</h3><p>Розмічайте фази у відеоеталонах і налаштовуйте критерії оцінювання.</p></article>
          <article data-reveal><Activity size={25} strokeWidth={1.4} aria-hidden="true"/><h3>Призначення й звіти</h3><p>Призначайте комплекси на конкретні дні й переглядайте результати занять.</p></article>
        </div>
      </section>

      <section className="doctor-invitation" id="doctor-start" aria-labelledby="doctor-start-title">
        <div className="page-width doctor-invitation-inner">
          <div data-reveal><h2 id="doctor-start-title">Як долучитися</h2><Link className="button button-lime" to={destination}>{account?'Перейти до кабінету':'Зареєструватися як лікар'}</Link></div>
          <ol className="doctor-start-steps">
            <li data-reveal><h3>Створіть профіль</h3><p>Вкажіть своє ім’я, спеціальність і місце роботи за бажанням.</p></li>
            <li data-reveal><h3>Підтвердьте пошту</h3><p>Відкрийте посилання з листа.</p></li>
            <li data-reveal><h3>Увійдіть у кабінет</h3><p>Додавайте вправи й опрацьовуйте запити пацієнтів.</p></li>
          </ol>
        </div>
        <Lace className="doctor-start-lace" variant="cutout"/>
      </section>
    </main>
    <footer className="site-footer doctor-footer page-width"><Brand portal="doctor"/><Link to="/">Для пацієнтів</Link><small>© {new Date().getFullYear()} MotionGuard</small></footer>
  </div>;
}

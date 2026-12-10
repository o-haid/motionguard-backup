import { Link } from 'react-router-dom';
import { Activity, CalendarDays, ClipboardList, Leaf } from 'lucide-react';
import { Botanical, HeroMedia, Lace, usePageMotion } from './VintageDetails';

const principles = [
  { Icon: CalendarDays, title: 'Призначення', text: 'Переглядайте комплекси, які лікар додав у ваш календар.' },
  { Icon: Activity, title: 'Заняття', text: 'Займайтеся з камерою та підказками або завантажуйте запис для аналізу.' },
  { Icon: ClipboardList, title: 'Прогрес', text: 'Читайте звіти й відстежуйте результати в історії занять.' },
];

export default function Landing({ account, Header, Brand }) {
  const root = usePageMotion();
  const destination = account ? '/cabinet' : '/register';
  return <div className="vintage-page" ref={root}>
    <div className="scroll-progress" aria-hidden="true"/>
    <Header/>
    <main id="top">
      <section className="v-hero" aria-labelledby="hero-title">
        <HeroMedia/>
        <div className="v-hero-wash"/>
        <div className="v-hero-ornament" aria-hidden="true"><Lace className="v-hero-lace" variant="cutout"/></div>
        <div className="v-hero-copy">
          <p className="v-kicker"><span/> ДОМАШНЄ ВІДНОВЛЕННЯ</p>
          <h1 id="hero-title">Повертайтеся<br/><em>до руху.</em></h1>
          <p className="v-hero-description">Виконуйте призначені лікарем вправи вдома<br className="desktop-break"/> та відстежуйте свій прогрес.</p>
          <div className="v-hero-actions"><Link to={destination} className="button button-dark">{account ? 'Відкрити кабінет' : 'Створити профіль'}</Link></div>
        </div>
        <Botanical className="v-hero-flower"/>
      </section>

      <div className="v-chapter page-width"><a href="#approach">Можливості MotionGuard</a></div>

      <section className="v-approach page-width" id="approach">
        <Lace className="v-approach-lace" variant="cutout"/>
        <div className="v-section-heading" data-reveal><p className="v-kicker"><span className="v-section-index">I.</span> МОЖЛИВОСТІ</p><h2>Як працює <em>MotionGuard</em></h2></div>
        <div className="v-principles">{principles.map(({ Icon, title, text }) => <article key={title} data-reveal><div className="v-principle-top"><Icon size={28} strokeWidth={1.2} aria-hidden="true"/></div><h3>{title}</h3><p>{text}</p></article>)}</div>
      </section>

      <section className="v-manifesto" aria-label="Наше переконання"><div className="page-width" data-reveal><Leaf size={24} strokeWidth={1} aria-hidden="true"/><p>Кожен рух має значення.</p></div><Lace className="v-manifesto-lace" variant="cutout"/></section>

      <section className="v-start" id="start"><div className="page-width"><div className="v-start-heading" data-reveal><div><p className="v-kicker"><span className="v-section-index">II.</span> ПЕРШІ КРОКИ</p><h2>Як почати</h2></div></div><ol className="v-steps"><li data-reveal><span>01</span><div><h3>Створіть профіль</h3><p>Вкажіть ім’я та email, задайте пароль.</p></div></li><li data-reveal><span>02</span><div><h3>Підтвердьте пошту</h3><p>Відкрийте посилання з листа й увійдіть у кабінет.</p></div></li><li data-reveal><span>03</span><div><h3>Додайте лікаря</h3><p>Надішліть запит на співпрацю за його email.</p></div></li></ol></div><Lace className="v-start-lace" variant="cutout"/></section>

      <section className="v-invitation page-width" data-reveal><Botanical className="v-invitation-flower" variant="front"/><h2>Готові <em>почати?</em></h2><Link to={destination} className="button button-dark">{account ? 'Відкрити кабінет' : 'Створити профіль'}</Link><Lace className="v-invitation-lace" variant="cutout"/></section>
    </main>
    <footer className="site-footer v-footer page-width"><Brand/><Link to="/privacy">Конфіденційність</Link><a href="#top">Нагору</a><small>© {new Date().getFullYear()} MotionGuard</small></footer>
  </div>;
}

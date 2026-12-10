import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { siteMedia } from './site-media';

const botanicals = {
  engraving: { src: siteMedia.echinacea, width: 1024, height: 1536 },
  front: { src: '/images/echinacea-short-front.webp', width: 480, height: 480 },
};

export function Botanical({ className = '', variant = 'engraving' }) {
  const {src,width,height}=botanicals[variant];
  return <img className={`botanical ${className}`} src={src} alt="" aria-hidden="true" loading="lazy" width={width} height={height}/>;
}

const laceImages = {
  engraving: { src: '/images/lace-doily.svg', size: 600 },
  cutout: { src: '/images/lace-cutout.svg', size: 376 },
};

export function Lace({ className = '', variant = 'engraving' }) {
  const {src,size}=laceImages[variant];
  return <img className={`lace ${className}`} src={src} alt="" aria-hidden="true" loading="lazy" decoding="async" width={size} height={size}/>;
}

export function usePageMotion() {
  const root = useRef(null);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const draw = () => {
      frame = 0;
      if (!root.current) return;
      const available = document.documentElement.scrollHeight - window.innerHeight;
      root.current.style.setProperty('--page-progress', available > 0 ? Math.min(1, Math.max(0, window.scrollY / available)) : 0);
      root.current.style.setProperty('--parallax', `${reduced.matches ? 0 : Math.min(window.scrollY * .16, 100)}px`);
      root.current.style.setProperty('--flower-turn', `${reduced.matches ? 0 : Math.min(window.scrollY * .006, 8)}deg`);
    };
    const update = () => { if (!frame) frame = requestAnimationFrame(draw); };
    const resize = new ResizeObserver(update);
    resize.observe(document.body);
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    reduced.addEventListener('change', update);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      reduced.removeEventListener('change', update);
    };
  }, []);
  return root;
}

export function HeroMedia() {
  const video = useRef(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [motionAllowed, setMotionAllowed] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !navigator.connection?.saveData);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setMotionAllowed(!preference.matches && !navigator.connection?.saveData);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  const showVideo = Boolean(siteMedia.heroVideo && motionAllowed && !failed);
  function toggle() {
    if (!video.current) return;
    if (video.current.paused) video.current.play().catch(() => setFailed(true));
    else video.current.pause();
  }
  return <>
    <div className="v-hero-media" aria-hidden="true">
      <img src={siteMedia.heroPoster} alt="" width="1672" height="941" fetchPriority="high" decoding="async"/>
      {showVideo && <video ref={video} className={ready ? 'is-ready' : ''} src={siteMedia.heroVideo} poster={siteMedia.heroPoster} autoPlay muted loop playsInline preload="metadata" tabIndex={-1} onPlaying={() => { setReady(true); setPlaying(true); }} onPause={() => setPlaying(false)} onError={() => { setReady(false); setFailed(true); }}/>} 
    </div>
    {showVideo && ready && <button className="v-video-control" onClick={toggle} aria-label={playing ? 'Призупинити фонове відео' : 'Відтворити фонове відео'}>{playing ? <Pause size={14}/> : <Play size={14}/>}<span>{playing ? 'Зупинити мить' : 'Продовжити рух'}</span></button>}
  </>;
}

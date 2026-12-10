// Set VITE_HERO_VIDEO_URL or add hero-exercise.mp4 / hero-exercise.webm in src/assets.
// Without a clip the hero uses the poster, without requesting a missing video.
const localClips = import.meta.glob('./assets/hero-exercise.{webm,mp4}', {
  eager: true,
  query: '?url',
  import: 'default',
});

export const siteMedia = {
  heroPoster: '/images/movement-poster.webp',
  heroVideo: import.meta.env.VITE_HERO_VIDEO_URL || Object.values(localClips)[0] || '',
  echinacea: '/images/echinacea-engraving.webp',
};

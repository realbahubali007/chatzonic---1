// Optional build-time defaults so you can ship your own connection helper:  VITE_PEER_HOST=my-helper.onrender.com
const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
export const SERVER = { host: env.VITE_PEER_HOST || '', port: Number(env.VITE_PEER_PORT) || 443, path: env.VITE_PEER_PATH || '/', secure: env.VITE_PEER_SECURE !== 'false', key: 'peerjs', fallback: true };

export const ACCENTS = {
  violet: ['#8b5cf6', '#ec4899'],
  ocean: ['#06b6d4', '#3b82f6'],
  sunset: ['#f43f5e', '#fb923c'],
  gold: ['#f59e0b', '#ef4444'],
  forest: ['#10b981', '#06b6d4'],
  indigo: ['#6366f1', '#8b5cf6'],
  candy: ['#ff3d9a', '#7c5cff'],
  lagoon: ['#22d3ee', '#a855f7'],
  lime: ['#a3e635', '#22d3ee'],
  flame: ['#ff5f6d', '#ffc371'],
};

export const DEFAULT_SETTINGS = {
  theme: 'dark',          // dark | light | auto
  accent: 'violet',
  wallpaper: 'aurora',    // aurora | mesh | dots | plain | custom
  customWallpaper: null,
  bubble: 'round',        // round | soft | sharp
  fontSize: 15,
  density: 'comfortable', // compact | comfortable | spacious
  motion: 'full',         // full | reduced | off
  blur: true,
  sendOnEnter: true,
  sounds: true,
  notifications: false,
  typing: true,
  readReceipts: true,
  showOnline: true,       // appear in the "who is online" list so friends can find you (needs a ChatZonic helper)
  imgFormat: 'webp',      // webp | jpeg | png | original  (webp quietly becomes jpeg on browsers that cannot encode it, e.g. Safari)
  imgQuality: 0.82,
  imgMaxDim: 1600,
  maxFileMB: 150,
  server: SERVER,
  relay: { mode: 'public', url: '', user: '', pass: '' }, // public | off | custom (TURN fallback for strict networks)
};

// Weak devices start in a lighter visual mode (can be changed in Settings)
export function initialSettings() {
  const low = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 2;
  return low ? { motion: 'reduced', blur: false, wallpaper: 'mesh' } : {};
}

export const PRESETS = {
  max: { motion: 'full', blur: true, wallpaper: 'aurora' },
  balanced: { motion: 'reduced', blur: true, wallpaper: 'mesh' },
  lite: { motion: 'off', blur: false, wallpaper: 'plain' },
};

const mix = (a, b) => '#' + [1, 3, 5].map((i) => Math.round((parseInt(a.slice(i, i + 2), 16) + parseInt(b.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('');
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ');

export function applySettings(s) {
  const r = document.documentElement;
  const theme = s.theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : s.theme;
  const [a, b] = ACCENTS[s.accent] || ACCENTS.violet;
  r.dataset.theme = theme;
  r.dataset.bubble = s.bubble;
  r.dataset.density = s.density;
  r.dataset.motion = s.motion;
  r.dataset.blur = s.blur ? 'on' : 'off';
  r.dataset.wallpaper = s.wallpaper;
  r.style.setProperty('--accent', a);
  r.style.setProperty('--accent2', b);
  r.style.setProperty('--accent-rgb', hexToRgb(a));
  r.style.setProperty('--accent2-rgb', hexToRgb(b));
  r.style.setProperty('--accent-mid', mix(a, b));
  r.style.setProperty('--font-size', s.fontSize + 'px');
  r.style.setProperty('--wp-img', s.customWallpaper ? `url(${s.customWallpaper})` : 'none');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0a0a14' : '#f4f4fb');
}

// UI-only bits remembered before login so the sign-in page matches your taste
const LS = 'cz-ui';
export function loadUIPrefs() {
  try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; }   // blocked storage → defaults, never a crash
}
export function readLastUser() { try { return localStorage.getItem('cz-last-user') || ''; } catch { return ''; } }
export function saveLastUser(u) { try { localStorage.setItem('cz-last-user', u); } catch { /* storage blocked: fine */ } }
export function saveUIPrefs(s) {
  try { localStorage.setItem(LS, JSON.stringify({ theme: s.theme, accent: s.accent, motion: s.motion, blur: s.blur })); } catch {}
}

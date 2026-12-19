// Small shared helpers
export const utf8 = new TextEncoder();
export const fromUtf8 = new TextDecoder();

export const uid = () => {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
};

export function b64(u8) {
  let s = '';
  const C = 0x8000;
  for (let i = 0; i < u8.length; i += C) s += String.fromCharCode.apply(null, u8.subarray(i, i + C));
  return btoa(s);
}
export function unb64(str) {
  const bin = atob(str);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const cx = (...a) => a.filter(Boolean).join(' ');

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
export const validUsername = (u) => typeof u === 'string' && USERNAME_RE.test(u);

export function formatBytes(n = 0) {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n >= 100 ? 0 : 1)} ${u[i]}`;
}

export const formatTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
export function formatDay(ts) {
  const d = new Date(ts);
  const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (dayKey(ts) === dayKey(now)) return 'Today';
  if (dayKey(ts) === dayKey(y)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
export function formatShort(ts) {
  if (!ts) return '';
  const now = new Date();
  if (dayKey(ts) === dayKey(now)) return formatTime(ts);
  const diff = (now - ts) / 86400000;
  if (diff < 6) return new Date(ts).toLocaleDateString([], { weekday: 'short' });
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
export function lastSeenText(ts) {
  if (!ts) return 'offline';
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'last seen just now';
  if (m < 60) return `last seen ${m}m ago`;
  return `last seen ${formatShort(ts)}`;
}

export function initials(name = '') {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
export function hashStr(s = '') {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Classify a file for icons / inline preview
export function fileKind(name = '', mime = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (mime.startsWith('image/')) return { kind: 'image', label: ext || 'img', color: '#ec4899' };
  if (mime.startsWith('video/')) return { kind: 'video', label: ext || 'vid', color: '#8b5cf6' };
  if (mime.startsWith('audio/')) return { kind: 'audio', label: ext || 'aud', color: '#06b6d4' };
  if (ext === 'pdf' || mime === 'application/pdf') return { kind: 'pdf', label: 'PDF', color: '#ef4444' };
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return { kind: 'archive', label: ext, color: '#f59e0b' };
  if (['doc', 'docx', 'odt', 'rtf', 'pages'].includes(ext)) return { kind: 'doc', label: ext, color: '#3b82f6' };
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return { kind: 'sheet', label: ext, color: '#10b981' };
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return { kind: 'slides', label: ext, color: '#f97316' };
  if (['js', 'jsx', 'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'cs', 'go', 'rs', 'rb', 'php', 'html', 'css', 'json', 'xml', 'yml', 'yaml', 'sh', 'sql', 'md'].includes(ext)) return { kind: 'code', label: ext, color: '#14b8a6' };
  if (mime.startsWith('text/') || ext === 'txt') return { kind: 'text', label: ext || 'txt', color: '#94a3b8' };
  return { kind: 'file', label: ext || 'file', color: '#64748b' };
}

export const isEmojiOnly = (t = '') => {
  const s = t.trim();
  if (!s || s.length > 16) return false;
  return /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s)+$/u.test(s);
};

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

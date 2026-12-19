export function loadBitmap(file) {
  return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
}

export async function imageSize(file) {
  try { const b = await loadBitmap(file); const r = { w: b.width, h: b.height }; b.close?.(); return r; } catch { return {}; }
}

const MIME = { webp: 'image/webp', jpeg: 'image/jpeg', png: 'image/png' };

// Safari (and some WebViews) cannot encode WebP: toBlob() quietly hands back a PNG that can be 5-10x larger.
let webpOK = null;
export function canEncodeWebP() {
  if (webpOK === null) {
    try { const c = document.createElement('canvas'); c.width = c.height = 2; webpOK = c.toDataURL('image/webp').startsWith('data:image/webp'); } catch { webpOK = false; }
  }
  return webpOK;
}
export async function compressImage(file, { maxDim = 1600, format = 'webp', quality = 0.82 } = {}) {
  const bmp = await loadBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const c = canvas.getContext('2d');
  let mime = MIME[format] || MIME.webp;
  if (mime === 'image/webp' && !canEncodeWebP()) mime = 'image/jpeg';
  if (mime === 'image/jpeg') { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); }
  c.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, mime, quality));
  if (!blob) throw new Error('encode failed');
  if (blob.type !== mime && mime === 'image/webp') {            // the browser lied about WebP: redo as JPEG
    c.fillStyle = '#fff'; c.globalCompositeOperation = 'destination-over'; c.fillRect(0, 0, w, h);
    const j = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (j) return { blob: j, w, h };
  }
  return { blob, w, h };
}

export const readDataURL = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(file);
});

export function loadImageEl(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

// Downscale a wallpaper to keep settings small
export async function wallpaperFromFile(file) {
  const { blob } = await compressImage(file, { maxDim: 1400, format: 'jpeg', quality: 0.7 });
  return readDataURL(blob);
}

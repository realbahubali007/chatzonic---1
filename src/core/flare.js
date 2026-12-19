// Pointer-reactive "glass flare": tells glass surfaces where the pointer is, so a soft specular
// highlight follows it. One passive listener, one rAF per frame, only the hovered surface is touched.
const SEL = '.glass, .btn, .chat-item, .set-nav button, .preset-row button, .info-card, .swatch, .wp-opt';
export function initFlare() {
  if (matchMedia('(pointer: coarse)').matches) return () => {};
  let raf = 0, x = 0, y = 0, target = null;
  const apply = () => {
    raf = 0;
    const root = document.documentElement;
    if (root.dataset.motion === 'off') return;
    root.style.setProperty('--px', (x / innerWidth - 0.5).toFixed(3));
    root.style.setProperty('--py', (y / innerHeight - 0.5).toFixed(3));
    const el = target?.closest?.(SEL);
    if (el) {
      const b = el.getBoundingClientRect();
      el.style.setProperty('--mx', x - b.left + 'px');
      el.style.setProperty('--my', y - b.top + 'px');
    }
  };
  const move = (e) => { x = e.clientX; y = e.clientY; target = e.target; if (!raf) raf = requestAnimationFrame(apply); };
  addEventListener('pointermove', move, { passive: true });
  return () => removeEventListener('pointermove', move);
}

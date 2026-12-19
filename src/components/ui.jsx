import { useEffect } from 'react';
import Icon from './Icons.jsx';
import { cx } from '../core/utils.js';

export function Modal({ title, onClose, children, wide, className = '', footer }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'wide', className)} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }) {
  return (
    <label className="row toggle-row">
      <span className="row-text"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Segmented({ value, options, onChange }) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="segmented" style={{ '--n': options.length, '--i': idx }}>
      <i className="seg-thumb" />
      {options.map((o) => (
        <button key={o.value} type="button" className={cx(o.value === value && 'active')} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <div className="row field-row">
      <span className="row-text"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <div className="row-ctl">{children}</div>
    </div>
  );
}

export function Slider({ value, min, max, step = 1, onChange, format }) {
  return (
    <div className="slider-wrap">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--p': ((value - min) / (max - min)) * 100 + '%' }} />
      <span className="slider-val">{format ? format(value) : value}</span>
    </div>
  );
}

export function Section({ title, children }) {
  return (<section className="set-section"><h3>{title}</h3><div className="card-list">{children}</div></section>);
}

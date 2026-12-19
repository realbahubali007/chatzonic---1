import { useEffect, useState } from 'react';
import { getFile } from '../core/storage.js';
import { useStore, setUI } from '../core/store.js';
import { formatBytes, fileKind, download } from '../core/utils.js';
import Icon from './Icons.jsx';

export function useFileUrl(id, enabled) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true; let u;
    getFile(id).then((b) => { if (alive && b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [id, enabled]);
  return url;
}

function Progress({ id }) {
  const t = useStore((s) => s.transfers[id]);
  if (!t) return null;
  const p = Math.min(100, Math.round((t.done / t.total) * 100));
  return <div className="xfer"><i style={{ width: p + '%' }} /><span>{p}%</span></div>;
}

export default function FileBubble({ m }) {
  const f = m.file;
  const info = fileKind(f.name, f.mime);
  const ready = m.status !== 'receiving';
  const url = useFileUrl(m.id, ready);
  const busy = useStore((s) => !!s.transfers[m.id]);

  if (info.kind === 'image') {
    const ratio = f.w && f.h ? f.w / f.h : 4 / 3;
    return (
      <div className="media-wrap" style={{ aspectRatio: String(Math.min(Math.max(ratio, 0.5), 2.2)) }}>
        {url ? <img src={url} alt={f.name} onClick={() => setUI({ lightbox: { url, name: f.name, id: m.id } })} draggable="false" /> : <div className="shimmer" />}
        {busy && <Progress id={m.id} />}
      </div>
    );
  }
  if (info.kind === 'video') {
    return (
      <div className="media-wrap video">
        {url ? <video src={url} controls preload="metadata" playsInline /> : <div className="shimmer" />}
        {busy && <Progress id={m.id} />}
      </div>
    );
  }
  if (info.kind === 'audio') {
    return (
      <div className="audio-card">
        <span className="file-ico" style={{ '--c': info.color }}><Icon name="play" size={18} /></span>
        <div className="audio-main"><b title={f.name}>{f.name}</b>{url ? <audio src={url} controls preload="metadata" /> : <small>Receiving…</small>}</div>
        {busy && <Progress id={m.id} />}
      </div>
    );
  }
  return (
    <div className="file-card">
      <span className="file-ico" style={{ '--c': info.color }}><Icon name="file" size={22} /><em>{info.label.slice(0, 4)}</em></span>
      <div className="file-meta"><b title={f.name}>{f.name}</b><small>{formatBytes(f.size)}{!ready && ' · receiving…'}</small></div>
      {ready && url && (
        <div className="file-actions">
          {info.kind === 'pdf' && <a className="icon-btn sm" href={url} target="_blank" rel="noopener noreferrer" title="Open"><Icon name="eye" size={16} /></a>}
          <button className="icon-btn sm" title="Download" onClick={() => getFile(m.id).then((b) => b && download(b, f.name))}><Icon name="download" size={16} /></button>
        </div>
      )}
      {busy && <Progress id={m.id} />}
    </div>
  );
}

export function Lightbox() {
  const lb = useStore((s) => s.ui.lightbox);
  useEffect(() => {
    if (!lb) return;
    const h = (e) => e.key === 'Escape' && setUI({ lightbox: null });
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [lb]);
  if (!lb) return null;
  return (
    <div className="lightbox" onClick={() => setUI({ lightbox: null })}>
      <img src={lb.url} alt={lb.name} onClick={(e) => e.stopPropagation()} />
      <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
        <span>{lb.name}</span>
        <button className="icon-btn" onClick={() => getFile(lb.id).then((b) => b && download(b, lb.name))} aria-label="Download"><Icon name="download" /></button>
        <button className="icon-btn" onClick={() => setUI({ lightbox: null })} aria-label="Close"><Icon name="x" /></button>
      </div>
    </div>
  );
}

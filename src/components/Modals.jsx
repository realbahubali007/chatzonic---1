import { useEffect, useRef, useState } from 'react';
import { useStore, setUI } from '../core/store.js';
import { addContact, updateProfile, myUsername } from '../core/engine.js';
import { Modal } from './ui.jsx';
import Avatar, { GRADS, gradCss, gradIndex } from './Avatar.jsx';
import Icon from './Icons.jsx';
import { loadImageEl, readDataURL } from '../core/media.js';
import { cx } from '../core/utils.js';

export function AddContactModal() {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const me = myUsername();
  const close = () => setUI({ modal: null });
  async function go(e) {
    e.preventDefault(); setErr('');
    try { await addContact(v); close(); } catch (x) { setErr(x.message); }
  }
  return (
    <Modal title="Add a friend" onClose={close}>
      <form onSubmit={go} className="stack">
        <p className="muted">Ask your friend for their ChatZonic username. They'll get a request the next time you're both online.</p>
        <label className="float-field">
          <input autoFocus value={v} onChange={(e) => setV(e.target.value.toLowerCase().replace(/[^a-z0-9_@]/g, ''))} placeholder=" " maxLength={21} autoCapitalize="none" />
          <span>Friend's username</span>
        </label>
        {err && <div className="form-error"><Icon name="alert" size={16} />{err}</div>}
        <button className="btn primary big shine" disabled={!v}>Start chatting</button>
        <div className="share-id"><Icon name="user" size={16} />Your username: <b>@{me}</b></div>
      </form>
    </Modal>
  );
}

/* ---------- avatar cropper ---------- */
function Cropper({ src, onDone, onCancel }) {
  const [img, setImg] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef(null);
  const SIZE = 260;
  useEffect(() => { loadImageEl(src).then(setImg); }, [src]);
  if (!img) return <div className="crop-loading"><i className="spinner" /></div>;
  const base = SIZE / Math.min(img.width, img.height);
  const w = img.width * base * zoom, h = img.height * base * zoom;
  const clamp = (p) => ({ x: Math.max(Math.min(p.x, (w - SIZE) / 2), -(w - SIZE) / 2), y: Math.max(Math.min(p.y, (h - SIZE) / 2), -(h - SIZE) / 2) });
  const cur = clamp(pos);
  function save() {
    const out = 256;
    const c = document.createElement('canvas'); c.width = c.height = out;
    const k = out / SIZE;
    c.getContext('2d').drawImage(img, ((SIZE - w) / 2 + cur.x) * k, ((SIZE - h) / 2 + cur.y) * k, w * k, h * k);
    // JPEG works in every browser (Safari can't encode WebP). Keep it small so it always fits one network frame.
    let q = 0.86, url = c.toDataURL('image/jpeg', q);
    while (url.length > 36000 && q > 0.4) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
    onDone(url);
  }
  return (
    <div className="cropper">
      <div className="crop-view" style={{ width: SIZE, height: SIZE }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX - cur.x, y: e.clientY - cur.y }; }}
        onPointerMove={(e) => drag.current && setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })}
        onPointerUp={() => { drag.current = null; setPos(cur); }}>
        <img src={src} alt="" draggable="false" style={{ width: w, height: h, transform: `translate(${cur.x}px, ${cur.y}px)` }} />
        <i className="crop-ring" />
      </div>
      <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} style={{ '--p': ((zoom - 1) / 2) * 100 + '%' }} aria-label="Zoom" />
      <small className="muted">Drag to reposition · slide to zoom</small>
      <div className="btn-row"><button className="btn" onClick={onCancel}>Cancel</button><button className="btn primary" onClick={save}>Use photo</button></div>
    </div>
  );
}

export function ProfileModal() {
  const profile = useStore((s) => s.profile);
  const me = myUsername();
  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [color, setColor] = useState(profile.color);
  const [crop, setCrop] = useState(null);
  const file = useRef(null);
  const close = () => setUI({ modal: null });
  const preview = { name, username: me, avatar, color };

  async function pick(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (f && f.type.startsWith('image/')) setCrop(await readDataURL(f));
  }
  async function save() {
    await updateProfile({ name: name.trim() || me, bio: bio.trim(), avatar, color });
    close();
  }
  return (
    <Modal title="Edit profile" onClose={close} footer={!crop && <><button className="btn" onClick={close}>Cancel</button><button className="btn primary" onClick={save}>Save profile</button></>}>
      {crop ? <Cropper src={crop} onCancel={() => setCrop(null)} onDone={(d) => { setAvatar(d); setCrop(null); }} /> : (
        <div className="stack">
          <div className="avatar-edit">
            <button className="avatar-btn" onClick={() => file.current.click()} aria-label="Change photo">
              <Avatar user={preview} size={112} />
              <span className="cam"><Icon name="camera" size={20} /></span>
            </button>
            <input ref={file} type="file" accept="image/*" hidden onChange={pick} />
            <div className="avatar-side">
              <button className="btn sm" onClick={() => file.current.click()}><Icon name="upload" size={16} />Upload photo</button>
              {avatar && <button className="btn sm ghost" onClick={() => setAvatar(null)}>Remove photo</button>}
              <small className="muted">Or pick a color for your initials</small>
            </div>
          </div>
          <div className="swatch-row">
            {GRADS.map((_, i) => <button key={i} className={cx('swatch', !avatar && gradIndex(preview) === i && 'sel')} style={{ background: gradCss(i) }} onClick={() => { setColor(i); setAvatar(null); }} aria-label={'Color ' + (i + 1)} />)}
          </div>
          <label className="float-field"><input value={name} onChange={(e) => setName(e.target.value)} placeholder=" " maxLength={40} /><span>Display name</span></label>
          <label className="float-field"><input value={'@' + me} readOnly placeholder=" " /><span>Username (your permanent ID)</span></label>
          <label className="float-field area"><textarea value={bio} onChange={(e) => setBio(e.target.value)} placeholder=" " maxLength={200} rows={3} /><span>Bio</span><em className="count">{bio.length}/200</em></label>
        </div>
      )}
    </Modal>
  );
}

export function ModalHost({ which }) { return which === 'profile' ? <ProfileModal /> : <AddContactModal />; }

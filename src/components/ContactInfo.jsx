import { useStore, setUI } from '../core/store.js';
import { clearChat, blockContact, unblockContact, deleteContact, myPublicKey } from '../core/engine.js';
import { safetyCode } from '../core/crypto.js';
import Avatar from './Avatar.jsx';
import Icon from './Icons.jsx';

export default function ContactInfo({ chat }) {
  const c = useStore((s) => s.contacts[chat]);
  const isOpen = useStore((s) => s.ui.info);
  if (!c || !isOpen) return null;
  const confirm = (msg, fn) => { if (window.confirm(msg)) fn(); };
  return (
    <aside className="info glass slide-left">
      <header><b>Contact info</b><button className="icon-btn" onClick={() => setUI({ info: false })} aria-label="Close"><Icon name="x" /></button></header>
      <div className="info-body">
        <div className="info-hero">
          <Avatar user={c} size={110} online={c.online} />
          <h3>{c.name || '@' + c.username}</h3>
          <p className="muted">@{c.username}</p>
        </div>
        {c.bio && <div className="info-card"><small>Bio</small><p>{c.bio}</p></div>}
        <div className="info-card">
          <small>Safety code</small>
          <p className="mono">{c.pub ? safetyCode(myPublicKey(), c.pub) : 'Available after first connection'}</p>
          <small className="hint">Read this code to @{c.username} over a call or in person. It is the same number on both phones — if it matches, nobody is intercepting your chat.</small>
        </div>
        <div className="info-actions">
          <button className="btn" onClick={() => confirm('Delete every message in this chat from this device?', () => clearChat(c.username))}><Icon name="trash" size={16} />Clear chat</button>
          {c.blocked
            ? <button className="btn" onClick={() => unblockContact(c.username)}><Icon name="ban" size={16} />Unblock</button>
            : <button className="btn danger" onClick={() => confirm(`Block @${c.username}?`, () => blockContact(c.username))}><Icon name="ban" size={16} />Block</button>}
          <button className="btn danger" onClick={() => confirm(`Remove @${c.username} and delete the chat?`, () => deleteContact(c.username))}><Icon name="trash" size={16} />Remove contact</button>
        </div>
      </div>
    </aside>
  );
}

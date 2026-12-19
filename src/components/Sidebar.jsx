import { useMemo, useState } from 'react';
import { useStore, setUI } from '../core/store.js';
import { openChat, reconnectNow, logout } from '../core/engine.js';
import { OnlinePanel, RandomPanel } from './Social.jsx';
import { formatShort, cx } from '../core/utils.js';
import Avatar from './Avatar.jsx';
import Icon, { Logo } from './Icons.jsx';

const STATUS = {
  online: ['Connected', 'ok'],
  connecting: ['Connecting…', 'warn'],
  offline: ['Offline', 'bad'],
  error: ['Connection problem', 'bad'],
};

function preview(c) {
  if (c.typing) return <span className="typing-text">typing…</span>;
  if (!c.last) return <span className="muted">{c.accepted ? 'Say hello 👋' : 'Wants to chat'}</span>;
  return (
    <>
      {c.last.dir === 'out' && <Icon name={c.last.status === 'read' ? 'checks' : c.last.status === 'delivered' ? 'checks' : c.last.status === 'sent' ? 'check' : 'clock'} size={13} className={cx('tick', c.last.status === 'read' && 'read')} />}
      <span>{c.last.text || ''}</span>
    </>
  );
}

export default function Sidebar() {
  const contacts = useStore((s) => s.contacts);
  const active = useStore((s) => s.activeChat);
  const profile = useStore((s) => s.profile);
  const me = useStore((s) => s.session?.username);
  const net = useStore((s) => s.net);
  const [q, setQ] = useState('');
  const guest = useStore((s) => s.session?.guest);
  const tab = useStore((s) => (s.session?.guest && s.ui.sbTab === 'chats' ? 'random' : s.ui.sbTab));
  const onlineN = useStore((s) => s.presence.users.length);
  const presenceN = useStore((s) => (s.presence.status === 'ready' ? s.presence.users.length + (s.session?.guest || s.settings.showOnline === false ? 0 : 1) : 0));   // everyone visible, including you
  const roomN = useStore((s) => s.room.unread);
  const joined = useStore((s) => s.room.joined);

  const { requests, list } = useMemo(() => {
    const all = Object.values(contacts).filter((c) => !c.blocked || c.username === active);
    const f = q.trim().toLowerCase();
    const m = f ? all.filter((c) => c.username.includes(f) || (c.name || '').toLowerCase().includes(f)) : all;
    const sort = (a, b) => (b.last?.ts || b.createdAt) - (a.last?.ts || a.createdAt);
    return { requests: m.filter((c) => !c.accepted && !c.blocked).sort(sort), list: m.filter((c) => c.accepted || c.blocked).sort(sort) };
  }, [contacts, q, active]);

  const [label, tone] = STATUS[net.status] || STATUS.offline;
  const onlineCount = Object.values(contacts).filter((c) => c.online).length;

  const item = (c, i) => (
    <li key={c.username} style={{ '--i': Math.min(i, 12) }}>
      <button className={cx('chat-item', active === c.username && 'active')} onClick={() => openChat(c.username)}>
        <Avatar user={c} size={50} online={c.accepted ? c.online : undefined} />
        <div className="ci-main">
          <div className="ci-top"><b className="ci-name">{c.name || '@' + c.username}</b><time>{formatShort(c.last?.ts)}</time></div>
          <div className="ci-bot"><span className="ci-prev">{preview(c)}</span>{c.unread > 0 && <em className="badge pop">{c.unread > 99 ? '99+' : c.unread}</em>}</div>
        </div>
      </button>
    </li>
  );

  return (
    <aside className="sidebar glass">
      <header className="sb-head">
        <button className="me" onClick={() => !guest && setUI({ modal: 'profile' })} title={guest ? 'Guest' : 'Edit profile'}>
          <Avatar user={{ ...profile, username: me }} size={42} />
          <div><b>{profile?.name}</b><small>@{me}</small></div>
        </button>
        <div className="sb-actions">
          {!guest && <button className="icon-btn" onClick={() => setUI({ modal: 'add' })} aria-label="Add contact" title="Add contact"><Icon name="plus" /></button>}
          <button className="icon-btn" onClick={() => setUI({ modal: 'settings' })} aria-label="Settings" title="Settings"><Icon name="sliders" /></button>
        </div>
      </header>

      {guest && (
        <div className="guest-banner">
          <b>Guest mode</b><span>Nothing is saved. Create a free account to add friends and keep chats.</span>
          <button className="btn primary sm" onClick={async () => { try { sessionStorage.setItem('cz-mode', 'signup'); } catch { /* ignore */ } await logout(); }}>Create account</button>
        </div>
      )}
      <nav className="sb-tabs" role="tablist" aria-label="Sidebar">
        {!guest && <button role="tab" aria-selected={tab === 'chats'} className={cx(tab === 'chats' && 'active')} onClick={() => setUI({ sbTab: 'chats' })}>Chats</button>}
        <button role="tab" aria-selected={tab === 'online'} className={cx(tab === 'online' && 'active')} onClick={() => setUI({ sbTab: 'online' })} data-testid="tab-online">Online{onlineN > 0 && <em>{onlineN}</em>}</button>
        <button role="tab" aria-selected={tab === 'random'} className={cx(tab === 'random' && 'active')} onClick={() => setUI({ sbTab: 'random' })} data-testid="tab-random">Random{roomN > 0 ? <em className="hot">{roomN}</em> : joined ? <i className="live-dot" /> : null}</button>
      </nav>

      {tab !== 'random' && <label className="search">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'online' ? 'Search online people' : 'Search people'} />
      </label>}

      <div className="sb-scroll">
        {tab === 'online' ? <OnlinePanel q={q} /> : tab === 'random' ? <RandomPanel /> : <>
        {requests.length > 0 && (
          <div className="requests">
            <h4>Message requests <em>{requests.length}</em></h4>
            <ul>{requests.map((c, i) => item(c, i))}</ul>
          </div>
        )}
        <ul className="chat-list">{list.map((c, i) => item(c, i))}</ul>
        {!list.length && !requests.length && (
          <div className="sb-empty">
            <div className="empty-orb"><Icon name="users" size={28} /></div>
            <b>{q ? 'No matches' : 'No chats yet'}</b>
            <p>{q ? 'Try a different name or username.' : 'Add a friend by their username to start a private conversation.'}</p>
            {!q && <button className="btn primary sm" onClick={() => setUI({ modal: 'add' })}><Icon name="plus" size={16} />Add a friend</button>}
          </div>
        )}
        </>}
      </div>

      {(net.status === 'error' || (net.status !== 'online' && net.error)) && (
        <div className={cx('net-banner', net.status === 'error' && 'bad')}>
          <Icon name={net.status === 'error' ? 'alert' : 'wifi'} size={16} />
          <span>{net.error}</span>
          <button className="btn sm" onClick={reconnectNow}>Retry</button>
        </div>
      )}
      <footer className="sb-foot">
        <span className={cx('net-pill', tone)} title={net.error || ''}><i />{label}</span>
        <span className="enc"><Icon name="lock" size={13} />{presenceN || onlineCount} online · E2E encrypted</span>
      </footer>
    </aside>
  );
}

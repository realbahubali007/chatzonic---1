import { useMemo } from 'react';
import { useStore } from '../core/store.js';
import { chatWithUser, openChat, joinRoom, openRoom, leaveRoom, toast } from '../core/engine.js';
import Avatar from './Avatar.jsx';
import Icon from './Icons.jsx';
import { cx } from '../core/utils.js';

/* "Who is online" — verified, opt-out list. Tap a person to start a chat request. */
export function OnlinePanel({ q }) {
  const users = useStore((s) => s.presence.users);
  const status = useStore((s) => s.presence.status);
  const contacts = useStore((s) => s.contacts);
  const guest = useStore((s) => s.session?.guest);
  const list = useMemo(() => {
    const f = q.trim().toLowerCase();
    return f ? users.filter((u) => u.username.includes(f) || u.name.toLowerCase().includes(f)) : users;
  }, [users, q]);

  const go = async (u) => {
    const c = contacts[u.username];
    if (c?.accepted) return openChat(u.username);
    try { await chatWithUser(u.username); } catch (e) { toast(e.message, 'error'); }
  };

  if (status === 'unsupported') return (
    <div className="sb-empty"><div className="empty-orb"><Icon name="wifi" size={28} /></div><b>Online list unavailable</b><p>This needs the ChatZonic connection helper. Chat with friends by username still works.</p></div>
  );
  if (status !== 'ready') return <div className="sb-empty"><div className="empty-orb"><i className="spinner" /></div><b>Looking for people…</b><p>Connecting to the online list.</p></div>;
  return (
    <div className="who">
      <p className="who-note"><Icon name="shield" size={14} /> Only people who chose to be visible appear here. {guest ? 'Create a free account to chat with them.' : 'You can hide yourself in Settings → Chat.'}</p>
      {!list.length && <div className="sb-empty"><div className="empty-orb"><Icon name="users" size={28} /></div><b>{q ? 'No matches' : 'Nobody else is visible right now'}</b><p>{q ? 'Try a different name.' : 'Invite a friend, or try the Random chat tab.'}</p></div>}
      <ul className="chat-list">
        {list.map((u, i) => {
          const c = contacts[u.username];
          return (
            <li key={u.username} style={{ '--i': Math.min(i, 12) }}>
              <button className="chat-item who-item" onClick={() => go(u)} data-user={u.username}>
                <Avatar user={{ username: u.username, name: u.name }} size={46} online />
                <div className="ci-main"><div className="ci-top"><b className="ci-name">{u.name || '@' + u.username}</b></div><div className="ci-bot"><span className="ci-prev">@{u.username}</span></div></div>
                <span className={cx('chip-btn', c?.accepted && 'ghost')}>{c?.accepted ? 'Open' : guest ? 'Sign up' : 'Chat'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* Random chat: a room of up to 10 people. */
export function RandomPanel() {
  const room = useStore((s) => s.room);
  const status = useStore((s) => s.presence.status);
  const me = useStore((s) => s.session?.username);
  if (status === 'unsupported') return (
    <div className="sb-empty"><div className="empty-orb"><Icon name="wifi" size={28} /></div><b>Random chat unavailable</b><p>It needs the ChatZonic connection helper, which this site is not connected to.</p></div>
  );
  if (!room.joined) return (
    <div className="room-card">
      <div className="room-orb"><Icon name="users" size={30} /></div>
      <h3>Random chat</h3>
      <p>Meet up to <b>10</b> people in a room. Messages go directly between browsers — nothing is stored, and the room disappears when everyone leaves.</p>
      <button className="btn primary big shine" disabled={status !== 'ready'} onClick={joinRoom} data-testid="join-room">{status === 'ready' ? 'Join a random room' : 'Connecting…'}</button>
    </div>
  );
  return (
    <div className="room-card joined">
      <div className="room-orb live"><Icon name="users" size={30} /></div>
      <h3>In a room · {room.members.length}/{room.max}</h3>
      <ul className="room-members">
        {room.members.map((m) => <li key={m.username} title={m.name}><Avatar user={{ username: m.username, name: m.name }} size={34} />{m.username === me ? 'You' : m.name || m.username}</li>)}
      </ul>
      <div className="btn-row"><button className="btn primary" onClick={openRoom}>Open chat{room.unread > 0 && <em className="badge pop">{room.unread}</em>}</button><button className="btn" onClick={leaveRoom}>Leave</button></div>
    </div>
  );
}

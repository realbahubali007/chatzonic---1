import { useEffect, useRef, useState } from 'react';
import { useStore } from '../core/store.js';
import { closeChat, sendRoomText, leaveRoom, logout } from '../core/engine.js';
import { formatTime, cx } from '../core/utils.js';
import Avatar from './Avatar.jsx';
import Icon from './Icons.jsx';

export default function RoomWindow() {
  const room = useStore((s) => s.room);
  const guest = useStore((s) => s.session?.guest);
  const me = useStore((s) => s.session?.username);
  const [text, setText] = useState('');
  const box = useRef(null);
  const stick = useRef(true);

  useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [room.messages.length]);
  const send = () => { if (sendRoomText(text)) { setText(''); stick.current = true; } };

  return (
    <div className="chat-main room-win">
      <header className="chat-head glass" data-flare>
        <button className="icon-btn back-btn" onClick={closeChat} aria-label="Back"><Icon name="back" /></button>
        <div className="ch-who room-who">
          <b>Random chat</b>
          <small>{room.id ? `${room.members.length} of ${room.max} people here` : 'Finding a room…'}</small>
        </div>
        <div className="room-faces">{room.members.slice(0, 5).map((m) => <Avatar key={m.username} user={{ username: m.username, name: m.name }} size={30} />)}</div>
        <button className="btn sm" onClick={leaveRoom}>Leave</button>
      </header>

      <div className="msgs room-msgs" ref={box} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="msgs-inner">
          {!room.messages.length && (
            <div className="chat-empty"><div className="empty-orb"><Icon name="users" size={26} /></div><b>Say hi to the room 👋</b><p>Everyone here is a ChatZonic user. Messages are sent straight between browsers and are not saved anywhere.</p></div>
          )}
          {room.messages.map((m) => (
            <div key={m.id} className={cx('rmsg', m.dir)}>
              {m.dir === 'in' && <Avatar user={{ username: m.from, name: m.name }} size={30} />}
              <div className="rbubble">
                {m.dir === 'in' && <b className="rname">{m.name}</b>}
                <span className="txt">{m.text}</span>
                <time>{formatTime(m.ts)}{m.dir === 'out' && <i title="People who received it"> · {m.reached}/{m.of}</i>}</time>
              </div>
            </div>
          ))}
        </div>
      </div>

      {guest && (
        <div className="guest-cta"><Icon name="shield" size={16} /><span>You are a guest — nothing is saved.</span><button className="btn primary sm" onClick={async () => { try { sessionStorage.setItem('cz-mode', 'signup'); } catch { /* ignore */ } await logout(); }}>Create free account</button></div>
      )}
      <div className="composer-wrap">
        <div className="composer glass">
          <textarea rows={1} value={text} maxLength={500} placeholder={room.id ? 'Message the room…' : 'Waiting for a room…'} disabled={!room.id}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 700) { e.preventDefault(); send(); } }} />
          <button className={cx('send-btn', text.trim() && 'ready')} onClick={send} disabled={!text.trim() || !room.id} aria-label="Send"><Icon name="send" size={20} /></button>
        </div>
      </div>
      <span hidden data-me={me} />
    </div>
  );
}

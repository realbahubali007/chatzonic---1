import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, setUI } from '../core/store.js';
import { closeChat, acceptContact, blockContact, unblockContact, trustNewKey, deleteContact, markRead, loadChat } from '../core/engine.js';
import { dayKey, formatDay, lastSeenText, cx } from '../core/utils.js';
import Avatar from './Avatar.jsx';
import Icon from './Icons.jsx';
import Message from './Message.jsx';
import Composer from './Composer.jsx';

const PAGE = 100;

export default function ChatWindow({ chat }) {
  const contact = useStore((s) => s.contacts[chat]);
  const messages = useStore((s) => s.messages[chat]);
  const infoOpen = useStore((s) => s.ui.info);
  const [reply, setReply] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const [drag, setDrag] = useState(false);
  const scroller = useRef(null);
  const stick = useRef(true);
  const prevLen = useRef(0);
  const programmatic = useRef(false);

  useEffect(() => { loadChat(chat); setReply(null); setLimit(PAGE); stick.current = true; prevLen.current = 0; }, [chat]);
  useEffect(() => {
    const h = () => document.visibilityState === 'visible' && markRead(chat);
    document.addEventListener('visibilitychange', h);
    window.addEventListener('focus', h);
    return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('focus', h); };
  }, [chat]);

  const list = messages || [];
  const shown = list.length > limit ? list.slice(-limit) : list;

  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const grew = list.length > prevLen.current;
    const mine = list[list.length - 1]?.dir === 'out';
    if (prevLen.current === 0) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
    else if (grew && (stick.current || mine)) {
      stick.current = true; programmatic.current = true;           // ignore scroll events caused by our own smooth scroll
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      setTimeout(() => { programmatic.current = false; el.scrollTop = el.scrollHeight; }, 420);
    }
    prevLen.current = list.length;
  }, [list.length, chat]);

  // keep pinned to the newest message even when images / files finish loading and change the height
  useEffect(() => {
    const el = scroller.current; const inner = el?.firstElementChild;
    if (!el || !inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [chat]);

  const onScroll = () => { if (programmatic.current) return; const el = scroller.current; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
  const onReply = useCallback((m) => setReply(m), []);
  const jump = useCallback((id) => {
    const el = document.getElementById('m-' + id);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); }
  }, []);

  const rows = useMemo(() => {
    const out = []; let lastDay = '';
    shown.forEach((m, i) => {
      const k = dayKey(m.ts);
      if (k !== lastDay) { out.push({ sep: formatDay(m.ts), key: 'd' + k }); lastDay = k; }
      const prev = shown[i - 1]; const next = shown[i + 1];
      const first = !prev || prev.dir !== m.dir || dayKey(prev.ts) !== k || m.ts - prev.ts > 300000;
      const last = !next || next.dir !== m.dir || dayKey(next.ts) !== k || next.ts - m.ts > 300000;
      out.push({ m, first, last, key: m.id });
    });
    return out;
  }, [shown]);

  if (!contact) return null;

  function onDrop(e) {
    e.preventDefault(); setDrag(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length) window.dispatchEvent(new CustomEvent('cz-files', { detail: files }));
  }

  const status = contact.typing ? <span className="typing-text">typing<i className="dots"><b /><b /><b /></i></span>
    : contact.online ? <span className="on-text">online</span> : <span>{lastSeenText(contact.lastSeen)}</span>;

  return (
    <section className={cx('chat', infoOpen && 'with-info')} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }} onDrop={onDrop}>
      <div className="chat-main">
        <header className="chat-head glass" data-flare>
          <button className="icon-btn back-btn" onClick={closeChat} aria-label="Back"><Icon name="back" /></button>
          <button className="ch-who" onClick={() => setUI({ info: !infoOpen })}>
            <Avatar user={contact} size={42} online={contact.accepted ? contact.online : undefined} />
            <div><b>{contact.name || '@' + contact.username}</b><small>{status}</small></div>
          </button>
          <span className="lock-chip" title="End-to-end encrypted"><Icon name="lock" size={14} />Encrypted</span>
          <button className={cx('icon-btn', infoOpen && 'on')} onClick={() => setUI({ info: !infoOpen })} aria-label="Contact info"><Icon name="info" /></button>
        </header>

        {contact.keyAlert && (
          <div className="banner danger slide-down">
            <Icon name="alert" size={20} />
            <p><b>Security key changed.</b> @{contact.username} is using a different key than before — they may have reset their account, or someone could be impersonating them. Compare safety codes before trusting.</p>
            <button className="btn sm" onClick={() => trustNewKey(contact.username)}>Trust new key</button>
          </div>
        )}
        {!contact.accepted && !contact.blocked && (
          <div className="banner slide-down">
            <Icon name="user" size={20} />
            <p><b>@{contact.username}</b> wants to chat. They can't see your profile until you accept.</p>
            <button className="btn primary sm" onClick={() => acceptContact(contact.username)}>Accept</button>
            <button className="btn sm" onClick={() => blockContact(contact.username)}>Block</button>
            <button className="btn sm ghost" onClick={() => deleteContact(contact.username)}>Ignore</button>
          </div>
        )}

        <div className="msgs" ref={scroller} onScroll={onScroll}>
          <div className="msgs-inner">
            {list.length > shown.length && <button className="btn sm ghost center" onClick={() => setLimit(limit + PAGE)}>Show earlier messages</button>}
            {!list.length && (
              <div className="chat-empty">
                <div className="empty-orb big"><Icon name="lock" size={30} /></div>
                <b>Private conversation with {contact.name || '@' + contact.username}</b>
                <p>Messages are encrypted on your device and sent directly to them. They are saved only in this browser — and delivered when you are both online.</p>
              </div>
            )}
            {rows.map((r) => r.sep
              ? <div className="day-sep" key={r.key}><span>{r.sep}</span></div>
              : <Message key={r.key} m={r.m} first={r.first} last={r.last} onReply={onReply} jump={jump} />)}
            {contact.typing && <div className="msg in first last typing-row"><div className="bubble typing-bubble"><i /><i /><i /></div></div>}
            {!contact.online && contact.accepted && list.length > 0 && list[list.length - 1].dir === 'out' && list[list.length - 1].status === 'pending' && (
              <div className="offline-note"><Icon name="clock" size={14} />@{contact.username} is offline. Pending messages are sent automatically when you are both online.</div>
            )}
          </div>
        </div>

        {drag && <div className="drop-overlay"><div><Icon name="upload" size={34} /><b>Drop files to send</b><small>Any type of file works</small></div></div>}
        {contact.blocked
          ? <div className="blocked-bar">You blocked this contact. <button className="link" onClick={() => unblockContact(contact.username)}>Unblock</button></div>
          : <Composer chat={chat} reply={reply} clearReply={() => setReply(null)} />}
      </div>
    </section>
  );
}

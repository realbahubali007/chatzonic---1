import { memo, useState, useEffect, useRef } from 'react';
import { formatTime, isEmojiOnly, cx } from '../core/utils.js';
import { removeMessage, deleteForEveryone, retryMessage } from '../core/engine.js';
import { toast } from '../core/engine.js';
import Icon from './Icons.jsx';
import FileBubble from './FileViews.jsx';

const URL_RE = /(https?:\/\/[^\s<]+)/g;
const linkify = (t) => t.split(URL_RE).map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow">{p}</a> : p));

function Status({ s }) {
  if (s === 'pending') return <Icon name="clock" size={13} className="tick" />;
  if (s === 'sent') return <Icon name="check" size={14} className="tick" />;
  if (s === 'delivered') return <Icon name="checks" size={15} className="tick" />;
  if (s === 'read') return <Icon name="checks" size={15} className="tick read" />;
  return null;
}

function Message({ m, first, last, onReply, jump }) {
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const h = (e) => { if (!ref.current?.contains(e.target)) setMenu(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [menu]);

  const bubbleRef = useRef(null);
  useEffect(() => {          // on touch screens the tap-toolbar closes as soon as you tap anywhere else
    if (!open) return;
    const h = (e) => { if (!bubbleRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', h);
    return () => document.removeEventListener('pointerdown', h);
  }, [open]);

  const out = m.dir === 'out';
  const big = m.kind === 'text' && isEmojiOnly(m.text);
  return (
    <div id={'m-' + m.id} className={cx('msg', out ? 'out' : 'in', first && 'first', last && 'last', m.kind === 'file' && 'has-file', big && 'big-emoji')}>
      <div ref={bubbleRef} className={cx('bubble', open && 'open')} onClick={(e) => { if (!e.target.closest('a,button,img,video,audio')) setOpen((o) => !o); }}>
        {m.reply && (
          <button className="quote" onClick={() => jump(m.reply.id)}>
            <b>{m.reply.name || 'Message'}</b><span>{m.reply.text}</span>
          </button>
        )}
        {m.kind === 'file' && <FileBubble m={m} />}
        {m.text ? (
          <div className="mrow"><p className="txt">{linkify(m.text)}</p><span className="meta"><time>{formatTime(m.ts)}</time>{out && <Status s={m.status} />}</span></div>
        ) : (
          <span className="meta overlay"><time>{formatTime(m.ts)}</time>{out && <Status s={m.status} />}</span>
        )}
        <div className="msg-tools" ref={ref}>
          <button className="icon-btn sm" onClick={() => onReply(m)} aria-label="Reply"><Icon name="reply" size={15} /></button>
          <button className="icon-btn sm" onClick={() => setMenu(!menu)} aria-label="More"><Icon name="more" size={15} /></button>
          {menu && (
            <div className="pop-menu" onClick={() => setMenu(false)}>
              {m.text && <button onClick={() => { navigator.clipboard?.writeText(m.text).then(() => toast('Copied'), () => toast('Copy not allowed here', 'error')); }}><Icon name="copy" size={16} />Copy</button>}
              {out && m.status === 'pending' && <button onClick={() => retryMessage(m.chat, m.id)}><Icon name="zap" size={16} />Retry now</button>}
              <button onClick={() => removeMessage(m.chat, m.id)}><Icon name="trash" size={16} />Delete for me</button>
              {out && <button className="danger" onClick={() => deleteForEveryone(m.chat, m.id)}><Icon name="trash" size={16} />Delete for everyone</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default memo(Message);

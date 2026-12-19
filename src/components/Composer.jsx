import { useEffect, useRef, useState } from 'react';
import { useStore } from '../core/store.js';
import { sendText, sendFiles, sendTyping } from '../core/engine.js';
import { formatBytes, fileKind } from '../core/utils.js';
import Icon from './Icons.jsx';
import EmojiPicker from './EmojiPicker.jsx';

export default function Composer({ chat, reply, clearReply }) {
  const sendOnEnter = useStore((s) => s.settings.sendOnEnter);
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [emoji, setEmoji] = useState(false);
  const [menu, setMenu] = useState(false);
  const [fly, setFly] = useState(false);
  const ta = useRef(null);
  const anyIn = useRef(null);
  const imgIn = useRef(null);

  // Reset the draft only when the chat really CHANGES. (Resetting on first mount as well wiped anything typed or pasted
  // between the first render and this effect: text typed in the very first instant after opening a chat was lost.)
  const shownChat = useRef(chat);
  useEffect(() => {
    if (shownChat.current !== chat) { shownChat.current = chat; setText(''); setFiles([]); setEmoji(false); }
    ta.current?.focus();
  }, [chat]);
  useEffect(() => { if (reply) ta.current?.focus(); }, [reply]);
  useEffect(() => { // external drops / pastes
    const h = (e) => setFiles((f) => [...f, ...e.detail]);
    window.addEventListener('cz-files', h);
    return () => window.removeEventListener('cz-files', h);
  }, []);
  useEffect(() => {
    const el = ta.current; if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 150) + 'px';
  }, [text]);

  const canSend = text.trim() || files.length;
  function send() {
    if (!canSend) return;
    const r = reply ? { id: reply.id, text: reply.kind === 'file' ? '📎 ' + reply.file.name : reply.text.slice(0, 120), name: reply.dir === 'out' ? 'You' : '' } : null;
    if (files.length) sendFiles(chat, files, r);
    if (text.trim()) sendText(chat, text, files.length ? null : r);
    sendTyping(chat, false);
    setText(''); setFiles([]); setEmoji(false); clearReply();
    setFly(true); setTimeout(() => setFly(false), 520);
    requestAnimationFrame(() => ta.current?.focus());
  }
  function onKey(e) {
    if (e.key === 'Enter' && !e.shiftKey && sendOnEnter && !e.nativeEvent.isComposing && window.innerWidth > 700) { e.preventDefault(); send(); }
    if (e.key === 'Escape') { setEmoji(false); clearReply(); }
  }
  function pick(list) { if (list?.length) setFiles((f) => [...f, ...Array.from(list)]); setMenu(false); }
  function onPaste(e) {
    const fs = Array.from(e.clipboardData?.files || []);
    if (fs.length) { e.preventDefault(); pick(fs); }
  }

  return (
    <div className="composer-wrap">
      {reply && (
        <div className="reply-bar slide-up">
          <Icon name="reply" size={16} />
          <div><b>{reply.dir === 'out' ? 'You' : 'Replying'}</b><span>{reply.kind === 'file' ? '📎 ' + reply.file.name : reply.text}</span></div>
          <button className="icon-btn sm" onClick={clearReply} aria-label="Cancel reply"><Icon name="x" size={16} /></button>
        </div>
      )}
      {files.length > 0 && (
        <div className="staged slide-up">
          {files.map((f, i) => {
            const k = fileKind(f.name, f.type);
            return (
              <div className="stage-item" key={i + f.name}>
                {k.kind === 'image' ? <StageThumb file={f} /> : <span className="file-ico sm" style={{ '--c': k.color }}><Icon name="file" size={18} /></span>}
                <div><b>{f.name}</b><small>{formatBytes(f.size)}</small></div>
                <button className="icon-btn sm" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="Remove"><Icon name="x" size={14} /></button>
              </div>
            );
          })}
        </div>
      )}
      <div className="composer glass">
        <div className="attach-wrap">
          <button className={'icon-btn' + (menu ? ' on' : '')} onClick={() => { setMenu(!menu); setEmoji(false); }} aria-label="Attach"><Icon name="clip" /></button>
          {menu && (
            <div className="pop-menu up" onMouseLeave={() => setMenu(false)}>
              <button onClick={() => imgIn.current.click()}><Icon name="image" size={18} />Photos & videos</button>
              <button onClick={() => anyIn.current.click()}><Icon name="file" size={18} />Any file</button>
            </div>
          )}
          <input ref={imgIn} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
          <input ref={anyIn} type="file" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
        </div>
        <textarea
          ref={ta} rows={1} value={text} placeholder="Write a message…" enterKeyHint="send"
          onChange={(e) => { setText(e.target.value.slice(0, 12000)); sendTyping(chat, !!e.target.value); }}
          onKeyDown={onKey} onPaste={onPaste} onBlur={() => sendTyping(chat, false)}
        />
        <button data-emoji-btn className={'icon-btn' + (emoji ? ' on' : '')} onClick={() => { setEmoji(!emoji); setMenu(false); }} aria-label="Emoji"><Icon name="smile" /></button>
        <button className={'send-btn' + (canSend ? ' ready' : '') + (fly ? ' fly' : '')} onClick={send} disabled={!canSend} aria-label="Send"><Icon name="send" size={20} /></button>
        {text.length > 3500 && <span className="len-hint">{text.length > 4000 ? 'Long text is sent as several messages' : `${text.length}/4000`}</span>}
        {emoji && <EmojiPicker onClose={() => setEmoji(false)} onPick={(e) => { setText((t) => t + e); ta.current?.focus(); }} />}
      </div>
    </div>
  );
}

function StageThumb({ file }) {
  const [u, setU] = useState('');
  useEffect(() => { const url = URL.createObjectURL(file); setU(url); return () => URL.revokeObjectURL(url); }, [file]);
  return <img className="stage-thumb" src={u} alt="" />;
}

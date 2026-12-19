import { useEffect, useRef, useState } from 'react';
import { useStore, setUI } from '../core/store.js';
import { updateSettings, exportBackup, importBackup, clearAllChats, deleteAccountData, logout, toast, myUsername, runDiagnostics, reconnectNow, netSnapshot } from '../core/engine.js';
import { ACCENTS, DEFAULT_SETTINGS, PRESETS } from '../core/settings.js';
import { askNotificationPermission } from '../core/notify.js';
import { wallpaperFromFile, canEncodeWebP } from '../core/media.js';
import { formatBytes, cx } from '../core/utils.js';
import { Modal, Toggle, Segmented, Field, Slider, Section } from './ui.jsx';
import Icon from './Icons.jsx';

const TABS = [
  ['appearance', 'Appearance', 'palette'],
  ['chat', 'Chat', 'msg'],
  ['media', 'Media & files', 'image'],
  ['privacy', 'Privacy & data', 'shield'],
  ['network', 'Network', 'globe'],
  ['about', 'About', 'info'],
];

export default function SettingsModal() {
  const s = useStore((x) => x.settings);
  const tab = useStore((x) => x.ui.settingsTab);
  const set = (p) => updateSettings(p);
  const close = () => setUI({ modal: null });
  const wp = useRef(null);
  const bk = useRef(null);
  const [usage, setUsage] = useState(null);
  const [server, setServer] = useState(s.server);
  const [relay, setRelay] = useState(s.relay);
  const [diag, setDiag] = useState(null);
  const [running, setRunning] = useState(false);
  const net = useStore((x) => x.net);
  const contacts = useStore((x) => x.contacts);
  async function check() { setRunning(true); setDiag(null); try { setDiag(await runDiagnostics()); } catch { setDiag([{ label: 'Self-check', ok: false, detail: 'Could not run' }]); } setRunning(false); }

  useEffect(() => { navigator.storage?.estimate?.().then((e) => setUsage(e)).catch(() => {}); }, [tab]);

  async function pickWallpaper(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try { set({ customWallpaper: await wallpaperFromFile(f), wallpaper: 'custom' }); } catch { toast('Could not use that image', 'error'); }
  }
  async function toggleNotify(on) {
    if (on) { const r = await askNotificationPermission(); if (r !== 'granted') return toast('Notifications are blocked in your browser settings', 'error'); }
    set({ notifications: on });
  }
  async function restore(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try { await importBackup(f); } catch (x) { toast(x.message, 'error'); }
  }
  const confirm = (msg, fn) => { if (window.confirm(msg)) fn(); };

  return (
    <Modal title="Settings" onClose={close} wide className="settings">
      <div className="set-layout">
        <nav className="set-nav">
          {TABS.map(([k, label, ic]) => (
            <button key={k} className={cx(tab === k && 'active')} onClick={() => setUI({ settingsTab: k })}><Icon name={ic} size={18} /><span>{label}</span></button>
          ))}
        </nav>
        <div className="set-body" key={tab}>
          {tab === 'appearance' && (
            <>
              <Section title="Quick presets">
                <div className="preset-row">
                  <button onClick={() => set(PRESETS.max)}><Icon name="zap" size={18} /><b>Max quality</b><small>All effects on</small></button>
                  <button onClick={() => set(PRESETS.balanced)}><Icon name="sliders" size={18} /><b>Balanced</b><small>Calmer motion</small></button>
                  <button onClick={() => set(PRESETS.lite)}><Icon name="wifi" size={18} /><b>Lite</b><small>Fastest on old devices</small></button>
                </div>
              </Section>
              <Section title="Theme">
                <Field label="Mode"><Segmented value={s.theme} onChange={(v) => set({ theme: v })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'auto', label: 'Auto' }]} /></Field>
                <Field label="Accent colors">
                  <div className="swatch-row">
                    {Object.entries(ACCENTS).map(([k, [a, b]]) => <button key={k} title={k} className={cx('swatch', s.accent === k && 'sel')} style={{ background: `linear-gradient(135deg,${a},${b})` }} onClick={() => set({ accent: k })} aria-label={k} />)}
                  </div>
                </Field>
                <Field label="Chat wallpaper">
                  <div className="wp-row">
                    {['aurora', 'mesh', 'dots', 'plain'].map((w) => <button key={w} className={cx('wp-opt', 'wp-' + w, s.wallpaper === w && 'sel')} onClick={() => set({ wallpaper: w })}><span>{w}</span></button>)}
                    <button className={cx('wp-opt wp-custom', s.wallpaper === 'custom' && 'sel')} onClick={() => wp.current.click()} style={s.customWallpaper ? { backgroundImage: `url(${s.customWallpaper})` } : undefined}><span>{s.customWallpaper ? 'custom' : 'upload'}</span></button>
                    <input ref={wp} type="file" accept="image/*" hidden onChange={pickWallpaper} />
                  </div>
                </Field>
              </Section>
              <Section title="Layout & motion">
                <Field label="Bubble style"><Segmented value={s.bubble} onChange={(v) => set({ bubble: v })} options={[{ value: 'round', label: 'Round' }, { value: 'soft', label: 'Soft' }, { value: 'sharp', label: 'Sharp' }]} /></Field>
                <Field label="Density"><Segmented value={s.density} onChange={(v) => set({ density: v })} options={[{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Cozy' }, { value: 'spacious', label: 'Roomy' }]} /></Field>
                <Field label="Text size"><Slider value={s.fontSize} min={13} max={19} onChange={(v) => set({ fontSize: v })} format={(v) => v + ' px'} /></Field>
                <Field label="Animations" hint="Reduce or turn off to save battery"><Segmented value={s.motion} onChange={(v) => set({ motion: v })} options={[{ value: 'full', label: 'Full' }, { value: 'reduced', label: 'Reduced' }, { value: 'off', label: 'Off' }]} /></Field>
                <Toggle label="Lite mode" hint="One switch for old phones: no blur, no animation, plain wallpaper" checked={s.motion === 'off' && !s.blur && s.wallpaper === 'plain'} onChange={(v) => set(v ? PRESETS.lite : PRESETS.max)} />
                <Toggle label="Glass blur effects" hint="Turn off for smoother scrolling on slower phones" checked={s.blur} onChange={(v) => set({ blur: v })} />
              </Section>
            </>
          )}

          {tab === 'chat' && (
            <>
              <Section title="Messaging">
                <Toggle label="Press Enter to send" hint="Shift+Enter adds a new line" checked={s.sendOnEnter} onChange={(v) => set({ sendOnEnter: v })} />
                <Toggle label="Typing indicator" hint="Let friends see when you're typing" checked={s.typing} onChange={(v) => set({ typing: v })} />
                <Toggle label="Read receipts" hint="Show blue ticks when you've read a message" checked={s.readReceipts} onChange={(v) => set({ readReceipts: v })} />
                <Toggle label="Show me in the online list" hint="Lets people find you and send a chat request. Only your username and display name are shown." checked={s.showOnline !== false} onChange={(v) => set({ showOnline: v })} />
              </Section>
              <Section title="Alerts">
                <Toggle label="Message sound" checked={s.sounds} onChange={(v) => set({ sounds: v })} />
                <Toggle label="Desktop notifications" hint="Shows who messaged — never the message text" checked={s.notifications} onChange={toggleNotify} />
              </Section>
            </>
          )}

          {tab === 'media' && (
            <>
              <Section title="Photo optimization">
                <Field label="Format" hint={canEncodeWebP() ? 'WebP is smallest. Original sends the file untouched.' : 'This browser cannot make WebP, so JPEG is used instead. Original sends the file untouched.'}><Segmented value={s.imgFormat} onChange={(v) => set({ imgFormat: v })} options={[{ value: 'webp', label: canEncodeWebP() ? 'WebP' : 'WebP→JPEG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }, { value: 'original', label: 'Original' }]} /></Field>
                <Field label="Quality"><Slider value={s.imgQuality} min={0.4} max={1} step={0.02} onChange={(v) => set({ imgQuality: v })} format={(v) => Math.round(v * 100) + '%'} /></Field>
                <Field label="Max dimension" hint="Longest side in pixels"><Slider value={s.imgMaxDim} min={640} max={4096} step={64} onChange={(v) => set({ imgMaxDim: v })} format={(v) => v + ' px'} /></Field>
              </Section>
              <Section title="Files">
                <Field label="Largest file you can send" hint="Files travel directly, so big ones need both people to stay online"><Slider value={s.maxFileMB} min={5} max={400} step={5} onChange={(v) => set({ maxFileMB: v })} format={(v) => v + ' MB'} /></Field>
              </Section>
            </>
          )}

          {tab === 'privacy' && (
            <>
              <Section title="Your data lives on this device">
                <div className="row"><span className="row-text"><b>Storage used</b><small>Chats, files and settings saved in this browser</small></span><b>{usage ? formatBytes(usage.usage || 0) : '—'}</b></div>
                <div className="row"><span className="row-text"><b>Back up chats</b><small>Encrypted file you can restore later. Attachments are not included.</small></span>
                  <div className="btn-row"><button className="btn sm" onClick={exportBackup}><Icon name="download" size={16} />Export</button><button className="btn sm" onClick={() => bk.current.click()}><Icon name="upload" size={16} />Restore</button><input ref={bk} type="file" hidden accept=".czbak" onChange={restore} /></div></div>
              </Section>
              <Section title="Danger zone">
                <div className="row"><span className="row-text"><b>Erase all chat history</b><small>Deletes every message and file here. Contacts stay.</small></span><button className="btn sm danger" onClick={() => confirm('Erase ALL chats and files on this device? This cannot be undone.', clearAllChats)}>Erase chats</button></div>
                <div className="row"><span className="row-text"><b>Erase everything on this device</b><small>Chats, contacts, settings. Your @{myUsername()} account itself is just your username + password, so you can sign in again.</small></span><button className="btn sm danger" onClick={() => confirm('Erase all ChatZonic data for this account on this device and sign out?', deleteAccountData)}>Erase all</button></div>
              </Section>
              <p className="muted pad">Clearing your browser's site data does the same thing automatically — ChatZonic keeps no copy anywhere else.</p>
            </>
          )}

          {tab === 'network' && (
            <>
              <Section title="Connection health">
                <div className="row"><span className="row-text"><b>Status</b><small>{net.error || (net.status === 'online' ? `Connected through ${net.helper || 'the connection helper'}${net.helperIdx > 0 ? ' (fallback — will switch back to your own helper as soon as it answers)' : ''}. Friends connect directly to you.` : 'Not connected yet')}</small></span><span className={cx('net-pill', net.status === 'online' ? 'ok' : net.status === 'error' || net.status === 'offline' ? 'bad' : 'warn')}><i />{net.status}</span></div>
                <div className="row"><span className="row-text"><b>Direct links</b><small>{Object.values(contacts).filter((c) => c.online).length} of {Object.values(contacts).filter((c) => c.accepted).length} friends connected right now</small></span>
                  <div className="btn-row"><button className="btn sm" onClick={reconnectNow}><Icon name="zap" size={16} />Reconnect</button><button className="btn sm primary" onClick={check} disabled={running}>{running ? <><i className="spinner" />Checking…</> : 'Run self-check'}</button></div></div>
                {diag && <ul className="diag">{diag.map((d) => <li key={d.label} className={d.ok ? 'ok' : d.warn ? 'warn' : 'bad'}><Icon name={d.ok ? 'check' : 'alert'} size={16} /><b>{d.label}</b><small>{d.detail}</small></li>)}</ul>}
              </Section>
              <details className="adv"><summary>Advanced — normally not needed</summary>
              <Section title="Relay for strict networks">
                <p className="muted pad">If a friend is on a mobile carrier or office Wi-Fi that blocks direct links, a relay passes only encrypted data between you. The public relay is free but best-effort.</p>
                <Field label="Relay"><Segmented value={relay.mode} onChange={(v) => { const r = { ...relay, mode: v }; setRelay(r); set({ relay: r }); }} options={[{ value: 'public', label: 'Public' }, { value: 'custom', label: 'Custom' }, { value: 'off', label: 'Off' }]} /></Field>
                {relay.mode === 'custom' && (
                  <>
                    <Field label="TURN URL" hint="e.g. turn:turn.example.com:3478"><input className="txt-input" value={relay.url} onChange={(e) => setRelay({ ...relay, url: e.target.value })} /></Field>
                    <Field label="Username"><input className="txt-input" value={relay.user} onChange={(e) => setRelay({ ...relay, user: e.target.value })} /></Field>
                    <Field label="Password"><input className="txt-input" type="password" value={relay.pass} onChange={(e) => setRelay({ ...relay, pass: e.target.value })} /></Field>
                    <div className="row"><span /><button className="btn sm primary" onClick={() => set({ relay })}>Apply relay</button></div>
                  </>
                )}
              </Section>
              <Section title="Connection helper">
                <p className="muted pad">ChatZonic finds its connection helper automatically, so you normally never need this. It only introduces two browsers to each other; no messages or files pass through it. Fill this in only if you run your own helper.</p>
                <Field label="Custom PeerJS host" hint="Leave empty to use the free public PeerJS cloud"><input className="txt-input" value={server.host} placeholder="peer.example.com" onChange={(e) => setServer({ ...server, host: e.target.value })} /></Field>
                <Field label="Port"><input className="txt-input short" type="number" value={server.port} onChange={(e) => setServer({ ...server, port: e.target.value })} /></Field>
                <Field label="Path"><input className="txt-input short" value={server.path} onChange={(e) => setServer({ ...server, path: e.target.value })} /></Field>
                <Toggle label="Secure (HTTPS / WSS)" checked={server.secure} onChange={(v) => setServer({ ...server, secure: v })} />
                <Toggle label="Fall back to the public PeerJS cloud" hint="Used only when your own helper cannot be reached" checked={server.fallback !== false} onChange={(v) => setServer({ ...server, fallback: v })} />
                <div className="row"><span className="row-text"><small>Applying reconnects you.</small></span>
                  <div className="btn-row"><button className="btn sm ghost" onClick={() => { setServer(DEFAULT_SETTINGS.server); set({ server: DEFAULT_SETTINGS.server }); }}>Reset</button><button className="btn sm primary" onClick={() => set({ server: { ...server, port: Number(server.port) || 443 } })}>Apply</button></div></div>
              </Section>
              </details>
            </>
          )}

          {tab === 'about' && (
            <Section title="ChatZonic 1.0">
              <div className="about">
                <p>A free, private chat for small circles of friends. Messages go straight from one browser to another using WebRTC, protected by end-to-end encryption (X25519 + XSalsa20-Poly1305). Your history is stored only in this browser.</p>
                <ul>
                  <li><Icon name="check" size={16} />Delivery needs both people online at least briefly — pending messages are sent automatically on reconnect.</li>
                  <li><Icon name="check" size={16} />Forgot your password? It can't be recovered. Nothing is stored anywhere that could reset it.</li>
                  <li><Icon name="check" size={16} />Strict networks may block direct connections; a TURN relay would be needed there.</li>
                </ul>
              </div>
              <div className="row"><span className="row-text"><b>Signed in as @{myUsername()}</b></span><button className="btn sm" onClick={logout}><Icon name="logout" size={16} />Sign out</button></div>
            </Section>
          )}
        </div>
      </div>
    </Modal>
  );
}

// Peer-to-peer transport on top of WebRTC data channels (via PeerJS).
// The PeerJS signalling server is only used for the initial handshake. Messages never pass through it —
// they flow directly between browsers, encrypted with a key only the two chat partners can derive.
//
// Reliability features:
//  • "raw" PeerJS serialization (the JSON mode silently drops frames > 16 KB, which would break files)
//  • heartbeat ping/pong detects dead ("zombie") connections and reconnects automatically
//  • signalling watchdog: stuck / disconnected sockets are recreated
//  • duplicate-connection tie-break when both friends dial each other at once
//  • exponential back-off dialing, instant retry on focus / network-back
//  • helper failover: your own matchmaker first, then the public PeerJS cloud; goes back to the first one when it returns
import Peer from 'peerjs';
import { sharedKey, sealJSON, openJSON, sealBytes, openBytes } from './crypto.js';
import { b64, unb64, sleep, validUsername } from './utils.js';
import { PREFIX, CHUNK, MAX_FRAME, buildIce, helperList, helperUrl } from './net-config.js';
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20);
export { PREFIX, CHUNK, MAX_FRAME, buildIce };

const dec = new TextDecoder();
const enc = new TextEncoder();
const FRAME_CHUNK = 1;   // binary frame marker: [1][idLen][id…][nonce+ciphertext of (u32 index + data)]
function parseFrame(d) {
  try {
    if (typeof d === 'string') return JSON.parse(d);
    if (d instanceof ArrayBuffer) return JSON.parse(dec.decode(d));
    if (ArrayBuffer.isView(d)) return JSON.parse(dec.decode(d));
  } catch { /* ignore garbage */ }
  return null;
}

export class Network {
  constructor({ username, keys, getSettings, getContact, listDialable, on }) {
    Object.assign(this, { username, keys, getSettings, getContact, listDialable, on });
    this.entries = new Map();   // username → connection entry
    this.dialing = new Map();
    this.nextTry = new Map();
    this.fails = new Map();
    this.peer = null;
    this.destroyed = false;
    this.timer = null;
    this.recreateTimer = null;
    this.createdAt = 0;
    this.discAt = 0;
    this.lastReconnect = 0;
    this.token = newToken();  // proves to the helper (presence list, rooms) that this browser owns this ID
    this.helperIdx = 0;       // which matchmaker we are using (0 = preferred)
    this.helperFails = 0;     // consecutive failures to reach the current one
    this.probeAt = 0;
    this.idRetries = 0;
  }

  /* ---------- lifecycle ---------- */
  start() {
    this.destroyed = false;
    this._create();
    this.timer = setInterval(() => { this._beat(); this._tick(); }, 4000);
    window.addEventListener('online', this._online);
    window.addEventListener('offline', this._offline);
    window.addEventListener('focus', this._kick);
    window.addEventListener('pagehide', this._bye);
    document.addEventListener('visibilitychange', this._vis);
  }
  restart() { clearTimeout(this.recreateTimer); this.recreateTimer = null; this.helperIdx = 0; this.helperFails = 0; this._create(); }
  reconnectNow() { this.restart(); }
  destroy() {
    this.destroyed = true;
    clearInterval(this.timer);
    clearTimeout(this.recreateTimer);
    window.removeEventListener('online', this._online);
    window.removeEventListener('offline', this._offline);
    window.removeEventListener('focus', this._kick);
    window.removeEventListener('pagehide', this._bye);
    document.removeEventListener('visibilitychange', this._vis);
    this._bye();
    this._teardown(false, 80);
  }
  // tell every friend we are leaving so their UI updates instantly (no waiting for network timeouts)
  _bye = () => { for (const e of this.entries.values()) if (e.ready && !e.dead) this._raw(e, { t: 'bye' }); };
  _kick = () => { this.nextTry.clear(); this.fails.clear(); this._beat(); this._tick(); };
  _vis = () => { if (document.visibilityState === 'visible') this._kick(); };
  _online = () => { if (!this.peer || !this.peer.open) this._recreate(300); this._kick(); };
  _offline = () => this.on.status('offline', 'You are offline. Messages will send when you reconnect.');

  _teardown(announce = true, delay = 0) {
    const conns = [];
    for (const [u, e] of this.entries) { e.dead = true; conns.push(e.conn); if (announce) this.on.offline(u); }
    this.entries.clear();
    this.dialing.clear();
    const old = this.peer;
    this.peer = null;
    const finish = () => { conns.forEach((c) => { try { c.close(); } catch {} }); if (old) { try { old.destroy(); } catch {} } };
    if (delay) setTimeout(finish, delay); else finish();   // small delay lets the goodbye frame leave first
  }
  _recreate(ms) {
    if (this.destroyed || this.recreateTimer) return;
    this._teardown();
    this.recreateTimer = setTimeout(() => { this.recreateTimer = null; this._create(); }, ms);
  }

  _create() {
    if (this.destroyed) return;
    this._teardown();
    this.createdAt = Date.now(); this.discAt = 0;
    this.on.status('connecting');
    const settings = this.getSettings();
    const list = helperList(settings);
    if (this.helperIdx >= list.length) this.helperIdx = 0;
    const h = list[this.helperIdx];
    this.helper = h;
    const opts = { debug: 0, config: { iceServers: buildIce(settings), iceCandidatePoolSize: 2 }, host: h.host, port: h.port, path: h.path, secure: h.secure, key: h.key, token: this.token };
    let peer;
    try { peer = new Peer(PREFIX + this.username, opts); } catch (e) { this.on.status('error', e.message); return this._recreate(8000); }
    this.peer = peer;

    peer.on('open', () => { if (this.peer !== peer) return; this.discAt = 0; this.idRetries = 0; this.helperFails = 0; this.on.helper?.(this.helper.label, this.helperIdx, this.helper); this.on.status('online'); this._tick(); });
    peer.on('connection', (c) => { if (this.peer === peer) this._setup(c, true); });
    peer.on('disconnected', () => { if (this.peer === peer && !this.destroyed) this.on.status('connecting', 'Reconnecting to the connection helper…'); });
    peer.on('close', () => { if (this.peer === peer && !this.destroyed) this._recreate(3000); });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      const t = err?.type;
      if (t === 'peer-unavailable') {
        const m = /peer (\S+)/.exec(err.message || '');
        if (m) this.dialing.delete(m[1].replace(PREFIX, ''));
        return;
      }
      if (t === 'webrtc') return; // a single failed ICE negotiation — retried by the dialer
      if (t === 'unavailable-id') {
        // after a reload / quick re-login the helper may still hold the previous session's ID for a moment: retry fast, then slower
        const wait = Math.min(700 * (1 + (this.idRetries = (this.idRetries || 0) + 1)), 6000);
        if (this.idRetries > 3) this.on.status('error', `@${this.username} is already online in another tab or device. Close it there, or wait a few seconds…`);
        return this._recreate(wait);
      }
      if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(t)) {
        return this._helperFailed();
      }
      if (t === 'browser-incompatible') return this.on.status('error', 'This browser does not support WebRTC.');
      this.on.status('error', err?.message || String(t));
      this._recreate(10000);
    });
  }

  /* ---------- helper failover ---------- */
  // The helper (matchmaker) could not be reached. Retry once quickly; after that move to the next helper in the list.
  _helperFailed() {
    const list = helperList(this.getSettings());
    this.helperFails++;
    if (list.length > 1 && this.helperFails >= 2) {
      this.helperIdx = (this.helperIdx + 1) % list.length;
      this.helperFails = 0;
      this.on.status('connecting', `Switching to ${list[this.helperIdx].label}…`);
      return this._recreate(400);
    }
    this.on.status('connecting', `Connection helper ${this.helper?.label || ''} unreachable — retrying…`.replace('  ', ' '));
    this._recreate(this.helperFails === 1 ? 1500 : 5000);
  }
  // While on a fallback helper, look for the preferred one every minute and move back as soon as it answers,
  // so that all your friends end up on the same helper again.
  async _probePreferred() {
    if (this.destroyed || this.helperIdx === 0 || this.probing) return;
    const list = helperList(this.getSettings());
    if (list.length < 2) return;
    this.probing = true;
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      await fetch(helperUrl(list[0]), { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
      clearTimeout(t);
      if (!this.destroyed && this.helperIdx !== 0) { this.helperIdx = 0; this.helperFails = 0; this._recreate(200); }
    } catch { /* still unreachable — stay where we are */ }
    finally { this.probing = false; }
  }

  /* ---------- watchdogs ---------- */
  _beat() {
    const now = Date.now();
    if (this.helperIdx > 0 && now - this.probeAt > 60000) { this.probeAt = now; this._probePreferred(); }
    const p = this.peer;
    if (p && !p.destroyed) {
      if (p.disconnected) {
        if (!this.discAt) this.discAt = now;
        if (now - this.lastReconnect > 5000) { this.lastReconnect = now; try { p.reconnect(); } catch {} }
        if (now - this.discAt > 25000) { this.discAt = 0; this._helperFailed(); }
      } else this.discAt = 0;
      if (!p.open && !p.disconnected && now - this.createdAt > 15000) this._helperFailed();
    }
    for (const e of [...this.entries.values()]) {
      if (!e.ready) { if (now - e.openedAt > 15000) this._drop(e); continue; }
      if (e.pingSentAt && now - e.pingSentAt > 20000 && e.lastRx < e.pingSentAt) { this._drop(e); continue; }
      if (!e.pingSentAt || now - e.pingSentAt >= 12000) { e.pingSentAt = now; this._raw(e, { t: 'ping' }); }
    }
  }
  _drop(e) {
    e.dead = true;
    try { e.conn.close(); } catch {}
    if (this.entries.get(e.them) === e) { this.entries.delete(e.them); this.on.offline(e.them); }
  }

  /* ---------- dialing ---------- */
  _tick() {
    const p = this.peer;
    if (!p || p.destroyed || !p.open) return;
    const now = Date.now();
    for (const u of this.listDialable()) {
      if (this.entries.get(u)?.ready) continue;
      if ((this.nextTry.get(u) || 0) > now) continue;
      const n = this.fails.get(u) || 0;
      this.nextTry.set(u, now + Math.min(5000 * 2 ** n, 30000));
      this.fails.set(u, n + 1);
      this.connect(u);
    }
  }

  connect(u) {
    const p = this.peer;
    if (!p || p.destroyed || !p.open || !validUsername(u) || u === this.username) return;
    const cur = this.entries.get(u);
    if (cur && cur.conn.open && !cur.dead) return;
    if (Date.now() - (this.dialing.get(u) || 0) < 10000) return;
    this.dialing.set(u, Date.now());
    let conn;
    try { conn = p.connect(PREFIX + u, { reliable: true, serialization: 'raw', metadata: { from: this.username } }); } catch { return; }
    this._setup(conn, false, u);
    setTimeout(() => { if (!conn.open) { try { conn.close(); } catch {} } }, 25000);
  }

  disconnect(u) {
    const e = this.entries.get(u);
    if (!e) return;
    this._raw(e, { t: 'bye' });
    this._drop(e);
  }

  /* ---------- connection handling ---------- */
  _setup(conn, incoming, expected) {
    const them = incoming ? String(conn.peer || '').slice(PREFIX.length) : expected;
    if (incoming && !String(conn.peer).startsWith(PREFIX)) { try { conn.close(); } catch {} return; }
    if (!validUsername(them) || them === this.username) { try { conn.close(); } catch {} return; }
    if (this.getContact(them)?.blocked) { conn.on('open', () => { try { conn.close(); } catch {} }); return; }
    const entry = { conn, them, incoming, ready: false, dead: false, opened: false, openedAt: Date.now(), lastRx: Date.now(), pingSentAt: 0, shared: null };
    conn.on('open', () => this._onOpen(entry));
    conn.on('data', (d) => this._onData(entry, d));
    conn.on('close', () => this._onClose(entry));
    conn.on('error', () => {});
  }

  _raw(entry, obj) {
    try {
      const s = JSON.stringify(obj);
      if (s.length > MAX_FRAME) return false;
      entry.conn.send(s);
      return true;
    } catch { return false; }
  }

  _onOpen(entry) {
    if (entry.opened || entry.dead) return;
    entry.opened = true; entry.openedAt = Date.now();
    try { if (entry.conn.dataChannel) entry.conn.dataChannel.binaryType = 'arraybuffer'; } catch {}
    const { them } = entry;
    this.dialing.delete(them);
    const cur = this.entries.get(them);
    if (cur && cur !== entry && cur.conn.open && !cur.dead) {
      // Both sides dialled at once. Keep the connection started by the alphabetically-first user,
      // unless the existing one was started by the same side (then the new one is a fresh retry).
      const first = [them, this.username].sort()[0];
      const initiator = entry.incoming ? them : this.username;
      const curInit = cur.incoming ? them : this.username;
      const keepNew = initiator === curInit || initiator === first;
      if (!keepNew) { entry.dead = true; try { entry.conn.close(); } catch {} return; }
      cur.dead = true; try { cur.conn.close(); } catch {}
    }
    this.entries.set(them, entry);
    this.fails.delete(them); this.nextTry.delete(them);
    this._raw(entry, { t: 'hello', v: 1, pub: b64(this.keys.publicKey) });
  }

  _onClose(entry) {
    this.dialing.delete(entry.them);
    if (this.entries.get(entry.them) === entry) {
      this.entries.delete(entry.them);
      this.on.offline(entry.them);
    }
  }

  _hello(entry, d) {
    if (entry.ready) return;
    let pub;
    try { pub = unb64(d.pub); } catch { return; }
    if (pub.length !== 32) { try { entry.conn.close(); } catch {} return; }
    const verdict = this.on.checkKey(entry.them, pub);
    if (verdict === 'changed') {
      try { entry.conn.close(); } catch {}
      this.on.keyChanged(entry.them, pub);
      return;
    }
    entry.shared = sharedKey(pub, this.keys.secretKey);
    entry.ready = true;
    entry.lastRx = Date.now();
    this.on.ready(entry.them, pub);
  }

  _onData(entry, raw) {
    if (entry.dead) return;
    let bin = null;
    if (raw instanceof ArrayBuffer) bin = new Uint8Array(raw);
    else if (ArrayBuffer.isView(raw)) bin = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    entry.lastRx = Date.now();
    if (!entry.opened) this._onOpen(entry);
    if (entry.dead) return;

    // fast path: binary file chunk
    if (bin && bin[0] === FRAME_CHUNK) {
      if (!entry.ready) return;
      try {
        const idLen = bin[1];
        const id = dec.decode(bin.subarray(2, 2 + idLen));
        const plain = openBytes(entry.shared, bin.subarray(2 + idLen));
        if (!plain || plain.length < 4) return;
        const i = new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0);
        this.on.message(entry.them, { t: 'chunk', id, i, data: plain.subarray(4) });
      } catch (e) { console.warn('[chatzonic] bad chunk', e); }
      return;
    }

    const d = parseFrame(bin || raw);
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') return this._hello(entry, d);
    if (d.t === 'ping') { this._raw(entry, { t: 'pong' }); return; }
    if (d.t === 'pong') return;
    if (d.t === 'bye') { this._drop(entry); return; }
    if (!entry.ready) return;
    try {
      if (typeof d.e === 'string') {
        const m = openJSON(entry.shared, d.e);
        if (m && typeof m === 'object') this.on.message(entry.them, m);
      }
    } catch (e) { console.warn('[chatzonic] bad frame', e); }
  }

  /* ---------- sending ---------- */
  isReady(u) { const e = this.entries.get(u); return !!(e && e.ready && !e.dead && e.conn.open); }

  send(u, obj) {
    const e = this.entries.get(u);
    if (!e || !e.ready || e.dead || !e.conn.open) return false;
    return this._raw(e, { e: sealJSON(e.shared, obj) });
  }

  async sendFile(u, id, blob, onProgress) {
    const total = Math.ceil(blob.size / CHUNK) || 1;
    const idBytes = enc.encode(id);
    const read = (i) => blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
    let next = read(0);                                   // read ahead while the previous chunk is being sent
    for (let i = 0; i < total; i++) {
      const e = this.entries.get(u);
      if (!e || !e.ready || e.dead || !e.conn.open) throw new Error('offline');
      const dc = e.conn.dataChannel;
      let waited = 0;
      while (dc && dc.bufferedAmount > 1024 * 1024) {      // back-pressure
        await sleep(5); waited += 5;
        if (!e.conn.open || e.dead || waited > 30000) throw new Error('offline');
      }
      const buf = new Uint8Array(await next);
      if (i + 1 < total) next = read(i + 1);
      const plain = new Uint8Array(4 + buf.length);
      new DataView(plain.buffer).setUint32(0, i);
      plain.set(buf, 4);
      const sealed = sealBytes(e.shared, plain);
      const frame = new Uint8Array(2 + idBytes.length + sealed.length);
      frame[0] = FRAME_CHUNK; frame[1] = idBytes.length;
      frame.set(idBytes, 2); frame.set(sealed, 2 + idBytes.length);
      try { e.conn.send(frame); } catch { throw new Error('offline'); }
      onProgress?.(i + 1, total);
      if (i % 24 === 23) await sleep(0);                   // let the UI breathe during big transfers
    }
    if (!this.send(u, { t: 'file-end', id, chunks: total })) throw new Error('offline');
  }

  /* ---------- diagnostics ---------- */
  snapshot() {
    return {
      signalling: this.peer ? (this.peer.open ? 'open' : this.peer.disconnected ? 'disconnected' : 'connecting') : 'none',
      connections: [...this.entries.values()].map((e) => ({ user: e.them, ready: e.ready, age: Date.now() - e.openedAt, idle: Date.now() - e.lastRx })),
    };
  }
}

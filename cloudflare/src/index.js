// ChatZonic matchmaker — PeerJS-protocol-compatible signalling on Cloudflare Workers + one Durable Object.
//
// What it does: lets two browsers swap the tiny WebRTC "hello" notes (OFFER / ANSWER / CANDIDATE) they need to
// connect directly. Chat messages and files NEVER pass through here — they go browser-to-browser.
//
// Protocol (same as the open-source PeerJS server, so the stock `peerjs` client works unchanged):
//   client → wss://HOST/peerjs?key=KEY&id=ID&token=TOKEN
//   server → {"type":"OPEN"}                        connected
//   server → {"type":"ID-TAKEN", ...}  then close   someone else is online with that ID
//   client → {"type":"HEARTBEAT"}                   every ~5 s
//   client → {"type":"OFFER|ANSWER|CANDIDATE|LEAVE", "dst":ID, "payload":{…}}
//   server → {"type":…, "src":ID, "dst":ID, "payload":{…}}   relayed to dst
//   server → {"type":"EXPIRE", "src":ID}            dst is not online (sent to the sender)
//
// Extra (ChatZonic only, ignored by the stock PeerJS client):
//   wss://HOST/presence?key=KEY   a second socket per user for the "who is online" list and random rooms.
//   client → {"type":"HELLO","id":ID,"token":TOKEN,"name":"…","visible":true,"mode":"user|guest"}   proves it owns ID by
//            presenting the token of its live PeerJS socket, so nobody can list a name that is not theirs
//   client → {"type":"JOIN-ROOM"} / {"type":"LEAVE-ROOM"} / {"type":"SET","visible":bool,"name":"…"} / {"type":"LIST"}
//   server → {"type":"LIST","users":[{id,name}]}   and   {"type":"ROOM","room":R,"max":10,"members":[{id,name,mode}]}
//   Only names and IDs travel here. Room MESSAGES go browser-to-browser, like every other chat message.
//
// Cost control: the Durable Object uses WebSocket Hibernation and answers HEARTBEATs with an automatic
// response, so it sleeps between real signalling messages. SQLite storage keeps the roster, which makes the
// class eligible for Cloudflare's free plan.
import { DurableObject } from 'cloudflare:workers';

const HEARTBEAT = '{"type":"HEARTBEAT"}';
const MAX_FRAME = 64 * 1024;       // signalling frames are a few KB; anything bigger is abuse
const MAX_PEERS = 500;             // far above the 10–50 friends this is built for
const TAKEOVER_AFTER = 12_000;     // an existing socket silent this long (≈2 missed heartbeats) is considered dead
const STALE_AFTER = 45_000;        // …and is removed entirely by the sweeper after this long
const SWEEP_EVERY = 20_000;
const ID_RE = /^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/;      // PeerJS' own ID rule
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RELAYED = new Set(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE']);
const PRES = 'presence';
const MAX_ROOM = 10;               // random chat rooms hold at most 10 people
const MAX_PRESENCE = 600;
const MAX_DIRECTORY = 300;
const cleanName = (n) => (typeof n === 'string' ? n.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 30) : '');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Max-Age': '86400',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
const text = (t, status = 200) => new Response(t, { status, headers: { 'content-type': 'text/plain;charset=utf-8', 'cache-control': 'no-store', ...CORS } });
const tagOf = (key, id) => `p:${key}:${id}`;

function originAllowed(request, env) {
  const list = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) return true;
  const origin = request.headers.get('Origin');
  return !origin || list.includes(origin);        // non-browser clients send no Origin
}

function randomId() {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!originAllowed(request, env)) return text('This website is not allowed to use this matchmaker.', 403);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const hub = () => env.HUB.get(env.HUB.idFromName('hub'));

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      if (!path.endsWith('/peerjs') && !path.endsWith('/presence')) return text('Not found', 404);
      return hub().fetch(request);
    }
    // The site's own helper address, answered by the Worker itself so the app configures itself (see helper-discovery.js).
    if (path === '/config.json') {
      const secure = url.protocol === 'https:';
      return json({ helper: { host: url.hostname, port: Number(url.port) || (secure ? 443 : 80), path: '/', secure }, self: true });
    }
    if (path.endsWith('/healthz')) return json({ ok: true, app: 'chatzonic', presence: true, rooms: { max: MAX_ROOM } });
    if (path.endsWith('/peerjs/id')) return text(randomId());            // PeerJS asks this when no ID is chosen
    if (path.endsWith('/peerjs/peers')) return json([]);                  // PeerJS' own discovery stays disabled (see /presence)
    if (path === '/stats') return hub().fetch(request);                   // anonymous head-count only
    // Website files (when this Worker is deployed with the site in ./dist). Files win over the info page below.
    if (env.ASSETS && (request.method === 'GET' || request.method === 'HEAD')) return env.ASSETS.fetch(request);
    if (path === '' || path === '/peerjs') {
      return json({ name: 'ChatZonic matchmaker', description: 'PeerJS-compatible signalling. Carries no messages or files.', ok: true });
    }
    return text('Not found', 404);
  },
};

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Heartbeats are answered by the runtime without waking this object, so it can hibernate.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT, HEARTBEAT));
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS peers (key TEXT NOT NULL, id TEXT NOT NULL, token TEXT NOT NULL, connected_at INTEGER NOT NULL, PRIMARY KEY (key, id))'
    );
  }

  /* ---------- helpers ---------- */
  live(tag) {
    return this.ctx.getWebSockets(tag).filter((ws) => ws.readyState === 1 && !ws.deserializeAttachment()?.closed);
  }
  lastBeat(ws) {
    const a = ws.deserializeAttachment() || {};
    const auto = this.ctx.getWebSocketAutoResponseTimestamp(ws);
    return Math.max(a.openedAt || 0, a.beat || 0, auto ? auto.getTime() : 0);
  }
  retire(ws, code, reason) {
    const a = ws.deserializeAttachment();
    if (a) ws.serializeAttachment({ ...a, closed: true });
    try { ws.close(code, reason); } catch { /* already closed */ }
  }
  forget(a) {
    if (!a?.key) return;
    if (this.live(tagOf(a.key, a.id)).length === 0) {
      this.ctx.storage.sql.exec('DELETE FROM peers WHERE key = ? AND id = ?', a.key, a.id);
    }
  }
  async armSweeper() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_EVERY);
  }

  /* ---------- connection ---------- */
  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return json({ online: this.ctx.getWebSockets().filter((w) => w.readyState === 1).length });
    }
    if (url.pathname.replace(/\/+$/, '').endsWith('/presence')) return this.openPresence(url);
    const key = url.searchParams.get('key') || '';
    const id = url.searchParams.get('id') || '';
    const token = url.searchParams.get('token') || '';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const reject = (type, payload) => {
      this.ctx.acceptWebSocket(server, ['rejected']);
      server.send(JSON.stringify(payload ? { type, payload } : { type }));
      server.close(1008, type);
      return new Response(null, { status: 101, webSocket: client });
    };

    if (!KEY_RE.test(key)) return reject('INVALID-KEY');
    if (!ID_RE.test(id) || id.length > 64 || !TOKEN_RE.test(token)) return reject('ERROR', { msg: 'Invalid ID or token' });

    const tag = tagOf(key, id);
    const now = Date.now();
    const existing = this.live(tag);
    // Same token = the same browser tab reconnecting. Silent for ≥12 s = a dead (zombie) socket. Both may be replaced.
    const blocker = existing.find((ws) => (ws.deserializeAttachment()?.token !== token) && now - this.lastBeat(ws) <= TAKEOVER_AFTER);
    if (blocker) return reject('ID-TAKEN', { msg: 'ID is taken' });
    if (!existing.length && this.ctx.getWebSockets().length >= MAX_PEERS) return reject('ERROR', { msg: 'Matchmaker is full' });
    for (const ws of existing) this.retire(ws, 4000, 'replaced');

    this.ctx.acceptWebSocket(server, [tag]);
    server.serializeAttachment({ key, id, token, openedAt: now });
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO peers (key, id, token, connected_at) VALUES (?, ?, ?, ?)', key, id, token, now);
    server.send(JSON.stringify({ type: 'OPEN' }));
    await this.armSweeper();
    this.refresh(key);
    return new Response(null, { status: 101, webSocket: client });
  }

  /* ---------- messages ---------- */
  webSocketMessage(ws, message) {
    const a = ws.deserializeAttachment();
    if (!a || a.closed) return;
    if (a.kind === 'presence') return this.presenceMessage(ws, a, message);
    if (typeof message !== 'string' || message.length > MAX_FRAME) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'HEARTBEAT') {                 // normally answered automatically; this is the fallback path
      ws.serializeAttachment({ ...a, beat: Date.now() });
      return;
    }
    if (!RELAYED.has(msg.type) || typeof msg.dst !== 'string' || !ID_RE.test(msg.dst)) return;

    const target = this.live(tagOf(a.key, msg.dst))[0];
    if (target) {
      try { target.send(JSON.stringify({ type: msg.type, src: a.id, dst: msg.dst, payload: msg.payload })); return; } catch { /* fall through to EXPIRE */ }
    }
    if (msg.type !== 'LEAVE') ws.send(JSON.stringify({ type: 'EXPIRE', src: msg.dst }));
  }

  webSocketClose(ws, code, reason) {
    const a = ws.deserializeAttachment();
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch { /* already closed */ }
    if (a?.kind === 'presence') { if (a.key) this.refresh(a.key); return; }
    this.forget(a);
    if (a?.key) this.refresh(a.key);
  }
  webSocketError(ws) {
    const a = ws.deserializeAttachment();
    try { ws.close(1011, 'error'); } catch { /* already closed */ }
    if (a?.kind === 'presence') { if (a.key) this.refresh(a.key); return; }
    this.forget(a);
    if (a?.key) this.refresh(a.key);
  }


  /* ---------- presence: verified "who is online" list + random rooms (ChatZonic extension) ---------- */
  openPresence(url) {
    const key = url.searchParams.get('key') || 'peerjs';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    if (!KEY_RE.test(key) || this.ctx.getWebSockets(PRES).length >= MAX_PRESENCE) {
      this.ctx.acceptWebSocket(server, ['rejected']);
      server.send(JSON.stringify({ type: 'ERROR', payload: { msg: 'Presence unavailable' } }));
      server.close(1008, 'rejected');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server, [PRES]);
    server.serializeAttachment({ kind: 'presence', key, hello: false, openedAt: Date.now() });
    server.send(JSON.stringify({ type: 'OPEN' }));
    this.armSweeper();
    return new Response(null, { status: 101, webSocket: client });
  }

  presenceSockets(key) {
    return this.ctx.getWebSockets(PRES).filter((ws) => {
      if (ws.readyState !== 1) return false;
      const a = ws.deserializeAttachment();
      return a && !a.closed && a.key === key;
    });
  }
  // a presence entry only counts while the SAME browser holds a live PeerJS socket for that ID (proves ownership)
  verified(a) {
    return !!(a.hello && a.id && this.live(tagOf(a.key, a.id)).some((w) => w.deserializeAttachment()?.token === a.token));
  }
  directory(key) {
    const seen = new Map();
    for (const ws of this.presenceSockets(key)) {
      const a = ws.deserializeAttachment();
      if (a.visible && a.mode === 'user' && this.verified(a)) seen.set(a.id, { id: a.id, name: a.name });
    }
    return [...seen.values()].sort((x, y) => (x.name || x.id).localeCompare(y.name || y.id)).slice(0, MAX_DIRECTORY);
  }
  members(key, room) {
    const seen = new Map();
    for (const ws of this.presenceSockets(key)) {
      const a = ws.deserializeAttachment();
      if (a.room === room && this.verified(a)) seen.set(a.id, { id: a.id, name: a.name, mode: a.mode });
    }
    return [...seen.values()];
  }
  send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch { /* socket is closing */ } }

  // Tell everybody the current directory and the current members of every room. Called after every change.
  refresh(key) {
    if (!key) return;
    const socks = this.presenceSockets(key).filter((ws) => ws.deserializeAttachment().hello);
    if (!socks.length) return;
    const list = JSON.stringify({ type: 'LIST', users: this.directory(key) });
    const rooms = new Set(socks.map((ws) => ws.deserializeAttachment().room).filter(Boolean));
    const roomMsg = new Map([...rooms].map((r) => [r, JSON.stringify({ type: 'ROOM', room: r, max: MAX_ROOM, members: this.members(key, r) })]));
    for (const ws of socks) {
      try { ws.send(list); const r = ws.deserializeAttachment().room; if (r) ws.send(roomMsg.get(r)); } catch { /* closing */ }
    }
  }

  presenceMessage(ws, a, message) {
    if (typeof message !== 'string' || message.length > 2048) return;
    let msg; try { msg = JSON.parse(message); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const save = (patch) => { a = { ...a, ...patch }; ws.serializeAttachment(a); return a; };

    if (msg.type === 'HEARTBEAT') { save({ beat: Date.now() }); return; }

    if (msg.type === 'HELLO') {
      const id = String(msg.id || ''); const token = String(msg.token || '');
      if (!ID_RE.test(id) || id.length > 64 || !TOKEN_RE.test(token)) return this.send(ws, { type: 'HELLO-FAIL' });
      const mode = msg.mode === 'guest' ? 'guest' : 'user';
      const probe = { key: a.key, id, token, hello: true };
      if (!this.verified(probe)) return this.send(ws, { type: 'HELLO-FAIL' });      // not connected to the matchmaker yet, or not the owner
      // one presence socket per identity: the newest wins
      for (const other of this.presenceSockets(a.key)) {
        const oa = other.deserializeAttachment();
        if (other !== ws && oa.hello && oa.id === id) this.retire(other, 4000, 'replaced');
      }
      save({ hello: true, id, token, name: cleanName(msg.name) || id, mode, visible: mode === 'user' && msg.visible !== false });
      this.send(ws, { type: 'WELCOME', id, mode, rooms: { max: MAX_ROOM } });
      this.refresh(a.key);
      return;
    }
    if (!a.hello || !this.verified(a)) return this.send(ws, { type: 'HELLO-FAIL' });

    switch (msg.type) {
      case 'SET': {
        save({ visible: a.mode === 'user' && msg.visible !== false && msg.visible !== 0, name: cleanName(msg.name) || a.name });
        this.refresh(a.key);
        break;
      }
      case 'LIST': this.send(ws, { type: 'LIST', users: this.directory(a.key) }); break;
      case 'JOIN-ROOM': {
        const old = a.room;
        // fill existing rooms first (fullest that still has space), so a handful of people always meet
        const counts = new Map();
        for (const other of this.presenceSockets(a.key)) {
          const oa = other.deserializeAttachment();
          if (other !== ws && oa.room && this.verified(oa)) counts.set(oa.room, (counts.get(oa.room) || new Set()).add(oa.id));
        }
        let best = null;
        for (const [room, ids] of counts) if (ids.size < MAX_ROOM && (!best || ids.size > best.n)) best = { room, n: ids.size };
        const room = best ? best.room : 'r' + randomId().slice(0, 6);
        save({ room });
        void old;
        this.refresh(a.key);
        break;
      }
      case 'LEAVE-ROOM': { save({ room: null }); this.send(ws, { type: 'ROOM', room: null, members: [] }); this.refresh(a.key); break; }
      default: break;
    }
  }

  /* ---------- sweeper: removes sockets that died without a close frame ---------- */
  async alarm() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (!a?.key) continue;
      if (ws.readyState !== 1 || now - this.lastBeat(ws) > STALE_AFTER) {
        this.retire(ws, 4001, 'stale');
        if (a.kind !== 'presence') this.forget(a);
        this.refresh(a.key);
      }
    }
    if (this.ctx.getWebSockets().some((w) => w.readyState === 1)) await this.ctx.storage.setAlarm(Date.now() + SWEEP_EVERY);
  }
}

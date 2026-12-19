// The chat engine: ties together storage, crypto, networking and UI state.
import { getState, setState, setUI } from './store.js';
import * as db from './storage.js';
import { deriveIdentity, identityFromSeed, sealJSON, openJSON } from './crypto.js';
import { CHUNK, buildIce, helperList, helperUrl } from './net-config.js';   // the PeerJS-based Network class is loaded lazily after sign-in
import { DEFAULT_SETTINGS, initialSettings, applySettings, saveUIPrefs } from './settings.js';
import { discoverHelper } from './helper-discovery.js';
import { Presence } from './presence.js';
import { compressImage, imageSize } from './media.js';
import { playTone, showNotification } from './notify.js';
import { uid, b64, unb64, validUsername, download } from './utils.js';

let ctx = null; // { username, keys, net }
const rx = new Map();        // incoming file transfers
const sending = new Set();   // outgoing file transfers in flight
const queues = new Map();    // per-peer ordered message processing
const typingTimers = new Map();
const saveTimers = new Map();
let lastTypingSent = 0;
const RANK = { pending: 0, sent: 1, delivered: 2, read: 3 };
const unacked = new Map();   // outgoing message id → { chat, t } — retried until acknowledged
const lastIn = new Map();    // chat → last incoming timestamp (keeps order stable even if clocks differ)
const MAX_TEXT = 4000;
let retryTimer = null;
let pageHooked = false;
const SESSION_KEY = 'cz-session';

/* ============================== helpers ============================== */
export function toast(text, type = 'info') {
  const id = uid();
  setState((s) => ({ toasts: [...s.toasts, { id, text, type }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), type === 'error' ? 5500 : 3200);
}

const PERSIST = ['username', 'name', 'bio', 'avatar', 'color', 'pub', 'accepted', 'blocked', 'lastSeen', 'unread', 'keyAlert', 'createdAt'];
const newContact = (username, extra = {}) => ({
  username, name: '', bio: '', avatar: null, color: null, pub: null, accepted: false, blocked: false,
  lastSeen: null, unread: 0, keyAlert: null, createdAt: Date.now(), online: false, typing: false, last: null, ...extra,
});

// Contact edits are written at most ~100 ms after the first change (throttle, not debounce, so continuous
// activity can never starve the save) and are flushed immediately on logout / tab close.
const dirty = new Set();
function writeContact(u) {
  const c = getState().contacts[u];
  if (!c) return Promise.resolve();
  const rec = {};
  PERSIST.forEach((k) => { rec[k] = c[k]; });
  return db.putContact(rec).catch((e) => console.warn('[chatzonic] could not save contact', e));
}
function saveContact(u) {
  dirty.add(u);
  if (saveTimers.has('t')) return;
  saveTimers.set('t', setTimeout(() => { saveTimers.delete('t'); flushSaves(); }, 100));
}
export function flushSaves() {
  clearTimeout(saveTimers.get('t')); saveTimers.delete('t');
  if (!ctx) { dirty.clear(); return Promise.resolve(); }
  const all = [...dirty].map(writeContact);
  dirty.clear();
  return Promise.all(all);
}
export function patchContact(u, patch, persist = true) {
  const cur = getState().contacts[u];
  if (!cur) return;
  const next = { ...cur, ...patch };
  setState((s) => ({ contacts: { ...s.contacts, [u]: next } }));
  if (persist && PERSIST.some((k) => k in patch)) saveContact(u);
}

const lastOf = (m) => ({ id: m.id, text: m.kind === 'file' ? '📎 ' + (m.file?.name || 'File') : m.text, ts: m.ts, dir: m.dir, status: m.status });

function seal(m) {
  return { id: m.id, chat: m.chat, ts: m.ts, dir: m.dir, kind: m.kind, status: m.status, p: sealJSON(ctx.keys.localKey, { text: m.text || '', reply: m.reply || null, file: m.file || null }) };
}
function unseal(r) {
  const p = openJSON(ctx.keys.localKey, r.p) || {};
  return { id: r.id, chat: r.chat, ts: r.ts, dir: r.dir, kind: r.kind, status: r.status, text: p.text || '', reply: p.reply || null, file: p.file || null };
}
const persistMessage = (m) => (m.transient ? Promise.resolve() : db.putMessage(seal(m)));

function addToState(m) {
  setState((s) => {
    const list = s.messages[m.chat];
    if (!list || list.some((x) => x.id === m.id)) return {};
    const next = [...list, m];
    if (list.length && list[list.length - 1].ts > m.ts) next.sort((a, b) => a.ts - b.ts);
    return { messages: { ...s.messages, [m.chat]: next } };
  });
}

async function patchMessage(chat, id, patch) {
  const list = getState().messages[chat];
  let next = null;
  const found = list?.find((x) => x.id === id);
  if (found) {
    next = { ...found, ...patch };
    setState((s) => ({ messages: { ...s.messages, [chat]: s.messages[chat].map((x) => (x.id === id ? next : x)) } }));
  } else {
    const r = await db.getMessage(id);
    if (!r || r.chat !== chat) return null;
    next = { ...unseal(r), ...patch };
  }
  await persistMessage(next).catch(() => {});
  const c = getState().contacts[chat];
  if (c?.last?.id === id) patchContact(chat, { last: { ...c.last, status: next.status } }, false);
  return next;
}

async function upgradeStatus(chat, id, status) {
  const list = getState().messages[chat];
  let cur = list?.find((x) => x.id === id);
  if (!cur) { const r = await db.getMessage(id); cur = r && { dir: r.dir, status: r.status }; }
  if (!cur || cur.dir !== 'out') return;
  if ((RANK[status] ?? -1) >= 2) unacked.delete(id);
  if ((RANK[status] ?? -1) > (RANK[cur.status] ?? -1)) await patchMessage(chat, id, { status });
}

async function patchMessages(chat, ids, patch) {
  const set = new Set(ids);
  const changed = [];
  setState((s) => {
    const list = s.messages[chat];
    if (!list) return {};
    return { messages: { ...s.messages, [chat]: list.map((x) => { if (!set.has(x.id)) return x; const n = { ...x, ...patch }; changed.push(n); return n; }) } };
  });
  for (const m of changed) await persistMessage(m).catch(() => {});
}

function setTransfer(id, done, total) {
  setState((s) => ({ transfers: { ...s.transfers, [id]: { done, total } } }));
}
function clearTransfer(id) {
  setState((s) => { const t = { ...s.transfers }; delete t[id]; return { transfers: t }; });
}

/* ============================== auth ============================== */
export async function login(username, password, { register = false, name = '', confirmNew = false, guest = false } = {}) {
  username = (username || '').trim().toLowerCase();
  if (!validUsername(username)) throw new Error('Username must be 3–20 characters: letters, numbers or underscore.');
  if (password.length < 6) throw new Error('Password must be at least 6 characters.');
  if (!window.crypto?.subtle) throw new Error('This browser does not support secure crypto. Use HTTPS and a modern browser.');
  loadNetwork().catch(() => {});                       // start downloading PeerJS in parallel with the (slow, deliberate) password hashing
  const keys = await deriveIdentity(username, password);
  try { await db.openUserDB(username); }
  catch { throw new Error('Browser storage is unavailable. Turn off private/incognito mode or allow site data, then try again.'); }
  const stored = await db.kvGet('identity');
  if (stored) {
    if (stored.pub !== b64(keys.publicKey)) { db.closeDB(); throw new Error('Incorrect password for this username.'); }
  } else if (!register && !confirmNew) {
    await db.wipeDB('chatzonic:' + username);
    return { needsConfirm: true };
  }
  if (!stored) await db.kvSet('identity', { pub: b64(keys.publicKey), created: Date.now() });
  await boot(username, keys, { name: name.trim() || username, guest });
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ u: username, k: b64(keys.seed), g: guest ? 1 : 0 })); } catch {}
  return { ok: true };
}

// "Try it free": a throw-away identity with a random name and password. Nothing is kept after sign-out, guests can
// only use the random chat room, and the banner invites them to create a real account.
export async function loginGuest() {
  const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
  const username = 'guest_' + rnd(8);
  const label = 'Guest ' + (1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  return login(username, rnd(24), { register: true, name: label, guest: true });
}

// guest databases are throw-away: remove any that an earlier tab left behind
export async function cleanupGuests() {
  try {
    const mine = ctx?.username;
    const dbs = (await indexedDB.databases?.()) || [];
    for (const d of dbs) if (d.name?.startsWith('chatzonic:guest_') && d.name !== 'chatzonic:' + mine) indexedDB.deleteDatabase(d.name);
  } catch { /* not supported everywhere: harmless */ }
}

export async function resume() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    loadNetwork().catch(() => {});
    const { u, k, g } = JSON.parse(raw);
    const keys = { ...identityFromSeed(unb64(k)), seed: unb64(k) };
    await db.openUserDB(u);
    const stored = await db.kvGet('identity');
    if (!stored || stored.pub !== b64(keys.publicKey)) { sessionStorage.removeItem(SESSION_KEY); db.closeDB(); return false; }
    await boot(u, keys, { guest: !!g });
    return true;
  } catch { return false; }
}

let netChunk = null;
const loadNetwork = () => (netChunk ||= import('./network.js').catch((e) => { netChunk = null; throw e; }));

// One live network session per account per browser: a second tab waits (and says so) until the first one closes,
// instead of the two fighting over the same matchmaker ID.
let lockRelease = null;
function startNetworkWhenAlone(username, net) {
  lockRelease?.(); lockRelease = null;
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (!locks?.request) { net.start(); return; }
  let released = false;
  const hold = new Promise((res) => { lockRelease = () => { released = true; res(); }; });
  let got = false;
  locks.request('chatzonic-net:' + username, { ifAvailable: true }, async (lock) => {
    if (lock) { got = true; if (!released && ctx?.net === net) net.start(); await hold; return; }
    setState((s) => ({ net: { ...s.net, status: 'error', error: `@${username} is already open in another tab on this device. Close that tab — this one will connect automatically.` } }));
    await locks.request('chatzonic-net:' + username, async () => { got = true; if (!released && ctx?.net === net) { setState((s) => ({ net: { ...s.net, status: 'connecting', error: '' } })); net.start(); } await hold; });
  }).catch(() => { if (!got && !released && ctx?.net === net) net.start(); });
}

async function boot(username, keys, { name, guest = false }) {
  const [{ Network }] = await Promise.all([loadNetwork(), discoverHelper()]);   // PeerJS + (automatic) helper discovery, in parallel       // PeerJS is fetched only after sign-in (and prefetched while the password is being hashed)
  if (ctx?.net) { try { ctx.net.destroy(); } catch {} }   // never run two connections for one account
  lockRelease?.(); lockRelease = null;
  ctx = { username, keys, net: null, guest, presence: null, roomPeers: new Set(), roomTs: 0, roomSeen: new Set(), roomRate: new Map(), roomOutbox: [] };
  let profile = await db.kvGet('profile');
  if (!profile) { profile = { name: name || username, bio: '', avatar: null, color: null }; await db.kvSet('profile', profile); }
  const saved = (await db.kvGet('settings')) || initialSettings();
  const settings = { ...DEFAULT_SETTINGS, ...saved };
  settings.server = { ...DEFAULT_SETTINGS.server, ...(saved.server || {}) };
  // a build-time helper (VITE_PEER_HOST) applies to everyone who has not typed their own host
  if (!(saved.server?.host || '').trim() && DEFAULT_SETTINGS.server.host) settings.server = { ...DEFAULT_SETTINGS.server };
  settings.relay = { ...DEFAULT_SETTINGS.relay, ...(saved.relay || {}) };
  const list = await db.getContacts();
  const contacts = {};
  for (const rec of list) {
    const lm = await db.getLastMessage(rec.username);
    contacts[rec.username] = { ...newContact(rec.username), ...rec, online: false, typing: false, last: lm ? lastOf(unseal({ ...lm, p: lm.p })) : null };
  }
  applySettings(settings);
  saveUIPrefs(settings);
  setState({ session: { username, guest }, profile, settings, contacts, messages: {}, transfers: {}, activeChat: null, net: { status: 'connecting', error: '' }, presence: { status: 'off', users: [] }, room: { id: null, max: 10, members: [], messages: [], unread: 0, joined: false }, ui: { ...getState().ui, sbTab: guest ? 'random' : 'chats' }, booting: false });
  ctx.net = new Network({
    username, keys,
    getSettings: () => getState().settings,
    getContact: (u) => getState().contacts[u],
    listDialable: () => [...new Set([...Object.values(getState().contacts).filter((c) => c.accepted && !c.blocked).map((c) => c.username), ...(ctx?.roomPeers || [])])],
    on: {
      status: (status, error = '') => setState((s) => ({ net: { ...s.net, status, error } })),
      helper: (label, idx, h) => { setState((s) => ({ net: { ...s.net, helper: label, helperIdx: idx } })); startPresence(h); },
      checkKey: (u, pub) => { const c = getState().contacts[u]; if (!c || !c.pub) return 'new'; return c.pub === b64(pub) ? 'ok' : 'changed'; },
      keyChanged: (u, pub) => { const c = getState().contacts[u]; if (c && c.keyAlert !== b64(pub)) { patchContact(u, { keyAlert: b64(pub) }); toast(`Security key for @${u} changed`, 'error'); } },
      ready: (u, p) => onReady(u, p).catch((e) => console.warn('[chatzonic]', e)),
      offline: (u) => { try { onOffline(u); } catch (e) { console.warn(e); } },
      message: enqueue,
    },
  });
  startNetworkWhenAlone(username, ctx.net);
  clearInterval(retryTimer);
  retryTimer = setInterval(() => retryTick().catch(() => {}), 5000);
  navigator.storage?.persist?.().catch(() => {});
  if (!pageHooked) {
    pageHooked = true;
    window.addEventListener('pagehide', () => { flushSaves(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });
  }
}

export async function logout() {
  const wasGuest = !!ctx?.guest; const who = ctx?.username;
  ctx?.presence?.stop();
  await flushSaves();
  clearInterval(retryTimer); unacked.clear(); lastIn.clear();
  ctx?.net?.destroy();
  lockRelease?.(); lockRelease = null;
  db.closeDB();
  ctx = null;
  rx.clear(); sending.clear();
  try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  if (wasGuest && who) { try { await db.wipeUser(who); } catch { /* best effort */ } }
  setState({ session: null, profile: null, contacts: {}, messages: {}, activeChat: null, transfers: {}, net: { status: 'offline', error: '' }, presence: { status: 'off', users: [] }, room: { id: null, max: 10, members: [], messages: [], unread: 0, joined: false }, ui: { modal: null, settingsTab: 'appearance', info: false, lightbox: null, sbTab: 'chats' } });
}

export async function deleteAccountData() {
  const u = ctx?.username;
  await logout();
  if (u) await db.wipeUser(u);
  toast('All local data on this device was erased');
}

/* ============================== network events ============================== */
async function onReady(them, pub) {
  const key = b64(pub);
  let c = getState().contacts[them];
  if (!c && ctx.roomPeers.has(them)) { flushRoomOutbox(them); return; }   // a random-room neighbour: connected for the room only, not a contact
  if (!c && ctx.guest) { ctx.net.disconnect(them); return; }   // guests do not receive chat requests
  if (!c) {
    c = newContact(them, { pub: key, accepted: false });
    setState((s) => ({ contacts: { ...s.contacts, [them]: c } }));
    saveContact(them);
    toast(`@${them} wants to chat`);
  } else if (!c.pub) {
    patchContact(them, { pub: key });
  }
  patchContact(them, { online: true, keyAlert: null });
  c = getState().contacts[them];
  if (c.accepted && !c.blocked) {
    sendProfile(them);
    flushDeletes(them);
    flush(them);
    resendReadReceipts(them);
  }
  if (ctx.roomPeers.has(them)) flushRoomOutbox(them);
  if (getState().activeChat === them) { await loadChat(them); markRead(them); }
}

function onOffline(them) {
  patchContact(them, { online: false, typing: false, lastSeen: Date.now() });
  for (const [id, r] of rx) {
    if (r.from === them) {
      rx.delete(id);
      clearTransfer(id);
      setState((s) => (s.messages[them] ? { messages: { ...s.messages, [them]: s.messages[them].filter((m) => m.id !== id) } } : {}));
    }
  }
}

function enqueue(them, m) {
  const q = (queues.get(them) || Promise.resolve()).then(() => handle(them, m)).catch((e) => console.warn('[chatzonic]', e));
  queues.set(them, q);
}

const cap = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
// strictly increasing timestamp per chat, so messages created in the same millisecond keep their order
const nextTs = (chat) => { const t = Math.max(Date.now(), (lastIn.get(chat) || 0) + 1); lastIn.set(chat, t); return t; };
function cleanReply(r) { return r && typeof r === 'object' ? { id: cap(r.id, 40), text: cap(r.text, 120), name: cap(r.name, 40) } : null; }
function cleanFile(f) {
  if (!f || typeof f !== 'object') return null;
  const size = Number(f.size);
  if (!isFinite(size) || size < 0 || size > 500 * 1024 * 1024) return null;
  const out = { name: cap(f.name, 200) || 'file', size, mime: cap(f.mime, 100) || 'application/octet-stream' };
  if (Number.isFinite(f.w) && Number.isFinite(f.h)) { out.w = f.w; out.h = f.h; }
  return out;
}

async function handle(them, m) {
  if (m.t === 'room') return onRoomMsg(them, m);
  const c = getState().contacts[them];
  if (!c || c.blocked) return;
  switch (m.t) {
    case 'profile': {
      const patch = {};
      if (typeof m.name === 'string') patch.name = cap(m.name, 40);
      if (typeof m.bio === 'string') patch.bio = cap(m.bio, 200);
      if (m.avatar === null || (typeof m.avatar === 'string' && m.avatar.startsWith('data:image/') && m.avatar.length < 60000)) patch.avatar = m.avatar;
      if (Number.isInteger(m.color) && m.color >= 0 && m.color < 8) patch.color = m.color; else if (m.color === null) patch.color = null;
      patchContact(them, patch);
      break;
    }
    case 'typing': {
      if (!c.accepted) break;
      patchContact(them, { typing: !!m.on }, false);
      clearTimeout(typingTimers.get(them));
      if (m.on) typingTimers.set(them, setTimeout(() => patchContact(them, { typing: false }, false), 5000));
      break;
    }
    case 'ack': if (RANK[m.s] !== undefined) await upgradeStatus(them, String(m.id), m.s === 'delivered' ? 'delivered' : 'read'); break;
    case 'read': if (Array.isArray(m.ids)) for (const id of m.ids.slice(0, 500)) await upgradeStatus(them, String(id), 'read'); break;
    case 'del': {
      const r = await db.getMessage(String(m.id));
      if (r && r.chat === them && r.dir === 'in') await removeMessage(them, r.id, true);
      break;
    }
    case 'msg': await onMsg(them, c, m); break;
    case 'chunk': {
      const r = rx.get(m.id);
      if (!r || r.from !== them || r.parts[m.i] !== undefined) break;
      if (m.i > Math.ceil(r.msg.file.size / CHUNK) + 1) break;
      r.parts[m.i] = m.data; r.got++;
      if (r.got % 12 === 0 || r.got === r.total) setTransfer(m.id, r.got, r.total);
      break;
    }
    case 'file-end': await onFileEnd(them, m); break;
    default: break;
  }
}

async function onMsg(them, c, m) {
  if (typeof m.id !== 'string' || m.id.length > 40 || m.id.length < 4) return;
  const loaded = getState().messages[them];
  const exist = loaded ? loaded.find((x) => x.id === m.id) : await db.getMessage(m.id);   // fast path: no disk read when the chat is open
  if (exist) { if (exist.dir === 'in') ctx.net.send(them, { t: 'ack', id: m.id, s: 'delivered' }); return; }
  const ts = nextTs(them);
  const base = { id: m.id, chat: them, ts, dir: 'in', text: cap(m.text, 8000), reply: cleanReply(m.reply) };
  if (m.file) {
    const file = cleanFile(m.file);
    if (!file) return;
    rx.delete(m.id);
    const msg = { ...base, kind: 'file', status: 'receiving', transient: true, file };
    rx.set(m.id, { from: them, parts: [], got: 0, total: Math.ceil(file.size / CHUNK) || 1, msg });
    addToState(msg);
    setTransfer(m.id, 0, rx.get(m.id).total);
    return;
  }
  if (!base.text.trim()) return;
  const msg = { ...base, kind: 'text', status: 'in', file: null };
  await commitIn(msg);
}

async function onFileEnd(them, m) {
  const r = rx.get(m.id);
  if (!r || r.from !== them) return;
  rx.delete(m.id);
  clearTransfer(m.id);
  let complete = r.got === r.total && r.got === m.chunks;
  for (let i = 0; complete && i < r.total; i++) if (!r.parts[i]) complete = false;
  if (!complete) { setState((s) => (s.messages[them] ? { messages: { ...s.messages, [them]: s.messages[them].filter((x) => x.id !== m.id) } } : {})); return; }
  const blob = new Blob(r.parts, { type: r.msg.file.mime });
  try { await db.putFile(m.id, blob); }
  catch {
    setState((s) => (s.messages[them] ? { messages: { ...s.messages, [them]: s.messages[them].filter((x) => x.id !== m.id) } } : {}));
    toast('Not enough storage space to save a file from @' + them, 'error');
    return;
  }
  const msg = { ...r.msg, status: 'in', transient: false };
  setState((s) => (s.messages[them] ? { messages: { ...s.messages, [them]: s.messages[them].map((x) => (x.id === m.id ? msg : x)) } } : {}));
  await commitIn(msg, true);
}

async function commitIn(msg, alreadyInState = false) {
  if (!alreadyInState) addToState(msg);
  await persistMessage(msg);
  addToState(msg);   // if the chat was opened (and read from disk) between the two steps above, it would otherwise miss this message
  patchContact(msg.chat, { last: lastOf(msg) }, false);
  ctx.net.send(msg.chat, { t: 'ack', id: msg.id, s: 'delivered' });
  const s = getState();
  const viewing = s.activeChat === msg.chat && document.visibilityState === 'visible';
  if (viewing) { markRead(msg.chat); }
  else {
    patchContact(msg.chat, { unread: (s.contacts[msg.chat].unread || 0) + 1 });
  }
  if (!viewing || document.hidden) {
    if (s.settings.sounds) playTone();
    if (s.settings.notifications) {
      const c = s.contacts[msg.chat];
      showNotification(c.name || '@' + c.username, msg.kind === 'file' ? 'Sent you a file' : 'New message');
    }
  }
}

/* ============================== chat actions ============================== */
export async function loadChat(chat) {
  if (getState().messages[chat]) return;
  const recs = await db.getMessages(chat);
  const list = recs.map(unseal);
  setState((s) => ({ messages: { ...s.messages, [chat]: s.messages[chat] || list } }));
}

export async function openChat(chat) {
  setState({ activeChat: chat });
  setUI({ info: false });
  await loadChat(chat);
  markRead(chat);
}
export function closeChat() { setState({ activeChat: null }); setUI({ info: false }); }

export async function markRead(chat) {
  if (!ctx) return;
  const s = getState();
  const c = s.contacts[chat];
  if (!c) return;
  if (c.unread) patchContact(chat, { unread: 0 });
  const list = s.messages[chat];
  if (!list) return;
  const ids = list.filter((m) => m.dir === 'in' && m.status === 'in').map((m) => m.id);
  if (!ids.length) return;
  await patchMessages(chat, ids, { status: 'seen' });
  if (s.settings.readReceipts && c.accepted) ctx.net.send(chat, { t: 'read', ids });
}
// Messages read before the request was accepted (or while the friend was offline) get their blue ticks as soon as
// both conditions hold: accepted + connected.
async function resendReadReceipts(chat) {
  if (!ctx || !getState().settings.readReceipts) return;
  const c = getState().contacts[chat];
  if (!c?.accepted || c.blocked || !ctx.net.isReady(chat)) return;
  const list = getState().messages[chat] || (await db.getMessages(chat)).map(unseal);
  const ids = list.filter((m) => m.dir === 'in' && m.status === 'seen').slice(-100).map((m) => m.id);
  if (ids.length) ctx.net.send(chat, { t: 'read', ids });
}

export function sendTyping(chat, on) {
  if (!ctx || !getState().settings.typing) return;
  const now = Date.now();
  if (on && now - lastTypingSent < 2500) return;
  lastTypingSent = on ? now : 0;
  ctx.net.send(chat, { t: 'typing', on });
}

// UI + network first, disk write in parallel: the message leaves the device before IndexedDB finishes.
function commitOut(m) {
  unacked.set(m.id, { chat: m.chat, t: 0 });
  addToState(m);
  patchContact(m.chat, { last: lastOf(m) }, false);
  return persistMessage(m);
}

function deliver(m) {
  if (!ctx) return false;
  const c = getState().contacts[m.chat];
  if (!c || c.blocked || !c.accepted) return false;
  if (m.kind === 'file') return deliverFile(m);
  const ok = ctx.net.send(m.chat, { t: 'msg', id: m.id, ts: m.ts, text: m.text, reply: m.reply });
  if (ok) { unacked.set(m.id, { chat: m.chat, t: Date.now() }); if (m.status === 'pending') patchMessage(m.chat, m.id, { status: 'sent' }); }
  return ok;
}

// The file's announcement frame leaves SYNCHRONOUSLY (same tick as any text queued around it), so a file can never be
// overtaken by a later message. Only the byte streaming that follows is asynchronous.
function deliverFile(m) {
  if (sending.has(m.id) || !ctx.net.isReady(m.chat)) return false;
  if (!ctx.net.send(m.chat, { t: 'msg', id: m.id, ts: m.ts, text: m.text, reply: m.reply, file: m.file })) return false;
  sending.add(m.id);
  streamFile(m);
  return true;
}
async function streamFile(m) {
  try {
    const blob = await db.getFile(m.id);
    if (!blob) throw new Error('file missing');
    setTransfer(m.id, 0, Math.ceil(blob.size / CHUNK) || 1);
    let n = 0;
    await ctx.net.sendFile(m.chat, m.id, blob, (done, total) => { if (++n % 6 === 0 || done === total) setTransfer(m.id, done, total); });
    unacked.set(m.id, { chat: m.chat, t: Date.now() });
    if (m.status === 'pending') await patchMessage(m.chat, m.id, { status: 'sent' });
  } catch { /* connection dropped — stays pending, retried on reconnect */ }
  finally { sending.delete(m.id); clearTransfer(m.id); }
}

async function flush(chat) {
  const recs = (await db.getMessages(chat)).filter((r) => r.dir === 'out' && (r.status === 'pending' || r.status === 'sent'));
  for (const r of recs) deliver(unseal(r));   // deliver() sends synchronously, in stored (timestamp) order
}

export async function sendText(chat, text, reply = null) {
  text = (text || '').trim();
  if (!text || !ctx) return;
  try {
    if (getState().contacts[chat] && !getState().contacts[chat].accepted) acceptContact(chat);
    await loadChat(chat);
    const parts = [];
    for (let i = 0; i < text.length; i += MAX_TEXT) parts.push(text.slice(i, i + MAX_TEXT));
    for (let i = 0; i < parts.length; i++) {
      const m = { id: uid(), chat, ts: nextTs(chat), dir: 'out', kind: 'text', status: 'pending', text: parts[i], reply: i === 0 ? reply : null, file: null };
      const saved = commitOut(m);
      deliver(m);
      await saved;
    }
  } catch (e) { console.warn(e); toast('Message could not be saved on this device', 'error'); }
}

export async function sendFiles(chat, files, reply = null) {
  if (!ctx) return;
  if (ctx.guest) { toast('Create a free account to send files', 'error'); return; }
  if (getState().contacts[chat] && !getState().contacts[chat].accepted) acceptContact(chat);
  await loadChat(chat);
  const st = getState().settings;
  for (const file of files) {
    if (file.size > st.maxFileMB * 1024 * 1024) { toast(`${file.name} is larger than your ${st.maxFileMB} MB limit`, 'error'); continue; }
    try {
      let blob = file;
      const meta = { name: file.name || 'file', size: file.size, mime: file.type || 'application/octet-stream' };
      if (file.type.startsWith('image/')) {
        const squashable = !/gif|svg/.test(file.type) && st.imgFormat !== 'original';
        if (squashable) {
          try {
            const r = await compressImage(file, { maxDim: st.imgMaxDim, format: st.imgFormat, quality: st.imgQuality });
            Object.assign(meta, { w: r.w, h: r.h });
            if (r.blob.size < file.size || Math.max(r.w, r.h) < 4000) {
              blob = r.blob; meta.size = r.blob.size; meta.mime = r.blob.type;
              meta.name = meta.name.replace(/\.[^.]+$/, '') + '.' + (r.blob.type.split('/')[1] || 'webp').replace('jpeg', 'jpg');
            }
          } catch { /* send original */ }
        }
        if (!meta.w) { const d = await imageSize(file); if (d.w) { meta.w = d.w; meta.h = d.h; } }
      }
      const m = { id: uid(), chat, ts: nextTs(chat), dir: 'out', kind: 'file', status: 'pending', text: '', reply: files.indexOf(file) === 0 ? reply : null, file: meta };
      await db.putFile(m.id, blob);
      const saved = commitOut(m);
      deliver(m);
      await saved;
    } catch (e) { toast(`Could not attach ${file.name}`, 'error'); }
  }
}

export function retryMessage(chat, id) {
  const m = getState().messages[chat]?.find((x) => x.id === id);
  if (m) { if (!ctx.net.isReady(chat)) ctx.net.connect(chat); deliver(m); }
}

export async function removeMessage(chat, id, silent = false) {
  unacked.delete(id);
  setState((s) => (s.messages[chat] ? { messages: { ...s.messages, [chat]: s.messages[chat].filter((m) => m.id !== id) } } : {}));
  const r = await db.getMessage(id);
  await db.delMessage(id);
  if (r?.kind === 'file') await db.delFile(id);
  const lm = await db.getLastMessage(chat);
  patchContact(chat, { last: lm ? lastOf(unseal(lm)) : null }, false);
  if (!silent) toast('Message deleted');
}
// "Delete for everyone" must also work when the friend is offline right now: the request is kept on disk and sent
// the next time you are both online.
let delChain = Promise.resolve();
const withDelQueue = (fn) => (delChain = delChain.then(fn, fn));
function queueDelete(chat, id) { return withDelQueue(async () => { const q = (await db.kvGet('pendingDel')) || []; q.push({ chat, id }); await db.kvSet('pendingDel', q.slice(-500)); }); }
function flushDeletes(chat) {
  return withDelQueue(async () => {
    if (!ctx || !ctx.net.isReady(chat)) return;
    const q = (await db.kvGet('pendingDel')) || [];
    const mine = q.filter((x) => x.chat === chat);
    if (!mine.length) return;
    for (const x of mine) ctx.net.send(chat, { t: 'del', id: x.id });
    await db.kvSet('pendingDel', q.filter((x) => x.chat !== chat));
  }).catch(() => {});
}
export async function deleteForEveryone(chat, id) {
  if (!ctx.net.send(chat, { t: 'del', id })) await queueDelete(chat, id);
  await removeMessage(chat, id);
}

export async function clearChat(chat) {
  await db.deleteChat(chat);
  setState((s) => ({ messages: { ...s.messages, [chat]: [] } }));
  patchContact(chat, { last: null, unread: 0 });
  toast('Chat cleared on this device');
}
export async function clearAllChats() {
  await db.clearMessages(); await db.clearFiles();
  setState((s) => ({ messages: Object.fromEntries(Object.keys(s.messages).map((k) => [k, []])), contacts: Object.fromEntries(Object.entries(s.contacts).map(([k, c]) => [k, { ...c, last: null, unread: 0 }])) }));
  toast('All chat history erased from this device');
}

/* ============================== contacts ============================== */
export async function addContact(raw) {
  if (ctx.guest) throw new Error('Create a free account to add friends and keep your chats.');
  const u = (raw || '').trim().toLowerCase().replace(/^@/, '');
  if (!validUsername(u)) throw new Error('Enter a valid username (3–20 letters, numbers or _).');
  if (u === ctx.username) throw new Error("That's you!");
  const cur = getState().contacts[u];
  if (cur) { if (!cur.accepted) acceptContact(u); openChat(u); return; }
  const c = newContact(u, { accepted: true });
  setState((s) => ({ contacts: { ...s.contacts, [u]: c } }));
  saveContact(u);
  ctx.net.connect(u);
  openChat(u);
}
export function acceptContact(u) {
  patchContact(u, { accepted: true });
  if (ctx.net.isReady(u)) { sendProfile(u); flush(u); resendReadReceipts(u); }
  else ctx.net.connect(u);
}
export function blockContact(u) { patchContact(u, { blocked: true, online: false, typing: false }); ctx.net.disconnect(u); toast(`Blocked @${u}`); }
export function unblockContact(u) { patchContact(u, { blocked: false }); ctx.net.connect(u); toast(`Unblocked @${u}`); }
export function trustNewKey(u) {
  const c = getState().contacts[u];
  if (!c?.keyAlert) return;
  patchContact(u, { pub: c.keyAlert, keyAlert: null });
  ctx.net.connect(u);
  toast('New key trusted');
}
export async function deleteContact(u) {
  ctx.net.disconnect(u);
  await db.deleteChat(u);
  await db.delContact(u);
  if (getState().activeChat === u) closeChat();
  setState((s) => {
    const contacts = { ...s.contacts }; delete contacts[u];
    const messages = { ...s.messages }; delete messages[u];
    return { contacts, messages };
  });
}

/* ============================== profile & settings ============================== */
function sendProfile(u) {
  const p = getState().profile;
  const avatar = p.avatar && p.avatar.length < 42000 ? p.avatar : null;
  ctx.net.send(u, { t: 'profile', name: p.name, bio: p.bio, avatar, color: p.color });
}
export async function updateProfile(patch) {
  const profile = { ...getState().profile, ...patch };
  setState({ profile });
  await db.kvSet('profile', profile);
  ctx.presence?.setInfo();
  Object.values(getState().contacts).forEach((c) => { if (c.online && c.accepted && !c.blocked) sendProfile(c.username); });
}
export async function updateSettings(patch) {
  const prev = getState().settings;
  const settings = { ...prev, ...patch };
  setState({ settings });
  applySettings(settings);
  saveUIPrefs(settings);
  await db.kvSet('settings', settings);
  if (prev.showOnline !== settings.showOnline) ctx.presence?.setInfo();
  if (JSON.stringify([prev.server, prev.relay]) !== JSON.stringify([settings.server, settings.relay])) ctx.net.restart();
}


/* ============================== online list + random room ============================== */
const myPresenceInfo = () => ({ name: getState().profile?.name || ctx.username, visible: !ctx.guest && getState().settings.showOnline !== false, mode: ctx.guest ? 'guest' : 'user' });

function startPresence(helper) {
  if (!ctx || !helper) return;
  if (ctx.presence?.helper === helper) return;
  ctx.presence?.stop();
  ctx.presence = new Presence({
    username: ctx.username, token: ctx.net.token, getInfo: myPresenceInfo,
    on: {
      status: (status) => setState((s) => ({ presence: { ...s.presence, status } })),
      list: (users) => setState((s) => ({ presence: { ...s.presence, users } })),
      room: onRoomUpdate,
    },
  });
  ctx.presence.start(helper);
  if (getState().room.joined) ctx.presence.joinRoom();
}

function onRoomUpdate({ room, max, members }) {
  if (!ctx) return;
  const others = members.filter((m) => m.username !== ctx.username);
  const prev = ctx.roomPeers;
  ctx.roomPeers = new Set(others.map((m) => m.username));
  for (const u of ctx.roomPeers) if (!prev.has(u)) ctx.net.connect(u);
  for (const u of prev) if (!ctx.roomPeers.has(u) && !getState().contacts[u]) ctx.net.disconnect(u);
  setState((s) => ({ room: { ...s.room, id: room, max, members } }));
}

export function openRoom() { setState({ activeChat: '@room', room: { ...getState().room, unread: 0 } }); setUI({ info: false }); }
export function joinRoom() {
  if (!ctx) return;
  setState((s) => ({ room: { ...s.room, joined: true, messages: s.room.joined ? s.room.messages : [], unread: 0 } }));
  ctx.presence?.joinRoom();
  openRoom();
}
export function leaveRoom() {
  ctx?.presence?.leaveRoom();
  ctx?.roomPeers.forEach((u) => { if (!getState().contacts[u]) ctx.net.disconnect(u); });
  ctx.roomPeers = new Set();
  setState((s) => ({ room: { id: null, max: 10, members: [], messages: [], unread: 0, joined: false }, activeChat: s.activeChat === '@room' ? null : s.activeChat }));
}

const MAX_ROOM_TEXT = 500;
const roomTs = () => (ctx.roomTs = Math.max(Date.now(), ctx.roomTs + 1));
function pushRoom(msg) {
  setState((s) => {
    const messages = [...s.room.messages, msg].slice(-200);
    const unread = msg.dir === 'in' && s.activeChat !== '@room' ? s.room.unread + 1 : s.room.unread;
    return { room: { ...s.room, messages, unread } };
  });
}

// Room messages go straight from browser to browser, one encrypted copy per person (best effort, nothing is stored).
export function sendRoomText(text) {
  const room = getState().room;
  text = (text || '').trim().slice(0, MAX_ROOM_TEXT);
  if (!ctx || !text || !room.id) return false;
  const id = uid();
  const ts = roomTs();
  const others = room.members.filter((m) => m.username !== ctx.username).map((m) => m.username);
  // Links to newcomers take a moment to open. The message waits (up to 2 min) for each person who was in the room
  // when it was written, and is delivered the instant their direct link is ready. Nobody who joins later receives it.
  ctx.roomOutbox.push({ room: room.id, id, ts, text, at: Date.now(), pending: new Set(others) });
  pushRoom({ id, ts, dir: 'out', from: ctx.username, name: getState().profile?.name || ctx.username, text, reached: 0, of: others.length });
  others.forEach(flushRoomOutbox);
  return true;
}

function flushRoomOutbox(u) {
  if (!ctx || !ctx.net.isReady(u)) return;
  const now = Date.now();
  ctx.roomOutbox = ctx.roomOutbox.filter((o) => o.pending.size && now - o.at < 120000);
  for (const o of ctx.roomOutbox) {
    if (!o.pending.has(u) || o.room !== getState().room.id) continue;
    if (!ctx.net.send(u, { t: 'room', room: o.room, id: o.id, ts: o.ts, text: o.text })) continue;
    o.pending.delete(u);
    setState((s) => ({ room: { ...s.room, messages: s.room.messages.map((m) => (m.id === o.id ? { ...m, reached: (m.reached || 0) + 1 } : m)) } }));
  }
}

function onRoomMsg(them, m) {
  const room = getState().room;
  const member = room.members.find((x) => x.username === them);                  // only people the helper put in OUR room
  if (!ctx || !room.id || m.room !== room.id || !member || typeof m.text !== 'string' || typeof m.id !== 'string') return;
  const now = Date.now();
  const hits = (ctx.roomRate.get(them) || []).filter((t) => now - t < 10000);
  if (hits.length >= 20) return;                                                  // flood protection
  ctx.roomRate.set(them, [...hits, now]);
  const id = m.id.slice(0, 40);
  if (ctx.roomSeen.has(them + id)) return;
  ctx.roomSeen.add(them + id); if (ctx.roomSeen.size > 2000) ctx.roomSeen.clear();
  pushRoom({ id, ts: roomTs(), dir: 'in', from: them, name: member.name || them, text: m.text.slice(0, MAX_ROOM_TEXT) });
}

export async function chatWithUser(username) {
  if (ctx.guest) { toast('Create a free account to chat with friends', 'error'); return false; }
  await addContact(username);
  return true;
}

/* ============================== backup ============================== */
export async function exportBackup() {
  const data = { app: 'chatzonic', v: 1, username: ctx.username, at: Date.now(), contacts: await db.getContacts(), messages: await db.getAllMessages(), profile: getState().profile };
  const blob = new Blob([sealJSON(ctx.keys.localKey, data)], { type: 'application/octet-stream' });
  download(blob, `chatzonic-${ctx.username}-${new Date().toISOString().slice(0, 10)}.czbak`);
}
export async function importBackup(file) {
  const data = openJSON(ctx.keys.localKey, (await file.text()).trim());
  if (!data || data.app !== 'chatzonic' || data.username !== ctx.username) throw new Error('This backup belongs to another account or is damaged.');
  for (const c of data.contacts) if (!getState().contacts[c.username]) await db.putContact(c);
  for (const m of data.messages) if (!(await db.getMessage(m.id))) await db.putMessage(m);
  const list = await db.getContacts();
  const contacts = { ...getState().contacts };
  for (const rec of list) {
    const lm = await db.getLastMessage(rec.username);
    contacts[rec.username] = { ...newContact(rec.username), ...rec, ...(contacts[rec.username] ? { online: contacts[rec.username].online } : {}), last: lm ? lastOf(unseal(lm)) : null };
  }
  setState({ contacts, messages: {} });
  const a = getState().activeChat;
  if (a) await loadChat(a);
  toast('Backup restored (file attachments are not included in backups)');
}

export const myUsername = () => ctx?.username;
export const myPublicKey = () => (ctx ? b64(ctx.keys.publicKey) : '');


/* ============================== self-healing ============================== */
async function retryTick() {
  if (!ctx) return;
  const now = Date.now();
  for (const [id, v] of unacked) {
    if (now - v.t < 8000 || !ctx.net.isReady(v.chat) || sending.has(id)) continue;
    v.t = now;
    let m = getState().messages[v.chat]?.find((x) => x.id === id);
    if (!m) {
      const r = await db.getMessage(id);
      if (!r) { unacked.delete(id); continue; }
      m = unseal(r);
    }
    if (m.dir !== 'out' || (RANK[m.status] ?? 0) >= 2) { unacked.delete(id); continue; }
    const c = getState().contacts[v.chat];
    if (!c || c.blocked || !c.accepted) continue;
    deliver(m);
  }
}

export function reconnectNow() { ctx?.net?.reconnectNow(); toast('Reconnecting…'); }
export const netSnapshot = () => ctx?.net?.snapshot() || { signalling: 'none', connections: [] };

const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
async function reach(url) {
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 6000);
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
    return true;
  } catch { return false; }
}
function iceTest(ice) {
  return new Promise((res) => {
    const found = {};
    let pc;
    try { pc = new RTCPeerConnection({ iceServers: ice }); } catch { return res(found); }
    const done = () => { try { pc.close(); } catch {} res(found); };
    pc.createDataChannel('t');
    pc.onicecandidate = (e) => {
      if (!e.candidate) return done();
      const t = / typ (\w+)/.exec(e.candidate.candidate)?.[1];
      if (t) found[t] = true;
      if (found.srflx && found.relay) done();
    };
    setTimeout(done, 6000);
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(done);
  });
}

export async function runDiagnostics() {
  const out = [];
  const add = (label, ok, detail = '', warn = false) => out.push({ label, ok, detail, warn });
  const st = getState();
  add('Secure page (HTTPS)', !!window.isSecureContext, window.isSecureContext ? 'OK' : 'Open the site over https://');
  add('Encryption support', !!window.crypto?.subtle);
  add('WebRTC support', typeof RTCPeerConnection !== 'undefined');
  add('Internet connection', navigator.onLine, navigator.onLine ? 'Online' : 'Your device reports it is offline');
  add('Local storage', await db.kvGet('identity').then(() => true).catch(() => false));
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  add('Protected storage', !!persisted, persisted ? 'Browser will not auto-clear your chats' : 'Browser may clear data if the disk is full', !persisted);
  const helpers = helperList(st.settings);
  for (const [i, h] of helpers.entries()) add(i === 0 ? 'Connection helper reachable' : 'Fallback helper reachable', await reach(helperUrl(h)), h.label + (st.net.helper === h.label ? ' (in use)' : ''), i > 0);
  add('Signalling session', st.net.status === 'online', st.net.error || st.net.status);
  const ice = await withTimeout(iceTest(buildIce(st.settings)), 8000) || {};
  add('Direct connection (STUN)', !!ice.srflx, ice.srflx ? 'Public address found' : 'Could not find your public address — direct links may fail', !ice.srflx);
  if (st.settings.relay.mode !== 'off') add('Relay fallback (TURN)', !!ice.relay, ice.relay ? 'Available for strict networks' : 'Relay not reachable — strict networks may block chats', !ice.relay);
  return out;
}

/* global safety nets: never crash the UI, always say what happened */
let lastGuardToast = 0;
export function installGuards() {
  const report = (e) => {
    console.warn('[chatzonic] recovered from error', e);
    if (Date.now() - lastGuardToast > 12000) { lastGuardToast = Date.now(); toast('Something hiccuped — ChatZonic recovered automatically', 'error'); }
  };
  window.addEventListener('error', (e) => { if (!/ResizeObserver/.test(e.message || '')) report(e.error || e.message); });
  window.addEventListener('unhandledrejection', (e) => { e.preventDefault(); report(e.reason); });
}

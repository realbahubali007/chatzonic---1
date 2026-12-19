// Runs the Cloudflare matchmaker in the REAL workerd runtime (`wrangler dev`) and talks to it with the REAL PeerJS client.
//   npm run test:worker
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import wrtc from '@roamhq/wrtc';

Object.assign(globalThis, { RTCPeerConnection: wrtc.RTCPeerConnection, RTCSessionDescription: wrtc.RTCSessionDescription, RTCIceCandidate: wrtc.RTCIceCandidate });
globalThis.window = globalThis;   // PeerJS feature-detects WebRTC on `window` when it is first loaded
const peerjs = (await import('peerjs')).default;
const Peer = peerjs.Peer || peerjs;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8791;
const RUN = Math.random().toString(36).slice(2, 7);       // unique suffix: IDs from an earlier run can never interfere
const id = (n) => `zz-${n}-${RUN}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000, label = 'condition') => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await sleep(40); } throw new Error('timeout waiting for ' + label); };

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push(['PASS', name, Date.now() - t]); console.log(`PASS ${name} (${Date.now() - t} ms)`); }
  catch (e) { results.push(['FAIL', name, 0]); console.log(`FAIL ${name}\n     ${e.stack || e}`); process.exitCode = 1; }
}

try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) { console.log(`port ${PORT} is already in use by another server - stop it first`); process.exit(2); } } catch { /* free */ }
const wr = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--local', '--persist-to', '.wrangler/test-state'], { detached: true, cwd: path.join(root, "cloudflare"), env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
let wlog = '';
wr.stdout.on('data', (d) => { wlog += d; }); wr.stderr.on('data', (d) => { wlog += d; });
const stop = () => { try { process.kill(-wr.pid); } catch {} try { wr.kill('SIGKILL'); } catch {} };
process.on('exit', stop);

const base = `http://127.0.0.1:${PORT}`;
const opts = (extra = {}) => ({ host: '127.0.0.1', port: PORT, secure: false, path: '/', key: 'peerjs', debug: 0, config: { iceServers: [] }, ...extra });
const mk = (id, extra) => new Peer(id, opts(extra));
const opened = (p) => new Promise((res, rej) => { p.on('open', res); p.on('error', rej); });
const toClose = [];
const peer = (id, extra) => { const p = mk(id, extra); toClose.push(p); return p; };

try {
  await until(async () => { try { return (await fetch(base + '/')).ok; } catch { return false; } }, 90000, 'wrangler dev to start');
  console.log('workerd is up:', (await (await fetch(base + '/')).json()).name);

  await step('HTTP: info, /peerjs/id, CORS preflight, discovery disabled', async () => {
    const info = await (await fetch(base + '/')).json(); assert.equal(info.ok, true);
    const id = await (await fetch(base + '/peerjs/id')).text(); assert.match(id, /^[a-z0-9]{8,12}$/);
    const pre = await fetch(base + '/peerjs/id', { method: 'OPTIONS' }); assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(await (await fetch(base + '/peerjs/peers')).json(), []);
    assert.equal((await fetch(base + '/nope')).status, 404);
  });

  await step('OPEN: the stock PeerJS client registers an ID', async () => {
    const a = peer(id('alice')); await opened(a); assert.equal(a.open, true);
  });

  await step('ID-TAKEN: a second client with the same ID and another token is refused', async () => {
    const dup = mk(id('alice'), { token: 'another-token-1' });
    const err = await new Promise((res) => { dup.on('error', res); dup.on('open', () => res({ type: 'OPENED?!' })); });
    assert.equal(err.type, 'unavailable-id'); dup.destroy();
    const s = await (await fetch(base + '/stats')).json(); assert.ok(s.online >= 1);
  });

  await step('OFFER/ANSWER/CANDIDATE relay: real WebRTC data channel opens through the Worker and carries data', async () => {
    const a = peer(id('alice2')); const b = peer(id('bob2')); await Promise.all([opened(a), opened(b)]);
    const got = [];
    b.on('connection', (c) => c.on('data', (d) => got.push(d)));
    const c = a.connect(id('bob2'), { reliable: true, serialization: 'raw' });
    await new Promise((res, rej) => { c.on('open', res); c.on('error', rej); setTimeout(() => rej(new Error('data channel did not open')), 15000); });
    await sleep(300);   // Node's wrtc can misorder a burst sent in the same instant as 'open' (see tests/diagnostics); the app never does that: it handshakes first
    for (let i = 0; i < 50; i++) c.send('m' + i);
    await until(() => got.length === 50, 8000, '50 messages');
    assert.deepEqual(got, Array.from({ length: 50 }, (_, i) => 'm' + i));
  });

  await step('EXPIRE: dialling someone who is offline gives peer-unavailable', async () => {
    const a = peer(id('alice3')); await opened(a);
    const err = await new Promise((res) => { a.on('error', res); a.connect(id('nobody-here')); });
    assert.equal(err.type, 'peer-unavailable');
  });

  await step('Reconnect with the SAME token replaces the old socket (peer.reconnect)', async () => {
    const a = peer(id('alice4')); await opened(a);
    a.disconnect(); await until(() => a.disconnected, 3000, 'disconnected');
    a.reconnect(); await until(() => a.open && !a.disconnected, 6000, 'reopened');
  });

  await step('Zombie takeover: a dead socket is replaced by a new tab after ~12 s of silence', async () => {
    // simulate a crashed tab: raw socket that stops heartbeating but never sends a close frame
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/peerjs?key=peerjs&id=${id('zombie')}&token=deadbeef`);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    await sleep(200);
    const early = mk(id('zombie'), { token: 'freshtoken1' });
    const e1 = await new Promise((res) => { early.on('error', res); early.on('open', () => res({ type: 'open' })); });
    assert.equal(e1.type, 'unavailable-id', 'while the old socket is recent it must be protected'); early.destroy();
    await sleep(12500);
    const late = peer(id('zombie'), { token: 'freshtoken2' }); await opened(late);
    ws.close();
  });

  await step('Hibernation: after 20 s idle the Durable Object still relays (heartbeats answered automatically)', async () => {
    const a = peer(id('alice5')); const b = peer(id('bob5')); await Promise.all([opened(a), opened(b)]);
    await sleep(20000);
    assert.equal(a.open && b.open, true, 'both still registered after idle');
    const got = []; b.on('connection', (c) => c.on('data', (d) => got.push(d)));
    const c = a.connect(id('bob5'), { reliable: true, serialization: 'raw' });
    await new Promise((res, rej) => { c.on('open', res); setTimeout(() => rej(new Error('no channel after idle')), 15000); });
    c.send('after-idle'); await until(() => got.length === 1, 5000, 'message after idle');
  });


  /* ---------- presence directory and random rooms ---------- */
  const rawPeer = (name, token = 't-' + name) => new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/peerjs?key=peerjs&id=${id(name)}&token=${token}`);
    ws.onmessage = (e) => { if (JSON.parse(e.data).type === 'OPEN') res({ ws, id: id(name), token }); };
    ws.onerror = () => rej(new Error('peer socket failed')); setTimeout(() => rej(new Error('peer socket timeout')), 5000);
  });
  const presence = (inbox = []) => new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/presence?key=peerjs`);
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'OPEN') res({ ws, inbox, last: (t) => [...inbox].reverse().find((x) => x.type === t) }); else inbox.push(m); };
    ws.onerror = () => rej(new Error('presence socket failed')); setTimeout(() => rej(new Error('presence timeout')), 5000);
  });
  const hello = (p, peer, extra = {}) => p.ws.send(JSON.stringify({ type: 'HELLO', id: peer.id, token: peer.token, name: extra.name || peer.id, visible: true, mode: 'user', ...extra }));
  const listed = (p) => (p.last('LIST')?.users || []).map((u) => u.id);
  const open = []; const track = (x) => { open.push(x); return x; };

  await step('Presence: HELLO is refused unless you own the ID (wrong token, or not connected at all)', async () => {
    const a = track(await rawPeer('pa')); const p = track(await presence());
    p.ws.send(JSON.stringify({ type: 'HELLO', id: a.id, token: 'not-the-token', name: 'Mallory', visible: true, mode: 'user' }));
    await until(() => p.last('HELLO-FAIL'), 3000, 'HELLO-FAIL for wrong token');
    p.ws.send(JSON.stringify({ type: 'HELLO', id: id('never-connected'), token: 'x', name: 'Ghost', visible: true, mode: 'user' }));
    await sleep(300);
    assert.equal(p.inbox.filter((m) => m.type === 'HELLO-FAIL').length, 2);
    assert.equal(p.last('WELCOME'), undefined);
  });

  await step('Presence: verified visible users are listed; hidden users and guests are not; spoofing does not change the list', async () => {
    const a = track(await rawPeer('v1')); const b = track(await rawPeer('v2')); const g = track(await rawPeer('g1')); const h = track(await rawPeer('h1'));
    const pa = track(await presence()); const pb = track(await presence()); const pg = track(await presence()); const ph = track(await presence());
    hello(pa, a, { name: 'Alice' }); hello(pb, b, { name: 'Bobby' }); hello(pg, g, { mode: 'guest', name: 'Guest 1234' }); hello(ph, h, { visible: false, name: 'Hidden' });
    await until(() => pa.last('WELCOME') && pb.last('WELCOME') && pg.last('WELCOME') && ph.last('WELCOME'), 4000, 'welcomes');
    await until(() => listed(pa).includes(b.id), 4000, 'pa sees pb');
    const ids = listed(pa);
    assert.ok(ids.includes(a.id) && ids.includes(b.id), 'visible users listed');
    assert.ok(!ids.includes(g.id), 'guests are never listed');
    assert.ok(!ids.includes(h.id), 'users who chose to hide are not listed');
    assert.equal(pa.last('LIST').users.find((u) => u.id === a.id).name, 'Alice');
    // an impostor with the right ID but the wrong token cannot overwrite Alice's entry
    const imp = track(await presence()); imp.ws.send(JSON.stringify({ type: 'HELLO', id: a.id, token: 'stolen', name: 'EVIL', visible: true, mode: 'user' }));
    await until(() => imp.last('HELLO-FAIL'), 3000, 'impostor refused');
    pa.ws.send(JSON.stringify({ type: 'LIST' })); await sleep(300);
    assert.equal(pa.last('LIST').users.find((u) => u.id === a.id).name, 'Alice');
    // switching visibility off removes you for everybody; closing the peer socket removes you too
    pa.ws.send(JSON.stringify({ type: 'SET', visible: false })); await until(() => !listed(pb).includes(a.id), 3000, 'Alice hidden');
    pa.ws.send(JSON.stringify({ type: 'SET', visible: true })); await until(() => listed(pb).includes(a.id), 3000, 'Alice visible again');
    a.ws.close(); await until(() => !listed(pb).includes(a.id), 4000, 'Alice vanishes when her peer socket closes');
  });

  await step('Random rooms: at most 10 per room, the 11th person gets a new room, membership is announced to everyone', async () => {
    const crowd = [];
    for (let i = 0; i < 12; i++) {
      const peer = track(await rawPeer('rm' + i)); const p = track(await presence());
      hello(p, peer, { mode: 'guest', name: 'Guest ' + i }); await until(() => p.last('WELCOME'), 3000, 'welcome ' + i);
      p.ws.send(JSON.stringify({ type: 'JOIN-ROOM' })); await until(() => p.last('ROOM'), 3000, 'room for ' + i);
      crowd.push({ peer, p });
    }
    await sleep(500);
    const roomOf = (c) => c.p.last('ROOM');
    const first = roomOf(crowd[0]).room;
    for (let i = 0; i < 10; i++) assert.equal(roomOf(crowd[i]).room, first, `person ${i} is in the first room`);
    assert.equal(roomOf(crowd[0]).members.length, 10, 'first room is full at 10');
    assert.equal(roomOf(crowd[0]).max, 10);
    assert.notEqual(roomOf(crowd[10]).room, first, '11th person is NOT put into the full room');
    assert.equal(roomOf(crowd[10]).room, roomOf(crowd[11]).room, 'the 11th and 12th meet in a second room');
    assert.equal(roomOf(crowd[11]).members.length, 2);
    // someone leaves the full room → the next person can join it again, and the others are told
    crowd[3].p.ws.send(JSON.stringify({ type: 'LEAVE-ROOM' }));
    await until(() => roomOf(crowd[0]).members.length === 9, 3000, 'members updated to 9');
    const late = track(await rawPeer('rm-late')); const lp = track(await presence()); hello(lp, late, { mode: 'guest', name: 'Late' });
    await until(() => lp.last('WELCOME'), 3000, 'late welcome'); lp.ws.send(JSON.stringify({ type: 'JOIN-ROOM' }));
    await until(() => lp.last('ROOM'), 3000, 'late room'); assert.equal(lp.last('ROOM').room, first, 'freed seat is reused');
    // a member's browser disappears without saying goodbye → removed from the room
    crowd[5].peer.ws.close(); await until(() => roomOf(crowd[0]).members.length === 9 && !roomOf(crowd[0]).members.some((m) => m.id === crowd[5].peer.id), 4000, 'closed peer removed from room');
  });

  await step('config.json: the Worker names its own address so the website configures itself', async () => {
    const c = await (await fetch(base + '/config.json')).json();
    assert.deepEqual(c, { helper: { host: '127.0.0.1', port: PORT, path: '/', secure: false }, self: true });
  });

  await step('Healthz advertises the ChatZonic features (used by the app to detect a compatible helper)', async () => {
    const h = await (await fetch(base + '/healthz')).json(); assert.deepEqual(h, { ok: true, app: 'chatzonic', presence: true, rooms: { max: 10 } });
  });

  await step('Bad requests: INVALID-KEY and invalid ID are rejected cleanly', async () => {
    const first = (qs) => new Promise((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/peerjs?${qs}`); ws.onmessage = (e) => { res(JSON.parse(e.data)); ws.close(); }; ws.onerror = () => rej(new Error('socket error')); setTimeout(() => rej(new Error('no reply')), 5000); });
    assert.equal((await first('key=&id=x&token=t')).type, 'INVALID-KEY');
    assert.equal((await first('key=peerjs&id=bad%20%20id!&token=t')).type, 'ERROR');
    assert.equal((await first('key=peerjs&id=okid&token=')).type, 'ERROR');
  });

  await step('The Worker carries no chat content: relayed frames contain only signalling types', async () => {
    const src = (await import('node:fs')).readFileSync(path.join(root, 'cloudflare/src/index.js'), 'utf8');
    assert.match(src, /RELAYED = new Set\(\['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE'\]\)/);
  });
} catch (e) {
  console.log('SETUP FAILED:', e.message); console.log(wlog.slice(-2500)); process.exitCode = 1;
} finally {
  toClose.forEach((p) => { try { p.destroy(); } catch {} });
  (typeof open !== 'undefined' ? open : []).forEach((x) => { try { (x.ws || x).close(); } catch {} });
  stop();
  const pass = results.filter((r) => r[0] === 'PASS').length;
  console.log(`\nworker tests: ${pass}/${results.length} passed`);
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}

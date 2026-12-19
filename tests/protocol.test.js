// Protocol-level guarantees from the brief: frame sizes, back-pressure, raw serialization, helper failover.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const created = [];                              // every Peer the app constructs, with the options it was given
globalThis.__behave = () => 'open';              // per-test: what a helper does when the app connects to it
vi.mock('peerjs', () => {
  class Emitter { constructor() { this.h = {}; } on(e, f) { (this.h[e] ||= []).push(f); return this; } emit(e, ...a) { (this.h[e] || []).forEach((f) => f(...a)); } }
  class Peer extends Emitter {
    constructor(id, opts) {
      super(); this.id = id; this.opts = opts; this.open = false; this.disconnected = false; this.destroyed = false;
      created.push(opts);
      setTimeout(() => {
        const b = globalThis.__behave(opts);
        if (b === 'open') { this.open = true; this.emit('open', id); } else this.emit('error', { type: 'network', message: 'Lost connection to server.' });
      }, 0);
    }
    connect() { return new Emitter(); }
    destroy() { this.destroyed = true; }
    reconnect() {}
  }
  return { default: Peer };
});
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };

const { Network, CHUNK, MAX_FRAME } = await import('../src/core/network.js');
const { helperList, PUBLIC_HELPER, setDiscovered } = await import('../src/core/net-config.js');
const { deriveIdentity, sharedKey, openBytes, openJSON } = await import('../src/core/crypto.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(20); } return false; };

function mkNet(settings, status = []) {
  return new Network({
    username: 'alice', keys: { publicKey: new Uint8Array(32), secretKey: new Uint8Array(32) },
    getSettings: () => settings, getContact: () => null, listDialable: () => [],
    on: { status: (s) => status.push(s), helper: (label, idx) => { status.helper = [label, idx]; }, checkKey: () => 'new', keyChanged() {}, ready() {}, offline() {}, message() {} },
  });
}

describe('frame sizes and back-pressure (pitfall 1)', () => {
  it('every file frame stays under 64 KB, is sealed, and the last frame announces the chunk count', async () => {
    const net = mkNet({});
    const frames = [];
    const key = sharedKey(new Uint8Array(32).fill(9), new Uint8Array(32).fill(7));
    net.entries.set('bob', { ready: true, dead: false, shared: key, conn: { open: true, dataChannel: { bufferedAmount: 0 }, send: (f) => frames.push(f) } });
    const data = new Uint8Array(1_000_000).map((_, i) => i % 251);
    await net.sendFile('bob', 'file-1', new Blob([data]));
    const total = Math.ceil(1_000_000 / CHUNK);
    expect(frames.length).toBe(total + 1);
    expect(Math.max(...frames.map((f) => (typeof f === 'string' ? f.length : f.byteLength)))).toBeLessThan(64 * 1024);
    // binary frames are real ciphertext: marker, id length, id, then nonce+box that opens with the shared key
    const f0 = frames[0]; expect(f0 instanceof Uint8Array && f0[0] === 1).toBe(true);
    const idLen = f0[1]; const plain = openBytes(key, f0.subarray(2 + idLen)); expect(plain.length).toBe(4 + CHUNK);
    // bytes round-trip exactly
    const joined = new Uint8Array(1_000_000); let off = 0;
    frames.slice(0, total).forEach((f) => { const p = openBytes(key, f.subarray(2 + f[1])); joined.set(p.subarray(4), off); off += p.length - 4; });
    expect(joined).toEqual(data);
    const end = JSON.parse(frames[total]); expect(openJSON(key, end.e)).toEqual({ t: 'file-end', id: 'file-1', chunks: total });
  });

  it('waits while the data channel buffer is full (back-pressure) and never sends oversize text frames', async () => {
    const net = mkNet({});
    const sent = []; const dc = { bufferedAmount: 3 * 1024 * 1024 };
    const key = sharedKey(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
    net.entries.set('bob', { ready: true, dead: false, shared: key, conn: { open: true, dataChannel: dc, send: (f) => sent.push([Date.now(), f]) } });
    const t0 = Date.now(); setTimeout(() => { dc.bufferedAmount = 0; }, 120);
    await net.sendFile('bob', 'f', new Blob([new Uint8Array(10_000)]));
    expect(sent[0][0] - t0).toBeGreaterThanOrEqual(100);
    expect(net.send('bob', { t: 'msg', id: 'x', text: 'y'.repeat(MAX_FRAME) })).toBe(false);   // would exceed one frame → refused, not silently dropped
    expect(net.send('bob', { t: 'msg', id: 'x', text: 'ok' })).toBe(true);
  });
});

describe('matchmaker failover (custom helper first, then the public PeerJS cloud)', () => {
  beforeEach(() => { created.length = 0; });

  it('orders helpers: yours first, public cloud second; fallback can be switched off', () => {
    expect(helperList({ server: { host: 'mine.example', port: 443, secure: true } }).map((h) => h.host)).toEqual(['mine.example', PUBLIC_HELPER.host]);
    expect(helperList({ server: { host: 'mine.example', fallback: false } }).map((h) => h.host)).toEqual(['mine.example']);
    expect(helperList({ server: { host: '' } }).map((h) => h.host)).toEqual([PUBLIC_HELPER.host]);
  });

  it('zero-config order: typed helper (if any) → automatically discovered helper → public cloud', () => {
    const found = { host: 'site.example.workers.dev', port: 443, path: '/', secure: true, key: 'peerjs', label: 'site.example.workers.dev' };
    setDiscovered(found);
    expect(helperList({ server: { host: '' } }).map((h) => h.host)).toEqual(['site.example.workers.dev', PUBLIC_HELPER.host]);
    expect(helperList({ server: { host: 'mine.example' } }).map((h) => h.host)).toEqual(['mine.example', 'site.example.workers.dev', PUBLIC_HELPER.host]);
    expect(helperList({ server: { host: '', fallback: false } }).map((h) => h.host)).toEqual(['site.example.workers.dev']);
    setDiscovered(null);
  });

  it('fails over to the public cloud when your helper is unreachable, then returns when it is back', async () => {
    globalThis.__behave = (o) => (o.host === 'mine.example' ? 'down' : 'open');
    const status = [];
    const net = mkNet({ server: { host: 'mine.example', port: 443, secure: true, fallback: true } }, status);
    net.start();
    expect(await until(() => status.includes('online'), 10000)).toBe(true);
    expect(created.map((o) => o.host)).toEqual(['mine.example', 'mine.example', '0.peerjs.com']);
    expect(status.helper).toEqual(['public PeerJS cloud', 1]);

    globalThis.__behave = () => 'open';                         // your helper comes back
    globalThis.fetch = vi.fn(async () => ({ ok: true }));
    await net._probePreferred();
    expect(await until(() => created.length === 4 && status.helper?.[1] === 0)).toBe(true);
    expect(created[3].host).toBe('mine.example');
    expect(status.helper[0]).toBe('mine.example');
    net.destroy();
  }, 20000);

  it('does NOT switch when fallback is off', async () => {
    globalThis.__behave = (o) => (o.host === 'mine.example' ? 'down' : 'open');
    const net = mkNet({ server: { host: 'mine.example', fallback: false } });
    net.start();
    await sleep(4000);
    expect(new Set(created.map((o) => o.host))).toEqual(new Set(['mine.example']));
    net.destroy();
  }, 10000);

  it('passes host, port, secure and path to PeerJS exactly as configured', async () => {
    globalThis.__behave = () => 'open';
    const net = mkNet({ server: { host: 'mm.example.workers.dev', port: 8443, secure: false, path: '/x/' } });
    net.start(); await until(() => created.length > 0);
    expect(created[0]).toMatchObject({ host: 'mm.example.workers.dev', port: 8443, secure: false, path: '/x/' });
    net.destroy();
  });
});

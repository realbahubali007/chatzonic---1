import { describe, it, expect, beforeAll, afterAll } from 'vitest';
let wrtc, PeerServer;
try { wrtc = (await import('@roamhq/wrtc')).default; PeerServer = (await import('peer')).PeerServer; } catch { /* reported below */ }
// never skip silently: a missing toolchain is a FAILURE with instructions
if (!wrtc || !PeerServer) throw new Error('Real-WebRTC test tools are missing. Run:  npm run test:setup');
const suite = describe;

if (wrtc) Object.assign(globalThis, { RTCPeerConnection: wrtc.RTCPeerConnection, RTCSessionDescription: wrtc.RTCSessionDescription, RTCIceCandidate: wrtc.RTCIceCandidate });
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {};
globalThis.document = { addEventListener(){}, removeEventListener(){}, visibilityState: 'visible' };

const { Network } = await import('../src/core/network.js');
const { deriveIdentity } = await import('../src/core/crypto.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; };

let server; const PORT = 9411;
beforeAll(() => { if (PeerServer) server = PeerServer({ port: PORT, path: '/', host: '127.0.0.1' }); });
afterAll(() => { try { server.close?.(); } catch {} });

function mk(name, keys, contacts) {
  const log = { ready: [], msgs: [], off: [], status: [] };
  const net = new Network({ username: name, keys, getSettings: () => ({ server: { host: '127.0.0.1', port: PORT, path: '/', secure: false } }), getContact: () => null, listDialable: () => contacts,
    on: { status: (s, e) => log.status.push(s + (e ? ':' + e : '')), checkKey: () => 'new', keyChanged() {}, ready: (u) => log.ready.push(u), offline: (u) => log.off.push(u), message: (u, m) => log.msgs.push([u, m]) } });
  return { net, log };
}

suite('REAL webrtc + real signalling server', () => {
  it('connects, exchanges encrypted messages and a file, then recovers after peer restarts', async () => {
    const ka = await deriveIdentity('alice', 'pw-123456'); const kb = await deriveIdentity('bobby', 'pw-654321');
    const A = mk('alice', ka, ['bobby']); const B = mk('bobby', kb, ['alice']);
    A.net.start(); B.net.start();
    expect(await until(() => A.net.isReady('bobby') && B.net.isReady('alice'), 15000), 'connected: ' + JSON.stringify([A.log.status, B.log.status])).toBe(true);
    expect(A.log.ready.length).toBe(1);

    for (let i = 0; i < 50; i++) A.net.send('bobby', { t: 'msg', id: 'm' + i, text: 'hello ' + i });
    expect(await until(() => B.log.msgs.filter(([, m]) => m.t === 'msg').length === 50)).toBe(true);
    const ids = B.log.msgs.map(([, m]) => m.id); expect(ids).toEqual(Array.from({ length: 50 }, (_, i) => 'm' + i));

    const data = new Uint8Array(3_000_000).map((_, i) => (i * 7) % 251);
    const t0 = Date.now();
    await A.net.sendFile('bobby', 'f1', new Blob([data]));
    expect(await until(() => B.log.msgs.some(([, m]) => m.t === 'file-end'), 20000)).toBe(true);
    const chunks = B.log.msgs.filter(([, m]) => m.t === 'chunk').map(([, m]) => m);
    const joined = new Uint8Array(await new Blob(chunks.sort((a, b) => a.i - b.i).map((c) => c.data)).arrayBuffer());
    expect(joined.length).toBe(3_000_000); expect(joined[2999999]).toBe((2999999 * 7) % 251);
    console.log('3MB transfer ms:', Date.now() - t0);

    // B restarts (e.g. page reload)
    B.net.destroy();
    expect(await until(() => !A.net.isReady('bobby'), 10000)).toBe(true);
    const B2 = mk('bobby', kb, ['alice']); B2.net.start();
    expect(await until(() => A.net.isReady('bobby') && B2.net.isReady('alice'), 30000), 'reconnect: ' + JSON.stringify([A.log.status, B2.log.status])).toBe(true);
    A.net.destroy(); B2.net.destroy();
  }, 90000);
});

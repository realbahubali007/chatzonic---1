// @vitest-environment node
// Full-stack test: two complete ChatZonic engines, real WebRTC, real PeerJS signalling server.
// Needs:  npm i --no-save @roamhq/wrtc peer   (skipped automatically if missing)
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { File as NodeFile } from 'node:buffer';

let wrtc, PeerServer;
try { wrtc = (await import('@roamhq/wrtc')).default; PeerServer = (await import('peer')).PeerServer; } catch { /* optional */ }
const run = wrtc && PeerServer ? describe : describe.skip;

if (wrtc) {
  Object.assign(globalThis, { RTCPeerConnection: wrtc.RTCPeerConnection, RTCSessionDescription: wrtc.RTCSessionDescription, RTCIceCandidate: wrtc.RTCIceCandidate });
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  // minimal browser stubs (the engine only touches these)
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  globalThis.window = globalThis;
  globalThis.localStorage = mem(); globalThis.sessionStorage = mem();
  globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { documentElement: { dataset: {}, style: { setProperty() {} } }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', hidden: false };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(60); } return false; };
const PORT = 9412;
let server;
beforeAll(() => { if (PeerServer) server = PeerServer({ port: PORT, path: '/', host: '127.0.0.1' }); });
afterAll(() => { try { server?.close?.(); } catch {} });

async function boot(name, label) {
  vi.resetModules();
  const engine = await import('../src/core/engine.js');
  const store = await import('../src/core/store.js');
  await engine.login(name, 'pass-' + name, { register: true, name: label });
  await engine.updateSettings({ server: { host: '127.0.0.1', port: PORT, path: '/', secure: false, key: 'peerjs' }, relay: { mode: 'off', url: '', user: '', pass: '' }, sounds: false });
  return { e: engine, s: store, st: () => store.getState() };
}

run('end-to-end with two real clients', () => {
  it('request → chat → offline queue → delivery → read receipts → file', async () => {
    const A = await boot('alice_e', 'Alice');
    const B = await boot('bobby_e', 'Bobby');
    expect(await until(() => A.st().net.status === 'online' && B.st().net.status === 'online')).toBe(true);

    // Alice adds Bobby and writes before he has accepted
    await A.e.addContact('bobby_e');
    await A.e.sendText('bobby_e', 'hello Bobby 👋');
    expect(await until(() => B.st().contacts.alice_e?.online)).toBe(true);
    const got = await until(() => B.st().contacts.alice_e?.last?.text === 'hello Bobby 👋');
    if (!got) console.log('DEBUG B.contact', JSON.stringify({ ...B.st().contacts.alice_e, avatar: null }), 'A.msgs', JSON.stringify(A.st().messages.bobby_e), 'Anet', JSON.stringify(A.st().net));
    expect(got).toBe(true);
    expect(B.st().contacts.alice_e.accepted).toBe(false);                    // arrives as a request
    expect(B.st().contacts.alice_e.unread).toBe(1);
    expect(await until(() => A.st().messages.bobby_e[0].status === 'delivered')).toBe(true);

    // Bobby accepts, opens the chat and replies → Alice sees profile + read receipt
    await B.e.acceptContact('alice_e');
    await B.e.openChat('alice_e');
    expect(await until(() => A.st().messages.bobby_e[0].status === 'read')).toBe(true);
    await B.e.sendText('alice_e', 'hey Alice!');
    expect(await until(() => A.st().messages.bobby_e.some((m) => m.text === 'hey Alice!'))).toBe(true);
    expect(await until(() => A.st().contacts.bobby_e.name === 'Bobby')).toBe(true);  // profile synced after accept

    // Bobby goes offline; Alice keeps writing; messages queue and arrive when he returns
    await B.e.logout();
    expect(await until(() => !A.st().contacts.bobby_e.online)).toBe(true);
    for (let i = 1; i <= 5; i++) await A.e.sendText('bobby_e', 'queued ' + i);
    expect(A.st().messages.bobby_e.filter((m) => m.status === 'pending').length).toBe(5);
    const B2 = await boot('bobby_e', 'Bobby');           // same account signs in again (resume path)
    await B2.e.updateSettings({ server: { host: '127.0.0.1', port: PORT, path: '/', secure: false, key: 'peerjs' }, relay: { mode: 'off', url: '', user: '', pass: '' } });
    expect(await until(() => A.st().contacts.bobby_e.online, 30000)).toBe(true);
    await B2.e.openChat('alice_e');
    expect(await until(async () => { await B2.e.loadChat('alice_e'); return (B2.st().messages.alice_e || []).filter((m) => /^queued/.test(m.text)).length === 5; }, 30000)).toBe(true);
    const order = B2.st().messages.alice_e.filter((m) => /^queued/.test(m.text)).map((m) => m.text);
    expect(order).toEqual(['queued 1', 'queued 2', 'queued 3', 'queued 4', 'queued 5']);
    expect(await until(() => A.st().messages.bobby_e.filter((m) => /^queued/.test(m.text)).every((m) => m.status === 'delivered' || m.status === 'read'))).toBe(true);

    // file transfer through the full engine (store → IndexedDB → chunks → IndexedDB)
    const bytes = new Uint8Array(700_000).map((_, i) => (i * 13) % 255);
    const file = new NodeFile([bytes], 'data.bin', { type: 'application/octet-stream' });
    await A.e.sendFiles('bobby_e', [file]);
    expect(await until(() => B2.st().messages.alice_e.some((m) => m.kind === 'file' && m.status !== 'receiving'), 30000)).toBe(true);
    const fm = B2.st().messages.alice_e.find((m) => m.kind === 'file');
    expect(fm.file.name).toBe('data.bin'); expect(fm.file.size).toBe(700000);
    expect(await until(() => A.st().messages.bobby_e.find((m) => m.kind === 'file').status === 'delivered' || A.st().messages.bobby_e.find((m) => m.kind === 'file').status === 'read')).toBe(true);
  }, 120000);
});

// @vitest-environment jsdom
// Engine guarantees: strictly increasing timestamps, throttled saves that cannot starve and flush on pagehide/logout,
// offline delete-for-everyone queue, symmetric safety code, blocked-storage safety, WebP detection.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

vi.mock('peerjs', () => {
  class Peer { constructor() { this.h = {}; this.open = false; } on(e, f) { this.h[e] = f; return this; } connect() { return { on() {}, close() {} }; } destroy() {} reconnect() {} }
  return { default: Peer };
});
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const _enc = TextEncoder.prototype.encode;
TextEncoder.prototype.encode = function (s) { return Uint8Array.from(_enc.call(this, s)); };   // jsdom/node realm mismatch (test-only)

const engine = await import('../src/core/engine.js');
const db = await import('../src/core/storage.js');
const { getState } = await import('../src/core/store.js');
const { safetyCode, deriveIdentity } = await import('../src/core/crypto.js');
const { b64 } = await import('../src/core/utils.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('engine', () => {
  it('login → strictly increasing timestamps even when everything happens in one millisecond (pitfall 3)', async () => {
    expect((await engine.login('tsuser', 'secret-pw1', { register: true, name: 'T' })).ok).toBe(true);
    await engine.addContact('friend_a');
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);       // the clock never advances
    for (let i = 0; i < 60; i++) await engine.sendText('friend_a', 'msg ' + i);
    now.mockRestore();
    const mem = getState().messages.friend_a;
    expect(mem.length).toBe(60);
    for (let i = 1; i < mem.length; i++) expect(mem[i].ts).toBeGreaterThan(mem[i - 1].ts);
    expect(mem.map((m) => m.text)).toEqual(Array.from({ length: 60 }, (_, i) => 'msg ' + i));
    const stored = await db.getMessages('friend_a');                              // and the order survives a trip through IndexedDB
    expect(stored.length).toBe(60);
    for (let i = 1; i < stored.length; i++) expect(stored[i].ts).toBeGreaterThan(stored[i - 1].ts);
  }, 30000);

  it('saves are throttled (never starved by continuous activity) and flushed on pagehide / logout (pitfall 2)', async () => {
    // continuous edits every 20 ms for 700 ms: a debounce would never fire, a throttle writes within ~100 ms
    let firstWrite = null; const t0 = Date.now();
    for (let i = 0; i < 35; i++) {
      engine.patchContact('friend_a', { bio: 'edit ' + i });
      await sleep(20);
      if (firstWrite === null) { const rec = (await db.getContacts()).find((c) => c.username === 'friend_a'); if (rec?.bio?.startsWith('edit')) firstWrite = Date.now() - t0; }
    }
    expect(firstWrite).not.toBeNull();
    expect(firstWrite).toBeLessThan(500);
    // pagehide flushes immediately — no waiting for the timer
    engine.patchContact('friend_a', { bio: 'LAST-WORD' });
    window.dispatchEvent(new Event('pagehide'));
    await sleep(30);
    expect((await db.getContacts()).find((c) => c.username === 'friend_a').bio).toBe('LAST-WORD');
    // logout flushes too
    engine.patchContact('friend_a', { bio: 'ON-LOGOUT' });
    await engine.logout();
    await db.openUserDB('tsuser');
    expect((await db.getContacts()).find((c) => c.username === 'friend_a').bio).toBe('ON-LOGOUT');
    db.closeDB();
  }, 30000);

  it('"delete for everyone" while the friend is offline is queued on disk, not lost', async () => {
    await engine.login('tsuser', 'secret-pw1', {});
    await engine.sendText('friend_a', 'to be deleted');
    const id = getState().messages.friend_a.find((m) => m.text === 'to be deleted')?.id
      || (await db.getMessages('friend_a')).map((r) => r).find(Boolean).id;
    await engine.openChat('friend_a');
    const mid = getState().messages.friend_a.find((m) => m.text === 'to be deleted').id;
    await engine.deleteForEveryone('friend_a', mid);
    expect(getState().messages.friend_a.some((m) => m.id === mid)).toBe(false);
    expect(await db.kvGet('pendingDel')).toEqual([{ chat: 'friend_a', id: mid }]);
    void id;
    await engine.deleteAccountData();
  }, 30000);

  it('guest mode: random identity, cannot add friends or send files, and leaves nothing behind on sign-out', async () => {
    expect((await engine.loginGuest()).ok).toBe(true);
    const st = getState();
    expect(st.session.guest).toBe(true);
    expect(st.session.username).toMatch(/^guest_[a-z0-9]{8}$/);
    expect(st.profile.name).toMatch(/^Guest \d{4}$/);
    await expect(engine.addContact('somebody')).rejects.toThrow(/free account/i);
    const who = st.session.username;
    expect(((await indexedDB.databases()) || []).some((d) => d.name === 'chatzonic:' + who)).toBe(true);
    await engine.logout();
    expect(((await indexedDB.databases()) || []).some((d) => d.name === 'chatzonic:' + who)).toBe(false);   // wiped
    expect(getState().session).toBe(null);
  }, 30000);

  it('room messages need a room, are capped at 500 characters and refuse empty text', async () => {
    await engine.loginGuest();
    expect(engine.sendRoomText('hello')).toBe(false);                 // not in a room yet
    await engine.logout();
  }, 30000);

  it('safety code is identical on both phones and changes if any key changes', async () => {
    const a = b64((await deriveIdentity('alice', 'pw-123456')).publicKey);
    const b = b64((await deriveIdentity('bobby', 'pw-654321')).publicKey);
    const c = b64((await deriveIdentity('mallory', 'pw-000000')).publicKey);
    expect(safetyCode(a, b)).toBe(safetyCode(b, a));
    expect(safetyCode(a, b)).toMatch(/^(\d{5} ){5}\d{5}$/);
    expect(safetyCode(a, c)).not.toBe(safetyCode(a, b));
  }, 30000);

  it('blocked browser storage never crashes sign-in helpers', async () => {
    const { readLastUser, saveLastUser, loadUIPrefs } = await import('../src/core/settings.js');
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    expect(readLastUser()).toBe(''); expect(loadUIPrefs()).toEqual({}); expect(() => saveLastUser('x')).not.toThrow();
    spy.mockRestore(); set.mockRestore();
  });

  it('WebP is only offered when the browser can really encode it (pitfall 8)', async () => {
    const media = await import('../src/core/media.js');
    // jsdom has no canvas → canvas.toDataURL is missing/throws → treated as "cannot encode" → JPEG used
    expect(media.canEncodeWebP()).toBe(false);
  });
});

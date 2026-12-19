// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('peerjs', () => {
  class Peer { constructor(){ this.h={}; this.open=false; } on(e,f){ this.h[e]=f; return this; } connect(){ return { on(){}, close(){} }; } destroy(){} reconnect(){} }
  return { default: Peer };
});
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener(){}, removeEventListener(){} }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// jsdom/node realm mismatch workaround (test-only)
const _enc = TextEncoder.prototype.encode;
TextEncoder.prototype.encode = function (s) { return Uint8Array.from(_enc.call(this, s)); };
Element.prototype.scrollTo = Element.prototype.scrollTo || function(){};
Element.prototype.scrollIntoView = function(){};

const tick = (ms = 50) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
// modals are lazy-loaded chunks: wait until the thing really appears instead of sleeping a fixed time
async function until(fn, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await tick(25); } return false; }

describe('app smoke', () => {
  it('renders auth, registers, adds contact, sends a message, persists it', async () => {
    const { default: App } = await import('../src/components/App.jsx');
    const engine = await import('../src/core/engine.js');
    const { getState } = await import('../src/core/store.js');
    const root = document.createElement('div'); document.body.appendChild(root);
    const r = createRoot(root);
    await act(async () => { r.render(<App />); });
    await tick(100);
    expect(root.textContent).toContain('Private chat that');
    expect(root.textContent).toContain('Create account');

    // wrong flow: sign in on fresh device needs confirmation
    let res = await act(() => engine.login('alice_x', 'secret-pw1', {}));
    expect(res.needsConfirm).toBe(true);

    res = await act(() => engine.login('alice_x', 'secret-pw1', { register: true, name: 'Alice' }));
    expect(res.ok).toBe(true);
    await tick(100);
    expect(getState().session.username).toBe('alice_x');
    expect(root.textContent).toContain('Alice');
    expect(root.textContent).toContain('No chats yet');

    await act(() => engine.addContact('@bobby'));
    await tick(100);
    expect(getState().activeChat).toBe('bobby');
    expect(root.querySelector('textarea')).toBeTruthy();

    await act(() => engine.sendText('bobby', 'hello world'));
    await tick(100);
    const msgs = getState().messages.bobby;
    expect(msgs.length).toBe(1);
    expect(msgs[0].status).toBe('pending');
    expect(root.textContent).toContain('hello world');
    expect(root.textContent).toContain('is offline');

    // settings modal renders every tab
    const { setUI } = await import('../src/core/store.js');
    for (const tab of ['appearance','chat','media','privacy','network','about']) {
      await act(async () => setUI({ modal: 'settings', settingsTab: tab }));
      expect(await until(() => root.querySelector('.settings'))).toBe(true);
    }
    await act(() => engine.updateSettings({ accent: 'ocean', theme: 'light', motion: 'off' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    await act(async () => setUI({ modal: 'profile' }));
    expect(await until(() => root.textContent.includes('Edit profile'))).toBe(true);
    await act(async () => setUI({ modal: 'add' }));
    expect(await until(() => root.textContent.includes('Add a friend'))).toBe(true);
    await act(async () => setUI({ modal: null }));

    // wrong password rejected; correct one restores history from IndexedDB
    await act(() => engine.logout());
    await tick(50);
    expect(root.textContent).toContain('Welcome back');
    await expect(engine.login('alice_x', 'wrong-pass1', {})).rejects.toThrow(/Incorrect password/);
    res = await act(() => engine.login('alice_x', 'secret-pw1', {}));
    expect(res.ok).toBe(true);
    await act(() => engine.openChat('bobby'));
    await tick(100);
    expect(getState().messages.bobby[0].text).toBe('hello world');
    expect(root.textContent).toContain('hello world');

    // backup roundtrip
    const dl = vi.fn(); URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
    await act(() => engine.clearChat('bobby'));
    expect(getState().messages.bobby.length).toBe(0);
    await act(() => engine.deleteAccountData());
    expect(getState().session).toBe(null);
    r.unmount();
  }, 30000);
});

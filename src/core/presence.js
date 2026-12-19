// Client for the helper's /presence socket: the verified "who is online" list and the random chat rooms.
// Only names and IDs travel here; chat messages never do. Works only with a ChatZonic helper (not the public PeerJS cloud).
import { PREFIX, wsUrl } from './net-config.js';
import { probeHelper } from './helper-discovery.js';

const toUser = (id) => (id.startsWith(PREFIX) ? id.slice(PREFIX.length) : id);

export class Presence {
  constructor({ username, token, getInfo, on }) {
    Object.assign(this, { username, token, getInfo, on });
    this.helper = null; this.ws = null; this.timers = { beat: null, retry: null, hello: null };
    this.tries = 0; this.helloTries = 0; this.stopped = false; this.room = false;
  }

  async start(helper) {
    this.stop(false);
    this.stopped = false; this.helper = helper;
    this.on.status('connecting');
    const info = await probeHelper(helper);                 // the public PeerJS cloud has no presence → "unsupported"
    if (this.stopped || this.helper !== helper) return;
    if (!info?.presence) return this.on.status('unsupported');
    this._open();
  }

  _open() {
    if (this.stopped) return;
    let ws;
    try { ws = new WebSocket(wsUrl(this.helper, 'presence') + `?key=${encodeURIComponent(this.helper.key || 'peerjs')}`); }
    catch { return this._retry(); }
    this.ws = ws;
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this._handle(m); };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; clearInterval(this.timers.beat); if (!this.stopped) { this.on.status('connecting'); this._retry(); } } };
    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  }

  _retry() { clearTimeout(this.timers.retry); this.tries++; this.timers.retry = setTimeout(() => this._open(), Math.min(1000 * 2 ** Math.min(this.tries, 4), 15000)); }
  _send(o) { if (this.ws?.readyState === 1) { try { this.ws.send(JSON.stringify(o)); return true; } catch { /* closing */ } } return false; }

  _hello() {
    const { name, visible, mode } = this.getInfo();
    this._send({ type: 'HELLO', id: PREFIX + this.username, token: this.token, name, visible, mode });
  }

  _handle(m) {
    switch (m.type) {
      case 'OPEN':
        this.tries = 0; this.helloTries = 0;
        clearInterval(this.timers.beat);
        this.timers.beat = setInterval(() => this._send({ type: 'HEARTBEAT' }), 10000);   // answered automatically by the helper
        this._hello();
        break;
      case 'HELLO-FAIL':                                   // our PeerJS socket may not be registered yet: try again shortly
        if (++this.helloTries <= 12) { clearTimeout(this.timers.hello); this.timers.hello = setTimeout(() => this._hello(), 1200); }
        else this.on.status('unsupported');
        break;
      case 'WELCOME':
        this.on.status('ready');
        if (this.room) this.joinRoom();                    // after a reconnect, take the seat again
        break;
      case 'LIST':
        this.on.list((m.users || []).map((u) => ({ username: toUser(String(u.id)), name: String(u.name || '') })).filter((u) => u.username !== this.username));
        break;
      case 'ROOM':
        this.on.room(m.room ? { room: m.room, max: m.max || 10, members: (m.members || []).map((x) => ({ username: toUser(String(x.id)), name: String(x.name || ''), mode: x.mode })) } : { room: null, max: 10, members: [] });
        break;
      default: break;
    }
  }

  setInfo() { const { name, visible } = this.getInfo(); this._send({ type: 'SET', name, visible }); }
  joinRoom() { this.room = true; this._send({ type: 'JOIN-ROOM' }); }
  leaveRoom() { this.room = false; this._send({ type: 'LEAVE-ROOM' }); }

  stop(final = true) {
    if (final) this.stopped = true;
    clearInterval(this.timers.beat); clearTimeout(this.timers.retry); clearTimeout(this.timers.hello);
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onclose = null; ws.onerror = null; try { ws.close(); } catch { /* ignore */ } }
  }
}

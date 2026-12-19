// Evidence script: Node's wrtc can deliver a burst sent in the very instant of the channel "open" event out of order
// (≈1 in 6 here, reproduced on the stock PeerJS server with none of ChatZonic's code). Real browsers do not, and the app
// always completes an encrypted handshake before the first message. Run:  node tests/diagnostics/wrtc-open-burst.mjs   (SETTLE=300 shows 100% in order)
import wrtc from '@roamhq/wrtc';
Object.assign(globalThis, { RTCPeerConnection: wrtc.RTCPeerConnection, RTCSessionDescription: wrtc.RTCSessionDescription, RTCIceCandidate: wrtc.RTCIceCandidate });
globalThis.window = globalThis;
const peerjs = (await import('peerjs')).default; const Peer = peerjs.Peer || peerjs;
const { PeerServer } = await import('peer');
const srv = PeerServer({ port: 9611, path: '/', host: '127.0.0.1' });
const o = () => ({ host: '127.0.0.1', port: 9611, secure: false, path: '/', debug: 0, config: { iceServers: [] } });
let bad = 0; const N = +process.env.N || 12;
for (let r = 0; r < N; r++) {
  const a = new Peer('oa' + r, o()); const b = new Peer('ob' + r, o());
  await Promise.all([new Promise((x) => a.on('open', x)), new Promise((x) => b.on('open', x))]);
  const got = []; b.on('connection', (c) => c.on('data', (d) => got.push(d)));
  const c = a.connect('ob' + r, { reliable: true, serialization: 'raw' });
  await new Promise((res) => c.on('open', res)); if (process.env.SETTLE) await new Promise((r) => setTimeout(r, +process.env.SETTLE));
  for (let i = 0; i < 50; i++) c.send('m' + i);
  await new Promise((res) => setTimeout(res, 1500));
  const ok = got.length === 50 && got.every((x, i) => x === 'm' + i);
  if (!ok) { bad++; console.log('run', r, 'NOT IN ORDER: n=', got.length, 'first=', got.slice(0, 2), 'last=', got.slice(-2)); }
  a.destroy(); b.destroy();
}
console.log(`stock PeerServer + wrtc, burst of 50 raw frames right after open: ${N - bad}/${N} runs in order`);
process.exit(0);

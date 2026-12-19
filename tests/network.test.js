import { describe, it, expect, vi, beforeAll } from 'vitest';

const hub = new Map();
vi.mock('peerjs', () => {
  class Emitter { constructor(){ this.h={}; } on(e,f){ (this.h[e] ||= []).push(f); return this; } emit(e,...a){ (this.h[e]||[]).forEach(f=>f(...a)); } }
  class Conn extends Emitter {
    constructor(peer, remote, metadata){ super(); this.peer=remote; this.metadata=metadata; this.open=false; this.other=null; this.dataChannel={bufferedAmount:0}; this.owner=peer; }
    send(d){ if(!this.open) throw new Error('not open'); if(typeof d!=='string' && !(d instanceof Uint8Array)) throw new Error('raw frames must be string or bytes'); setTimeout(()=>this.other.open&&this.other.emit('data',d),0); }
    close(){ if(!this.open) return; this.open=false; this.emit('close'); if(this.other?.open){ this.other.open=false; setTimeout(()=>this.other.emit('close'),0);} }
  }
  class Peer extends Emitter {
    constructor(id){ super(); this.id=id; this.open=false; this.destroyed=false; hub.set(id,this); setTimeout(()=>{this.open=true; this.emit('open',id);},0); }
    connect(rid,opts){ const c=new Conn(this,rid,opts.metadata); const target=hub.get(rid); if(!target){ setTimeout(()=>this.emit('error',{type:'peer-unavailable',message:'Could not connect to peer '+rid}),0); return c; }
      const r=new Conn(target,this.id,opts.metadata); c.other=r; r.other=c;
      setTimeout(()=>{ target.emit('connection',r); c.open=true; r.open=true; c.emit('open'); r.emit('open'); },5); return c; }
    destroy(){ this.destroyed=true; hub.delete(this.id); }
    reconnect(){}
  }
  return { default: Peer };
});

globalThis.window = { addEventListener(){}, removeEventListener(){} };
globalThis.document = { addEventListener(){}, removeEventListener(){}, visibilityState:'visible' };

const { Network } = await import('../src/core/network.js');
const { deriveIdentity, fingerprint } = await import('../src/core/crypto.js');
const { b64 } = await import('../src/core/utils.js');
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));

function mk(name, keys, contacts){
  const log={ready:[],msgs:[],off:[],status:[]};
  const net=new Network({ username:name, keys, getSettings:()=>({server:{}}), getContact:()=>null, listDialable:()=>contacts,
    on:{ status:(s)=>log.status.push(s), checkKey:()=>'new', keyChanged(){}, ready:(u)=>log.ready.push(u), offline:(u)=>log.off.push(u), message:(u,m)=>log.msgs.push([u,m]) } });
  return {net,log};
}

describe('crypto identity', () => {
  it('derives same identity from same credentials, different otherwise', async () => {
    const a = await deriveIdentity('alice','pw-123456'); const b = await deriveIdentity('alice','pw-123456'); const c = await deriveIdentity('alice','pw-wrong1');
    expect(b64(a.publicKey)).toBe(b64(b.publicKey));
    expect(b64(a.publicKey)).not.toBe(b64(c.publicKey));
    expect(fingerprint(b64(a.publicKey)).split(' ').length).toBe(6);
  }, 20000);
});

describe('network', () => {
  it('handshakes, encrypts messages, tolerates simultaneous dial, transfers a file', async () => {
    const ka = await deriveIdentity('alice','pw-123456'); const kb = await deriveIdentity('bob_','pw-654321');
    const A = mk('alice', ka, ['bob_']); const B = mk('bob_', kb, ['alice']);
    A.net.start(); B.net.start();
    await sleep(150);
    expect(A.log.ready).toContain('bob_'); expect(B.log.ready).toContain('alice');
    expect(A.net.isReady('bob_') && B.net.isReady('alice')).toBe(true);
    expect(A.log.ready.length).toBe(1); // no duplicate / flapping connections

    expect(A.net.send('bob_',{t:'msg',id:'abc1',text:'héllo 🔒'})).toBe(true);
    await sleep(30);
    expect(B.log.msgs.find(([u,m])=>m.t==='msg').slice(1)[0].text).toBe('héllo 🔒');

    // file
    const data = new Uint8Array(200_000).map((_,i)=>i%251);
    const blob = new Blob([data]);
    await A.net.sendFile('bob_','file1',blob);
    await sleep(100);
    const chunks = B.log.msgs.filter(([,m])=>m.t==='chunk').map(([,m])=>m);
    const end = B.log.msgs.find(([,m])=>m.t==='file-end')[1];
    expect(end.chunks).toBe(Math.ceil(200000/(48*1024)));
    expect(chunks.length).toBe(end.chunks);
    const joined = new Uint8Array(await new Blob(chunks.sort((a,b)=>a.i-b.i).map(c=>c.data)).arrayBuffer());
    expect(joined.length).toBe(200000); expect(joined[12345]).toBe(12345%251);

    // go offline
    B.net.destroy(); await sleep(30);
    expect(A.net.isReady('bob_')).toBe(false);
    expect(A.log.off).toContain('bob_');
    A.net.destroy();
  }, 20000);
});

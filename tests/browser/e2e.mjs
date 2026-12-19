// Real-browser end-to-end scenario. Two independent browser sessions (separate storage) talk to each other through a
// real signalling server using the production bundle. Run for a desktop viewport and again for a phone-sized touch viewport.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { check, sleep, openPage, PHONE, SHOTS, tmp } from './lib.mjs';

export async function runE2E(browser, mode, url, logs) {
  const phone = mode === 'phone';
  const vp = phone ? PHONE : { width: 1280, height: 800 };
  const tag = (phone ? 'ph' : 'dk');
  const U = { a: `alice_${tag}`, b: `bobby_${tag}` };
  const shot = async (page, name) => { await page.screenshot({ path: path.join(SHOTS, `${mode}-${name}.png`) }); };
  const T = (s) => `[${mode}] ${s}`;

  const { page: A } = await openPage(browser, mode + '-A', url, { viewport: vp, logs });
  const { page: B, ctx: ctxB } = await openPage(browser, mode + '-B', url, { viewport: vp, logs });
  await shot(A, '01-signin');

  // overflow guard: nothing may be wider than the screen
  const noOverflow = async (page, where) => {
    const r = await page.evaluate(() => {
      const w = window.innerWidth; const bad = [];
      for (const sel of ['.auth', '.app', '.sidebar', '.stage', '.chat', '.chat-main', '.composer', '.modal', '.backdrop']) {
        const el = document.querySelector(sel); if (!el) continue;
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const b = el.getBoundingClientRect(); if (b.width && (b.right > w + 1 || b.left < -1)) bad.push(`${sel}: ${Math.round(b.left)}..${Math.round(b.right)} of ${w}`);
      }
      return { sw: document.documentElement.scrollWidth, w, bad };
    });
    check(r.sw <= r.w && r.bad.length === 0, T(`no horizontal overflow on ${where} (scrollWidth ${r.sw} ≤ ${r.w}${r.bad.length ? ', ' + r.bad.join('; ') : ''})`));
  };
  await noOverflow(A, 'sign-in');

  async function signup(page, display, user, pw) {
    await page.click('.auth-tabs button:nth-of-type(2)');
    await sleep(350);
    const inputs = await page.$$('.auth-card input');
    const vals = [display, user, pw, pw];
    for (let i = 0; i < inputs.length; i++) await inputs[i].type(vals[i]);
    await page.click('.auth-card button.btn.primary');
    await page.waitForSelector('.sidebar', { timeout: 25000 });
  }
  async function signin(page, user, pw) {
    const inputs = await page.$$('.auth-card input');
    await inputs[0].click(); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await inputs[0].type(user); await inputs[1].type(pw);
    await page.click('.auth-card button.btn.primary');
    await page.waitForSelector('.sidebar', { timeout: 25000 }).catch(async (e) => {
      const why = await page.evaluate(() => document.querySelector('.form-error')?.textContent || document.querySelector('.confirm-box')?.textContent || document.body.innerText.slice(0, 200));
      await page.screenshot({ path: path.join(SHOTS, `${mode}-signin-failure.png`) });
      throw new Error('sign-in did not finish: ' + why);
    });
  }
  const connected = (p) => p.waitForFunction(() => /Connected/.test(document.querySelector('.net-pill')?.textContent || ''), { timeout: 25000 });
  const sendMsg = async (page, text) => {
    // a browser cannot focus an element in the first frame after it is inserted; wait until it is really visible,
    // and (phone) until the 0.5 s slide-in has finished so the tap does not land on a moving button
    await page.waitForSelector('.composer textarea', { visible: true });
    if (phone) await sleep(700);
    await page.type('.composer textarea', text);
    if (phone) await page.tap('.send-btn'); else await page.keyboard.press('Enter');
  };
  const texts = (p, dir) => p.evaluate((d) => [...document.querySelectorAll(`.msg.${d} .txt`)].map((e) => e.textContent), dir);

  await signup(A, 'Alice', U.a, 'alicepass1'); await signup(B, 'Bobby', U.b, 'bobbypass1');
  check(true, T('both accounts created through the UI'));
  await connected(A).then(() => check(true, T('A connected to the helper')), () => check(false, T('A connected to the helper')));
  await connected(B).then(() => check(true, T('B connected to the helper')), () => check(false, T('B connected to the helper')));
  await shot(A, '02-empty-list');
  await noOverflow(A, 'chat list');

  // chat request: Alice adds Bobby and writes first
  await A.click('button[aria-label="Add contact"]');
  await A.waitForSelector('.modal input');
  await sleep(300);
  await shot(A, '03-add-friend-modal');
  await noOverflow(A, 'add-friend modal');
  await A.waitForSelector('.modal input', { visible: true }); await A.type('.modal input', U.b);
  await A.click('.modal .btn.primary');
  await A.waitForSelector('.composer textarea');
  await sendMsg(A, 'Hello Bobby from the real UI 👋');
  await B.waitForFunction(() => document.querySelector('.requests .chat-item'), { timeout: 40000 }).then(() => check(true, T('B received the chat request')), async () => {
    check(false, T('B received the chat request'));
    for (const [n, p] of [['A', A], ['B', B]]) console.log(`   ${n} screen:`, JSON.stringify(await p.evaluate(() => document.body.innerText.slice(0, 300))));
    await shot(A, 'debug-A-no-request'); await shot(B, 'debug-B-no-request');
  });
  await B.click('.requests .chat-item');
  await B.waitForFunction(() => [...document.querySelectorAll('.msg .txt')].some((e) => e.textContent.includes('Hello Bobby')), { timeout: 15000 })
    .then(() => check(true, T('B sees the first message (request preview)')), async () => {
      check(false, T('B sees the first message'));
      console.log('   B screen text:', JSON.stringify(await B.evaluate(() => document.body.innerText.slice(0, 400))));
      console.log('   A screen text:', JSON.stringify(await A.evaluate(() => document.body.innerText.slice(0, 500))));
      await shot(A, 'debug-A-first-message');
      await shot(B, 'debug-B-no-first-message');
    });
  await B.waitForSelector('.banner .btn.primary');
  if (phone) await sleep(800);                        // let the chat pane finish sliding in before tapping on it
  await B.click('.banner .btn.primary');                                  // Accept
  await sleep(500);

  // reply (quote) from B
  await B.evaluate(() => document.querySelector('.msg.in .msg-tools button[aria-label="Reply"]').click());
  await B.waitForSelector('.reply-bar');
  await sendMsg(B, 'Hi Alice! Got it.');
  await A.waitForFunction(() => [...document.querySelectorAll('.msg.in')].some((m) => m.textContent.includes('Got it') && m.querySelector('.quote')), { timeout: 20000 })
    .then(() => check(true, T('A receives the reply with its quoted original')), () => check(false, T('A receives the reply with its quote')));

  // typing indicator + ticks
  await B.type('.composer textarea', 'typing…');
  await A.waitForFunction(() => document.querySelector('.ch-who small')?.textContent.includes('typing'), { timeout: 8000 })
    .then(() => check(true, T('typing indicator shows on A')), () => check(false, T('typing indicator shows on A')));
  await B.evaluate(() => { const t = document.querySelector('.composer textarea'); t.focus(); });
  await B.keyboard.down('Control'); await B.keyboard.press('KeyA'); await B.keyboard.up('Control'); await B.keyboard.press('Backspace');
  await A.waitForFunction(() => document.querySelector('.msg.out .tick.read'), { timeout: 15000 })
    .then(() => check(true, T('A\'s first message shows the blue "read" tick')), () => check(false, T('read tick on A')));

  // 20 rapid messages A → B with latency (UI-to-DOM)
  await B.evaluate(() => {
    window.__arr = {};
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; for (const e of [...(n.matches?.('.txt') ? [n] : []), ...n.querySelectorAll('.txt')]) { const x = /^L:(\d+):x$/.exec(e.textContent); if (x && !window.__arr[x[1]]) window.__arr[x[1]] = Date.now(); } } }).observe(document.body, { childList: true, subtree: true });
  });
  const sent = {};
  for (let i = 0; i < 20; i++) { await A.type('.composer textarea', `L:${i}:x`); sent[i] = Date.now(); if (phone) await A.evaluate(() => document.querySelector('.send-btn').click()); else await A.keyboard.press('Enter'); await sleep(60); }
  await sleep(1500);
  const arr = await B.evaluate(() => window.__arr);
  const lat = Object.keys(sent).filter((k) => arr[k]).map((k) => arr[k] - sent[k]).sort((a, b) => a - b);
  console.log(T(`latency A→B, press-send to DOM: n=${lat.length} median=${lat[Math.floor(lat.length / 2)]} ms  p90=${lat[Math.floor(lat.length * 0.9)]} ms  max=${lat[lat.length - 1]} ms`));
  check(lat.length === 20, T('all 20 rapid messages arrived'));
  const bTexts = (await texts(B, 'in')).filter((t) => /^L:\d+:x$/.test(t));
  check(JSON.stringify(bTexts) === JSON.stringify(Array.from({ length: 20 }, (_, i) => `L:${i}:x`)), T('…in exactly the order they were sent, no duplicates'));
  await shot(A, '04-chat');
  await noOverflow(A, 'chat');

  // image from a "Safari-like" browser that cannot encode WebP → must be sent as JPEG
  await A.evaluate(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob; const toURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toBlob = function (cb, t, q) { return toBlob.call(this, cb, t === 'image/webp' ? 'image/png' : t, q); };
    HTMLCanvasElement.prototype.toDataURL = function (t, q) { return toURL.call(this, t === 'image/webp' ? 'image/png' : t, q); };
  });
  const png = await A.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 900, 600); gr.addColorStop(0, '#ff3d9a'); gr.addColorStop(.5, '#7c5cff'); gr.addColorStop(1, '#22d3ee'); g.fillStyle = gr; g.fillRect(0, 0, 900, 600); g.fillStyle = '#fff'; g.font = '64px sans-serif'; g.fillText('ChatZonic', 280, 320); return c.toDataURL('image/png').split(',')[1]; });
  fs.writeFileSync(tmp(`cz-pic-${tag}.png`), Buffer.from(png, 'base64'));
  await (await A.$('input[type=file][accept]')).uploadFile(tmp(`cz-pic-${tag}.png`));
  await A.waitForSelector('.stage-item', { timeout: 10000 }); await sleep(300); await shot(A, '05-staged-image');
  await A.click('.send-btn');
  await B.waitForSelector('.media-wrap img', { timeout: 30000 }).then(() => check(true, T('B shows the inline image preview')), async () => {
    check(false, T('B shows the inline image'));
    for (const [n, p] of [['A', A], ['B', B]]) console.log(`   ${n} screen:`, JSON.stringify(await p.evaluate(() => document.body.innerText.slice(-300))));
    await shot(A, 'debug-A-image'); await shot(B, 'debug-B-image');
  });
  const alt = await B.evaluate(() => document.querySelector('.media-wrap img')?.alt || '');
  check(/\.jpg$/.test(alt), T(`WebP-less browser sent the image as JPEG (file name: ${alt})`));

  // 2.5 MB file, byte-exact (SHA-256 of what B stored in IndexedDB vs what A sent)
  const bytes = crypto.randomBytes(2_500_000);
  const want = crypto.createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(tmp(`cz-test-${tag}.bin`), bytes);
  await A.evaluate(() => { window.__sawXfer = false; new MutationObserver(() => { if (document.querySelector('.xfer')) window.__sawXfer = true; }).observe(document.body, { childList: true, subtree: true }); });
  await (await A.$('input[type=file]:not([accept])')).uploadFile(tmp(`cz-test-${tag}.bin`));
  await A.waitForSelector('.stage-item', { timeout: 10000 }); await sleep(300);
  await A.click('.send-btn');
  await B.waitForFunction((n) => [...document.querySelectorAll('.file-card')].some((e) => e.textContent.includes(n)) , { timeout: 40000 }, `cz-test-${tag}.bin`)
    .then(() => check(true, T('B shows the received 2.5 MB file card')), async () => {
      check(false, T('B shows the received file card'));
      console.log('   A:', JSON.stringify(await A.evaluate(() => ({ send: { disabled: document.querySelector('.send-btn')?.disabled, cls: document.querySelector('.send-btn')?.className }, staged: document.querySelectorAll('.stage-item').length, xfer: !!document.querySelector('.xfer'), lastMsgs: [...document.querySelectorAll('.msg')].slice(-2).map((m) => m.textContent.slice(0, 60)) }))));
      console.log('   B:', JSON.stringify(await B.evaluate(() => ({ lastMsgs: [...document.querySelectorAll('.msg')].slice(-2).map((m) => m.textContent.slice(0, 60)), cards: document.querySelectorAll('.file-card').length }))));
      await shot(A, 'debug-A-file'); await shot(B, 'debug-B-file');
    });
  await sleep(600);
  check(await A.evaluate(() => window.__sawXfer), T('a transfer progress bar was shown while the file was moving'));
  const readStored = () => B.evaluate(async (dbName) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(dbName); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const blobs = await new Promise((res) => { const q = db.transaction('files').objectStore('files').getAll(); q.onsuccess = () => res(q.result); });
    db.close();
    const big = blobs.find((b) => b.size === 2_500_000); if (!big) return { size: blobs.map((b) => b.size) };
    const h = await crypto.subtle.digest('SHA-256', await big.arrayBuffer());
    return { size: big.size, hash: [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('') };
  }, `chatzonic:${U.b}`);
  let got = await readStored();                       // the file card appears when the transfer STARTS; wait until the bytes are stored
  for (let i = 0; i < 60 && !got.hash; i++) { await sleep(500); got = await readStored(); }
  check(got.hash === want, T(`2.5 MB file is byte-exact (sha256 ${String(got.hash).slice(0, 16)}… ${got.hash === want ? '==' : '!='} ${want.slice(0, 16)}…)`));
  await shot(B, '06-chat-with-file');

  // settings screenshot (+ phone modal)
  await A.click('button[aria-label="Settings"]').catch(async () => { await A.evaluate(() => document.querySelector('button[title="Settings"]').click()); });
  await A.waitForSelector('.settings', { timeout: 8000 });
  await sleep(500);
  await shot(A, phone ? '07-modal-settings' : '07-settings');
  await noOverflow(A, 'settings modal');
  // modal sits above everything and is not clipped (pitfall 6)
  const modalOk = await A.evaluate(() => { const m = document.querySelector('.modal').getBoundingClientRect(); const top = document.elementFromPoint(m.left + m.width / 2, m.top + 40); return !!top?.closest('.modal') && m.top >= 0 && m.bottom <= innerHeight + 1; });
  check(modalOk, T('settings modal is on top and fully inside the viewport'));
  await A.keyboard.press('Escape'); await sleep(300);

  // reload keeps session and history
  await B.reload({ waitUntil: 'networkidle0' });
  await B.waitForSelector('.sidebar', { timeout: 20000 }).then(() => check(true, T('B stays signed in after a page reload')), () => check(false, T('B stays signed in after reload')));
  await B.waitForSelector('.chat-item', { timeout: 10000 });
  await sleep(500); await B.click('.chat-item'); await sleep(900);
  check((await texts(B, 'in')).some((t) => t.includes('Hello Bobby')), T('B\'s history is still there after the reload'));
  await connected(B);
  await A.waitForFunction(() => document.querySelector('.ch-who small')?.textContent.includes('online'), { timeout: 30000 })
    .then(() => check(true, T('after the reload B reconnects and A sees B online again')), () => check(false, T('B reconnects after reload')));

  // pinned to newest message (pitfall 7): after the image/file finished loading we are still at the bottom
  const pinned = await B.evaluate(() => { const el = document.querySelector('.msgs'); return el.scrollHeight - el.scrollTop - el.clientHeight; });
  check(pinned < 8, T(`message list is pinned to the newest message (${Math.round(pinned)} px from the bottom)`));

  // ---------- offline queue ----------
  await B.goto('about:blank');                                      // tab "closes": pagehide → "bye" frame
  const t0 = Date.now();
  await A.waitForFunction(() => !document.querySelector('.ch-who small')?.textContent.includes('online'), { timeout: 15000 })
    .then(() => check(true, T(`A sees B go offline within ${Date.now() - t0} ms of B closing the tab (bye frame, pitfall 4)`)), () => check(false, T('presence updates quickly when a tab closes')));
  for (let i = 1; i <= 5; i++) { await sendMsg(A, `Q${i}`); await sleep(120); }
  await A.waitForSelector('.offline-note');
  check(true, T('5 messages written while B is offline are queued (offline note shown)'));
  await shot(A, '08-offline-queue');
  await sleep(1500);
  const { page: B2 } = await openPage(browser, mode + '-B2', url, { viewport: vp, logs, context: ctxB });   // same browser profile = same IndexedDB, new tab = signed out
  await signin(B2, U.b, 'bobbypass1');
  await connected(B2);
  await B2.waitForSelector('.chat-item'); await sleep(400); await B2.click('.chat-item');
  await B2.waitForFunction(() => [...document.querySelectorAll('.msg.in .txt')].filter((e) => /^Q\d$/.test(e.textContent)).length === 5, { timeout: 40000 })
    .then(() => check(true, T('all 5 queued messages arrived after B came back')), () => check(false, T('queued messages arrived')));
  const qs = (await texts(B2, 'in')).filter((t) => /^Q\d$/.test(t));
  check(JSON.stringify(qs) === '["Q1","Q2","Q3","Q4","Q5"]', T(`…in order, with no duplicates (${qs.join(',')})`));
  await sleep(1500);
  const statuses = await A.evaluate(async (dbName) => {
    const db = await new Promise((res) => { const r = indexedDB.open(dbName); r.onsuccess = () => res(r.result); });
    const all = await new Promise((res) => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => res(q.result); });
    return all.filter((m) => m.dir === 'out').sort((a, b) => a.ts - b.ts).slice(-5).map((m) => m.status);
  }, `chatzonic:${U.a}`);
  check(statuses.length === 5 && statuses.every((s) => s === 'delivered' || s === 'read'), T(`A's 5 messages are marked delivered/read (${statuses.join(',')})`));
  await shot(B2, '09-after-reconnect');

  await A.close(); await B2.close();
}

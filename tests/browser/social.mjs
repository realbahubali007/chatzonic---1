// Guests, the verified online list and the random room (max 10) — all through the real UI, in real browsers,
// on the real stack (one Worker serving site + matchmaker). Messages in the room travel browser-to-browser.
import path from 'node:path';
import { check, sleep, openPage, PHONE, SHOTS } from './lib.mjs';

export async function runSocial(browser, url, logs) {
  const T = (s) => `[social] ${s}`;
  const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, `social-${n}.png`) });
  const connected = (p) => p.waitForFunction(() => /Connected/.test(document.querySelector('.net-pill')?.textContent || ''), { timeout: 30000 });
  const text = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent), sel);
  const tab = async (p, id) => { await p.click(`[data-testid="${id}"]`); await sleep(250); };

  /* ---- home page ---- */
  const { page: H1 } = await openPage(browser, 'home', url, { logs });
  const art = await H1.evaluate(() => ({ svgs: document.querySelectorAll('svg.art').length, guest: !!document.querySelector('[data-testid="guest-btn"]'), steps: document.querySelectorAll('.steps li').length, cards: document.querySelectorAll('.card3').length }));
  check(art.svgs >= 4 && art.guest && art.steps === 3 && art.cards === 3, T(`home page shows ${art.svgs} illustrations, 3 feature cards, 3 steps and the guest button`));
  await shot(H1, 'home-top');
  await H1.evaluate(() => document.querySelector('.auth').scrollTo({ top: 760 })); await sleep(1800);
  await shot(H1, 'home-sections');
  await H1.evaluate(() => document.querySelector('.auth').scrollTo({ top: 1500 })); await sleep(900);
  await shot(H1, 'home-more');
  const horiz = await H1.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.auth').scrollWidth <= innerWidth + 1);
  check(horiz, T('home page has no horizontal overflow'));
  await H1.close();

  /* ---- guests ---- */
  const guest = async (name) => {
    const { page } = await openPage(browser, name, url, { logs });
    await page.click('[data-testid="guest-btn"]');
    await page.waitForSelector('.guest-banner', { timeout: 30000 });
    await connected(page);
    return page;
  };
  const G1 = await guest('guest1'); const G2 = await guest('guest2');
  check(true, T('two guests entered with one click (no sign-up, no settings)'));
  const g = await G1.evaluate(() => ({ chats: [...document.querySelectorAll('.sb-tabs button')].map((b) => b.textContent.trim()), add: !!document.querySelector('button[aria-label="Add contact"]') }));
  check(!g.chats.some((t) => /^Chats/.test(t)) && !g.add, T(`guests have no Chats tab and no add-friend button (tabs: ${g.chats.join(' | ')})`));
  const netInfo = await G1.evaluate(() => document.querySelector('.net-pill')?.textContent);
  check(/Connected/.test(netInfo), T('guest connected with ZERO configuration (the app found its own helper)'));

  await tab(G1, 'tab-random'); await tab(G2, 'tab-random');
  await G1.waitForSelector('[data-testid="join-room"]:not([disabled])', { timeout: 20000 });
  await G1.click('[data-testid="join-room"]');
  await G1.waitForSelector('.room-win');
  await G2.waitForSelector('[data-testid="join-room"]:not([disabled])', { timeout: 20000 });
  await G2.click('[data-testid="join-room"]');
  await G2.waitForSelector('.room-win');
  await G1.waitForFunction(() => /2 of 10/.test(document.querySelector('.room-who small')?.textContent || ''), { timeout: 20000 })
    .then(() => check(true, T('both guests are in the same random room ("2 of 10 people here")')), () => check(false, T('guests share a room')));
  await sleep(2500);                                                      // room peers open their direct links
  const t0 = Date.now();
  await G1.type('.room-win textarea', 'hello from guest one'); await G1.keyboard.press('Enter');
  await G2.waitForFunction(() => [...document.querySelectorAll('.rmsg.in .txt')].some((e) => e.textContent === 'hello from guest one'), { timeout: 20000 })
    .then(() => check(true, T(`room message arrived browser-to-browser in ${Date.now() - t0} ms`)), () => check(false, T('room message arrived')));
  await G2.type('.room-win textarea', 'hi back!'); await G2.keyboard.press('Enter');
  await G1.waitForFunction(() => [...document.querySelectorAll('.rmsg.in .txt')].some((e) => e.textContent === 'hi back!'), { timeout: 20000 })
    .then(() => check(true, T('…and the reply came back')), () => check(false, T('reply arrived')));
  const sender = await G2.evaluate(() => document.querySelector('.rmsg.in .rname')?.textContent || '');
  check(/^Guest \d{4}$/.test(sender), T(`sender name comes from the helper's verified list, not the message (“${sender}”)`));
  await shot(G1, 'room');

  /* ---- accounts + online list ---- */
  const signup = async (name, display, user) => {
    const { page } = await openPage(browser, name, url, { logs });
    await page.click('.auth-tabs button:nth-of-type(2)'); await sleep(350);
    const inputs = await page.$$('.auth-card input'); const vals = [display, user, 'socialpass1', 'socialpass1'];
    for (let i = 0; i < inputs.length; i++) await inputs[i].type(vals[i]);
    await page.click('.auth-card button.btn.primary');
    await page.waitForSelector('.sidebar', { timeout: 30000 }); await connected(page);
    return page;
  };
  const U = await signup('zed', 'Zed', 'zed_social');
  const B = await signup('bee', 'Bee', 'bee_social');
  const HID = await signup('hidden', 'Hidden Hank', 'hank_social');
  // Hank opts out of the list through Settings → Chat
  await HID.click('button[aria-label="Settings"]'); await HID.waitForSelector('.settings');
  await HID.evaluate(() => [...document.querySelectorAll('.settings-nav button, .settings nav button')].find((b) => /Chat/.test(b.textContent))?.click());
  await sleep(300);
  await HID.evaluate(() => { const row = [...document.querySelectorAll('.row')].find((r) => r.textContent.includes('Show me in the online list')); (row.querySelector('input') || row.querySelector('button') || row.querySelector('.switch')).click(); });
  await sleep(500); await HID.keyboard.press('Escape'); await sleep(400);

  await tab(G1, 'tab-online');
  await G1.waitForSelector('[data-user="zed_social"]', { timeout: 25000 })
    .then(() => check(true, T('a guest sees signed-in users in the live online list')), () => check(false, T('online list shows Zed')));
  const names = await G1.evaluate(() => [...document.querySelectorAll('.who-item')].map((e) => e.dataset.user));
  check(names.includes('zed_social') && names.includes('bee_social'), T(`list contains the visible accounts (${names.join(', ')})`));
  check(!names.includes('hank_social'), T('an account that switched "Show me in the online list" off is NOT listed'));
  check(!names.some((n) => n.startsWith('guest_')), T('guests are never listed'));
  await shot(G1, 'online-list');
  await G1.click('[data-user="zed_social"]'); await sleep(2500);
  check((await U.$$('.requests .chat-item')).length === 0, T('a guest tapping a person does NOT send a chat request (guests are limited)'));

  // an account finds Zed in the list and starts a chat → request arrives at Zed
  await tab(B, 'tab-online');
  await B.waitForSelector('[data-user="zed_social"]', { timeout: 25000 });
  await B.click('[data-user="zed_social"]');
  await B.waitForSelector('.composer textarea');
  await sleep(800); await B.type('.composer textarea', 'found you in the online list'); await B.keyboard.press('Enter');
  await U.waitForSelector('.requests .chat-item', { timeout: 40000 })
    .then(() => check(true, T('starting a chat from the online list delivers a chat request to that person')), () => check(false, T('chat request from list')));

  // an account joins the guests' room
  await tab(U, 'tab-random'); await U.waitForSelector('[data-testid="join-room"]:not([disabled])', { timeout: 20000 });
  await U.click('[data-testid="join-room"]'); await U.waitForSelector('.room-win');
  await G1.waitForFunction(() => /3 of 10/.test(document.querySelector('.room-who small')?.textContent || ''), { timeout: 20000 })
    .then(() => check(true, T('a signed-in user joined the same room (3 of 10)')), () => check(false, T('3 of 10')));
  await sleep(2500);
  await U.type('.room-win textarea', 'Zed here, hi everyone'); await U.keyboard.press('Enter');
  for (const [n, p] of [['guest 1', G1], ['guest 2', G2]]) {
    await p.waitForFunction(() => [...document.querySelectorAll('.rmsg.in')].some((m) => m.textContent.includes('Zed here, hi everyone') && m.querySelector('.rname')?.textContent === 'Zed'), { timeout: 20000 })
      .then(() => check(true, T(`${n} received Zed's room message`)), () => check(false, T(`${n} received Zed's room message`)));
  }

  /* ---- guest limits, reload, upgrade path, cleanup ---- */
  await G2.reload({ waitUntil: 'networkidle0' });
  await G2.waitForSelector('.guest-banner', { timeout: 20000 })
    .then(() => check(true, T('a guest stays a guest after a page reload')), () => check(false, T('guest reload')));
  await G2.click('.guest-banner .btn');
  await G2.waitForSelector('.auth-card', { timeout: 15000 });
  const mode = await G2.evaluate(() => document.querySelector('.auth-tabs button.active')?.textContent);
  check(/Create account/.test(mode), T('"Create account" in the guest banner opens the sign-up form'));
  const left = await G2.evaluate(async () => ((await indexedDB.databases?.()) || []).map((d) => d.name).filter((n) => n.startsWith('chatzonic:guest_')));
  check(left.length === 0, T('a guest leaves nothing behind in the browser (guest database erased)'));

  // phone view of the guest experience
  const { page: P } = await openPage(browser, 'phone-guest', url, { logs, viewport: PHONE });
  await shot(P, 'phone-home');
  await P.click('[data-testid="guest-btn"]'); await P.waitForSelector('.guest-banner', { timeout: 30000 }); await connected(P);
  await P.click('[data-testid="tab-random"]'); await sleep(500); await shot(P, 'phone-random');
  const ov = await P.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  check(ov, T('phone guest view has no horizontal overflow'));

  for (const p of [G1, G2, U, B, HID, P]) await p.close().catch(() => {});
}

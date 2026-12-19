// Load tests: the built site must start with no console errors when served (a) at the root, (b) under a sub-path like
// /repo-name/ (GitHub project pages), (c) as the single-file offline build opened from file://, and (d) when the SOURCE
// files are served by mistake the user must see an explanation (or be sent to the build), never a blank page.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { check, sleep, serveDir, netlifyHeaders, launch, openPage, summary, ensureShots, SHOTS, root } from './lib.mjs';

ensureShots();
execSync('npm run build:all', { cwd: root, stdio: 'ignore' });          // fresh dist/, docs/, offline/ChatZonic.html
const browser = await launch();
const started = async (page) => page.waitForFunction(() => window.__czReady === true && document.querySelector('.auth'), { timeout: 15000 }).then(() => true, () => false);
const title = (p) => p.evaluate(() => document.querySelector('.auth-title')?.textContent || '');

async function loadCase(name, url, { serveFrom, prefix, port, shot }) {
  const logs = [];
  const srv = serveFrom ? serveDir(serveFrom, { port, prefix, headers: netlifyHeaders() }) : null;
  const { page, ctx } = await openPage(browser, name, srv ? srv.url : url, { logs });
  const ok = await started(page);
  check(ok, `${name}: app starts and shows the sign-in page (“${await title(page)}”)`);
  // dynamic chunks must load too: open the lazy Settings chunk path by signing up quickly? → just verify assets resolved relative
  const bad = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.responseStatus >= 400).map((r) => r.name));
  check(bad.length === 0, `${name}: every asset resolved (no 404s)${bad.length ? ' — ' + bad.join(', ') : ''}`);
  check(logs.length === 0, `${name}: zero console errors${logs.length ? '\n   ' + logs.join('\n   ') : ''}`);
  if (shot) await page.screenshot({ path: path.join(SHOTS, shot) });
  await ctx.close(); if (srv) await srv.close();
}

await loadCase('(a) root /', null, { serveFrom: path.join(root, 'dist'), prefix: '/', port: 4201 });
await loadCase('(b) sub-path /repo-name/ (dist)', null, { serveFrom: path.join(root, 'dist'), prefix: '/repo-name/', port: 4202 });
await loadCase('(b2) sub-path /repo-name/ (docs/ folder as GitHub Pages serves it)', null, { serveFrom: path.join(root, 'docs'), prefix: '/repo-name/', port: 4203 });
await loadCase('(c) single-file offline build via file://', 'file://' + path.join(root, 'offline', 'ChatZonic.html'), { shot: 'loads-offline-file.png' });

// the offline file must also be able to create an account (inline lazy chunks + crypto work from file://)
{
  const logs = [];
  const { page, ctx } = await openPage(browser, 'file-signup', 'file://' + path.join(root, 'offline', 'ChatZonic.html'), { logs });
  await started(page);
  await page.click('.auth-tabs button:nth-of-type(2)'); await sleep(350);
  const inputs = await page.$$('.auth-card input'); const vals = ['Fay', 'fay_file', 'filepass1', 'filepass1'];
  for (let i = 0; i < inputs.length; i++) await inputs[i].type(vals[i]);
  await page.click('.auth-card button.btn.primary');
  const ok = await page.waitForSelector('.sidebar', { timeout: 25000 }).then(() => true, () => false);
  check(ok, '(c) offline file: creating an account works from file:// (IndexedDB + PBKDF2 + NaCl)');
  if (ok) { await page.click('button[aria-label="Settings"]'); check(await page.waitForSelector('.settings', { timeout: 8000 }).then(() => true, () => false), '(c) offline file: lazy Settings chunk opens from file://'); }
  // After sign-up the app (correctly) dials the public PeerJS cloud. A sandbox without internet makes the browser log that
  // one DNS failure; nothing else is tolerated.
  const real = logs.filter((l) => !/WebSocket connection to 'wss:\/\/0\.peerjs\.com\/.*(ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION)/.test(l));
  check(real.length === 0, `(c) offline file: zero console errors after sign-up (${logs.length - real.length} "no internet" WebSocket line(s) to 0.peerjs.com ignored)${real.length ? '\n   ' + real.join('\n   ') : ''}`);
  await ctx.close();
}

// (d1) GitHub Pages "Deploy from branch / (root)": source served, but docs/ exists → sent to the built site
{
  const srv = serveDir(root, { port: 4204, prefix: '/repo-name/', spa: false, rawTypes: true });
  const logs = [];
  const { page, ctx } = await openPage(browser, 'source+docs', null, { logs });
  await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  const ok = await page.waitForFunction(() => window.__czReady === true && document.querySelector('.auth'), { timeout: 12000 }).then(() => true, () => false);
  check(ok && page.url().includes('/repo-name/docs/'), `(d1) source served from repo root → automatically opened the built /docs site in ${Date.now() - t0} ms (${page.url()})`);
  await ctx.close(); await srv.close();
}

// (d2) source served and NO built copy anywhere → plain-language explanation, never blank
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cz-src-'));
  for (const f of ['index.html', 'boot-check.js']) fs.copyFileSync(path.join(root, f), path.join(tmpRoot, f));
  fs.cpSync(path.join(root, 'src'), path.join(tmpRoot, 'src'), { recursive: true });
  const srv = serveDir(tmpRoot, { port: 4205, prefix: '/', spa: false, rawTypes: true });
  const logs = [];
  const { page, ctx } = await openPage(browser, 'source-only', null, { logs });
  await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  const shown = await page.waitForSelector('#cz-fail', { timeout: 10000 }).then(() => true, () => false);
  const msg = shown ? await page.evaluate(() => document.querySelector('#cz-fail').innerText) : '';
  check(shown && /source files/i.test(msg) && /GitHub Actions/.test(msg), `(d2) source files only → on-screen explanation after ${Date.now() - t0} ms: “${msg.split('\n').find((l) => l.length > 3)}”`);
  const blank = await page.evaluate(() => document.body.innerText.trim().length === 0);
  check(!blank, '(d2) page is not blank');
  await page.screenshot({ path: path.join(SHOTS, 'loads-source-explanation.png') });
  console.log(`   (expected console noise in this case: ${logs.length} line(s) about the module that cannot load)`);
  await ctx.close(); await srv.close(); fs.rmSync(tmpRoot, { recursive: true, force: true });
}

await browser.close();
const t = summary(); console.log(`\nload tests: ${t.pass} passed, ${t.fail} failed`);
process.exit(t.fail ? 1 : 0);

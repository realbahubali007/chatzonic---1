// Shared helpers for the real-browser tests.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SHOTS = path.join(root, 'reports', 'screenshots');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tally = { pass: 0, fail: 0 };
export function check(ok, msg) { console.log((ok ? 'PASS ' : 'FAIL ') + msg); ok ? tally.pass++ : (tally.fail++, (process.exitCode = 1)); return ok; }
export const summary = () => tally;

/* ---- the exact response headers Netlify will send (parsed from netlify.toml, not re-typed) ---- */
export function netlifyHeaders(extraConnect = '') {
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  const blocks = toml.split('[[headers]]').slice(1);
  const out = [];
  for (const b of blocks) {
    const forPath = /for = "([^"]+)"/.exec(b)[1];
    const values = {};
    for (const m of b.matchAll(/^\s{4}([A-Za-z-]+) = "([^"]*)"/gm)) values[m[1]] = m[2];
    if (values['Content-Security-Policy'] && extraConnect) values['Content-Security-Policy'] = values['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ${extraConnect}`);
    out.push({ forPath, values });
  }
  return (urlPath) => {
    const h = {};
    for (const { forPath, values } of out) {
      const re = new RegExp('^' + forPath.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('\\*', '.*') + '$');
      if (re.test(urlPath) || forPath === '/*') Object.assign(h, values);
    }
    return h;
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };

/* static server: serves `dir` under `prefix` (e.g. "/repo-name/"), with optional headers and SPA fallback like Netlify's /* → /index.html */
export function serveDir(dir, { port, prefix = '/', headers = () => ({}), spa = true, rawTypes = false } = {}) {
  const srv = http.createServer((req, res) => {
    let url = decodeURIComponent(req.url.split('?')[0]);
    if (!url.startsWith(prefix)) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>404</h1>'); }
    let rel = url.slice(prefix.length);
    let f = path.join(dir, rel);
    if (!f.startsWith(dir)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) {
      if (!spa) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>404 Not Found</h1>'); }
      f = path.join(dir, 'index.html');
    }
    const ext = path.extname(f);
    // rawTypes mimics a host (GitHub Pages) that does not know .jsx and serves it as a download
    const type = rawTypes && ext === '.jsx' ? 'application/octet-stream' : (TYPES[ext] || 'application/octet-stream');
    res.writeHead(200, { 'content-type': type, ...headers(url) });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(f).pipe(res);
  }).listen(port, '127.0.0.1');
  return { url: `http://127.0.0.1:${port}${prefix}`, close: () => new Promise((r) => srv.close(r)) };
}

export async function startPeerServer(port = 9500) {
  const { PeerServer } = await import('peer');
  const s = PeerServer({ port, path: '/', host: '127.0.0.1' });
  return { close: () => { try { s.close?.(); } catch {} } };
}

export function buildForLocalHelper(outDir = '.tmp-browser-dist', helperPort = 9500) {
  execSync(`npx vite build --outDir ${outDir} --emptyOutDir`, { cwd: root, stdio: 'ignore', env: { ...process.env, VITE_PEER_HOST: '127.0.0.1', VITE_PEER_PORT: String(helperPort), VITE_PEER_SECURE: 'false' } });
  return path.join(root, outDir);
}

export async function launch() {
  const chromium = (await import('@sparticuz/chromium')).default;
  const puppeteer = (await import('puppeteer-core')).default;
  return puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--allow-file-access-from-files'], executablePath: await chromium.executablePath(), headless: 'shell' });
}

/* page with console capture. Everything at warning level or above counts as a console problem. */
export async function openPage(browser, name, url, { viewport = { width: 1280, height: 800 }, logs, context } = {}) {
  const ctx = context || (await browser.createBrowserContext());
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${name}] console.${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[${name}] PAGEERROR: ${e.message}`));
  page.on('requestfailed', (r) => logs.push(`[${name}] REQUEST FAILED: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`[${name}] HTTP ${r.status()}: ${r.url()}`); });
  if (url) await page.goto(url, { waitUntil: 'networkidle0' });
  return { page, ctx };
}

export const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const tmp = (n) => path.join(os.tmpdir(), n);
export function ensureShots() { fs.mkdirSync(SHOTS, { recursive: true }); }

/* The REAL deployment shape, locally: one Worker (workerd) serving the built website from ./dist AND the matchmaker,
   with the security headers from public/_headers. No environment variables, no settings: the app configures itself. */
export async function startWorkerSite(port = 8788) {
  const state = path.join(root, '.wrangler', 'e2e-' + Date.now());
  const wr = spawn(path.join(root, 'cloudflare/node_modules/.bin/wrangler'), ['dev', '--port', String(port), '--ip', '127.0.0.1', '--local', '--persist-to', state], { cwd: root, detached: true, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  let log = ''; wr.stdout.on('data', (d) => { log += d; }); wr.stderr.on('data', (d) => { log += d; });
  const stop = () => { try { process.kill(-wr.pid); } catch {} try { wr.kill('SIGKILL'); } catch {} fs.rmSync(state, { recursive: true, force: true }); };
  process.on('exit', stop);
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break; } catch {} await sleep(300); }
  if (Date.now() - t0 >= 90000) { stop(); throw new Error('wrangler dev did not start:\n' + log.slice(-1500)); }
  return { url: `http://127.0.0.1:${port}/`, close: async () => stop(), log: () => log };
}

// Real-browser end-to-end tests of the DEPLOYED SHAPE: one Cloudflare Worker (real workerd) serves the production build
// and the matchmaker on the same address, with the production security headers. No configuration anywhere.
//   npm run test:browser          (MODES=desktop,phone,social to choose)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { startWorkerSite, launch, check, summary, ensureShots, root } from './lib.mjs';
import { runE2E } from './e2e.mjs';
import { runSocial } from './social.mjs';

ensureShots();
execSync('npm run build', { cwd: root, stdio: 'ignore' });
const site = await startWorkerSite(8788);
const browser = await launch();
const logs = [];
try {
  for (const mode of (process.env.MODES || 'desktop,phone,social').split(',')) {
    console.log(`\n=== ${mode} ===`);
    if (mode === 'social') await runSocial(browser, site.url, logs); else await runE2E(browser, mode, site.url, logs);
  }
} catch (e) { check(false, 'test crashed: ' + (e.stack || e)); }
console.log('\nconsole problems across all runs:', logs.length ? '\n' + logs.join('\n') : '0  (no console errors, warnings, failed requests or HTTP errors)');
check(logs.length === 0, 'zero console errors');
await browser.close(); await site.close();
const t = summary(); console.log(`\nbrowser e2e: ${t.pass} passed, ${t.fail} failed`);
process.exit(t.fail ? 1 : 0);

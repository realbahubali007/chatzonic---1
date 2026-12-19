/* ChatZonic startup guard — a tiny classic script that loads BEFORE the app.
   If the app cannot start (source files served instead of the build, old browser, blocked storage, opened from a
   file, failed download…) it says exactly why on screen instead of leaving a blank page.
   When it detects the raw source (GitHub Pages "Deploy from branch / root") it sends you to the built ./docs/ site. */
(function () {
  var lastError = '';
  var shown = false;
  var sourceServed = false;

  function esc(t) { return String(t).replace(/[<>&"]/g, ''); }

  function show(title, lines, canReload) {
    shown = true;
    if (document.getElementById('cz-fail')) return;
    var d = document.createElement('div');
    d.id = 'cz-fail';
    d.setAttribute('role', 'alert');
    d.setAttribute('style', 'position:fixed;inset:0;z-index:99999;display:grid;place-items:center;padding:24px;background:#0a0a14;color:#f3f3fb;font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;overflow:auto');
    var h = '<div style="max-width:460px"><div style="width:60px;height:60px;margin:0 auto 18px;border-radius:18px;background:linear-gradient(135deg,#8b5cf6,#ec4899);display:grid;place-items:center;font-size:28px">⚡</div>' +
      '<h2 style="margin:0 0 10px;font-size:22px">' + title + '</h2>';
    for (var i = 0; i < lines.length; i++) h += '<p style="margin:0 0 10px;color:#b4b4cc">' + lines[i] + '</p>';
    if (canReload) h += '<button id="cz-reload" style="margin-top:8px;padding:12px 22px;border:0;border-radius:12px;color:#fff;font:600 15px system-ui;cursor:pointer;background:linear-gradient(135deg,#8b5cf6,#ec4899)">Reload</button>';
    d.innerHTML = h + '</div>';
    (document.body || document.documentElement).appendChild(d);
    var b = document.getElementById('cz-reload');
    if (b) b.onclick = function () { location.reload(); };
  }

  // The page that is being served is the project SOURCE, not the build. Look for the built copy and go there.
  function sourceProblem() {
    if (sourceServed) return;
    sourceServed = true;
    var here = location.pathname.replace(/[^/]*$/, '');
    var target = here + 'docs/index.html';
    function explain() {
      show('You are looking at the source files, not the built site', [
        'This address serves the project\'s <b>source code</b>, which browsers cannot run.',
        'On GitHub: <b>Settings → Pages → Build and deployment → Source: GitHub Actions</b> (or <i>Deploy from a branch</i> → <b>main</b> / <b>/docs</b>). Then open the Pages link again.',
        'Or just double-click <b>offline/ChatZonic.html</b>.'
      ], false);
    }
    try {
      fetch(target, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
        if (r && r.ok) {
          show('Opening the built version…', ['This address served the source files, so you are being sent to the ready-made site in <b>/docs</b>.'], false);
          location.replace(here + 'docs/' + location.hash);
        } else explain();
      }, explain);
    } catch (e) { explain(); }
  }

  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      var u = t.src || t.href || 'a file';
      lastError = 'Could not load ' + u;
      if (t.tagName === 'SCRIPT' && /\/src\/main\.jsx|\.jsx(\?|$)/.test(u)) sourceProblem();
      else if (t.tagName === 'SCRIPT' && !window.__czReady) setTimeout(function () { if (!window.__czReady && !shown) show('ChatZonic didn\'t start', ['A needed file could not be downloaded: <code>' + esc(u.split('/').slice(-2).join('/')) + '</code>', 'Check your connection and reload. If it keeps happening, clear this site\'s data in your browser settings.'], true); }, 600);
    } else if (e && e.message && !/ResizeObserver/.test(e.message)) lastError = e.message;
  }, true);
  window.addEventListener('unhandledrejection', function (e) { lastError = (e.reason && e.reason.message) || String(e.reason || ''); });

  function features() {
    if (location.protocol === 'file:' && !window.__CZ_SINGLE)
      return ['Open it from a web address', ['This folder version needs a web server. Either deploy it (see README), or open <b>offline/ChatZonic.html</b>, which works by double-click.']];
    if (!window.isSecureContext || !window.crypto || !window.crypto.subtle)
      return ['A secure connection is needed', ['ChatZonic uses encryption that browsers only allow on <b>https://</b> pages (or localhost). Open the https:// address of your site.']];
    if (!window.indexedDB)
      return ['Browser storage is blocked', ['Turn off private / incognito mode and allow site data for this page, then reload.']];
    if (!window.RTCPeerConnection)
      return ['This browser can\'t do peer-to-peer', ['Please use a recent Chrome, Edge, Firefox or Safari.']];
    return null;
  }

  function start() {
    var f = features();
    if (f) return show(f[0], f[1], false);
    setTimeout(function () {
      if (window.__czReady || shown) return;
      show('ChatZonic didn\'t start', [lastError ? 'Details: ' + esc(lastError) : 'The app files may not have finished downloading.', 'Check your connection and reload. If it keeps happening, clear this site\'s data in your browser settings.'], true);
    }, 9000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.__czHideFail = function () { var d = document.getElementById('cz-fail'); if (d) d.remove(); shown = false; };
})();

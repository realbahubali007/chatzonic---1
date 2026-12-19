# ChatZonic

A free, private, peer-to-peer chat site for small circles of friends.

* Messages and files travel **directly between browsers** (WebRTC), end-to-end encrypted (X25519 + XSalsa20-Poly1305 via TweetNaCl).
* **No server stores messages, files or user data.** Chats live only in each person's browser (IndexedDB). An account is just *username + password*; your keys are derived from them on your device (PBKDF2, 250 000 rounds).
* **Try it free as a guest:** one click, no sign-up, join a **random chat room of up to 10 people**. Nothing is saved.
* **Online list:** see who is online and say hello. It is verified (nobody can list a name that is not theirs) and opt-out.
* **Zero setup after deploy.** The website and its tiny "matchmaker" run as one Cloudflare Worker on one address, so the app finds its helper by itself. No variables, no network settings.

> Read "Honest limits" at the bottom before telling friends it is perfect.

---

## 1. Put it online (once, about 5 minutes, free)

You need a free GitHub account and a free Cloudflare account. Nothing to install if you use the dashboard.

1. **GitHub:** create a *public* repository and push this folder to its `main` branch (the folder that contains `package.json` and `wrangler.toml`).
2. **Cloudflare:** [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Import a repository** → connect GitHub → pick the repo.
3. Fill the build form **exactly** like this:

   | Field | Value |
   |---|---|
   | Project / Worker name | `chatzonic-matchmaker` (must match `name` in `wrangler.toml`) |
   | Build command | `npm ci && npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | leave empty |

4. Click **Save and Deploy**. When the log ends with *Deployed chatzonic-matchmaker*, open the address it shows, like `https://chatzonic-matchmaker.YOURNAME.workers.dev`.
5. **That is the finished site.** Share that address. Every push to `main` redeploys automatically.

Nothing else to configure. Open it, click **Try free as a guest** in two browsers, join *Random chat*, and talk.

<details><summary>Prefer the command line?</summary>

```bash
npm ci
npm run build
cd cloudflare && npm ci && npx wrangler login && cd ..
npx wrangler deploy          # run from the repo root (uses ./wrangler.toml)
```
</details>

### Optional: use your own domain
Cloudflare → your Worker → **Settings → Domains & Routes → Add → Custom domain**. Nothing else changes.

### Optional: host the website elsewhere (GitHub Pages / Netlify)
The Worker is still needed for the matchmaker, online list and rooms. Deploy it as above, then **once** put its address in `public/config.json`:
```json
{ "helper": { "host": "chatzonic-matchmaker.YOURNAME.workers.dev", "port": 443, "secure": true } }
```
and push. The site (GitHub Pages: *Settings → Pages → Source: GitHub Actions*, workflow included; Netlify: import the repo, settings come from `netlify.toml`) picks it up automatically. Without any helper the app falls back to the public PeerJS cloud: chat by username works, but the online list and random rooms need the ChatZonic helper.

If Pages is set to "Deploy from a branch / (root)" by mistake, the startup guard redirects visitors to `./docs/` or explains on screen instead of showing a blank page.

### Optional: no hosting at all
Double-click `offline/ChatZonic.html` (single self-contained file).

---

## 2. How the pieces fit
```
 browser A ◄───── direct, encrypted (WebRTC) ─────► browser B
     │  tiny "introductions" only                      │
     └──────►  Cloudflare Worker  ◄───────────────────┘
               • serves the website
               • PeerJS-compatible signalling (OFFER / ANSWER / CANDIDATE …)
               • /presence: verified online list + random rooms (names and IDs only)
```
*The Worker never sees a chat message or file.* Random-room messages also go browser-to-browser, one encrypted copy per person.

Online-list entries are **verified**: a name is listed only while the same browser holds a live matchmaker connection for that ID, proven by a secret token. Guests are never listed. You can switch yourself off in *Settings → Chat → Show me in the online list*.

---

## 3. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Cloudflare log says "The version of Vite … cannot be automatically configured" | The repo root has no `wrangler.toml` (it is included — make sure you pushed the folder that contains it) or the deploy command is not `npx wrangler deploy`. |
| Cloudflare deploys but the site is empty / 404 | Build command must be `npm ci && npm run build` so `dist/` exists before deploy. |
| "Create account to add friends" | You are a guest. Guests can use the random room only. |
| Online / Random tabs say "unavailable" | The site is not connected to a ChatZonic helper (e.g. hosted on Pages without `config.json`). Deploy per section 1. |
| Blank page on GitHub | Pages serving source files. Use Source = GitHub Actions; the guard usually redirects or explains. |
| "A secure connection is needed" | Open the `https://` address. |
| "…already open in another tab" | One account = one live tab per browser. Close the other tab. |
| Friend shows offline but is online | Everyone must use the same site address (same helper). |
| Works on Wi-Fi, not mobile data | Strict carrier network: keep *Relay = Public* in Settings → Network → Advanced, or add your own TURN server. |
| Forgot password | Cannot be recovered; nothing could reset it. |
| Old version after a redeploy | Hard refresh (Ctrl/Cmd + Shift + R). |

*Settings → Network → Run self-check* tests HTTPS, crypto, WebRTC, storage, the helper, STUN and TURN.

---

## 4. Tests
```bash
npm ci
npm run test:setup      # once: heavy tools (headless Chromium, WebRTC for Node, wrangler)
npm run test:unit       # crypto, protocol, storage, engine, UI smoke, real WebRTC
npm run test:worker     # the Worker in real workerd + the real PeerJS client (signalling, presence, rooms)
npm run test:browser    # real Chromium: desktop, phone, and the guest / online-list / random-room scenario,
                        #   on the deployed shape (one Worker serving site + matchmaker), no configuration
npm run test:loads      # root, sub-path, docs/, file:// offline build, source served by mistake
npm run test:all
```
Evidence and screenshots: `reports/`.

## 5. Develop
`npm run dev` · `npm run build` · `npm run build:all` (dist + offline + docs).
Layout: `src/core` (logic), `src/components` (UI), `src/styles` (plain CSS, separate files), `cloudflare/` (Worker), `server/` (optional Node fallback; `render.yaml`), `tests/`, `docs/`, `dist/`, `offline/`.

---

## Honest limits
* **Both people must be online at the same time** for a message to be delivered. There is no server to hold it. Until then it waits on your device and is sent automatically, in order, without duplicates. **Random-room messages are not stored at all**; you only receive what is sent while you are in the room.
* **No provider can promise "free forever".** Cloudflare, GitHub and others can change free plans. The cost of switching is low: a static site and ~350 lines of Worker.
* **Cloudflare free plan limits** apply (requests/day). Heartbeats are answered without waking the Worker's Durable Object, so a group of friends stays far below them; hundreds of simultaneous people could not be promised.
* **TURN may be needed on strict networks.** The default public relay is free and best-effort.
* **The online list is a privacy trade-off:** anyone using your site can see the usernames and display names of people who are visible. It is opt-out per person; guests are never shown.
* **Random rooms are public rooms of strangers.** Messages are encrypted in transit but anyone in the room reads them, and there is no moderation. Treat it as a public space.
* Forgotten passwords cannot be recovered. Clearing site data deletes history (use encrypted Backup/Restore; attachments are not in backups).
* Received attachments are stored unencrypted in the browser's IndexedDB; message text is encrypted at rest.
* The signed-in session key is kept in `sessionStorage` so a reload keeps you signed in.
* Public keys are pinned on first contact; a changed key blocks the chat with a warning. Compare **safety codes** (identical on both phones) to be sure.

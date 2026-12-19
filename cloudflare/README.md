# ChatZonic matchmaker (Cloudflare Worker)

PeerJS-compatible signalling server. See the main README, section 2, for step-by-step deployment.

    npm install
    npx wrangler dev        # local test server on http://127.0.0.1:8787
    npx wrangler deploy     # publish

Endpoints: `GET /` info · `GET /peerjs/id` random ID · `GET /stats` anonymous head-count · `WS /peerjs?key&id&token`.
It relays only OFFER, ANSWER, CANDIDATE and LEAVE frames (a few KB each) and answers HEARTBEAT automatically so the
Durable Object can hibernate. It never sees chat messages or files, which go browser-to-browser.

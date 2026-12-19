// Optional: your own "connection helper" so ChatZonic does not depend on the free public PeerJS cloud.
// It only introduces browsers to each other (WebRTC signalling). It never sees or stores messages.
//
// Deploy free on Render / Railway / Fly.io / any Node host:   npm install && npm start
// Then in ChatZonic: Settings → Network → host = your-app.onrender.com, port = 443, path = /, Secure = on.
import { PeerServer } from 'peer';

const port = Number(process.env.PORT) || 9000;
PeerServer({
  port,
  path: '/',
  host: process.env.HOST || '0.0.0.0',
  proxied: true,          // behind Render/Railway/Netlify-style proxies
  allow_discovery: false, // nobody can list who is online
  alive_timeout: 60000,
  concurrent_limit: 200,
  corsOptions: { origin: true },
});
console.log(`ChatZonic connection helper listening on :${port}`);

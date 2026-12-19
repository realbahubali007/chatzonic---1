import { useState, useRef } from 'react';
import Icon, { Logo } from './Icons.jsx';
import { login, loginGuest } from '../core/engine.js';
import { HeroArt, ArtPrivate, ArtDirect, ArtCrowd } from './Art.jsx';
import { passwordStrength } from '../core/crypto.js';
import { cx } from '../core/utils.js';
import { readLastUser, saveLastUser } from '../core/settings.js';

const FEATURES = [
  ['lock', 'End-to-end encrypted', 'Keys are made on your device. Nobody else can read your chats.'],
  ['db', 'Zero server storage', 'Your chats live only in your browser. Clear site data and they are gone.'],
  ['zap', 'Direct peer-to-peer', 'Messages and files travel straight between friends. No middleman.'],
  ['users', 'Free to use', 'No ads, no sign-up fees, no tracking. Built for small circles of friends.'],
];

const STRENGTH = ['Too short', 'Weak', 'Okay', 'Strong', 'Excellent'];

export default function AuthPage() {
  const [mode, setMode] = useState(() => { try { const m = sessionStorage.getItem('cz-mode'); sessionStorage.removeItem('cz-mode'); return m === 'signup' ? 'signup' : 'signin'; } catch { return 'signin'; } });
  const [name, setName] = useState('');
  const [username, setUsername] = useState(readLastUser);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const submitting = useRef(false);

  const signup = mode === 'signup';
  const strength = passwordStrength(password);

  const fail = (msg) => { setError(msg); setShake(false); requestAnimationFrame(() => setShake(true)); setTimeout(() => setShake(false), 700); };

  async function submit(e, confirmNew = false) {
    e?.preventDefault();
    if (submitting.current) return;
    setError('');
    if (signup && password !== password2) return fail('Passwords do not match.');
    if (signup && !name.trim()) return fail('Enter the name your friends will see.');
    submitting.current = true; setBusy(true);
    try {
      const r = await login(username, password, { register: signup, name, confirmNew });
      if (r.needsConfirm) setConfirm(true);
      else saveLastUser(username.trim().toLowerCase());
    } catch (err) { fail(err.message || 'Something went wrong.'); setConfirm(false); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function tryGuest() {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try { await loginGuest(); } catch (err) { fail(err.message || 'Could not start a guest session.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  return (
    <div className="auth">
      <div className="auth-bg" aria-hidden="true">
        <i className="blob b1" /><i className="blob b2" /><i className="blob b3" /><i className="blob b4" />
        <i className="grid-lines" />
        <div className="flare">
          <i className="f-core" /><i className="f-streak" /><i className="f-streak v" />
          <i className="f-ghost g1" /><i className="f-ghost g2" /><i className="f-ghost g3" /><i className="f-ghost g4" />
        </div>
        <i className="noise" />
      </div>

      <div className="auth-top">
      <section className="auth-hero">
        <div className="brand-row"><Logo size={46} /><span className="brand-name">ChatZonic</span></div>
        <h1 className="hero-title">Private chat that<br /><span className="grad">keeps nothing about you.</span></h1>
        <p className="hero-sub">Free to use. Peer-to-peer. Your messages never touch a server — they live on your device and nowhere else.</p>

        <div className="hero-chat" aria-hidden="true">
          <div className="hc hc-in" style={{ '--d': '0s' }}>Did you get the photos? 📸</div>
          <div className="hc hc-out" style={{ '--d': '.9s' }}>Sending now — encrypted 🔒</div>
          <div className="hc hc-file" style={{ '--d': '1.8s' }}><Icon name="image" size={18} /> trip-final.webp <i className="bar"><b /></i></div>
          <div className="hc hc-in" style={{ '--d': '2.8s' }}>Perfect. Nobody else sees it 😌</div>
        </div>

        <ul className="features">
          {FEATURES.map(([ic, t, d], i) => (
            <li key={t} style={{ '--i': i }}>
              <span className="f-ico"><Icon name={ic} size={18} /></span>
              <div><b>{t}</b><small>{d}</small></div>
            </li>
          ))}
        </ul>
      </section>

      <section className="auth-panel">
        <form className={cx('auth-card glass', shake && 'shake')} onSubmit={submit} autoComplete="on">
          <i className="sheen" aria-hidden="true" />
          <div className="auth-tabs" style={{ '--i': signup ? 1 : 0 }}>
            <i className="tab-thumb" />
            <button type="button" className={cx(!signup && 'active')} onClick={() => { setMode('signin'); setError(''); setConfirm(false); }}>Sign in</button>
            <button type="button" className={cx(signup && 'active')} onClick={() => { setMode('signup'); setError(''); setConfirm(false); }}>Create account</button>
          </div>

          <h2 className="auth-title">{signup ? 'Create your identity' : 'Welcome back'}</h2>
          <p className="auth-sub">{signup ? 'Your username and password create your encryption keys. Nothing is sent to a server.' : 'Sign in with the username and password you chose.'}</p>

          {signup && (
            <label className="float-field">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder=" " maxLength={40} autoComplete="name" />
              <span>Display name</span>
            </label>
          )}
          <label className="float-field">
            <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} placeholder=" " maxLength={20} autoComplete="username" autoCapitalize="none" spellCheck="false" required />
            <span>Username</span>
          </label>
          <label className="float-field">
            <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder=" " autoComplete={signup ? 'new-password' : 'current-password'} required />
            <span>Password</span>
            <button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Show password"><Icon name={show ? 'eyeoff' : 'eye'} size={18} /></button>
          </label>
          {signup && (
            <>
              <div className="meter" data-s={strength}>
                <div><i /><i /><i /><i /></div>
                <small>{password ? STRENGTH[strength] : 'Use 12+ characters for the best protection'}</small>
              </div>
              <label className="float-field">
                <input type={show ? 'text' : 'password'} value={password2} onChange={(e) => setPassword2(e.target.value)} placeholder=" " autoComplete="new-password" required />
                <span>Confirm password</span>
              </label>
            </>
          )}

          {error && <div className="form-error" role="alert"><Icon name="alert" size={16} />{error}</div>}

          {confirm && (
            <div className="confirm-box">
              <Icon name="info" size={18} />
              <p>This is the first time this device has seen <b>@{username}</b>. Your password creates your identity — if it is wrong, you'll appear to friends as a different person. Chat history from other devices does not transfer.</p>
              <button type="button" className="btn primary sm" onClick={() => submit(null, true)} disabled={busy}>Yes, continue</button>
            </div>
          )}

          {!confirm && (
            <button className="btn primary big shine" disabled={busy}>
              {busy ? <><i className="spinner" />Securing keys…</> : signup ? 'Create account' : 'Sign in'}
            </button>
          )}

          <p className="fine"><Icon name="shield" size={14} /> Passwords never leave this device. If you forget yours, it cannot be recovered — that is what keeps it private.</p>

          <div className="or"><span>or</span></div>
          <button type="button" className="btn big guest-btn" onClick={tryGuest} disabled={busy} data-testid="guest-btn">
            <Icon name="users" size={18} />Try free as a guest
          </button>
          <small className="guest-note">No sign-up. Join a random chat room with up to 10 people. Nothing is saved.</small>
        </form>
      </section>
      </div>

      <AuthMore onSignup={() => { setMode('signup'); window.scrollTo?.(0, 0); document.querySelector('.auth')?.scrollTo({ top: 0, behavior: 'smooth' }); }} onGuest={tryGuest} />
    </div>
  );
}


const STEPS = [
  ['1', 'Pick a username and password', 'They create your private keys on this device. No email, no phone number.'],
  ['2', 'Find your friends', 'Type their username, or tap them in the live “who is online” list.'],
  ['3', 'Chat directly', 'Messages and files go straight between your browsers, encrypted end to end.'],
];

function AuthMore({ onSignup, onGuest }) {
  return (
    <div className="auth-more">
      <section className="showcase">
        <div className="sc-text">
          <span className="eyebrow">Private by design</span>
          <h2>Like talking in the same room — only private.</h2>
          <p>ChatZonic connects your browser straight to your friend’s. There is no account database, no message server and nothing to leak: chats live only on the devices of the people in them.</p>
          <div className="btn-row"><button className="btn primary big shine" onClick={onSignup}>Create free account</button><button className="btn big" onClick={onGuest}>Try as a guest</button></div>
        </div>
        <HeroArt />
      </section>

      <section className="cards3">
        <article className="card3"><ArtPrivate /><h3>End-to-end encrypted</h3><p>Keys are made on your device from your username and password. Not even we could read your chats.</p></article>
        <article className="card3"><ArtDirect /><h3>Direct, no middleman</h3><p>A tiny helper only introduces your browsers. Messages and files never pass through it.</p></article>
        <article className="card3"><ArtCrowd /><h3>Find people instantly</h3><p>See who is online and say hello, or hop into a random room of up to 10 people.</p></article>
      </section>

      <section className="steps">
        <h2>Ready in a minute</h2>
        <ol>{STEPS.map(([n, t, d]) => <li key={n}><b className="step-n">{n}</b><div><h4>{t}</h4><p>{d}</p></div></li>)}</ol>
      </section>

      <section className="good-to-know">
        <h2>Good to know</h2>
        <ul>
          <li><Icon name="check" size={16} />Both people need to be online at some point for a message to arrive. Until then it waits on your device and sends itself.</li>
          <li><Icon name="check" size={16} />Your history lives only in this browser. Clearing site data erases it — use Backup in Settings.</li>
          <li><Icon name="check" size={16} />Forgot your password? Nobody can reset it. That is what keeps it private.</li>
          <li><Icon name="check" size={16} />Guests can only use the random room; messages there are not saved.</li>
        </ul>
      </section>
      <footer className="auth-foot"><Logo size={22} /> ChatZonic · free, private, peer-to-peer</footer>
    </div>
  );
}

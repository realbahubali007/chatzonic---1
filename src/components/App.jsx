import { Component, Suspense, lazy, useEffect } from 'react';
import { useStore, setState } from '../core/store.js';
import { resume, cleanupGuests } from '../core/engine.js';
import { discoverHelper } from '../core/helper-discovery.js';
import RoomWindow from './RoomWindow.jsx';
import { applySettings, DEFAULT_SETTINGS, loadUIPrefs } from '../core/settings.js';
import { initFlare } from '../core/flare.js';
import AuthPage from './AuthPage.jsx';
import Sidebar from './Sidebar.jsx';
import ChatWindow from './ChatWindow.jsx';
import ContactInfo from './ContactInfo.jsx';
import Toasts from './Toasts.jsx';
const SettingsModal = lazy(() => import('./SettingsModal.jsx'));
const Modals = lazy(() => import('./Modals.jsx').then((m) => ({ default: m.ModalHost })));
import { Lightbox } from './FileViews.jsx';
import Icon, { Logo } from './Icons.jsx';

function EmptyStage() {
  return (
    <div className="stage-empty">
      <div className="empty-art"><i className="ring r1" /><i className="ring r2" /><i className="ring r3" /><Logo size={84} /></div>
      <h2>Your chats stay yours</h2>
      <p>Pick a conversation, or add a friend with their username. Everything is encrypted and stored only on this device.</p>
      <span className="chip"><Icon name="lock" size={14} />End-to-end encrypted · peer-to-peer</span>
    </div>
  );
}

function Shell() {
  const active = useStore((s) => s.activeChat);
  const modal = useStore((s) => s.ui.modal);
  return (
    <>
      <div className="app" data-view={active ? 'chat' : 'list'}>
        <Sidebar />
        <main className="stage">
          {active === '@room' ? <RoomWindow /> : active ? <ChatWindow key={active} chat={active} /> : <EmptyStage />}
          {active && active !== '@room' && <ContactInfo chat={active} />}
        </main>
      </div>
      {/* modals live outside .app: a transformed parent would break position:fixed on phones */}
      <Suspense fallback={null}>
        {modal === 'settings' && <SettingsModal />}
        {(modal === 'profile' || modal === 'add') && <Modals which={modal} />}
      </Suspense>
    </>
  );
}

export class ErrorBoundary extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error('[chatzonic] UI error', err); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="splash fail">
        <Logo size={64} />
        <h2>Something went wrong</h2>
        <p>Your chats are safe on this device. Reloading usually fixes it.</p>
        <div className="btn-row">
          <button className="btn primary" onClick={() => this.setState({ err: null })}>Try again</button>
          <button className="btn" onClick={() => location.reload()}>Reload app</button>
        </div>
      </div>
    );
  }
}

export default function App() {
  const booting = useStore((s) => s.booting);
  const session = useStore((s) => s.session);

  useEffect(() => {
    applySettings({ ...DEFAULT_SETTINGS, ...loadUIPrefs() });
    window.__czReady = true; window.__czHideFail?.();
    const stopFlare = initFlare();
    discoverHelper().catch(() => {});                       // find the connection helper while the page loads
    resume().finally(() => { setState({ booting: false }); cleanupGuests(); });
    // keep mobile browser chrome from resizing the layout
    const vv = window.visualViewport;
    const vh = () => document.documentElement.style.setProperty('--vh', (vv?.height || window.innerHeight) * 0.01 + 'px');
    vh(); window.addEventListener('resize', vh); vv?.addEventListener('resize', vh);
    // pause every CSS animation while the tab is in the background (saves battery and CPU)
    const vis = () => document.documentElement.classList.toggle('cz-hidden', document.visibilityState === 'hidden');
    vis(); document.addEventListener('visibilitychange', vis);
    return () => { stopFlare(); window.removeEventListener('resize', vh); vv?.removeEventListener('resize', vh); document.removeEventListener('visibilitychange', vis); };
  }, []);

  if (booting) return <div className="splash"><Logo size={72} /><i className="splash-bar" /></div>;
  return (
    <>
      {session ? <Shell /> : <AuthPage />}
      <Lightbox />
      <Toasts />
    </>
  );
}

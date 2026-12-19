import { createRoot } from 'react-dom/client';
import App, { ErrorBoundary } from './components/App.jsx';
import { installGuards } from './core/engine.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/animations.css';
import './styles/auth.css';
import './styles/layout.css';
import './styles/chat.css';
import './styles/modals.css';
import './styles/premium.css';
import './styles/vivid.css';
import './styles/social.css';
import './styles/home.css';

installGuards();
createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);

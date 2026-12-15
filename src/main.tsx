import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { ErrorBoundary } from './lib/ErrorBoundary';
import { installGlobalErrorHandlers } from './lib/errorLog';
import { startOutbox } from './lib/outbox';
import './styles.css';

registerSW({ immediate: true });
installGlobalErrorHandlers();
startOutbox();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary name="app" whole>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

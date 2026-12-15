import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { ErrorBoundary } from './lib/ErrorBoundary';
import { installGlobalErrorHandlers } from './lib/errorLog';
import './styles.css';

registerSW({ immediate: true });
installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary name="app" whole>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

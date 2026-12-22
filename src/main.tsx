import { enforceTopLevelWindow } from './security/frameBuster';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { I18nProvider } from './i18n/I18nContext';
import { warmPaymentChunksOnIdle } from './pwa/loadLazyChunk';
import { ThemeProvider } from './theme/ThemeContext';
import './styles/index.css';

if (!enforceTopLevelWindow()) {
  throw new Error('Blocked framed execution');
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

warmPaymentChunksOnIdle();

createRoot(rootEl).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);

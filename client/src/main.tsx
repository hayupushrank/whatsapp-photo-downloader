import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UiModeProvider } from './context/UiModeContext';
import { I18nProvider } from './i18n/I18nContext';
import { triggerChunkReloadOnce } from './utils/lazyWithRetry';

window.addEventListener('vite:preloadError', (event) => {
    if (triggerChunkReloadOnce()) {
        event.preventDefault();
    }
});

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <ErrorBoundary>
            <I18nProvider>
                <UiModeProvider>
                    <App />
                </UiModeProvider>
            </I18nProvider>
        </ErrorBoundary>
    </StrictMode>
);

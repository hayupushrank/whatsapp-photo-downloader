import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { triggerChunkReloadOnce } from './utils/lazyWithRetry';

window.addEventListener('vite:preloadError', (event) => {
    if (triggerChunkReloadOnce()) {
        event.preventDefault();
    }
});

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <ErrorBoundary>
            <App />
        </ErrorBoundary>
    </StrictMode>
);

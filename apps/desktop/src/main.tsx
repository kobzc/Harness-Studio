import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/inter-tight';
import '@fontsource-variable/jetbrains-mono';
import { App } from './App';
import './index.css';
import { useUiStore } from './store/ui';
import { readStoredTheme } from './theme/theme';

// Seed the store from the pre-paint mirror so the first React render matches the painted theme;
// the core settings (source of truth) replace it once hydrated in App.
const storedTheme = readStoredTheme();
useUiStore.setState({ theme: storedTheme.mode, themeName: storedTheme.name });

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

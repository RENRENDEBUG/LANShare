import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource-variable/inter';
import './styles/index.css';
import App from './App';
import { useAppStore } from './stores/app-store';
import { applyLanguage, applyTheme } from './utils/theme';

const initial = useAppStore.getState();
applyTheme(initial.theme);
applyLanguage(initial.language);

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root was not found');

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

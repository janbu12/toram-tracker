import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { initializeTheme } from './theme.js';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Elemen root tidak ditemukan.');
initializeTheme();
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

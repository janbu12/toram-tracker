import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applyColorTheme, readSavedColorTheme } from './lib/colorTheme.js';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Elemen #root tidak ditemukan di index.html.');

applyColorTheme(readSavedColorTheme());

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

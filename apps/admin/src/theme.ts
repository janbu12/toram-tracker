const STORAGE_KEY = 'toram-color-theme';
export const THEME_OPTIONS = [
  { id: 'terminal', name: 'Terminal', color: '#4ade80', bg: '#0f172a' },
  { id: 'ocean', name: 'Samudra', color: '#60a5fa', bg: '#0b1220' },
  { id: 'violet', name: 'Violet', color: '#a78bfa', bg: '#14111f' },
] as const;

export type Theme = (typeof THEME_OPTIONS)[number]['id'];

function isTheme(value: string | null): value is Theme {
  return value !== null && THEME_OPTIONS.some((t) => t.id === value);
}

export function readTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isTheme(saved) ? saved : 'terminal';
  } catch {
    return 'terminal';
  }
}

export function applyTheme(value: string | null): void {
  const theme: Theme = isTheme(value) ? value : 'terminal';
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const found = THEME_OPTIONS.find((t) => t.id === theme);
  if (meta && found) meta.content = found.bg;
}

export function saveTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // abaikan
  }
}

export function initializeTheme(): () => void {
  try {
    applyTheme(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    applyTheme(null);
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) applyTheme(event.newValue);
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

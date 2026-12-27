const STORAGE_KEY = 'toram-color-theme';
const THEMES = {
  terminal: '#0f172a',
  ocean: '#0b1220',
  violet: '#14111f',
} as const;

type Theme = keyof typeof THEMES;

function isTheme(value: string | null): value is Theme {
  return value !== null && Object.hasOwn(THEMES, value);
}

function applyTheme(value: string | null): void {
  const theme = isTheme(value) ? value : 'terminal';
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEMES[theme];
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

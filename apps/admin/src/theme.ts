const STORAGE_KEY = 'toram-color-theme';
const THEMES = {
  monochrome: '#18181b',
  ocean: '#2563eb',
  forest: '#15803d',
  sunset: '#c2410c',
} as const;

type Theme = keyof typeof THEMES;

function isTheme(value: string | null): value is Theme {
  return value !== null && Object.hasOwn(THEMES, value);
}

function applyTheme(value: string | null): void {
  const theme = isTheme(value) ? value : 'monochrome';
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

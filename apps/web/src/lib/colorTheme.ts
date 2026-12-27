export const COLOR_THEME_STORAGE_KEY = 'toram-color-theme';
export const DEFAULT_COLOR_THEME = 'terminal';

export const COLOR_THEMES = [
  { id: 'terminal', name: 'Terminal', description: 'Hijau fosfor di navy gelap', color: '#4ade80', background: '#0f172a' },
  { id: 'ocean', name: 'Samudra', description: 'Biru yang tenang', color: '#60a5fa', background: '#0b1220' },
  { id: 'violet', name: 'Violet', description: 'Ungu yang lembut', color: '#a78bfa', background: '#14111f' },
] as const;

export type ColorTheme = (typeof COLOR_THEMES)[number]['id'];

export function isColorTheme(value: string | null): value is ColorTheme {
  return COLOR_THEMES.some((theme) => theme.id === value);
}

export function readSavedColorTheme(): ColorTheme {
  try {
    const saved = window.localStorage.getItem(COLOR_THEME_STORAGE_KEY);
    return isColorTheme(saved) ? saved : DEFAULT_COLOR_THEME;
  } catch {
    return DEFAULT_COLOR_THEME;
  }
}

export function applyColorTheme(theme: ColorTheme): void {
  document.documentElement.dataset.theme = theme;
  const selected = COLOR_THEMES.find((option) => option.id === theme);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (selected && meta) meta.content = selected.background;
}

export function saveColorTheme(theme: ColorTheme): void {
  applyColorTheme(theme);
  window.localStorage.setItem(COLOR_THEME_STORAGE_KEY, theme);
}

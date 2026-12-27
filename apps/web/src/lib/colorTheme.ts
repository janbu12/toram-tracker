export const COLOR_THEME_STORAGE_KEY = 'toram-color-theme';
export const DEFAULT_COLOR_THEME = 'monochrome';

export const COLOR_THEMES = [
  { id: 'monochrome', name: 'Monokrom', description: 'Hitam dan abu-abu', color: '#18181b' },
  { id: 'ocean', name: 'Samudra', description: 'Biru yang tenang', color: '#2563eb' },
  { id: 'forest', name: 'Hutan', description: 'Hijau yang natural', color: '#15803d' },
  { id: 'sunset', name: 'Senja', description: 'Oranye yang hangat', color: '#c2410c' },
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
  if (selected && meta) meta.content = selected.color;
}

export function saveColorTheme(theme: ColorTheme): void {
  applyColorTheme(theme);
  window.localStorage.setItem(COLOR_THEME_STORAGE_KEY, theme);
}

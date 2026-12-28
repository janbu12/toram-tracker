import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icons.js';
import {
  applyColorTheme,
  COLOR_THEME_STORAGE_KEY,
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  isColorTheme,
  readSavedColorTheme,
  saveColorTheme,
} from '../lib/colorTheme.js';
import type { ColorTheme } from '../lib/colorTheme.js';
import { useAppStore } from '../store/appStore.js';

export function useColorTheme(): [ColorTheme, (theme: ColorTheme) => void] {
  const toast = useAppStore((s) => s.toast);
  const [theme, setTheme] = useState<ColorTheme>(() => readSavedColorTheme());

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== COLOR_THEME_STORAGE_KEY) return;
      const next = isColorTheme(event.newValue) ? event.newValue : DEFAULT_COLOR_THEME;
      setTheme(next);
      applyColorTheme(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function choose(next: ColorTheme) {
    setTheme(next);
    try {
      saveColorTheme(next);
    } catch {
      applyColorTheme(next);
      toast('Tema diterapkan, tetapi tidak dapat disimpan di perangkat ini.', 'error');
    }
  }

  return [theme, choose];
}

/**
 * Pemilih tema cepat (popover) yang bisa diletakkan di topbar/header.
 */
export function ThemePopover({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useColorTheme();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = COLOR_THEMES.find((item) => item.id === theme) ?? COLOR_THEMES[0];

  return (
    <div className="theme-pop-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`theme-trigger${compact ? ' is-compact' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Ganti tema warna (sekarang ${current.name})`}
        onClick={() => setOpen((prev) => !prev)}
        data-testid="quick-theme-trigger"
      >
        <span className={`theme-dot theme-swatch-${current.id}`} aria-hidden="true" />
        {compact ? <Icon name="palette" size={16} /> : <span>{current.name}</span>}
      </button>
      {open ? (
        <div className="theme-popover" role="menu" aria-label="Pilih tema warna" data-testid="quick-theme-menu">
          <div className="theme-pop-title">Tema warna</div>
          {COLOR_THEMES.map((option) => {
            const active = option.id === theme;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`theme-pop-item${active ? ' active' : ''}`}
                onClick={() => {
                  setTheme(option.id);
                  setOpen(false);
                }}
                data-testid={`quick-theme-${option.id}`}
              >
                <span className={`theme-dot theme-swatch-${option.id}`} aria-hidden="true" />
                <span className="theme-pop-copy">
                  <span className="strong">{option.name}</span>
                  <span className="tiny muted">{option.description}</span>
                </span>
                {active ? <Icon name="check" size={15} className="theme-pop-check" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Strip pemilih tema 3 tombol untuk diletakkan di sidebar atau sheet menu mobile.
 */
export function ThemeStrip() {
  const [theme, setTheme] = useColorTheme();
  return (
    <div className="theme-strip" role="radiogroup" aria-label="Tema warna">
      {COLOR_THEMES.map((option) => {
        const active = option.id === theme;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            className={`theme-strip-btn${active ? ' active' : ''}`}
            onClick={() => setTheme(option.id)}
            title={`${option.name} — ${option.description}`}
            data-testid={`strip-theme-${option.id}`}
          >
            <span className={`theme-dot theme-swatch-${option.id}`} aria-hidden="true" />
            <span>{option.name}</span>
          </button>
        );
      })}
    </div>
  );
}

import { useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  displayItemType,
  formatSourcesSummary,
  itemAltName,
  itemDisplayName,
  searchItems,
} from '@toram/core';
import type { ItemOrigin, LocalItem } from '@toram/core';
import { Icon } from './Icons.js';
import { Badge, Button, Field } from './ui.js';
import { itemHasStack, useAppStore } from '../store/appStore.js';

/* ------------------------------------------------------------------ */
/* Komponen tampilan item kecil                                        */
/* ------------------------------------------------------------------ */

function initialsOf(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return (words[0] ?? '?').slice(0, 2).toUpperCase();
  return `${(words[0] ?? '?').charAt(0)}${(words[1] ?? '').charAt(0)}`.toUpperCase();
}

export function ItemAvatar({ name, origin = 'seed', size }: { name: string; origin?: ItemOrigin; size?: number }) {
  const cls = origin === 'private' ? 'violet' : origin === 'community' ? 'amber' : '';
  const style = size !== undefined ? { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) } : undefined;
  return (
    <span className={`item-avatar ${cls}`} style={style} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
}

export function OriginBadge({ origin }: { origin: ItemOrigin }) {
  if (origin === 'community') return <Badge tone="amber">Komunitas</Badge>;
  if (origin === 'private') return <Badge tone="violet">Lama</Badge>;
  return null;
}

export function StackBadge({ stackSize }: { stackSize: number | null }) {
  return stackSize !== null ? (
    <Badge tone="slate" title={`Satu stack berisi ${stackSize} item`}>
      {stackSize} item/stk
    </Badge>
  ) : (
    <Badge tone="amber" title="Ukuran stack belum diatur">
      Stack belum diatur
    </Badge>
  );
}

/** Baca bahasa tampilan dari store. */
export function useLanguage(): 'id' | 'en' {
  return useAppStore((s) => s.settings.language);
}

/** Nama item sesuai bahasa tampilan (Indonesia bila tersedia, jika tidak Inggris). */
export function ItemName({ item, className }: { item: { name: string; nameId?: string | null }; className?: string }) {
  const language = useLanguage();
  return <span className={className}>{itemDisplayName(item, language)}</span>;
}

/** Baris ringkas nama, tipe, stack, dan sumber item untuk daftar/pilihan. */
export function ItemMeta({ item }: { item: Pick<LocalItem, 'name' | 'nameId' | 'type' | 'stackSize' | 'sources'> }) {
  const language = useAppStore((s) => s.settings.language);
  const alt = itemAltName(item, language);
  return (
    <span className="opt-meta" style={{ display: 'block' }}>
      {alt ? (
        <>
          <span className="muted">{alt}</span> ·{' '}
        </>
      ) : null}
      {displayItemType(item.type)} · {item.stackSize !== null ? `${item.stackSize} item/stk` : 'stack belum diatur'} ·{' '}
      {formatSourcesSummary(item.sources)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Pemilih item                                                        */
/* ------------------------------------------------------------------ */

export interface ItemPickerProps {
  value: number | null;
  onChange: (itemId: number | null) => void;
  label?: ReactNode;
  hint?: ReactNode;
  /** Sembunyikan tombol "Ganti" (mis. item terkunci oleh pesanan). */
  locked?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  error?: string | null;
  optional?: boolean;
  testId?: string;
}

export function ItemPicker({
  value,
  onChange,
  label = 'Item',
  hint,
  locked = false,
  disabled = false,
  autoFocus = false,
  error,
  optional,
  testId,
}: ItemPickerProps) {
  const items = useAppStore((s) => s.items);
  const language = useAppStore((s) => s.settings.language);
  const favoriteItemIds = useAppStore((s) => s.settings.favoriteItemIds);
  const favoriteSet = useMemo(() => new Set(favoriteItemIds ?? []), [favoriteItemIds]);
  const searchId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const selected = value !== null ? items.find((item) => item.id === value) ?? null : null;
  const missingSelected = value !== null && selected === null;

  const found = useMemo(
    () => searchItems(items, query, 31, language, favoriteItemIds),
    [items, query, language, favoriteItemIds],
  );
  const results = useMemo(() => found.slice(0, 30), [found]);
  const truncated = found.length > 30;
  const trimmedQuery = query.trim();

  function select(item: LocalItem) {
    onChange(item.id);
    setQuery('');
  }

  function changeSelection() {
    onChange(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  return (
    <Field label={label} htmlFor={searchId} hint={hint} error={error} optional={optional}>
      {selected ? (
        <div className="picker-box">
          <div className="picker-selected" data-testid={testId ? `${testId}-selected` : 'item-selected'} data-item-id={selected.id}>
            <ItemAvatar name={itemDisplayName(selected, language)} origin={selected.origin} />
            <div className="grow">
              <div className="strong wrap-anywhere">{itemDisplayName(selected, language)}</div>
              <ItemMeta item={selected} />
            </div>
            <OriginBadge origin={selected.origin} />
            {!locked ? (
              <Button size="sm" variant="ghost" icon="edit" onClick={changeSelection} disabled={disabled}>
                Ganti
              </Button>
            ) : null}
          </div>
          {!itemHasStack(selected) ? (
            <div className="hint warn" data-testid="item-no-stack-hint">
              <Icon name="alert" size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              Ukuran stack item ini belum ada di database. Kamu tetap bisa mencatat farming atau membuat pesanan dengan
              ukuran stack khusus pesanan; untuk transfer dan pengiriman, ajukan perubahan ukuran stack lewat halaman Item
              dulu.
            </div>
          ) : null}
        </div>
      ) : missingSelected ? (
        <div className="picker-box">
          <div className="picker-selected">
            <div className="grow small">Item yang dipilih tidak ditemukan di katalog perangkat ini.</div>
            {!locked ? (
              <Button size="sm" variant="ghost" icon="edit" onClick={changeSelection} disabled={disabled}>
                Ganti
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="picker-box">
          <div className="search-bar">
            <span className="search-icon">
              <Icon name="search" size={18} />
            </span>
            <input
              ref={inputRef}
              id={searchId}
              className="input"
              type="search"
              autoComplete="off"
              spellCheck={false}
              placeholder="Cari nama item (Inggris / Indonesia)…"
              value={query}
              disabled={disabled}
              autoFocus={autoFocus}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const first = results[0];
                  if (first) select(first);
                }
              }}
              data-testid={testId ? `${testId}-search` : 'item-search'}
            />
          </div>
          {trimmedQuery && results.length > 0 ? (
            <div className="hint">
              {truncated
                ? `Menampilkan 30 hasil teratas untuk “${trimmedQuery}” — persempit kata kunci untuk melihat yang lain.`
                : `${results.length} hasil untuk “${trimmedQuery}”.`}
            </div>
          ) : null}
          <div className="picker-results" aria-label="Hasil pencarian item">
            {results.length === 0 ? (
              <div className="picker-empty">
                {trimmedQuery ? (
                  <>
                    Tidak ada item yang cocok dengan <b>“{trimmedQuery}”</b>.
                    <br />
                    Coba kata kunci lain, atau usulkan item baru lewat halaman Item.
                  </>
                ) : (
                  <>
                    Ketik nama item untuk mencari di katalog ({items.length.toLocaleString('id-ID')} item).
                    <br />
                    Pencarian mencocokkan nama Inggris dan Indonesia.
                  </>
                )}
              </div>
            ) : (
              results.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="picker-option"
                  onClick={() => select(item)}
                  data-testid={testId ? `${testId}-option` : 'item-option'}
                  data-item-id={item.id}
                >
                  <ItemAvatar name={itemDisplayName(item, language)} origin={item.origin} />
                  <span className="opt-main">
                    <span className="opt-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      {favoriteSet.has(item.id) ? (
                        <Icon name="star" size={13} filled className="fav-star-inline" />
                      ) : null}
                      <span>{itemDisplayName(item, language)}</span>
                    </span>
                    <ItemMeta item={item} />
                  </span>
                  <OriginBadge origin={item.origin} />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </Field>
  );
}

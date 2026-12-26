import { useId } from 'react';
import { LIMITS } from '@toram/core';
import type { ItemSource } from '@toram/core';
import { Button, Field } from './ui.js';

/* ------------------------------------------------------------------ */
/* Nilai formulir item                                                 */
/* ------------------------------------------------------------------ */

export interface SourceDraft {
  monster: string;
  level: string;
  map: string;
}

export interface ItemFieldsValue {
  /** Nama Inggris. */
  name: string;
  /** Nama Indonesia (opsional). */
  nameId: string;
  type: string;
  /** Isian ukuran stack; string kosong berarti belum diisi. */
  stackSize: string;
  processMaterial: string;
  processPoint: string;
  sellPrice: string;
  sources: SourceDraft[];
}

export interface ParsedItemFields {
  name: string;
  nameId: string | null;
  type: string;
  /** null bila isian stack kosong. */
  stackSize: number | null;
  processMaterial: string | null;
  processPoint: number | null;
  sellPrice: number | null;
  sources: ItemSource[];
}

export type ParseItemFieldsResult = { ok: true; value: ParsedItemFields } | { ok: false; error: string };

export const ITEM_TYPE_SUGGESTIONS: readonly string[] = [
  'Material',
  'Usable',
  'Additional',
  'Special',
  'Armor',
  'Shield',
  '1 Handed Sword',
  '2 Handed Sword',
  'Bow',
  'Bowgun',
  'Staff',
  'Magic Device',
  'Knuckles',
  'Halberd',
  'Katana',
  'Dagger',
  'Arrow',
  'Normal Crysta',
  'Armor Crysta',
  'Weapon Crysta',
  'Additional Crysta',
  'Special Crysta',
  'Enhancer Crysta (red)',
  'Enhancer Crysta (blue)',
  'Enhancer Crysta (green)',
  'Enhancer Crysta (yellow)',
  'Gem',
  'Registlet',
  'Refinement Support',
  'Unknown',
];

export function emptyItemFields(): ItemFieldsValue {
  return {
    name: '',
    nameId: '',
    type: '',
    stackSize: '',
    processMaterial: '',
    processPoint: '',
    sellPrice: '',
    sources: [],
  };
}

export function itemToFields(item: {
  name: string;
  nameId?: string | null;
  type: string;
  stackSize: number | null;
  processMaterial?: string | null;
  processPoint?: number | null;
  sellPrice?: number | null;
  sources: readonly ItemSource[];
}): ItemFieldsValue {
  return {
    name: item.name,
    nameId: item.nameId ?? '',
    type: item.type,
    stackSize: item.stackSize !== null ? String(item.stackSize) : '',
    processMaterial: item.processMaterial ?? '',
    processPoint: item.processPoint !== null && item.processPoint !== undefined ? String(item.processPoint) : '',
    sellPrice: item.sellPrice !== null && item.sellPrice !== undefined ? String(item.sellPrice) : '',
    sources: item.sources.map((source) => ({
      monster: source.monster ?? '',
      level: source.level !== null && source.level !== undefined ? String(source.level) : '',
      map: source.map ?? '',
    })),
  };
}

export function emptySourceDraft(): SourceDraft {
  return { monster: '', level: '', map: '' };
}

function parseOptionalInt(
  raw: string,
  options: { min: number; max: number; label: string },
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < options.min || parsed > options.max) {
    return { ok: false, error: `${options.label} harus bilangan bulat ${options.min}–${options.max}.` };
  }
  return { ok: true, value: parsed };
}

/**
 * Validasi isian item dan ubah menjadi bentuk data domain.
 * `stackRequired` mewajibkan ukuran stack (default false untuk usulan baru v0.4:
 * stack boleh dikosongkan bila belum tahu).
 */
export function parseItemFields(value: ItemFieldsValue, options: { stackRequired: boolean }): ParseItemFieldsResult {
  const name = value.name.trim();
  if (name.length < LIMITS.itemNameMin) {
    return { ok: false, error: `Nama Inggris minimal ${LIMITS.itemNameMin} karakter.` };
  }
  if (name.length > LIMITS.itemNameMax) {
    return { ok: false, error: `Nama Inggris maksimal ${LIMITS.itemNameMax} karakter.` };
  }

  const nameIdRaw = value.nameId.trim();
  if (nameIdRaw !== '' && (nameIdRaw.length < LIMITS.itemNameMin || nameIdRaw.length > LIMITS.itemNameMax)) {
    return {
      ok: false,
      error: `Nama Indonesia harus ${LIMITS.itemNameMin}–${LIMITS.itemNameMax} karakter, atau kosongkan bila belum ada.`,
    };
  }

  const type = value.type.trim();
  if (type.length < 1) return { ok: false, error: 'Tipe item wajib diisi.' };
  if (type.length > LIMITS.itemTypeMax) {
    return { ok: false, error: `Tipe item maksimal ${LIMITS.itemTypeMax} karakter.` };
  }

  const rawStack = value.stackSize.trim();
  let stackSize: number | null = null;
  if (rawStack === '') {
    if (options.stackRequired) {
      return { ok: false, error: 'Ukuran stack wajib diisi (bilangan bulat 1–9999).' };
    }
  } else {
    const parsed = Number(rawStack);
    if (!Number.isInteger(parsed) || parsed < LIMITS.itemStackSizeMin || parsed > LIMITS.itemStackSizeMax) {
      return {
        ok: false,
        error: `Ukuran stack harus bilangan bulat ${LIMITS.itemStackSizeMin}–${LIMITS.itemStackSizeMax}.`,
      };
    }
    stackSize = parsed;
  }

  const processMaterialRaw = value.processMaterial.trim();
  if (processMaterialRaw.length > LIMITS.itemTypeMax) {
    return { ok: false, error: `Jenis proses maksimal ${LIMITS.itemTypeMax} karakter.` };
  }

  const processPoint = parseOptionalInt(value.processPoint, {
    min: 0,
    max: 1_000_000,
    label: 'Poin proses',
  });
  if (!processPoint.ok) return processPoint;

  const sellPrice = parseOptionalInt(value.sellPrice, {
    min: -1,
    max: 1_000_000_000,
    label: 'Harga jual',
  });
  if (!sellPrice.ok) return sellPrice;

  if (value.sources.length > LIMITS.itemSourcesMax) {
    return { ok: false, error: `Maksimal ${LIMITS.itemSourcesMax} sumber drop.` };
  }
  const sources: ItemSource[] = [];
  for (const draft of value.sources) {
    const monster = draft.monster.trim();
    const map = draft.map.trim();
    const rawLevel = draft.level.trim();
    if (monster.length > LIMITS.itemSourceFieldMax) {
      return { ok: false, error: `Nama monster maksimal ${LIMITS.itemSourceFieldMax} karakter.` };
    }
    if (map.length > LIMITS.itemSourceFieldMax) {
      return { ok: false, error: `Nama map maksimal ${LIMITS.itemSourceFieldMax} karakter.` };
    }
    let level: number | null = null;
    if (rawLevel !== '') {
      const parsedLevel = Number(rawLevel);
      if (!Number.isInteger(parsedLevel) || parsedLevel < 0 || parsedLevel > 1_000_000) {
        return { ok: false, error: 'Level monster harus bilangan bulat 0 atau lebih.' };
      }
      level = parsedLevel;
    }
    if (monster === '' && map === '' && level === null) continue;
    sources.push({
      monster: monster === '' ? null : monster,
      level,
      map: map === '' ? null : map,
    });
  }

  return {
    ok: true,
    value: {
      name,
      nameId: nameIdRaw === '' ? null : nameIdRaw,
      type,
      stackSize,
      processMaterial: processMaterialRaw === '' ? null : processMaterialRaw,
      processPoint: processPoint.value,
      sellPrice: sellPrice.value,
      sources,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Editor field item                                                   */
/* ------------------------------------------------------------------ */

export interface ItemFieldsEditorProps {
  value: ItemFieldsValue;
  onChange: (next: ItemFieldsValue) => void;
  /** Ukuran stack wajib diisi. */
  stackRequired?: boolean;
  /** Keterangan tambahan di bawah isian ukuran stack. */
  stackHint?: string;
  disabled?: boolean;
  /** Awalan id unik agar beberapa editor bisa hidup berdampingan. */
  idPrefix?: string;
}

/**
 * Formulir metadata item dua bahasa: nama Inggris, nama Indonesia, tipe,
 * ukuran stack, jenis & poin proses, harga jual NPC, dan sumber drop.
 */
export function ItemFieldsEditor({
  value,
  onChange,
  stackRequired = false,
  stackHint,
  disabled = false,
  idPrefix,
}: ItemFieldsEditorProps) {
  const autoId = useId();
  const prefix = idPrefix ?? autoId;
  const datalistId = `${prefix}-type-list`;

  function patch(partial: Partial<ItemFieldsValue>) {
    onChange({ ...value, ...partial });
  }

  function updateSource(index: number, partial: Partial<SourceDraft>) {
    onChange({
      ...value,
      sources: value.sources.map((source, i) => (i === index ? { ...source, ...partial } : source)),
    });
  }

  function addSource() {
    if (value.sources.length >= LIMITS.itemSourcesMax) return;
    onChange({ ...value, sources: [...value.sources, emptySourceDraft()] });
  }

  function removeSource(index: number) {
    onChange({ ...value, sources: value.sources.filter((_, i) => i !== index) });
  }

  return (
    <div className="stack">
      <div className="form-grid cols-2">
        <Field label="Nama Inggris" htmlFor={`${prefix}-name`} hint="Nama item persis seperti di game versi Inggris.">
          <input
            id={`${prefix}-name`}
            className="input"
            type="text"
            maxLength={LIMITS.itemNameMax}
            value={value.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder="mis. Book of Dancer"
            autoComplete="off"
            disabled={disabled}
            data-testid="item-field-name"
          />
        </Field>
        <Field
          label="Nama Indonesia"
          htmlFor={`${prefix}-nameid`}
          optional
          hint="Nama dari Toram Nexus bila ada. Boleh dikosongkan; pemain akan melihat nama Inggris."
        >
          <input
            id={`${prefix}-nameid`}
            className="input"
            type="text"
            maxLength={LIMITS.itemNameMax}
            value={value.nameId}
            onChange={(event) => patch({ nameId: event.target.value })}
            placeholder="mis. Buku Penari"
            autoComplete="off"
            disabled={disabled}
            data-testid="item-field-nameid"
          />
        </Field>
      </div>

      <div className="form-grid cols-2">
        <Field label="Tipe item" htmlFor={`${prefix}-type`} hint="Pilih dari daftar atau ketik tipe lain.">
          <input
            id={`${prefix}-type`}
            className="input"
            type="text"
            list={datalistId}
            maxLength={LIMITS.itemTypeMax}
            value={value.type}
            onChange={(event) => patch({ type: event.target.value })}
            placeholder="mis. Material"
            autoComplete="off"
            disabled={disabled}
            data-testid="item-field-type"
          />
          <datalist id={datalistId}>
            {ITEM_TYPE_SUGGESTIONS.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
        </Field>

        <Field
          label="Ukuran stack (item per stk)"
          htmlFor={`${prefix}-stack`}
          optional={!stackRequired}
          hint={stackHint ?? (stackRequired ? 'Wajib diisi, mis. 99.' : 'Kosongkan bila belum tahu.')}
        >
          <input
            id={`${prefix}-stack`}
            className="input"
            type="number"
            inputMode="numeric"
            min={LIMITS.itemStackSizeMin}
            max={LIMITS.itemStackSizeMax}
            step={1}
            value={value.stackSize}
            onChange={(event) => patch({ stackSize: event.target.value })}
            placeholder="mis. 99"
            disabled={disabled}
            data-testid="item-field-stack"
          />
        </Field>
      </div>

      <div className="form-grid cols-3">
        <Field label="Jenis proses (material)" htmlFor={`${prefix}-process-material`} optional hint="Mis. Metal, Cloth, Wood.">
          <input
            id={`${prefix}-process-material`}
            className="input"
            type="text"
            maxLength={LIMITS.itemTypeMax}
            value={value.processMaterial}
            onChange={(event) => patch({ processMaterial: event.target.value })}
            placeholder="mis. Metal"
            autoComplete="off"
            disabled={disabled}
            data-testid="item-field-process-material"
          />
        </Field>
        <Field label="Poin proses" htmlFor={`${prefix}-process-point`} optional>
          <input
            id={`${prefix}-process-point`}
            className="input"
            type="number"
            inputMode="numeric"
            min={0}
            max={1_000_000}
            step={1}
            value={value.processPoint}
            onChange={(event) => patch({ processPoint: event.target.value })}
            placeholder="mis. 25"
            disabled={disabled}
            data-testid="item-field-process-point"
          />
        </Field>
        <Field label="Harga jual NPC (spina)" htmlFor={`${prefix}-sell-price`} optional hint="-1 bila tidak bisa dijual.">
          <input
            id={`${prefix}-sell-price`}
            className="input"
            type="number"
            inputMode="numeric"
            min={-1}
            max={1_000_000_000}
            step={1}
            value={value.sellPrice}
            onChange={(event) => patch({ sellPrice: event.target.value })}
            placeholder="mis. 1200"
            disabled={disabled}
            data-testid="item-field-sell-price"
          />
        </Field>
      </div>

      <div className="field">
        <div className="row-between wrap gap-sm">
          <span className="field-label" style={{ margin: 0 }}>
            Sumber drop <span className="optional">(opsional)</span>
          </span>
          <Button
            size="sm"
            variant="soft"
            icon="plus"
            onClick={addSource}
            disabled={disabled || value.sources.length >= LIMITS.itemSourcesMax}
            data-testid="item-field-add-source"
          >
            Tambah sumber
          </Button>
        </div>
        <div className="hint">
          Isi monster, level, dan/atau map. Maksimal {LIMITS.itemSourcesMax} sumber; baris kosong diabaikan.
        </div>
        {value.sources.length === 0 ? (
          <div className="small muted">Belum ada sumber drop.</div>
        ) : (
          <div className="stack-sm">
            {value.sources.map((source, index) => (
              <div key={index} className="form-grid" style={{ gridTemplateColumns: '1.3fr 0.6fr 1.1fr auto', alignItems: 'end' }}>
                <input
                  className="input input-sm"
                  type="text"
                  maxLength={LIMITS.itemSourceFieldMax}
                  value={source.monster}
                  onChange={(event) => updateSource(index, { monster: event.target.value })}
                  placeholder="Monster"
                  aria-label={`Monster sumber ${index + 1}`}
                  autoComplete="off"
                  disabled={disabled}
                  data-testid={`item-field-source-monster-${index}`}
                />
                <input
                  className="input input-sm"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={source.level}
                  onChange={(event) => updateSource(index, { level: event.target.value })}
                  placeholder="Lv"
                  aria-label={`Level monster sumber ${index + 1}`}
                  disabled={disabled}
                  data-testid={`item-field-source-level-${index}`}
                />
                <input
                  className="input input-sm"
                  type="text"
                  maxLength={LIMITS.itemSourceFieldMax}
                  value={source.map}
                  onChange={(event) => updateSource(index, { map: event.target.value })}
                  placeholder="Map"
                  aria-label={`Map sumber ${index + 1}`}
                  autoComplete="off"
                  disabled={disabled}
                  data-testid={`item-field-source-map-${index}`}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  onClick={() => removeSource(index)}
                  disabled={disabled}
                  aria-label={`Hapus sumber ${index + 1}`}
                >
                  <span className="sr-only">Hapus</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

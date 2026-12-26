import type { SeedItem } from '@toram/core';
import seedUrl from '../generated/seed-items.json?url';

type CompactSource = [string | null, number | null, string | null];
type CompactItem = [
  number,
  string,
  string | null,
  number | null,
  string,
  string | null,
  number | null,
  number | null,
  number | null,
  CompactSource[],
];

interface CompactSeedPayload {
  version: number;
  count: number;
  items: CompactItem[];
}

let cache: SeedItem[] | null = null;

/** Muat katalog seed bawaan (aset statis yang ikut di-precache service worker). */
export async function fetchSeedItems(): Promise<SeedItem[]> {
  if (cache) return cache;
  const response = await fetch(seedUrl);
  if (!response.ok) throw new Error(`Gagal memuat katalog seed bawaan (HTTP ${response.status}).`);
  const payload = (await response.json()) as CompactSeedPayload;
  if (!payload || !Array.isArray(payload.items)) throw new Error('Format katalog seed tidak dikenal.');
  cache = payload.items.map(
    ([id, name, nameId, nexusId, type, processMaterial, processPoint, sellPrice, stackSize, sources]) => ({
      id,
      name,
      nameId: nameId ?? null,
      nexusId: nexusId ?? null,
      type,
      processMaterial,
      processPoint,
      sellPrice,
      stackSize,
      sources: sources.map(([monster, level, map]) => ({ monster, level, map })),
    }),
  );
  return cache;
}

/** Hanya untuk pengujian: kosongkan cache seed. */
export function clearSeedCacheForTests(): void {
  cache = null;
}

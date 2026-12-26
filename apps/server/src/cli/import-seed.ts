import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { openDb } from '../db.js';
import { getGameDataCounts, importGameData, importSeedItems } from '../seed.js';

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

function main(): void {
  const args = process.argv.slice(2);
  const config = loadConfig();
  const file = path.resolve(argValue(args, '--file') ?? config.seedFile);
  if (!fs.existsSync(file)) {
    console.error(`File seed tidak ditemukan: ${file}`);
    process.exitCode = 1;
    return;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`Gagal membaca JSON seed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }

  const db = openDb(config.dbPath);
  try {
    const stats = importSeedItems(db, raw, new Date().toISOString(), { removeMissingSeed: true });
    const forceGame = args.includes('--force-game-data');
    importGameData(db, config.gameDataDir, forceGame);
    const counts = getGameDataCounts(db);
    console.log(`Database : ${config.dbPath}`);
    console.log(`File seed: ${file}`);
    console.log(`Item     : ${stats.total} valid, ${stats.invalid} tidak valid`);
    console.log(`Hasil    : ${stats.inserted} baru, ${stats.updated} diperbarui, ${stats.skipped} dilewati`);
    console.log(`Versi katalog: ${stats.version}`);
    console.log(`Data game: ${counts.monsters} monster, ${counts.maps} map, ${counts.details} detail, ${counts.referenceKeys} referensi`);
  } finally {
    db.close();
  }
}

main();

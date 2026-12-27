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

async function main(): Promise<void> {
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

  const db = openDb(config.dbPath, config.databaseUrl);
  try {
    const stats = await importSeedItems(db, raw, new Date().toISOString(), { removeMissingSeed: true });
    const forceGame = args.includes('--force-game-data');
    await importGameData(db, config.gameDataDir, forceGame);
    const counts = await getGameDataCounts(db);
    console.log(`Database : ${config.databaseDriver}`);
    console.log(`File seed: ${file}`);
    console.log(`Item     : ${stats.total} valid, ${stats.invalid} tidak valid`);
    console.log(`Hasil    : ${stats.inserted} baru, ${stats.updated} diperbarui, ${stats.skipped} dilewati`);
    console.log(`Versi katalog: ${stats.version}`);
    console.log(`Data game: ${counts.monsters} monster, ${counts.maps} map, ${counts.details} detail, ${counts.referenceKeys} referensi`);
  } finally {
    await db.close();
  }
}

main();

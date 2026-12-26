import fs from 'node:fs';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { countItems, getGameDataCounts, importGameData, importSeedItems } from './seed.js';
import { HttpError } from './errors.js';

/**
 * Impor seed & data game pendukung sekali saat database masih kosong. Bila
 * file seed tidak ada, server tetap berjalan (katalog bisa diisi lewat CLI
 * `seed:import`).
 */
function ensureSeedImported(
  db: ReturnType<typeof buildApp>['db'],
  config: ReturnType<typeof loadConfig>,
  logger: { info: (msg: string) => void; warn: (msg: string) => void },
): void {
  const before = countItems(db).total;
  if (before === 0) {
    if (!fs.existsSync(config.seedFile)) {
      logger.warn(`Seed file tidak ditemukan (${config.seedFile}); database item dibiarkan kosong.`);
    } else {
      try {
        const raw: unknown = JSON.parse(fs.readFileSync(config.seedFile, 'utf8'));
        const stats = importSeedItems(db, raw, new Date().toISOString(), { removeMissingSeed: true });
        logger.info(`Seed diimpor: ${stats.inserted} item (versi katalog ${stats.version}).`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`Gagal mengimpor seed: ${message}`);
      }
    }
  } else {
    // Migrasi ringan: buang duplikat lama 900xxx yang sudah digantikan.
    try {
      const raw: unknown = fs.existsSync(config.seedFile)
        ? JSON.parse(fs.readFileSync(config.seedFile, 'utf8'))
        : [];
      if (Array.isArray(raw)) {
        const stats = importSeedItems(db, raw, new Date().toISOString());
        if (stats.updated > 0 || stats.inserted > 0) {
          logger.info(`Seed diperbarui: ${stats.inserted} baru, ${stats.updated} diperbarui.`);
        }
      }
    } catch (error) {
      logger.warn(`Gagal memeriksa pembaruan seed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    importGameData(db, config.gameDataDir, false);
    const counts = getGameDataCounts(db);
    logger.info(
      `Data game: ${counts.monsters} monster, ${counts.maps} map, ${counts.details} detail, ${counts.referenceKeys} referensi.`,
    );
  } catch (error) {
    logger.warn(`Gagal mengimpor data game: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const { app, db } = buildApp(config, { logger: true });
  ensureSeedImported(db, config, { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) });

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} diterima, menutup server...`);
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(`Toram Tracker server siap di http://${config.host}:${config.port}`);
    if (config.webDistDir && fs.existsSync(config.webDistDir)) {
      app.log.info(`Menyajikan web dari ${config.webDistDir}`);
    } else {
      app.log.info('Web statis tidak disajikan (jalankan `npm run build` atau atur WEB_DIST_DIR).');
    }
    if (config.adminDistDir && fs.existsSync(config.adminDistDir)) {
      app.log.info(`Menyajikan aplikasi admin dari ${config.adminDistDir}`);
    }
    if (!config.adminEmail) {
      app.log.warn('ADMIN_EMAIL belum diatur; tidak ada pengguna yang bisa mengakses halaman admin.');
    }
    if (!config.googleClientId || !config.googleClientSecret) {
      app.log.warn('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diatur; login Google tidak tersedia.');
    }
  } catch (error) {
    if (error instanceof HttpError) {
      app.log.error(error.toBody().error.message);
    } else {
      app.log.error(error);
    }
    process.exitCode = 1;
    await app.close();
  }
}

void main();

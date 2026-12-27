export const APP_NAME = 'Toram Tracker';
export const APP_VERSION = '1.4.0';

/** WIB = UTC+7, tanpa daylight saving. */
export const WIB_OFFSET_MINUTES = 7 * 60;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_SETTINGS: { language: 'id' | 'en' } = {
  language: 'id',
};

/** 3 menit: batas sinyal terakhir agar pengguna dihitung "aktif sekarang". */
export const PRESENCE_WINDOW_MS = 3 * 60 * 1000;

/** Maksimum pesan gift yang masih menunggu di inbox satu akun gudang. */
export const MAX_PENDING_GIFTS_PER_ACCOUNT = 1000;

export const DEFAULT_GAME_SETTINGS = {
  giftLimitPerDay: 100,
  giftResetTime: '03:00',
  tradeMaxStacksPerTrade: 4,
  submissionLimitPerDay: 5,
} as const;

export const SETTINGS_BOUNDS = {
  giftLimitPerDay: { min: 1, max: 9999 },
  tradeMaxStacksPerTrade: { min: 1, max: 99 },
  submissionLimitPerDay: { min: 1, max: 200 },
} as const;

/** Batas aman agar angka tetap eksak di JavaScript. */
export const MAX_UNITS_PER_ENTRY = 1_000_000_000;

/**
 * Item komunitas dari server mulai dari id ini agar tidak bentrok dengan seed
 * (seed Toram Nexus memakai 1.000.000 + nexusId, maksimum saat ini 2.000.245).
 */
export const COMMUNITY_ITEM_ID_FLOOR = 3_000_001;

/**
 * Peta migrasi id item lama (v0.2) yang dihapus karena duplikat/ganda ke id
 * item pengganti di database baru (lihat doc/perubahan_nama.csv).
 */
export const LEGACY_ITEM_ID_REMAP: Readonly<Record<number, number>> = {
  900001: 4026,
  900002: 3200,
  900004: 3201,
  900005: 4025,
  900007: 5407,
  900009: 4024,
  900010: 620,
  900013: 1953,
  900014: 4447,
  900015: 2050,
  900016: 1355,
  900017: 1041,
  900018: 1753,
  900019: 3719,
  900020: 2642,
  900021: 4967,
  900022: 5475,
  900023: 3316,
  900025: 7363,
  900026: 3419,
  900027: 263,
  900028: 266,
  900029: 7347,
  900030: 268,
  900046: 1427,
};

export const BACKUP_FORMAT = 'toram-tracker-backup';
export const BACKUP_SCHEMA_VERSION = 1;

export const LIMITS = {
  accountNameMax: 60,
  customerNameMax: 60,
  customerNoteMax: 500,
  orderNotesMax: 500,
  ledgerNoteMax: 500,
  stockTargetNoteMax: 200,
  itemNameMin: 2,
  itemNameMax: 100,
  itemTypeMax: 50,
  itemSourcesMax: 20,
  itemSourceFieldMax: 100,
  itemStackSizeMin: 1,
  itemStackSizeMax: 9999,
  submissionProposerMax: 40,
  submissionNoteMax: 500,
  proofUrlMax: 500,
  proofMaxBytes: 2 * 1024 * 1024,
  rejectionReasonMax: 500,
  announcementMax: 500,
  deviceIdMin: 8,
  deviceIdMax: 80,
  sendCapacityMax: 10_000,
} as const;

export const PROOF_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ProofMimeType = (typeof PROOF_MIME_TYPES)[number];

export const PROOF_EXTENSIONS: Record<ProofMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

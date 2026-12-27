import { z } from 'zod';
import { LIMITS, SETTINGS_BOUNDS } from './constants.js';
import type { ItemSource } from './types.js';

/* ------------------------------------------------------------------ */
/* Field item & usulan                                                 */
/* ------------------------------------------------------------------ */

const nameField = z
  .string()
  .trim()
  .min(LIMITS.itemNameMin, `Nama item minimal ${LIMITS.itemNameMin} karakter.`)
  .max(LIMITS.itemNameMax, `Nama item maksimal ${LIMITS.itemNameMax} karakter.`);

const optionalNameField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value): boolean => value === null || value.length >= LIMITS.itemNameMin, {
    message: `Nama Indonesia minimal ${LIMITS.itemNameMin} karakter.`,
  })
  .refine((value): boolean => value === null || value.length <= LIMITS.itemNameMax, {
    message: `Nama Indonesia maksimal ${LIMITS.itemNameMax} karakter.`,
  });

const typeField = z
  .string()
  .trim()
  .min(1, 'Tipe item wajib diisi.')
  .max(LIMITS.itemTypeMax, `Tipe item maksimal ${LIMITS.itemTypeMax} karakter.`);

const stackSizeField = z
  .union([z.number(), z.null(), z.undefined()])
  .transform((value): number | null => (typeof value === 'number' ? value : null))
  .refine((value): boolean => value === null || Number.isInteger(value), {
    message: 'Ukuran stack harus bilangan bulat.',
  })
  .refine((value): boolean => value === null || value >= LIMITS.itemStackSizeMin, {
    message: 'Ukuran stack minimal 1.',
  })
  .refine((value): boolean => value === null || value <= LIMITS.itemStackSizeMax, {
    message: `Ukuran stack maksimal ${LIMITS.itemStackSizeMax}.`,
  });

const optionalText = (max: number, label: string) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((value): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .refine((value): boolean => value === null || value.length <= max, {
      message: `${label} maksimal ${max} karakter.`,
    });

const optionalPoint = z
  .union([z.number(), z.null(), z.undefined()])
  .transform((value): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null))
  .refine((value): boolean => value === null || value >= 0, { message: 'Poin proses tidak boleh negatif.' })
  .refine((value): boolean => value === null || value <= 1_000_000, { message: 'Poin proses terlalu besar.' });

const optionalSellPrice = z
  .union([z.number(), z.null(), z.undefined()])
  .transform((value): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null))
  .refine((value): boolean => value === null || value >= -1, { message: 'Harga jual tidak boleh kurang dari -1.' })
  .refine((value): boolean => value === null || value <= 1_000_000_000, { message: 'Harga jual terlalu besar.' });

const sourceTextField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value): boolean => value === null || value.length <= LIMITS.itemSourceFieldMax, {
    message: `Isian sumber maksimal ${LIMITS.itemSourceFieldMax} karakter.`,
  });

const sourceLevelField = z
  .union([z.number().int().min(0).max(1_000_000), z.null(), z.undefined()])
  .transform((value): number | null => (typeof value === 'number' ? value : null));

export const itemSourceInputSchema = z
  .object({
    monster: sourceTextField.optional(),
    level: sourceLevelField.optional(),
    map: sourceTextField.optional(),
  })
  .transform(
    (source): ItemSource => ({
      monster: source.monster ?? null,
      level: source.level ?? null,
      map: source.map ?? null,
    }),
  );

const sourcesField = z
  .array(itemSourceInputSchema)
  .max(LIMITS.itemSourcesMax, `Maksimal ${LIMITS.itemSourcesMax} sumber drop.`)
  .transform((list) => list.filter((s) => s.monster !== null || s.level !== null || s.map !== null));

const proofUrlField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value): boolean => value === null || value.length <= LIMITS.proofUrlMax, {
    message: `Tautan bukti maksimal ${LIMITS.proofUrlMax} karakter.`,
  })
  .refine(
    (value): boolean => {
      if (value === null) return true;
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Tautan bukti harus berupa URL http atau https yang valid.' },
  );

const DATA_URL_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;
/** Batas panjang data URL (base64 dari 2 MB + overhead). */
export const PROOF_IMAGE_MAX_DATA_URL_LENGTH = 4_000_000;

const proofImageField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value): boolean => value === null || DATA_URL_PATTERN.test(value), {
    message: 'Bukti gambar harus berupa data URL PNG, JPEG, atau WebP.',
  })
  .refine((value): boolean => value === null || value.length <= PROOF_IMAGE_MAX_DATA_URL_LENGTH, {
    message: 'Ukuran gambar bukti melebihi batas.',
  });

const noteField = optionalText(LIMITS.submissionNoteMax, 'Catatan');

/** Bentuk field item yang diusulkan (baru maupun perubahan). */
export const proposedItemFieldsSchema = z.object({
  name: nameField,
  nameId: optionalNameField.default(null),
  type: typeField,
  stackSize: stackSizeField.default(null),
  processMaterial: optionalText(LIMITS.itemTypeMax, 'Jenis proses').default(null),
  processPoint: optionalPoint.default(null),
  sellPrice: optionalSellPrice.default(null),
  sources: sourcesField.default([]),
});

export type ProposedItemFieldsParsed = z.output<typeof proposedItemFieldsSchema>;

/** Patch sebagian field item (dipakai admin & perbaikan usulan). */
export function partialItemFieldsSchema(message = 'Tidak ada perubahan yang dikirim.') {
  return z
    .object({
      name: nameField.optional(),
      nameId: optionalNameField.optional(),
      type: typeField.optional(),
      stackSize: stackSizeField.optional(),
      processMaterial: optionalText(LIMITS.itemTypeMax, 'Jenis proses').optional(),
      processPoint: optionalPoint.optional(),
      sellPrice: optionalSellPrice.optional(),
      sources: sourcesField.optional(),
    })
    .refine((value) => Object.values(value).some((v) => v !== undefined), { message });
}

export const proposedItemFieldsPatchSchema = partialItemFieldsSchema();

/* ------------------------------------------------------------------ */
/* Usulan pemain                                                       */
/* ------------------------------------------------------------------ */

export const submissionCreateSchema = z
  .object({
    kind: z.enum(['baru', 'perubahan']),
    itemId: z.number().int().positive().nullable().optional(),
    name: nameField,
    nameId: optionalNameField.default(null),
    type: typeField,
    stackSize: stackSizeField.default(null),
    processMaterial: optionalText(LIMITS.itemTypeMax, 'Jenis proses').default(null),
    processPoint: optionalPoint.default(null),
    sellPrice: optionalSellPrice.default(null),
    sources: sourcesField.default([]),
    note: noteField.default(null),
    proofUrl: proofUrlField.optional(),
    proofImage: proofImageField.optional(),
    proofImageKey: z.string().trim().min(1).max(1024).nullable().optional(),
  })
  .refine((value) => !(value.proofImage && value.proofImageKey), {
    message: 'Gunakan hanya satu metode upload untuk bukti gambar.',
  })
  .refine((value) => value.kind !== 'perubahan' || (typeof value.itemId === 'number' && value.itemId > 0), {
    message: 'Pilih item yang ingin diusulkan perubahannya.',
  });

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

export const adminSubmissionPatchSchema = proposedItemFieldsPatchSchema;
export const adminApproveSchema = z.object({
  fields: proposedItemFieldsPatchSchema.optional(),
  /** Admin sudah melihat peringatan item berubah sejak usulan dibuat. */
  force: z.boolean().optional(),
});
export const adminRejectSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Alasan penolakan wajib diisi.')
    .max(LIMITS.rejectionReasonMax, `Alasan maksimal ${LIMITS.rejectionReasonMax} karakter.`),
});

export const adminItemCreateSchema = proposedItemFieldsSchema;
export const adminItemPatchSchema = z
  .object({
    name: nameField.optional(),
    nameId: optionalNameField.optional(),
    type: typeField.optional(),
    stackSize: stackSizeField.optional(),
    processMaterial: optionalText(LIMITS.itemTypeMax, 'Jenis proses').optional(),
    processPoint: optionalPoint.optional(),
    sellPrice: optionalSellPrice.optional(),
    sources: sourcesField.optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Tidak ada perubahan yang dikirim.',
  });

export const gameSettingsSchema = z.object({
  giftLimitPerDay: z
    .number()
    .int()
    .min(SETTINGS_BOUNDS.giftLimitPerDay.min)
    .max(SETTINGS_BOUNDS.giftLimitPerDay.max),
  giftResetTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Jam reset harus berformat HH:MM.'),
  tradeMaxStacksPerTrade: z
    .number()
    .int()
    .min(SETTINGS_BOUNDS.tradeMaxStacksPerTrade.min)
    .max(SETTINGS_BOUNDS.tradeMaxStacksPerTrade.max),
  submissionLimitPerDay: z
    .number()
    .int()
    .min(SETTINGS_BOUNDS.submissionLimitPerDay.min)
    .max(SETTINGS_BOUNDS.submissionLimitPerDay.max),
});
export const gameSettingsPatchSchema = gameSettingsSchema.partial();

const announcementExpiresAtField = z
  .union([z.string(), z.null()])
  .transform((value): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null))
  .refine((value): boolean => value === null || !Number.isNaN(Date.parse(value)), {
    message: 'Tanggal kedaluwarsa pengumuman tidak valid.',
  });

export const announcementInputSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Pesan pengumuman wajib diisi.')
    .max(LIMITS.announcementMax, `Pengumuman maksimal ${LIMITS.announcementMax} karakter.`),
  active: z.boolean().optional(),
  expiresAt: announcementExpiresAtField.optional(),
});

/* ------------------------------------------------------------------ */
/* Auth & sinkronisasi                                                 */
/* ------------------------------------------------------------------ */

export const googleAuthSchema = z
  .object({
    credential: z.string().trim().min(10).max(8192).optional(),
    code: z.string().trim().min(4).max(4096).optional(),
    device: z.string().trim().min(1).max(120).optional(),
    deviceType: z.string().trim().max(30).optional(),
  })
  .refine((value) => Boolean(value.credential || value.code), {
    message: 'Token login Google wajib dikirim.',
  });

export const testLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Alamat email tidak valid.').max(254),
  name: z.string().trim().max(80).optional(),
  deviceType: z.string().trim().max(30).optional(),
});

export const heartbeatSchema = z.object({
  deviceType: z.string().trim().max(30).optional(),
});

export const syncMutationSchema = z.object({
  id: z.string().trim().min(8).max(120),
  collection: z.enum(['accounts', 'customers', 'orders', 'allocations', 'ledger', 'stockTargets', 'settings']),
  entityId: z.string().trim().min(1).max(120),
  op: z.enum(['upsert', 'delete']),
  data: z.unknown().optional(),
  baseVersion: z.number().int().min(0).optional(),
});

export const syncRequestSchema = z.object({
  mutations: z.array(syncMutationSchema).max(1000).default([]),
  mergeGuest: z.boolean().optional(),
});

export type SubmissionCreateInput = z.input<typeof submissionCreateSchema>;
export type SubmissionCreatePayload = z.output<typeof submissionCreateSchema>;
export type ProposedItemFieldsPatch = z.output<typeof proposedItemFieldsPatchSchema>;
export type AdminItemPatch = z.output<typeof adminItemPatchSchema>;
export type SyncMutationInput = z.output<typeof syncMutationSchema>;
export type GameSettingsInput = z.output<typeof gameSettingsSchema>;
export type AnnouncementInput = z.output<typeof announcementInputSchema>;

/** Ambil pesan error pertama yang ramah pengguna dari hasil zod. */
export function firstZodMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Data tidak valid.';
  return issue.message;
}

/** Daftar pesan error (path: pesan) untuk formulir panjang. */
export function zodErrorList(error: z.ZodError, max = 8): string[] {
  return error.issues.slice(0, max).map((issue) => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

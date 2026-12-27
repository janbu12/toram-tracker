import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PROOF_EXTENSIONS, PROOF_MIME_TYPES } from '@toram/core';
import type { ProofMimeType } from '@toram/core';
import { HttpError } from '../errors.js';

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;
const STORED_FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/;

function isProofMime(value: string): value is ProofMimeType {
  return (PROOF_MIME_TYPES as readonly string[]).includes(value);
}

/** Cocokkan isi biner dengan MIME yang diklaim (bukan sekadar percaya header). */
export function sniffImageMime(buffer: Buffer): ProofMimeType | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export interface StoredProof {
  fileName: string;
  bytes: number;
  mime: ProofMimeType;
}

/**
 * Validasi data URL bukti (format, ukuran, dan magic bytes), lalu simpan ke
 * folder upload dengan nama acak.
 */
export function saveProofImage(uploadDir: string, dataUrl: string, maxBytes: number): StoredProof {
  const match = DATA_URL_RE.exec(dataUrl.trim());
  if (!match) {
    throw new HttpError(400, 'INVALID_PROOF_IMAGE', 'Bukti gambar harus berupa PNG, JPEG, atau WebP (data URL base64).');
  }
  const declaredMime = match[1]!;
  if (!isProofMime(declaredMime)) {
    throw new HttpError(400, 'INVALID_PROOF_IMAGE', 'Format bukti harus PNG, JPEG, atau WebP.');
  }
  const base64 = match[2]!.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    throw new HttpError(400, 'INVALID_PROOF_IMAGE', 'Data gambar bukti rusak.');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw new HttpError(400, 'INVALID_PROOF_IMAGE', 'File bukti kosong.');
  }
  if (buffer.length > maxBytes) {
    throw new HttpError(
      413,
      'PROOF_TOO_LARGE',
      `Ukuran bukti melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      { maxBytes, actualBytes: buffer.length },
    );
  }
  const sniffed = sniffImageMime(buffer);
  if (!sniffed || sniffed !== declaredMime) {
    throw new HttpError(400, 'INVALID_PROOF_IMAGE', 'Isi file bukti tidak sesuai dengan format gambar yang diklaim.');
  }
  fs.mkdirSync(uploadDir, { recursive: true });
  const fileName = `${randomUUID()}.${PROOF_EXTENSIONS[sniffed]}`;
  fs.writeFileSync(path.join(uploadDir, fileName), buffer);
  return { fileName, bytes: buffer.length, mime: sniffed };
}

export function removeStoredProof(uploadDir: string, fileName: string): void {
  if (!STORED_FILE_RE.test(fileName)) return;
  try {
    fs.unlinkSync(path.join(uploadDir, fileName));
  } catch {
    // File mungkin sudah tidak ada; abaikan.
  }
}

export interface ResolvedUpload {
  filePath: string;
  mime: ProofMimeType;
}

/** Resolusi nama file upload yang aman (tanpa path traversal) untuk disajikan. */
export function resolveStoredProof(uploadDir: string, fileName: string): ResolvedUpload | null {
  if (!STORED_FILE_RE.test(fileName)) return null;
  const filePath = path.join(uploadDir, fileName);
  const resolved = path.resolve(filePath);
  const root = path.resolve(uploadDir);
  if (!resolved.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  const ext = path.extname(fileName);
  const mime: ProofMimeType = ext === '.png' ? 'image/png' : ext === '.jpg' ? 'image/jpeg' : 'image/webp';
  return { filePath: resolved, mime };
}

/** URL publik bukti gambar yang tersimpan. */
export function proofImagePublicUrl(fileName: string | null): string | null {
  if (!fileName) return null;
  if (fileName.includes('/')) {
    return `/api/files/${fileName.split('/').map(encodeURIComponent).join('/')}`;
  }
  return `/api/uploads/${encodeURIComponent(fileName)}`;
}

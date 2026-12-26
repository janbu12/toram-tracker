import { LIMITS, PROOF_MIME_TYPES } from '@toram/core';
import type { ProofMimeType } from '@toram/core';

export const PROOF_ACCEPT_ATTRIBUTE = PROOF_MIME_TYPES.join(',');

export type ProofReadResult = { ok: true; dataUrl: string; bytes: number; mime: ProofMimeType } | { ok: false; message: string };

/** Baca berkas bukti dari input file, validasi format & ukuran, kembalikan data URL. */
export function readProofFile(file: File, maxBytes: number = LIMITS.proofMaxBytes): Promise<ProofReadResult> {
  if (!(PROOF_MIME_TYPES as readonly string[]).includes(file.type)) {
    return Promise.resolve({ ok: false, message: 'Format bukti harus PNG, JPEG, atau WebP.' });
  }
  if (file.size <= 0) return Promise.resolve({ ok: false, message: 'Berkas bukti kosong.' });
  if (file.size > maxBytes) {
    return Promise.resolve({
      ok: false,
      message: `Ukuran bukti ${formatBytes(file.size)} melebihi batas ${formatBytes(maxBytes)}. Perkecil atau kompres gambarnya dulu.`,
    });
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve({ ok: false, message: 'Gagal membaca berkas bukti.' });
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string' || !result.startsWith('data:')) {
        resolve({ ok: false, message: 'Gagal membaca berkas bukti.' });
        return;
      }
      resolve({ ok: true, dataUrl: result, bytes: file.size, mime: file.type as ProofMimeType });
    };
    reader.readAsDataURL(file);
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Unduh data sebagai berkas (dipakai ekspor cadangan JSON). */
export function downloadTextFile(filename: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

import { useId, useMemo, useRef, useState } from 'react';
import type { DragEvent, FormEvent, ReactNode } from 'react';
import {
  LIMITS,
  displayItemType,
  findSimilarItems,
  firstZodMessage,
  formatSource,
  formatSpina,
  itemAltName,
  itemDisplayName,
  submissionCreateSchema,
} from '@toram/core';
import type { LocalItem } from '@toram/core';
import { Icon } from '../Icons.js';
import { ItemAvatar, ItemMeta, OriginBadge, StackBadge } from '../ItemPicker.js';
import { ItemFieldsEditor, emptyItemFields, itemToFields, parseItemFields } from '../ItemFields.js';
import type { ItemFieldsValue } from '../ItemFields.js';
import { Badge, Button, Field, FormError, Modal, domainErrorText } from '../ui.js';
import { PROOF_ACCEPT_ATTRIBUTE, formatBytes, readProofFile } from '../../lib/files.js';
import { uploadProofImage } from '../../lib/api.js';
import { useOnline } from '../../lib/hooks.js';
import { useAppStore } from '../../store/appStore.js';
import { useUiStore } from '../../store/uiStore.js';

/* ------------------------------------------------------------------ */
/* Kotak peringatan kecil                                              */
/* ------------------------------------------------------------------ */

function Notice({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={tone === 'warn' ? 'form-warn' : 'form-info'} role={tone === 'warn' ? 'alert' : undefined}>
      <Icon name={tone === 'warn' ? 'alert' : 'info'} size={17} style={{ flex: 'none', marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Detail item                                                         */
/* ------------------------------------------------------------------ */

export function ItemDetailModal({
  itemId,
  onClose,
  onFarm,
  onSuggestChange,
}: {
  itemId: number;
  onClose: () => void;
  onFarm: (item: LocalItem) => void;
  onSuggestChange?: (item: LocalItem) => void;
}) {
  const item = useAppStore((s) => s.items.find((candidate) => candidate.id === itemId)) ?? null;
  const language = useAppStore((s) => s.settings.language);
  const favoriteItemIds = useAppStore((s) => s.settings.favoriteItemIds);
  const toggleFavoriteItem = useAppStore((s) => s.toggleFavoriteItem);
  const isFavorite = Boolean(item && favoriteItemIds?.includes(item.id));

  if (!item) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Detail Item"
        size="md"
        testId="item-detail-modal"
        footer={
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
        }
      >
        <Notice tone="warn">Item tidak ditemukan di katalog perangkat ini. Mungkin katalog baru saja diperbarui.</Notice>
      </Modal>
    );
  }

  const displayName = itemDisplayName(item, language);
  const altName = itemAltName(item, language);
  const originNote =
    item.origin === 'community'
      ? 'Item komunitas yang sudah disetujui admin. Tersedia untuk semua pengguna dan tetap bisa dipakai offline di perangkat ini.'
      : item.origin === 'private'
        ? 'Item pribadi dari data versi lama. Usulkan ulang agar tersedia untuk semua pemain.'
        : 'Item bawaan dari katalog Toram Tracker.';

  const hasSellPrice = item.sellPrice !== null && item.sellPrice >= 0;
  const inactive = item.active === false;

  return (
    <Modal
      open
      onClose={onClose}
      title={displayName}
      subtitle={altName ? `${altName} · detail item, sumber drop, dan ukuran stack.` : 'Detail item, sumber drop, dan ukuran stack.'}
      size="lg"
      testId="item-detail-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
          <Button
            variant={isFavorite ? 'soft' : 'secondary'}
            icon="star"
            onClick={() => void toggleFavoriteItem(item.id)}
            aria-pressed={isFavorite}
            data-testid="item-detail-fav"
          >
            {isFavorite ? 'Difavoritkan' : 'Favoritkan'}
          </Button>
          {onSuggestChange ? (
            <Button variant="secondary" icon="upload" onClick={() => onSuggestChange(item)} data-testid="item-detail-suggest">
              Usulkan Perubahan
            </Button>
          ) : null}
          <Button
            variant="primary"
            icon="sprout"
            onClick={() => onFarm(item)}
            disabled={inactive}
            data-testid="item-detail-farm"
          >
            Catat Farming
          </Button>
        </>
      }
    >
      <div className="item-detail-grid">
        <div className="stack">
          <div className="row gap-sm wrap">
            <ItemAvatar name={displayName} origin={item.origin} size={48} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="strong wrap-anywhere" style={{ fontSize: 16 }}>
                {displayName}
              </div>
              {altName ? <div className="small muted wrap-anywhere">{altName}</div> : null}
              <div className="row wrap gap-xs" style={{ marginTop: 4 }}>
                <Badge tone="blue">{displayItemType(item.type)}</Badge>
                <OriginBadge origin={item.origin} />
                <StackBadge stackSize={item.stackSize} />
                {inactive ? <Badge tone="red">Nonaktif</Badge> : null}
              </div>
            </div>
          </div>

          <div className="kv-list">
            <div className="kv">
              <span className="k">ID item</span>
              <span className="v mono">#{item.id}</span>
            </div>
            <div className="kv">
              <span className="k">Nama Inggris</span>
              <span className="v wrap-anywhere">{item.name}</span>
            </div>
            <div className="kv">
              <span className="k">Nama Indonesia</span>
              <span className="v wrap-anywhere">{item.nameId ?? 'Belum ada'}</span>
            </div>
            <div className="kv">
              <span className="k">Tipe</span>
              <span className="v">{displayItemType(item.type)}</span>
            </div>
            <div className="kv">
              <span className="k">Ukuran stack</span>
              <span className="v">{item.stackSize !== null ? `${item.stackSize} item/stk` : 'Belum diatur'}</span>
            </div>
            <div className="kv">
              <span className="k">Harga jual NPC</span>
              <span className="v">{hasSellPrice && item.sellPrice !== null ? formatSpina(item.sellPrice) : 'Tidak tersedia'}</span>
            </div>
            {item.processMaterial ? (
              <div className="kv">
                <span className="k">Jenis proses</span>
                <span className="v">{item.processMaterial}</span>
              </div>
            ) : null}
            {item.processPoint !== null ? (
              <div className="kv">
                <span className="k">Poin proses</span>
                <span className="v">{item.processPoint.toLocaleString('id-ID')}</span>
              </div>
            ) : null}
            <div className="kv">
              <span className="k">Asal item</span>
              <span className="v">
                {item.origin === 'community' ? 'Komunitas' : item.origin === 'private' ? 'Pribadi (lama)' : 'Katalog bawaan'}
              </span>
            </div>
          </div>

          {item.stackSize === null ? (
            <Notice tone="warn">
              Ukuran stack belum ada di database. Kamu tetap bisa mencatat farming dan membuat pesanan (isi ukuran stack
              khusus pesanan). {onSuggestChange ? <>Bantu lengkapi lewat <b>Usulkan Perubahan</b>.</> : 'Hubungi pengelola katalog bila data item perlu dilengkapi.'}
            </Notice>
          ) : (
            <div className="hint">
              {onSuggestChange ? (
                <>Ukuran stack diatur admin lewat usulan komunitas. Kamu bisa mengusulkan perbaikan data kapan saja lewat tombol <b>Usulkan Perubahan</b>.</>
              ) : (
                <>Data katalog dikelola melalui panel admin.</>
              )}
            </div>
          )}
        </div>

        <div className="stack">
          <div className="stack-sm">
            <div className="small strong">Sumber drop</div>
            {item.sources.length === 0 ? (
              <div className="small muted">
                {onSuggestChange
                  ? 'Belum ada data sumber drop untuk item ini. Kamu bisa menambahkannya lewat usulan perubahan.'
                  : 'Belum ada data sumber drop untuk item ini.'}
              </div>
            ) : (
              <div className="source-list" data-testid="item-detail-sources">
                {item.sources.map((source, index) => (
                  <div className="source-item" key={index}>
                    <Icon name="target" size={14} style={{ flex: 'none', color: 'var(--muted)' }} />
                    <span className="wrap-anywhere">{formatSource(source)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Notice tone="info">{originNote}</Notice>

          <div className="hint">
            Tekan <b>Catat Farming</b> untuk langsung mencatat hasil farming item ini. Untuk item tanpa ukuran stack di
            database, jumlah dicatat dalam satuan item sampai ukuran stack disetujui.
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Usulan item (baru / perubahan)                                      */
/* ------------------------------------------------------------------ */

interface ProofImageState {
  dataUrl: string;
  bytes: number;
  mime: string;
  name: string;
  file: File;
}

export interface SubmissionModalProps {
  onClose: () => void;
  /** Mode usulan. Default `baru`. */
  mode?: 'baru' | 'perubahan';
  /** Item yang diusulkan perubahannya (wajib untuk mode perubahan). */
  item?: LocalItem | null;
  initialName?: string;
  initialFields?: Partial<ItemFieldsValue>;
}

/**
 * Formulir usulan item (baru atau perubahan). Wajib login dengan Google.
 * Usulan berstatus menunggu sampai admin menyetujui; database item baru
 * berubah setelah disetujui.
 */
export function SubmissionModal({
  onClose,
  mode = 'baru',
  item = null,
  initialName = '',
  initialFields,
}: SubmissionModalProps) {
  const items = useAppStore((s) => s.items);
  const submissions = useAppStore((s) => s.submissions);
  const auth = useAppStore((s) => s.auth);
  const gameSettings = useAppStore((s) => s.gameSettings);
  const submitItem = useAppStore((s) => s.submitItem);
  const language = useAppStore((s) => s.settings.language);
  const openAuthModal = useUiStore((s) => s.openAuthModal);
  const online = useOnline();

  const formId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [value, setValue] = useState<ItemFieldsValue>(() => {
    const base = mode === 'perubahan' && item ? itemToFields(item) : { ...emptyItemFields(), name: initialName };
    return initialFields ? { ...base, ...initialFields } : base;
  });
  const [note, setNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [proofImage, setProofImage] = useState<ProofImageState | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [readingProof, setReadingProof] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const similarItems = useMemo(() => {
    const candidates = mode === 'perubahan' && item ? items.filter((i) => i.id !== item.id) : items;
    return findSimilarItems(candidates, value.name || value.nameId, 5);
  }, [items, value.name, value.nameId, mode, item]);

  const pendingDuplicates = useMemo(() => {
    const name = value.name.trim().toLocaleLowerCase('id-ID');
    const nameId = value.nameId.trim().toLocaleLowerCase('id-ID');
    if (!name && !nameId) return [];
    return submissions.filter((sub) => {
      if (sub.status !== 'menunggu') return false;
      if (mode === 'perubahan' && item && sub.itemId === item.id) return true;
      const propName = sub.proposed.name.trim().toLocaleLowerCase('id-ID');
      const propNameId = (sub.proposed.nameId ?? '').trim().toLocaleLowerCase('id-ID');
      return (name !== '' && propName === name) || (nameId !== '' && propNameId === nameId);
    });
  }, [submissions, value.name, value.nameId, mode, item]);

  const trimmedProofUrl = proofUrl.trim();
  let proofUrlInvalid = false;
  if (trimmedProofUrl !== '') {
    if (trimmedProofUrl.length > LIMITS.proofUrlMax) {
      proofUrlInvalid = true;
    } else {
      try {
        const parsed = new URL(trimmedProofUrl);
        proofUrlInvalid = parsed.protocol !== 'http:' && parsed.protocol !== 'https:';
      } catch {
        proofUrlInvalid = true;
      }
    }
  }

  async function handleProofFile(file: File | null | undefined) {
    if (!file) return;
    setProofError(null);
    setReadingProof(true);
    const result = await readProofFile(file);
    setReadingProof(false);
    if (!result.ok) {
      setProofError(result.message);
      return;
    }
    setProofImage({ dataUrl: result.dataUrl, bytes: result.bytes, mime: result.mime, name: file.name, file });
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleProofFile(file);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!auth.authenticated) {
      setError('Masuk dengan Google dulu untuk mengirim usulan item.');
      return;
    }
    if (!auth.csrfToken) {
      setError('Sesi keamanan tidak tersedia. Muat ulang halaman atau masuk kembali.');
      return;
    }
    if (!online) {
      setError('Kamu sedang offline. Usulan item butuh koneksi internet.');
      return;
    }
    if (mode === 'perubahan' && !item) {
      setError('Item yang ingin diusulkan perubahannya tidak ditemukan.');
      return;
    }
    if (readingProof) {
      setError('Tunggu sampai gambar bukti selesai dibaca.');
      return;
    }
    const parsed = parseItemFields(value, { stackRequired: false });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (proofUrlInvalid) {
      setError(
        trimmedProofUrl.length > LIMITS.proofUrlMax
          ? `Tautan bukti maksimal ${LIMITS.proofUrlMax} karakter.`
          : 'Tautan bukti harus berupa URL http atau https yang valid.',
      );
      return;
    }

    const parsedPayload = submissionCreateSchema.safeParse({
      kind: mode,
      itemId: mode === 'perubahan' ? item?.id ?? null : null,
      name: parsed.value.name,
      nameId: parsed.value.nameId,
      type: parsed.value.type,
      stackSize: parsed.value.stackSize,
      processMaterial: parsed.value.processMaterial,
      processPoint: parsed.value.processPoint,
      sellPrice: parsed.value.sellPrice,
      sources: parsed.value.sources,
      note: note.trim() === '' ? null : note.trim(),
      proofUrl: trimmedProofUrl === '' ? undefined : trimmedProofUrl,
    });
    if (!parsedPayload.success) {
      setError(firstZodMessage(parsedPayload.error));
      return;
    }

    setSubmitting(true);
    let result;
    try {
      const proofImageKey = proofImage ? await uploadProofImage(proofImage.file, auth.csrfToken) : undefined;
      result = await submitItem({ ...parsedPayload.data, proofImageKey });
    } catch (uploadError) {
      setSubmitting(false);
      setError(uploadError instanceof Error ? uploadError.message : 'Upload gambar bukti gagal.');
      return;
    }
    setSubmitting(false);
    if (!result.ok) {
      setError(domainErrorText(result.errors));
      return;
    }
    onClose();
  }

  const title = mode === 'perubahan' ? 'Usulkan Perubahan Item' : 'Usulkan Item Baru';
  const subtitle =
    mode === 'perubahan'
      ? 'Bandingkan data lama dengan usulanmu. Database berubah hanya setelah admin menyetujui.'
      : 'Usulan diperiksa admin dulu sebelum masuk database komunitas.';

  return (
    <Modal
      open
      onClose={submitting ? () => undefined : onClose}
      title={title}
      subtitle={subtitle}
      size="lg"
      testId="submission-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Batal
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon="upload"
            loading={submitting}
            disabled={!online || readingProof || !auth.authenticated}
            data-testid="submission-submit"
          >
            Kirim Usulan
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        {!auth.authenticated ? (
          <div className="form-warn" role="alert">
            <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
            <span>
              Masuk dengan Google dulu untuk mengirim usulan item.{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  onClose();
                  openAuthModal();
                }}
                data-testid="submission-login"
              >
                Masuk sekarang
              </button>
            </span>
          </div>
        ) : null}
        {!online ? <Notice tone="warn">Kamu sedang offline. Usulan item butuh koneksi internet.</Notice> : null}

        {mode === 'perubahan' && item ? (
          <div className="card card-flat stack-sm" style={{ background: 'var(--surface-2)' }} data-testid="submission-base">
            <div className="small strong">Data saat ini di database</div>
            <div className="row wrap gap-xs">
              <Badge tone="slate">#{item.id}</Badge>
              <span className="small wrap-anywhere">
                {itemDisplayName(item, language)} · {displayItemType(item.type)} ·{' '}
                {item.stackSize !== null ? `${item.stackSize} item/stk` : 'stack belum diatur'}
                {item.nameId ? ` · Nama ID: ${item.nameId}` : ''}
              </span>
            </div>
            <div className="hint">
              Ubah field di bawah hanya untuk bagian yang ingin kamu usulkan perubahannya. Admin akan membandingkan data lama
              dan usulan sebelum menyetujui.
            </div>
          </div>
        ) : null}

        <ItemFieldsEditor
          value={value}
          onChange={(next) => {
            setValue(next);
            setError(null);
          }}
          stackRequired={false}
          stackHint="Isi bila tahu jumlah item per stack (mis. 99). Boleh dikosongkan; admin bisa melengkapinya."
        />

        {similarItems.length > 0 ? (
          <div className="stack-sm" data-testid="similar-items">
            <div className="small strong">
              <Icon name="alert" size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              Item dengan nama mirip sudah ada — cek dulu agar usulan tidak ganda
            </div>
            <div className="similar-list">
              {similarItems.map((similar) => (
                <div className="similar-item" key={similar.id} data-testid="similar-item" data-item-id={similar.id}>
                  <ItemAvatar name={itemDisplayName(similar, language)} origin={similar.origin} size={30} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="strong" style={{ display: 'block' }}>
                      {itemDisplayName(similar, language)}
                    </span>
                    <ItemMeta item={similar} />
                  </span>
                  <OriginBadge origin={similar.origin} />
                </div>
              ))}
            </div>
            <div className="hint">
              Bila item yang kamu maksud sudah ada, gunakan item tersebut atau usulkan perubahan pada item itu. Lanjutkan
              usulan baru hanya jika item ini benar-benar berbeda.
            </div>
          </div>
        ) : null}

        {pendingDuplicates.length > 0 ? (
          <Notice tone="warn">
            Kamu masih punya {pendingDuplicates.length} usulan berstatus menunggu untuk item ini (
            {pendingDuplicates.map((sub) => sub.proposed.name).join(', ')}). Mungkin belum perlu mengirim usulan baru.
          </Notice>
        ) : null}

        <Field
          label="Catatan untuk admin"
          htmlFor="submission-note"
          optional
          hint={`Jelaskan singkat sumber data atau alasan perubahan. Maksimal ${LIMITS.submissionNoteMax} karakter.`}
        >
          <textarea
            id="submission-note"
            className="textarea"
            rows={2}
            maxLength={LIMITS.submissionNoteMax}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="mis. ukuran stack terbaru dari dalam game"
            data-testid="submission-note"
          />
        </Field>

        <div className="form-grid cols-2">
          <Field
            label="Tautan bukti"
            htmlFor="submission-proof-url"
            optional
            hint="URL http/https ke screenshot atau video."
            error={
              trimmedProofUrl !== '' && proofUrlInvalid
                ? trimmedProofUrl.length > LIMITS.proofUrlMax
                  ? `Tautan bukti maksimal ${LIMITS.proofUrlMax} karakter.`
                  : 'Tautan harus berupa URL http atau https yang valid.'
                : null
            }
          >
            <input
              id="submission-proof-url"
              className="input"
              type="url"
              inputMode="url"
              maxLength={LIMITS.proofUrlMax}
              value={proofUrl}
              onChange={(event) => setProofUrl(event.target.value)}
              placeholder="https://…"
              autoComplete="off"
              data-testid="submission-proof-url"
            />
          </Field>
          <Field
            label="Batas usulan harian"
            hint={`Saat ini maksimal ${gameSettings.submissionLimitPerDay} usulan per hari per akun (diatur admin).`}
          >
            <div className="small muted" style={{ paddingTop: 8 }}>
              {submissions.filter((sub) => sub.createdAt.slice(0, 10) === new Date().toISOString().slice(0, 10)).length} usulan
              dikirim hari ini.
            </div>
          </Field>
        </div>

        <Field
          label="Gambar bukti"
          optional
          hint={`PNG, JPEG, atau WebP, maksimal ${formatBytes(LIMITS.proofMaxBytes)}. Bukti sangat disarankan agar admin mudah memeriksa.`}
          error={proofError}
        >
          <div
            className={`dropzone${dragOver ? ' drag' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            data-testid="submission-dropzone"
          >
            <div className="row wrap gap-sm" style={{ justifyContent: 'center', alignItems: 'center' }}>
              <Button
                size="sm"
                variant="soft"
                icon="image"
                onClick={() => fileInputRef.current?.click()}
                loading={readingProof}
                type="button"
                data-testid="submission-proof-pick"
              >
                {proofImage ? 'Ganti gambar bukti' : 'Pilih gambar bukti'}
              </Button>
              <span className="small muted">atau seret berkas ke sini</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={PROOF_ACCEPT_ATTRIBUTE}
              className="sr-only"
              tabIndex={-1}
              aria-label="Pilih gambar bukti"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void handleProofFile(file);
              }}
              data-testid="submission-proof-file"
            />
          </div>
        </Field>

        {proofImage ? (
          <div className="row-top wrap gap-sm" data-testid="proof-preview">
            <div className="proof-preview">
              <img src={proofImage.dataUrl} alt="Pratinjau bukti" />
            </div>
            <div className="grow stack-sm" style={{ minWidth: 160 }}>
              <div className="small strong wrap-anywhere">{proofImage.name}</div>
              <div className="small muted">
                {formatBytes(proofImage.bytes)} · {proofImage.mime.replace('image/', '').toUpperCase()}
              </div>
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  type="button"
                  onClick={() => {
                    setProofImage(null);
                    setProofError(null);
                  }}
                  data-testid="submission-proof-remove"
                >
                  Hapus gambar
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        <FormError message={error} />
      </form>
    </Modal>
  );
}

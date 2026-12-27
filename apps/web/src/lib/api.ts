import type {
  ApiErrorBody,
  AuthConfigResponse,
  AuthSessionInfo,
  CatalogResponse,
  HeartbeatResponse,
  ItemSubmission,
  SubmissionCreatePayload,
  SubmissionCreatedResponse,
  SubmissionStatusResponse,
  SyncRequest,
  SyncResponse,
  UserDataSnapshot,
} from '@toram/core';

/** Error dari API dengan kode & status HTTP yang bisa ditampilkan ke pengguna. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  body?: unknown;
  csrf?: string | null;
}

async function request<T>(method: string, url: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.csrf) headers['X-CSRF-Token'] = options.csrf;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError('Tidak dapat terhubung ke server. Periksa koneksi internetmu.', 'NETWORK_ERROR', 0);
  }

  let data: unknown = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      error?.message ?? `Permintaan gagal (HTTP ${response.status}).`,
      error?.code ?? 'HTTP_ERROR',
      response.status,
      error?.details,
    );
  }
  return data as T;
}

/* ------------------------------------------------------------------ */
/* Publik & autentikasi                                                */
/* ------------------------------------------------------------------ */

export function fetchAuthConfig(): Promise<AuthConfigResponse> {
  return request<AuthConfigResponse>('GET', '/api/auth/config');
}

export function fetchSession(): Promise<AuthSessionInfo> {
  return request<AuthSessionInfo>('GET', '/api/auth/session');
}

export function loginWithGoogle(credential: string, device: string, deviceType: string): Promise<AuthSessionInfo> {
  return request<AuthSessionInfo>('POST', '/api/auth/google', {
    body: { credential, device, deviceType },
  });
}

export function loginWithTest(email: string, name: string | undefined, deviceType: string): Promise<AuthSessionInfo> {
  return request<AuthSessionInfo>('POST', '/api/auth/test-login', {
    body: { email, name: name && name.trim() ? name.trim() : undefined, deviceType },
  });
}

export function logoutRequest(csrf: string | null): Promise<AuthSessionInfo> {
  return request<AuthSessionInfo>('POST', '/api/auth/logout', { body: {}, csrf });
}

export function sendHeartbeat(deviceType?: string): Promise<HeartbeatResponse> {
  return request<HeartbeatResponse>('POST', '/api/heartbeat', {
    body: deviceType ? { deviceType } : {},
  });
}

export function fetchSync(): Promise<UserDataSnapshot> {
  return request<UserDataSnapshot>('GET', '/api/sync');
}

export function postSync(payload: SyncRequest, csrf: string): Promise<SyncResponse> {
  return request<SyncResponse>('POST', '/api/sync', { body: payload, csrf });
}

export function fetchCatalog(since: number): Promise<CatalogResponse> {
  return request<CatalogResponse>('GET', `/api/catalog?since=${encodeURIComponent(String(since))}`);
}

/* ------------------------------------------------------------------ */
/* Usulan pemain                                                       */
/* ------------------------------------------------------------------ */

export function createSubmission(
  payload: SubmissionCreatePayload,
  csrf: string | null,
): Promise<SubmissionCreatedResponse> {
  return request<SubmissionCreatedResponse>('POST', '/api/submissions', { body: payload, csrf });
}

export async function uploadProofImage(file: File, csrf: string): Promise<string> {
  const intent = await request<{
    key: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>('POST', '/api/upload', {
    body: { fileName: file.name, contentType: file.type, size: file.size },
    csrf,
  });

  let uploaded: Response;
  try {
    uploaded = await fetch(intent.uploadUrl, {
      method: 'PUT',
      headers: intent.headers,
      body: file,
    });
  } catch {
    throw new ApiError('Upload ke penyimpanan gagal. Periksa koneksi dan pengaturan CORS bucket R2.', 'R2_UPLOAD_FAILED', 0);
  }
  if (!uploaded.ok) {
    throw new ApiError('Cloudflare R2 menolak upload. Periksa izin bucket dan konfigurasi CORS.', 'R2_UPLOAD_FAILED', uploaded.status);
  }

  await request('POST', '/api/upload/complete', {
    body: { key: intent.key, size: file.size, contentType: file.type },
    csrf,
  });
  return intent.key;
}

export function fetchMySubmissions(): Promise<{ submissions: ItemSubmission[] }> {
  return request<{ submissions: ItemSubmission[] }>('GET', '/api/submissions/mine');
}

export function cancelSubmissionRequest(id: string, csrf: string | null): Promise<SubmissionStatusResponse> {
  return request<SubmissionStatusResponse>('POST', `/api/submissions/${encodeURIComponent(id)}/cancel`, {
    body: {},
    csrf,
  });
}

/** True bila error menandakan sesi pengguna tidak valid lagi (perlu login ulang). */
export function isAuthError(err: unknown): err is ApiError {
  return (
    err instanceof ApiError &&
    (err.status === 401 || err.code === 'UNAUTHORIZED' || err.code === 'CSRF_INVALID' || err.code === 'ADMIN_SESSION_EXPIRED')
  );
}

export function isBlockedError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === 'ACCOUNT_BLOCKED';
}

export function isNetworkError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === 'NETWORK_ERROR';
}

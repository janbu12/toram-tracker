import type {
  AdminAnnouncementsResponse,
  AdminAuditResponse,
  AdminDashboard,
  AdminItemsResponse,
  AdminSubmissionsResponse,
  AdminUsersResponse,
  AuthConfigResponse,
  AuthSessionInfo,
  ItemImportPreview,
  ItemImportResult,
  Announcement,
  GameSettings,
} from '@toram/core';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, csrf?: string | null): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-CSRF-Token'] = csrf;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Tidak dapat terhubung ke server.', 0, 'NETWORK_ERROR');
  }
  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const error = (data as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiError(error?.message ?? `Permintaan gagal (HTTP ${response.status}).`, response.status, error?.code ?? 'HTTP_ERROR');
  }
  return data as T;
}

export const getAuthConfig = () => request<AuthConfigResponse>('GET', '/api/auth/config');
export const getAdminSession = () => request<AuthSessionInfo>('GET', '/api/admin/session');
export const testAdminLogin = (email: string, name: string) =>
  request<AuthSessionInfo>('POST', '/api/admin/login', { email, name, deviceType: 'desktop' });
export const googleAdminLogin = (credential: string) =>
  request<AuthSessionInfo>('POST', '/api/admin/login', { credential, device: 'Admin Toram Tracker', deviceType: 'desktop' });
export const adminLogout = (csrf: string) =>
  request<AuthSessionInfo>('POST', '/api/admin/logout', {}, csrf);

export const getDashboard = () => request<AdminDashboard>('GET', '/api/admin/dashboard');
export const getSubmissions = (status = 'menunggu') =>
  request<AdminSubmissionsResponse>('GET', `/api/admin/submissions?status=${encodeURIComponent(status)}`);
export const patchSubmission = (id: string, patch: unknown, csrf: string) =>
  request<{ submission: unknown }>('PATCH', `/api/admin/submissions/${encodeURIComponent(id)}`, patch, csrf);
export const approveSubmission = (id: string, body: unknown, csrf: string) =>
  request<{ submission: unknown }>('POST', `/api/admin/submissions/${encodeURIComponent(id)}/approve`, body, csrf);
export const rejectSubmission = (id: string, reason: string, csrf: string) =>
  request<{ submission: unknown }>('POST', `/api/admin/submissions/${encodeURIComponent(id)}/reject`, { reason }, csrf);

export const getItems = (q = '') =>
  request<AdminItemsResponse>('GET', `/api/admin/items?q=${encodeURIComponent(q)}&includeInactive=true&limit=100`);
export const createItem = (body: unknown, csrf: string) =>
  request<{ item: unknown }>('POST', '/api/admin/items', body, csrf);
export const patchItem = (id: number, body: unknown, csrf: string) =>
  request<{ item: unknown }>('PATCH', `/api/admin/items/${id}`, body, csrf);
export const previewImport = (items: unknown) =>
  request<ItemImportPreview>('POST', '/api/admin/items/import/preview', Array.isArray(items) ? items : { items });
export const commitImport = (items: unknown, csrf: string) =>
  request<ItemImportResult>('POST', '/api/admin/items/import/commit', Array.isArray(items) ? items : { items }, csrf);

export const getUsers = () => request<AdminUsersResponse>('GET', '/api/admin/users');
export const setUserBlocked = (id: string, blocked: boolean, csrf: string) =>
  request<{ user: unknown }>('POST', `/api/admin/users/${encodeURIComponent(id)}/${blocked ? 'block' : 'unblock'}`, {}, csrf);
export const revokeSessions = (id: string, csrf: string) =>
  request<{ removed: number }>('POST', `/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {}, csrf);

export const getAudit = () => request<AdminAuditResponse>('GET', '/api/admin/audit?limit=200');
export const getSettings = () => request<{ gameSettings: GameSettings }>('GET', '/api/admin/settings');
export const putSettings = (body: unknown, csrf: string) =>
  request<{ gameSettings: GameSettings }>('PUT', '/api/admin/settings', body, csrf);

export const getAnnouncements = () => request<AdminAnnouncementsResponse>('GET', '/api/admin/announcements');
export const createAnnouncement = (body: unknown, csrf: string) =>
  request<{ announcement: Announcement }>('POST', '/api/admin/announcements', body, csrf);
export const patchAnnouncement = (id: string, body: unknown, csrf: string) =>
  request<{ announcement: Announcement }>('PATCH', `/api/admin/announcements/${encodeURIComponent(id)}`, body, csrf);
export const deleteAnnouncement = (id: string, csrf: string) =>
  request<{ ok: boolean }>('DELETE', `/api/admin/announcements/${encodeURIComponent(id)}`, {}, csrf);

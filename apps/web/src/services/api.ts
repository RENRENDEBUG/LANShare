import type {
  AddPeerRequest,
  AuthRequest,
  AuthResponse,
  ChunkUploadResponse,
  CompleteUploadResponse,
  DeleteHistoryResponse,
  DeviceInfo,
  DownloadLinkResponse,
  PairingTokenResponse,
  PublicConfig,
  ServerSettingsPatch,
  TransferListResponse,
  UploadStatusResponse,
} from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: string;
  body?: BodyInit | null;
  headers?: Record<string, string>;
  auth?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface TimeoutHandle {
  signal: AbortSignal;
  cleanup: () => void;
}

function withTimeout(external: AbortSignal | undefined, timeoutMs: number): TimeoutHandle {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }
  if (timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function errorFromResponse(status: number, payload: unknown): ApiError {
  if (payload && typeof payload === 'object') {
    const body = payload as { error?: { code?: unknown; message?: unknown }; code?: unknown };
    if (body.error && typeof body.error.code === 'string') {
      return new ApiError(status, body.error.code, typeof body.error.message === 'string' ? body.error.message : undefined);
    }
    if (typeof body.code === 'string') return new ApiError(status, body.code);
  }
  return new ApiError(status, `HTTP_${status}`);
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body = null, headers = {}, auth = true, timeoutMs = 30_000, signal } = options;
  const finalHeaders: Record<string, string> = { Accept: 'application/json', ...headers };
  if (auth) {
    const token = useAppStore.getState().token;
    if (token) finalHeaders.Authorization = `Bearer ${token}`;
  }
  if (typeof body === 'string' && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }
  const timed = withTimeout(signal, timeoutMs);
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: finalHeaders,
      body,
      signal: timed.signal,
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError(0, externalAborted(signal) ? 'ABORTED' : 'NETWORK_ERROR', 'Request aborted or timed out');
    }
    throw new ApiError(0, 'NETWORK_ERROR', error instanceof Error ? error.message : 'Network error');
  } finally {
    timed.cleanup();
  }

  const contentType = response.headers.get('content-type') ?? '';
  let payload: unknown = null;
  if (response.status !== 204) {
    if (contentType.includes('application/json')) {
      payload = await response.json().catch(() => null);
    } else {
      const text = await response.text().catch(() => '');
      payload = text ? { message: text.slice(0, 300) } : null;
    }
  }
  if (!response.ok) throw errorFromResponse(response.status, payload);
  return payload as T;
}

function externalAborted(signal: AbortSignal | undefined): boolean {
  return Boolean(signal?.aborted);
}

export const api = {
  getPublicConfig(): Promise<PublicConfig> {
    return request<PublicConfig>('/api/config', { auth: false, timeoutMs: 12_000 });
  },

  authSession(payload: Partial<AuthRequest>): Promise<AuthResponse> {
    return request<AuthResponse>('/api/auth/session', {
      method: 'POST',
      auth: false,
      body: JSON.stringify(payload),
      timeoutMs: 15_000,
    });
  },

  updateSettings(patch: ServerSettingsPatch): Promise<{ settings: import('@lanshare/shared').ServerSettings }> {
    return request('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) });
  },

  createPairToken(): Promise<PairingTokenResponse> {
    return request<PairingTokenResponse>('/api/pairing/token', {
      method: 'POST',
      body: JSON.stringify({}),
      timeoutMs: 15_000,
    });
  },

  listTransfers(limit = 500): Promise<TransferListResponse> {
    return request<TransferListResponse>(`/api/transfers?limit=${limit}`);
  },

  deleteTransfer(id: string): Promise<DeleteHistoryResponse> {
    return request<DeleteHistoryResponse>(`/api/transfers/${id}`, { method: 'DELETE' });
  },

  clearHistory(ids?: string[]): Promise<DeleteHistoryResponse> {
    return request<DeleteHistoryResponse>('/api/transfers', {
      method: 'DELETE',
      ...(ids ? { body: JSON.stringify({ ids }) } : {}),
    });
  },

  getUploadStatus(transferId: string, signal?: AbortSignal): Promise<UploadStatusResponse> {
    return request<UploadStatusResponse>(`/api/transfers/${transferId}/upload-status`, { signal });
  },

  async uploadChunk(
    transferId: string,
    index: number,
    data: Uint8Array,
    sha256: string,
    signal?: AbortSignal,
  ): Promise<ChunkUploadResponse> {
    return request<ChunkUploadResponse>(`/api/transfers/${transferId}/chunks/${index}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-chunk-sha256': sha256 },
      body: data as unknown as BodyInit,
      timeoutMs: 120_000,
      signal,
    });
  },

  completeUpload(transferId: string, signal?: AbortSignal): Promise<CompleteUploadResponse> {
    return request<CompleteUploadResponse>(`/api/transfers/${transferId}/complete`, {
      method: 'POST',
      signal,
      timeoutMs: 60_000,
    });
  },

  getDownloadLink(transferId: string): Promise<DownloadLinkResponse> {
    return request<DownloadLinkResponse>(`/api/transfers/${transferId}/download-link`);
  },

  addPeer(input: AddPeerRequest): Promise<{ device: DeviceInfo | null }> {
    return request<{ device: DeviceInfo | null }>('/api/discovery/peers', {
      method: 'POST',
      body: JSON.stringify(input),
      timeoutMs: 10_000,
    });
  },

  removePeer(id: string): Promise<{ ok: true }> {
    return request<{ ok: true }>(`/api/discovery/peers/${encodeURIComponent(id.replace(/^node:/, ''))}`, {
      method: 'DELETE',
    });
  },
};

export function apiErrorCode(error: unknown, fallback = 'unknown'): string {
  if (error instanceof ApiError) return error.code;
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  return fallback;
}

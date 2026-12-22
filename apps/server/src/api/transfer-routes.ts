import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { API_PREFIX, CHUNK_SIZE } from '@lanshare/shared';
import type {
  ChunkUploadResponse,
  CompleteUploadResponse,
  DeleteHistoryResponse,
  DownloadLinkResponse,
  TransferListResponse,
  UploadStatusResponse,
} from '@lanshare/shared';
import type { ApiContext } from './context';
import { UPLOAD_RATE_LIMIT, requireAuth } from './middleware';
import { AppError } from '../utils/errors';

interface RangeResult {
  start: number;
  end: number;
}

/** Returns null when there is no Range header, 'invalid' for malformed/unsatisfiable ranges. */
function parseRange(header: string | undefined, size: number): RangeResult | null | 'invalid' {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size <= 0) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (startRaw === '' && endRaw === '') return 'invalid';
  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startRaw);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return 'invalid';
  if (endRaw === '') return { start, end: size - 1 };
  const parsedEnd = Number(endRaw);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return 'invalid';
  return { start, end: Math.min(parsedEnd, size - 1) };
}

function contentDisposition(fileName: string): string {
  const fallback =
    fileName
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .slice(0, 120) || 'download';
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function registerTransferRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const auth = { preHandler: requireAuth(ctx.auth) };

  app.get<{ Querystring: { scope?: string; limit?: string } }>(
    '/api/transfers',
    auth,
    async (request): Promise<TransferListResponse> => {
      const limitRaw = Number(request.query.limit);
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 2000) : 500;
      const transfers = ctx.transfers.listTransfers(
        request.auth!.deviceId,
        request.auth!.role === 'host',
        request.query.scope === 'all',
        limit,
      );
      return { total: transfers.length, transfers };
    },
  );

  app.delete<{ Body: { ids?: unknown } | undefined }>(
    '/api/transfers',
    auth,
    async (request): Promise<DeleteHistoryResponse> => {
      let ids: string[] | undefined;
      if (request.body && typeof request.body === 'object' && 'ids' in request.body && request.body.ids !== undefined) {
        if (
          !Array.isArray(request.body.ids) ||
          request.body.ids.some((id) => typeof id !== 'string') ||
          request.body.ids.length > 500
        ) {
          throw new AppError(400, 'INVALID_IDS', 'ids must be an array of transfer ids.');
        }
        ids = request.body.ids as string[];
      }
      const removed = await ctx.transfers.deleteHistory(
        request.auth!.deviceId,
        request.auth!.role === 'host',
        ids,
      );
      return { ok: true, removed };
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/transfers/:id',
    auth,
    async (request): Promise<DeleteHistoryResponse> => {
      const removed = await ctx.transfers.deleteHistory(
        request.auth!.deviceId,
        request.auth!.role === 'host',
        [request.params.id],
      );
      return { ok: true, removed };
    },
  );

  app.post<{ Params: { id: string; index: string } }>(
    '/api/transfers/:id/chunks/:index',
    { preHandler: auth.preHandler, config: UPLOAD_RATE_LIMIT },
    async (request): Promise<ChunkUploadResponse> => {
      const body: unknown = request.body;
      if (!Buffer.isBuffer(body)) {
        throw new AppError(400, 'BINARY_BODY_REQUIRED', 'Send the chunk as application/octet-stream.');
      }
      if (body.byteLength > CHUNK_SIZE) {
        throw new AppError(413, 'CHUNK_TOO_LARGE', 'Chunk exceeds the maximum chunk size.');
      }
      const indexRaw = request.params.index;
      if (!/^\d+$/.test(indexRaw)) {
        throw new AppError(400, 'INVALID_CHUNK_INDEX', 'Chunk index must be a non-negative integer.');
      }
      const chunkIndex = Number(indexRaw);
      const header = request.headers['x-chunk-sha256'];
      const sha256 = typeof header === 'string' ? header : undefined;
      const result = await ctx.transfers.uploadChunk(
        request.params.id,
        chunkIndex,
        body,
        sha256,
        request.auth!.deviceId,
      );
      return { ok: true, ...result };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/transfers/:id/upload-status',
    auth,
    async (request): Promise<UploadStatusResponse> =>
      ctx.transfers.getUploadStatus(request.params.id, request.auth!.deviceId),
  );

  app.post<{ Params: { id: string } }>(
    '/api/transfers/:id/complete',
    auth,
    async (request): Promise<CompleteUploadResponse> =>
      ctx.transfers.completeUpload(request.params.id, request.auth!.deviceId),
  );

  app.get<{ Params: { id: string } }>(
    '/api/transfers/:id/download-link',
    auth,
    async (request): Promise<DownloadLinkResponse> =>
      ctx.transfers.getDownloadLink(request.params.id, request.auth!.deviceId),
  );

  // Browser-native download endpoint: authorised by a short-lived, transfer-scoped
  // HMAC URL issued only to the recipient. Streams from disk and honours Range.
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    '/api/transfers/:id/download',
    async (request, reply) => {
      const token = typeof request.query.token === 'string' ? request.query.token : '';
      const resolved = await ctx.transfers.resolveDownload(token);
      if (resolved.transfer.id !== request.params.id) {
        throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
      }
      let size: number;
      try {
        size = (await stat(resolved.filePath)).size;
      } catch {
        throw new AppError(410, 'TRANSFER_EXPIRED', 'The transfer file has expired.');
      }
      const transfer = resolved.transfer;
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': contentDisposition(transfer.fileName),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      const range = parseRange(request.headers.range, size);
      if (range === 'invalid') {
        return reply
          .code(416)
          .header('Content-Range', `bytes */${size}`)
          .header('Accept-Ranges', 'bytes')
          .send();
      }

      if (size === 0) {
        headers['Content-Length'] = '0';
        if (request.method !== 'HEAD') ctx.transfers.markDownloaded(transfer.id);
        return reply.code(200).headers(headers).send(Buffer.alloc(0));
      }

      const start = range?.start ?? 0;
      const end = range?.end ?? size - 1;
      headers['Content-Length'] = String(end - start + 1);
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;

      if (request.method === 'HEAD') {
        return reply.code(range ? 206 : 200).headers(headers).send();
      }

      const stream = createReadStream(resolved.filePath, { start, end });
      stream.on('end', () => {
        if (end === size - 1) {
          try {
            ctx.transfers.markDownloaded(transfer.id);
          } catch (error) {
            ctx.logger.warn({ err: error, transferId: transfer.id }, 'Could not mark transfer as downloaded');
          }
        }
      });
      stream.on('error', (error) => {
        request.log.warn({ err: error, transferId: transfer.id }, 'Download stream failed');
      });
      return reply.code(range ? 206 : 200).headers(headers).send(stream);
    },
  );
}

export { API_PREFIX };
export type { FastifyReply };

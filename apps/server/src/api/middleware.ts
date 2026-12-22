import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { PairingRole } from '@lanshare/shared';
import type { AuthService, AuthSession } from '../security/auth';
import { AppError } from '../utils/errors';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthSession;
  }
}

export function requireAuth(authService: AuthService, roles?: PairingRole[]): preHandlerHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const header = request.headers.authorization;
    const token = typeof header === 'string' && header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : null;
    const session = authService.verifyAccessToken(token);
    if (!session) throw new AppError(401, 'UNAUTHORIZED', 'A valid access token is required.');
    if (roles && !roles.includes(session.role)) {
      throw new AppError(403, 'FORBIDDEN', 'This action requires the host role.');
    }
    request.auth = session;
  };
}

export const AUTH_RATE_LIMIT = { rateLimit: { max: 60, timeWindow: '1 minute' } };
export const PAIRING_RATE_LIMIT = { rateLimit: { max: 60, timeWindow: '1 minute' } };
export const UPLOAD_RATE_LIMIT = { rateLimit: { max: 4000, timeWindow: '1 minute' } };

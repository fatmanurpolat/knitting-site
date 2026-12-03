import { FastifyReply, FastifyRequest } from 'fastify';
import { AppConfig } from '../../../infrastructure/config';

export const ADMIN_COOKIE = 'og_admin';
const ONE_WEEK = 60 * 60 * 24 * 7;

/**
 * The cookie holds the account's session version (signed). A password change
 * gives the account a new version, which signs out every other device.
 */
export function setLoginCookie(reply: FastifyReply, config: AppConfig, sessionVersion: string): void {
  reply.setCookie(ADMIN_COOKIE, `v1:${sessionVersion}`, {
    signed: true,
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    path: '/',
    maxAge: ONE_WEEK,
  });
}

export function clearLoginCookie(reply: FastifyReply): void {
  reply.clearCookie(ADMIN_COOKIE, { path: '/' });
}

export function isAuthenticated(req: FastifyRequest, sessionVersion: string): boolean {
  const raw = req.cookies?.[ADMIN_COOKIE];
  if (!raw) return false;
  const un = req.unsignCookie(raw);
  return un.valid && un.value === `v1:${sessionVersion}`;
}

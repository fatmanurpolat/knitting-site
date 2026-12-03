import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { StoredAdminPassword } from '../domain/model/AdminPassword';
import { AdminAccount } from '../domain/ports/in/AdminAccount';
import { AdminPasswordRepository } from '../domain/ports/out/AdminPasswordRepository';
import { ValidationError } from './AdminService';

const scrypt = promisify(crypto.scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>;
const KEY_LENGTH = 64;

export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

async function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = (await scrypt(password, salt, KEY_LENGTH)).toString('hex');
  return { hash, salt };
}

async function matches(password: string, salt: string, hash: string): Promise<boolean> {
  const expected = Buffer.from(hash, 'hex');
  const actual = await scrypt(password, salt, KEY_LENGTH);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function safeEqual(a: string, b: string): boolean {
  // Compare digests, so the lengths always match and nothing leaks through timing.
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export interface AdminAccountOptions {
  user: string;
  /** ADMIN_PASSWORD. Empty ⇒ the dashboard is off. */
  envPassword: string;
  /** Keys the login-cookie version while ADMIN_PASSWORD is in use. */
  sessionSecret: string;
  /** A database keeps the panel password; without one it cannot be changed. */
  persistent: boolean;
}

/**
 * Implements {@link AdminAccount}. The env password applies until the owner
 * changes it in the panel; from then on the stored scrypt hash applies, as
 * long as ADMIN_PASSWORD is unchanged (see {@link StoredAdminPassword}).
 */
export class AdminAccountService implements AdminAccount {
  private active: StoredAdminPassword | null = null;

  constructor(
    private readonly repository: AdminPasswordRepository,
    private readonly options: AdminAccountOptions,
  ) {}

  async init(): Promise<void> {
    const stored = await this.repository.load();
    this.active =
      stored && this.options.envPassword && (await matches(this.options.envPassword, stored.envSalt, stored.envHash))
        ? stored
        : null;
  }

  enabled(): boolean {
    return !!this.options.envPassword;
  }

  canChangePassword(): boolean {
    return this.enabled() && this.options.persistent;
  }

  usingPanelPassword(): boolean {
    return this.active !== null;
  }

  async verify(user: string, password: string): Promise<boolean> {
    if (!this.enabled()) return false;
    const userOk = safeEqual(user, this.options.user);
    const passwordOk = this.active
      ? await matches(password, this.active.salt, this.active.hash)
      : safeEqual(password, this.options.envPassword);
    return userOk && passwordOk;
  }

  sessionVersion(): string {
    if (this.active) return this.active.sessionKey;
    // ADMIN_PASSWORD in use: changing it on the server signs everybody out.
    return crypto
      .createHmac('sha256', this.options.sessionSecret)
      .update(`env:${this.options.envPassword}`)
      .digest('hex')
      .slice(0, 32);
  }

  async changePassword(next: string): Promise<void> {
    if (!this.canChangePassword()) {
      throw new ValidationError('Şifre bu kurulumda panelden değiştirilemez (veritabanı yok).');
    }
    if (next.length < MIN_PASSWORD_LENGTH) {
      throw new ValidationError(`Yeni şifre en az ${MIN_PASSWORD_LENGTH} karakter olmalı.`);
    }
    if (next.length > MAX_PASSWORD_LENGTH) {
      throw new ValidationError(`Yeni şifre en fazla ${MAX_PASSWORD_LENGTH} karakter olabilir.`);
    }
    if (safeEqual(next.toLowerCase(), this.options.user.toLowerCase())) {
      throw new ValidationError('Şifre kullanıcı adıyla aynı olamaz.');
    }
    if (await this.verify(this.options.user, next)) {
      throw new ValidationError('Yeni şifre şu anki şifreyle aynı. Farklı bir şifre yazın.');
    }
    const panel = await hashPassword(next);
    const env = await hashPassword(this.options.envPassword);
    const value: StoredAdminPassword = {
      hash: panel.hash,
      salt: panel.salt,
      envHash: env.hash,
      envSalt: env.salt,
      sessionKey: crypto.randomBytes(16).toString('hex'),
      changedAt: new Date().toISOString(),
    };
    await this.repository.save(value);
    this.active = value;
  }
}

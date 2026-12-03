import { Pool } from 'pg';
import { StoredAdminPassword } from '../../../domain/model/AdminPassword';
import { AdminPasswordRepository } from '../../../domain/ports/out/AdminPasswordRepository';

/**
 * Postgres-backed {@link AdminPasswordRepository}: one jsonb row in the
 * `site_settings` key/value table. It holds scrypt hashes only, never a password.
 */
export class PostgresAdminPasswordRepository implements AdminPasswordRepository {
  constructor(private readonly pool: Pool) {}

  async load(): Promise<StoredAdminPassword | null> {
    const { rows } = await this.pool.query<{ value: StoredAdminPassword }>(
      "SELECT value FROM site_settings WHERE key = 'admin_password'",
    );
    const value = rows[0]?.value;
    return value && value.hash && value.salt && value.envHash && value.envSalt && value.sessionKey ? value : null;
  }

  async save(value: StoredAdminPassword): Promise<void> {
    await this.pool.query(
      `INSERT INTO site_settings (key, value, updated_at) VALUES ('admin_password', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(value)],
    );
  }
}

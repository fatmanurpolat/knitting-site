import { Pool } from 'pg';
import { EMPTY_SITE_SETTINGS, SiteSettings } from '../../../domain/model/SiteSettings';
import { SettingsRepository } from '../../../domain/ports/out/SettingsRepository';

/** Postgres-backed {@link SettingsRepository}: one jsonb row in `site_settings`. */
export class PostgresSettingsRepository implements SettingsRepository {
  constructor(private readonly pool: Pool) {}

  async load(): Promise<SiteSettings> {
    const { rows } = await this.pool.query<{ value: Partial<SiteSettings> }>(
      "SELECT value FROM site_settings WHERE key = 'site'",
    );
    const value = rows[0]?.value ?? {};
    return {
      brand: value.brand ?? {},
      texts: value.texts ?? {},
      photos: value.photos ?? {},
    };
  }

  async save(settings: SiteSettings): Promise<void> {
    await this.pool.query(
      `INSERT INTO site_settings (key, value, updated_at) VALUES ('site', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(settings ?? EMPTY_SITE_SETTINGS)],
    );
  }
}

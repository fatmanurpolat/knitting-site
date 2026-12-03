import { EMPTY_SITE_SETTINGS, SiteSettings } from '../../../domain/model/SiteSettings';
import { SettingsRepository } from '../../../domain/ports/out/SettingsRepository';

/** {@link SettingsRepository} for running without a database. Ephemeral. */
export class InMemorySettingsRepository implements SettingsRepository {
  private settings: SiteSettings = EMPTY_SITE_SETTINGS;

  async load(): Promise<SiteSettings> {
    return this.settings;
  }

  async save(settings: SiteSettings): Promise<void> {
    this.settings = settings;
  }
}

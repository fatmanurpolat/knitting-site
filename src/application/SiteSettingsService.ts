import { EMPTY_SITE_SETTINGS, SiteSettings, siteSettingsImageIds } from '../domain/model/SiteSettings';
import { SiteSettingsAdmin } from '../domain/ports/in/SiteSettingsAdmin';
import { SettingsRepository } from '../domain/ports/out/SettingsRepository';

/**
 * Implements {@link SiteSettingsAdmin}. Every page needs the settings, so they
 * are loaded once at start-up and kept in memory; a save updates the copy. The
 * app runs as a single process, so the copy cannot go stale.
 */
export class SiteSettingsService implements SiteSettingsAdmin {
  private settings: SiteSettings = EMPTY_SITE_SETTINGS;

  constructor(private readonly repository: SettingsRepository) {}

  async init(): Promise<void> {
    this.settings = await this.repository.load();
  }

  current(): SiteSettings {
    return this.settings;
  }

  async update(next: SiteSettings): Promise<SiteSettings> {
    await this.repository.save(next);
    this.settings = next;
    return next;
  }

  /** Photos the settings use — the unused-photo cleanup must keep them. */
  imageIds(): string[] {
    return siteSettingsImageIds(this.settings);
  }
}

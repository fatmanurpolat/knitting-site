import { SiteSettings } from '../../model/SiteSettings';

/** Driven (outbound) port: where the {@link SiteSettings} are kept. */
export interface SettingsRepository {
  /** The saved settings, or empty settings if none were saved yet. */
  load(): Promise<SiteSettings>;
  save(settings: SiteSettings): Promise<void>;
}

import { SiteSettings } from '../../model/SiteSettings';

/**
 * Driving (inbound) port for the site settings: the web adapter reads the
 * current settings on every page; the dashboard changes them.
 */
export interface SiteSettingsAdmin {
  /** The current settings (kept in memory; no I/O). */
  current(): SiteSettings;
  /** Save new settings. Returns them. */
  update(next: SiteSettings): Promise<SiteSettings>;
}

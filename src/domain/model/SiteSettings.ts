import { Locale } from './Locale';

/**
 * Site-wide content the owner edits in the dashboard instead of in code: brand
 * details, page texts and the site's own photos. Every field is an override —
 * left out, the built-in value (env config, i18n messages, /public/images) is
 * used — so an empty settings object means "the site as shipped".
 */
export const SITE_PHOTO_SLOTS = ['hero', 'storyPortrait', 'storyProcess1', 'storyProcess2', 'storyProcess3'] as const;

export type SitePhotoSlot = (typeof SITE_PHOTO_SLOTS)[number];

export interface BrandOverrides {
  name?: string;
  instagramUrl?: string;
  whatsappUrl?: string;
  email?: string;
}

export interface SiteSettings {
  readonly brand: BrandOverrides;
  /** Per language: message key (e.g. "home.lede") → text replacing the built-in copy. */
  readonly texts: Partial<Record<Locale, Record<string, string>>>;
  /** Photo slot → stored image id replacing the built-in picture. */
  readonly photos: Partial<Record<SitePhotoSlot, string>>;
}

export const EMPTY_SITE_SETTINGS: SiteSettings = Object.freeze({ brand: {}, texts: {}, photos: {} });

/** Image ids the settings use (so the unused-photo cleanup keeps them). */
export function siteSettingsImageIds(settings: SiteSettings): string[] {
  return Object.values(settings.photos).filter((id): id is string => !!id);
}

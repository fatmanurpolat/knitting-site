import { Product } from '../domain/model/Product';
import { ProductCategory } from '../domain/model/ProductCategory';
import { ProductStatus } from '../domain/model/ProductStatus';
import { DEFAULT_LOCALE, Locale, LOCALES } from '../domain/model/Locale';

/** What the dashboard list can be narrowed to. Every field is optional. */
export interface ProductFilter {
  /** Free text, matched against every name and the slug. */
  query?: string;
  category?: ProductCategory;
  status?: ProductStatus;
  /** Products that still lack something. */
  missing?: 'translation' | 'price' | 'photo';
}

export const MISSING_FILTERS = ['translation', 'price', 'photo'] as const;

/**
 * Lower-case and drop accents, Turkish-aware, so "canta" finds "Çanta" and
 * "IŞIK" finds "ışık". Pure.
 */
export function foldForSearch(value: string): string {
  return value
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/**
 * The languages (other than Turkish) whose copy is missing: no name, or no
 * description while the Turkish one has a description. Pure.
 */
export function missingTranslations(product: Product): Locale[] {
  const base = product.translations[DEFAULT_LOCALE];
  return LOCALES.filter((locale) => {
    if (locale === DEFAULT_LOCALE) return false;
    const t = product.translations[locale];
    return !t.name.trim() || (!!base.description.trim() && !t.description.trim());
  });
}

function hasPhoto(product: Product): boolean {
  return !!product.image;
}

export function isFilterActive(filter: ProductFilter): boolean {
  return !!(filter.query || filter.category || filter.status || filter.missing);
}

/** The products that match every given criterion, in their original order. Pure. */
export function filterProducts(products: readonly Product[], filter: ProductFilter): Product[] {
  const words = foldForSearch(filter.query ?? '').split(/\s+/).filter(Boolean);
  return products.filter((p) => {
    if (filter.category && p.category !== filter.category) return false;
    if (filter.status && p.status !== filter.status) return false;
    if (filter.missing === 'translation' && missingTranslations(p).length === 0) return false;
    if (filter.missing === 'price' && p.priceCents > 0) return false;
    if (filter.missing === 'photo' && hasPhoto(p)) return false;
    if (words.length) {
      const haystack = foldForSearch(
        [p.slug, ...LOCALES.map((l) => p.translations[l].name)].join(' '),
      );
      if (!words.every((w) => haystack.includes(w))) return false;
    }
    return true;
  });
}

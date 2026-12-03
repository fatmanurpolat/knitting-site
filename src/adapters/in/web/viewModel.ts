import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AppConfig } from '../../../infrastructure/config';
import { Locale, LOCALES } from '../../../domain/model/Locale';
import { getMessages, Messages } from '../../../i18n/messages';
import { localizeHref, productPath } from '../../../i18n/urls';
import { Product } from '../../../domain/model/Product';
import { EMPTY_SITE_SETTINGS, SITE_PHOTO_SLOTS, SitePhotoSlot, SiteSettings } from '../../../domain/model/SiteSettings';
import { applyTextOverrides } from '../../../i18n/editableTexts';

export type PageKey = 'home' | 'story' | 'dolls' | 'bags' | 'contact';

/** Canonical (default-locale) path for each page — the switcher/nav localize it. */
const PAGE_PATH: Record<PageKey, string> = {
  home: '/',
  story: '/story',
  dolls: '/dolls',
  bags: '/bags',
  contact: '/contact',
};

const PAGE_ORDER: PageKey[] = ['home', 'story', 'dolls', 'bags', 'contact'];

/** BCP-47 locale for Intl price formatting. */
const PRICE_LOCALE: Record<Locale, string> = { tr: 'tr-TR', en: 'en-US', de: 'de-DE' };

export interface NavItem {
  key: PageKey;
  href: string;
  label: string;
}

export interface LangLink {
  locale: Locale;
  href: string;
  label: string;
  active: boolean;
}

/**
 * Data every page shares — brand info, the active language + its messages, which
 * nav link is active, the year, and a price formatter. Page handlers spread their
 * own data on top. Because EJS includes inherit the parent scope, partials
 * (nav/footer/product-card) can use all of these without them being re-passed.
 */
export interface BaseViewModel {
  brand: AppConfig['brand'];
  locale: Locale;
  /** Localized UI copy for the current language. */
  t: Messages;
  activePage: PageKey;
  year: number;
  nav: NavItem[];
  /** TR/EN/DE switcher pointing at the current page in each language. */
  langLinks: LangLink[];
  /** Prefix a root-absolute app path with the current locale, e.g. '/dolls' → '/en/dolls'. */
  href: (path: string) => string;
  formatPrice: (cents: number, currency: string) => string;
  /** Content hash of styles.css for cache-busting the stylesheet link. */
  assetVersion: string;
  /** Cloudflare Web Analytics beacon token ('' ⇒ no analytics script). */
  analyticsToken: string;
  /** Photo slot → URL of the picture to show: the owner's photo or the built-in one. */
  sitePhotos: Record<SitePhotoSlot, string>;
}

/** The pictures shipped in /public/images, used until the owner uploads their own. */
export const DEFAULT_SITE_PHOTOS: Record<SitePhotoSlot, string> = {
  hero: '/images/hero-monkey.jpeg',
  storyPortrait: '/images/story-portrait.png',
  storyProcess1: '/images/story-process-1.png',
  storyProcess2: '/images/story-process-2.png',
  storyProcess3: '/images/story-process-3.jpeg',
};

/** Photo slot → URL of the picture to show (the owner's photo or the built-in one). */
export function sitePhotoUrls(settings: SiteSettings = EMPTY_SITE_SETTINGS): Record<SitePhotoSlot, string> {
  return Object.fromEntries(
    SITE_PHOTO_SLOTS.map((slot) => {
      const id = settings.photos[slot];
      return [slot, id ? `/media/${id}` : DEFAULT_SITE_PHOTOS[slot]];
    }),
  ) as Record<SitePhotoSlot, string>;
}

/** The brand details with the owner's dashboard changes applied. */
export function effectiveBrand(config: AppConfig, settings: SiteSettings = EMPTY_SITE_SETTINGS): AppConfig['brand'] {
  const overrides = Object.fromEntries(Object.entries(settings.brand).filter(([, v]) => !!v));
  return { ...config.brand, ...overrides };
}

/**
 * Short content hash of the main stylesheet, appended to its URL as `?v=…` so a
 * deploy's CSS changes bypass the browser cache (assets are served with a long
 * max-age). Computed once per process — the app restarts on deploy, and the
 * static generator runs once, so the value is always fresh for the current CSS.
 */
let cachedAssetVersion: string | undefined;
export function assetVersion(publicDir: string): string {
  if (cachedAssetVersion !== undefined) return cachedAssetVersion;
  try {
    const css = readFileSync(path.join(publicDir, 'css', 'styles.css'));
    cachedAssetVersion = createHash('sha1').update(css).digest('hex').slice(0, 8);
  } catch {
    cachedAssetVersion = '0';
  }
  return cachedAssetVersion;
}

/** A locale-aware price formatter. Currency (usually TRY) is unchanged. */
export function makeFormatPrice(locale: Locale): (cents: number, currency: string) => string {
  const intlLocale = PRICE_LOCALE[locale];
  return (cents: number, currency: string): string => {
    try {
      return new Intl.NumberFormat(intlLocale, {
        style: 'currency',
        currency: currency || 'TRY',
      }).format((cents || 0) / 100);
    } catch {
      return `${((cents || 0) / 100).toFixed(2)} ${currency || 'TRY'}`;
    }
  };
}

/** Turkish price formatter, kept for the (Turkish-only) admin dashboard. */
export const formatPrice = makeFormatPrice('tr');

/** Placeholder values the seed uses for "not set" — treated as absent. */
const NOT_LISTED = new Set(['', '#etsy-link']);
const NO_INSTAGRAM = new Set(['', '#instagram-dm']);
const NO_WHATSAPP = new Set(['', '#whatsapp']);

/** The order/contact links shown on a product's page, resolved for that piece. */
export interface OrderLinks {
  /** External shop listing (Etsy/Amazon/…) when the piece is listed, else null. */
  shop: { href: string; label: string } | null;
  /** wa.me link carrying a prefilled, piece-specific message — null if WhatsApp is off. */
  whatsapp: string | null;
  /** Instagram link: the piece's own post if it has one, otherwise the brand profile. */
  instagram: string;
}

/**
 * Build the order links for a single product. Shared by the Fastify server and
 * the static generator so both emit identical URLs. `productUrl` is the piece's
 * absolute page URL; when provided it's appended to the WhatsApp message so the
 * maker sees exactly which piece is meant (omitted when the site origin is
 * unknown — the message still names the piece).
 */
export function buildOrderLinks(
  product: Product,
  brand: AppConfig['brand'],
  t: Messages,
  productUrl = '',
): OrderLinks {
  const shop = !NOT_LISTED.has(product.etsyUrl)
    ? {
        href: product.etsyUrl,
        label: /amazon\./i.test(product.etsyUrl)
          ? t.card.shopAmazon
          : /etsy\./i.test(product.etsyUrl)
            ? t.card.shopEtsy
            : t.card.shopGeneric,
      }
    : null;

  const instagram = !NO_INSTAGRAM.has(product.instagramUrl)
    ? product.instagramUrl
    : brand.instagramUrl;

  let whatsapp: string | null = null;
  if (!NO_WHATSAPP.has(brand.whatsappUrl)) {
    // Replacement-function form so a '$' in the product name is not interpreted
    // as a special replacement pattern ($&, $', $$, …).
    const template = product.status === 'sold' ? t.product.waMessageSold : t.product.waMessage;
    const message =
      template.replace('{product}', () => product.name) +
      (productUrl ? `\n${productUrl}` : '');
    const sep = brand.whatsappUrl.includes('?') ? '&' : '?';
    whatsapp = `${brand.whatsappUrl}${sep}text=${encodeURIComponent(message)}`;
  }

  return { shop, whatsapp, instagram };
}

/**
 * Everything the single-product template needs beyond the base view model:
 * the piece, its resolved order links, and product-specific meta/OG tags (so a
 * shared product link previews with its own title, description and photo). The
 * Fastify server and the static generator both call this, so a product page is
 * identical whichever renders it.
 */
export function productViewData(
  product: Product,
  config: AppConfig,
  view: Pick<BaseViewModel, 'locale' | 't' | 'brand'>,
): {
  product: Product;
  orderLinks: OrderLinks;
  metaTitle: string;
  metaDescription: string;
  ogImage: string;
} {
  const { locale, t, brand } = view;
  const productUrl = config.siteUrl
    ? config.siteUrl + localizeHref(locale, productPath(product.category, product.slug))
    : '';
  const ogImage =
    config.siteUrl && product.image
      ? product.image.startsWith('http')
        ? product.image
        : config.siteUrl + product.image
      : '';
  return {
    product,
    orderLinks: buildOrderLinks(product, brand, t, productUrl),
    metaTitle: product.name,
    metaDescription: product.description,
    ogImage,
  };
}

export function baseViewModel(
  config: AppConfig,
  activePage: PageKey,
  year: number,
  locale: Locale,
  settings: SiteSettings = EMPTY_SITE_SETTINGS,
): BaseViewModel {
  const t = applyTextOverrides(getMessages(locale), settings.texts[locale]);
  const nav: NavItem[] = PAGE_ORDER.map((key) => ({
    key,
    href: localizeHref(locale, PAGE_PATH[key]),
    label: t.nav[key],
  }));
  const langLinks: LangLink[] = LOCALES.map((l) => ({
    locale: l,
    href: localizeHref(l, PAGE_PATH[activePage]),
    label: l.toUpperCase(),
    active: l === locale,
  }));
  return {
    brand: effectiveBrand(config, settings),
    locale,
    t,
    activePage,
    year,
    nav,
    langLinks,
    href: (path: string) => localizeHref(locale, path),
    formatPrice: makeFormatPrice(locale),
    assetVersion: assetVersion(config.publicDir),
    analyticsToken: config.analytics.cloudflareToken,
    sitePhotos: sitePhotoUrls(settings),
  };
}

/** A category tile on the home page. */
export interface HomeCategory {
  key: 'dolls' | 'bags';
  href: string;
  count: number;
  /** Photo of the category's first piece that has one ('' when none has). */
  image: string;
}

/**
 * The home page's catalog data, shared by the Fastify server and the static
 * generator: the featured pieces, a second hero photo (a bag, so the hero shows
 * both kinds of pieces), one tile per category and a gallery of other pieces.
 */
export function homeViewData(
  featured: Product[],
  dolls: Product[],
  bags: Product[],
  locale: Locale,
): {
  featured: Product[];
  categories: HomeCategory[];
  heroAccent: Product | null;
  gallery: Product[];
} {
  // Each photo appears once on the page where possible: the featured pieces
  // first, then the second hero photo, the category tiles and the gallery take
  // pieces not shown yet.
  const withImage = (list: Product[]) => list.filter((p) => !!p.image);
  const used = new Set(featured.map((p) => p.id));
  const take = (list: Product[], accept: (p: Product) => boolean = () => true): Product | null => {
    const pick = withImage(list).find((p) => !used.has(p.id) && accept(p)) ?? null;
    if (pick) used.add(pick.id);
    return pick;
  };
  const heroAccent = take(bags, (p) => p.status !== 'sold');
  const tileImage = (list: Product[]) => (take(list) ?? withImage(list)[0])?.image ?? '';
  const categories: HomeCategory[] = [
    { key: 'dolls', href: localizeHref(locale, '/dolls'), count: dolls.length, image: tileImage(dolls) },
    { key: 'bags', href: localizeHref(locale, '/bags'), count: bags.length, image: tileImage(bags) },
  ];
  // The gallery layout has one large tile and rows of four: 9 or 5 pieces.
  const rest = withImage([...dolls, ...bags]).filter((p) => !used.has(p.id));
  const size = rest.length >= 9 ? 9 : rest.length >= 5 ? 5 : rest.length;
  return { featured, categories, heroAccent, gallery: rest.slice(0, size) };
}

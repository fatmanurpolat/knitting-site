import { Locale } from '../domain/model/Locale';
import { getMessages, Messages } from './messages';

/**
 * The page texts the owner can change in the dashboard (Site ayarları →
 * Metinler), per language. Keys are paths into {@link Messages}
 * ("home.lede"). Two keys are virtual: "home.title" and "home.titleScript"
 * are the plain-text halves of `home.titleHtml` (the second half is set in the
 * handwriting font), so nobody has to write HTML.
 */
export interface EditableText {
  key: string;
  label: string;
  multiline?: boolean;
}

export interface EditableTextGroup {
  title: string;
  texts: EditableText[];
}

export const EDITABLE_TEXT_GROUPS: EditableTextGroup[] = [
  {
    title: 'Ana sayfa',
    texts: [
      { key: 'home.eyebrow', label: 'Başlığın üstündeki küçük satır' },
      { key: 'home.title', label: 'Başlık' },
      { key: 'home.titleScript', label: 'Başlığın el yazısıyla yazılan sonu' },
      { key: 'home.lede', label: 'Tanıtım paragrafı ({brand} yazılan yere marka adı gelir)', multiline: true },
      { key: 'home.heroImgAlt', label: 'Ana fotoğrafın açıklaması (ekran okuyucular için)' },
      { key: 'home.heroNote', label: 'Ana fotoğrafın yanındaki not' },
      { key: 'home.dollsBlurb', label: 'Oyuncaklar kartının kısa açıklaması' },
      { key: 'home.bagsBlurb', label: 'Çantalar kartının kısa açıklaması' },
      { key: 'home.strip1', label: 'Özellik 1 (el emeği)', multiline: true },
      { key: 'home.strip2', label: 'Özellik 2 (malzeme)', multiline: true },
      { key: 'home.strip3', label: 'Özellik 3 (kişiye özel)', multiline: true },
      { key: 'home.featuredTitle', label: '“Öne çıkanlar” başlığı' },
      { key: 'home.galleryTitle', label: 'Galeri başlığı' },
      { key: 'home.orderTitle', label: 'Sipariş bölümünün başlığı' },
      { key: 'home.order1Title', label: 'Sipariş 1. adım başlığı' },
      { key: 'home.order1Text', label: 'Sipariş 1. adım metni', multiline: true },
      { key: 'home.order2Title', label: 'Sipariş 2. adım başlığı' },
      { key: 'home.order2Text', label: 'Sipariş 2. adım metni', multiline: true },
      { key: 'home.order3Title', label: 'Sipariş 3. adım başlığı' },
      { key: 'home.order3Text', label: 'Sipariş 3. adım metni', multiline: true },
      { key: 'home.quote', label: 'Atölye bölümündeki alıntı', multiline: true },
      { key: 'meta.home.description', label: 'Arama motorlarında görünen açıklama', multiline: true },
    ],
  },
  {
    title: 'Hikâyemiz',
    texts: [
      { key: 'story.title', label: 'Başlık', multiline: true },
      { key: 'story.portraitAlt', label: 'Portre fotoğrafının açıklaması' },
      { key: 'story.caption', label: 'Portrenin altındaki el yazısı' },
      { key: 'story.lead1', label: 'Birinci paragraf', multiline: true },
      { key: 'story.pull1', label: 'Öne çıkan söz', multiline: true },
      { key: 'story.lead2', label: 'İkinci paragraf', multiline: true },
      { key: 'story.processTitle', label: '“Nasıl yapılır” başlığı' },
      { key: 'story.step1Title', label: '1. adım başlığı' },
      { key: 'story.step1Text', label: '1. adım metni', multiline: true },
      { key: 'story.step1Alt', label: '1. adım fotoğrafının açıklaması' },
      { key: 'story.step2Title', label: '2. adım başlığı' },
      { key: 'story.step2Text', label: '2. adım metni', multiline: true },
      { key: 'story.step2Alt', label: '2. adım fotoğrafının açıklaması' },
      { key: 'story.step3Title', label: '3. adım başlığı' },
      { key: 'story.step3Text', label: '3. adım metni', multiline: true },
      { key: 'story.step3Alt', label: '3. adım fotoğrafının açıklaması' },
      { key: 'story.closingLede', label: 'Kapanış paragrafı', multiline: true },
      { key: 'story.closingQuote', label: 'Kapanış sözü', multiline: true },
    ],
  },
  {
    title: 'Oyuncaklar ve Çantalar',
    texts: [
      { key: 'dolls.title', label: 'Oyuncaklar sayfası başlığı' },
      { key: 'dolls.lede', label: 'Oyuncaklar sayfası paragrafı', multiline: true },
      { key: 'bags.title', label: 'Çantalar sayfası başlığı' },
      { key: 'bags.lede', label: 'Çantalar sayfası paragrafı', multiline: true },
    ],
  },
  {
    title: 'İletişim',
    texts: [
      { key: 'contact.title', label: 'Başlık' },
      { key: 'contact.lede', label: 'Paragraf', multiline: true },
      { key: 'contact.igText', label: 'Instagram kartının metni' },
      { key: 'contact.waText', label: 'WhatsApp kartının metni' },
      { key: 'contact.emailText', label: 'E-posta kartının metni' },
    ],
  },
  {
    title: 'Alt bilgi',
    texts: [
      { key: 'footer.tagline', label: 'Slogan' },
      { key: 'footer.handmade', label: 'En alttaki kısa not' },
    ],
  },
];

export const EDITABLE_TEXT_KEYS: readonly string[] = EDITABLE_TEXT_GROUPS.flatMap((g) => g.texts.map((t) => t.key));

/** Longest text the dashboard accepts for one field. */
export const MAX_TEXT_LENGTH = 3000;

/** Split `home.titleHtml` ("Plain, <span class="script">handwritten.</span>"). */
function splitTitle(titleHtml: string): { title: string; titleScript: string } {
  const m = /^([\s\S]*?)<span class="script">([\s\S]*)<\/span>\s*$/.exec(titleHtml);
  const unescape = (s: string) =>
    s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return m
    ? { title: unescape(m[1]!.trimEnd()), titleScript: unescape(m[2]!) }
    : { title: unescape(titleHtml.replace(/<[^>]*>/g, '')), titleScript: '' };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getPath(obj: unknown, path: string): string {
  const value = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
  return typeof value === 'string' ? value : '';
}

/** The built-in text of an editable key in a language. */
export function defaultText(locale: Locale, key: string): string {
  const t = getMessages(locale);
  if (key === 'home.title') return splitTitle(t.home.titleHtml).title;
  if (key === 'home.titleScript') return splitTitle(t.home.titleHtml).titleScript;
  return getPath(t, key);
}

/**
 * The messages with the owner's overrides applied. Pure: the shared message
 * objects are copied, never changed. Unknown keys are ignored.
 */
export function applyTextOverrides(t: Messages, overrides: Record<string, string> | undefined): Messages {
  if (!overrides || Object.keys(overrides).length === 0) return t;
  const out = structuredClone(t) as unknown as Record<string, Record<string, unknown>>;
  for (const [key, value] of Object.entries(overrides)) {
    if (!EDITABLE_TEXT_KEYS.includes(key) || key.startsWith('home.title')) continue;
    const parts = key.split('.');
    let node: Record<string, unknown> = out;
    for (const part of parts.slice(0, -1)) node = node[part] as Record<string, unknown>;
    if (node && typeof node[parts[parts.length - 1]!] === 'string') node[parts[parts.length - 1]!] = value;
  }
  if (overrides['home.title'] !== undefined || overrides['home.titleScript'] !== undefined) {
    const base = splitTitle(t.home.titleHtml);
    const title = overrides['home.title'] ?? base.title;
    const script = overrides['home.titleScript'] ?? base.titleScript;
    (out.home as Record<string, unknown>).titleHtml =
      escapeHtml(title) + (script ? ` <span class="script">${escapeHtml(script)}</span>` : '');
  }
  return out as unknown as Messages;
}

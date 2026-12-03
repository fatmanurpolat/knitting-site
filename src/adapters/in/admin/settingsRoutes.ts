import { FastifyInstance } from 'fastify';
import { CatalogAdmin } from '../../../domain/ports/in/CatalogAdmin';
import { SiteSettingsAdmin } from '../../../domain/ports/in/SiteSettingsAdmin';
import { AdminAccount } from '../../../domain/ports/in/AdminAccount';
import { MIN_PASSWORD_LENGTH } from '../../../application/AdminAccountService';
import { setLoginCookie } from './auth';
import { clearFailedLogins, loginThrottled, recordFailedLogin } from './loginThrottle';
import { AppConfig } from '../../../infrastructure/config';
import { DEFAULT_LOCALE, isLocale, Locale, LOCALES } from '../../../domain/model/Locale';
import { BrandOverrides, SITE_PHOTO_SLOTS, SitePhotoSlot } from '../../../domain/model/SiteSettings';
import { ValidationError } from '../../../application/AdminService';
import { defaultText, EDITABLE_TEXT_GROUPS, EDITABLE_TEXT_KEYS, MAX_TEXT_LENGTH } from '../../../i18n/editableTexts';
import { effectiveBrand, sitePhotoUrls } from '../web/viewModel';
import { MAX_IMAGE_MB, readMultipart } from './multipart';

interface SettingsDeps {
  config: AppConfig;
  admin: CatalogAdmin;
  siteSettings: SiteSettingsAdmin;
  account: AdminAccount;
  /** Shared dashboard view data (brand name, limits, …). */
  ctx: Record<string, unknown>;
}

const PHOTO_LABELS: Record<SitePhotoSlot, string> = {
  hero: 'Ana sayfa: büyük fotoğraf',
  storyPortrait: 'Hikâyemiz: portre',
  storyProcess1: 'Hikâyemiz: 1. adım',
  storyProcess2: 'Hikâyemiz: 2. adım',
  storyProcess3: 'Hikâyemiz: 3. adım',
};

const LANGUAGE_NAMES: Record<Locale, string> = { tr: 'Türkçe', en: 'English', de: 'Deutsch' };

const NOTICES: Record<string, string> = {
  brand: 'Marka bilgileri kaydedildi.',
  photo: 'Fotoğraf kaydedildi.',
  reset: 'Fotoğraf varsayılana döndü.',
  texts: 'Metinler kaydedildi.',
  password: 'Şifre değiştirildi. Diğer cihazlardaki oturumlar kapandı.',
};

function isPhotoSlot(value: string): value is SitePhotoSlot {
  return (SITE_PHOTO_SLOTS as readonly string[]).includes(value);
}

/** "+90 538 727 71 85" or a wa.me link → the number's digits ("905387277185"). */
function whatsappDigits(value: string): string {
  const fromLink = /wa\.me\/(\d+)/i.exec(value);
  return fromLink ? fromLink[1]! : value.replace(/[\s()+\-.]/g, '');
}

/** The brand form's fields as the owner sees them (WhatsApp as a phone number). */
function brandFormValues(brand: { name: string; instagramUrl: string; whatsappUrl: string; email: string }) {
  const digits = /wa\.me\/(\d+)/i.exec(brand.whatsappUrl)?.[1];
  return {
    name: brand.name,
    instagram: brand.instagramUrl,
    whatsapp: digits ? `+${digits}` : brand.whatsappUrl,
    email: brand.email,
  };
}

/**
 * Validate the brand form. Returns only the values that differ from the
 * built-in config, so a later change of the env defaults still applies to
 * fields the owner did not touch. Throws a ValidationError.
 */
function parseBrand(fields: Record<string, string | undefined>, config: AppConfig): BrandOverrides {
  const name = (fields.name ?? '').trim();
  if (!name) throw new ValidationError('Marka adı boş olamaz.');
  if (name.length > 60) throw new ValidationError('Marka adı en fazla 60 karakter olabilir.');

  let instagram = (fields.instagram ?? '').trim();
  if (!instagram) throw new ValidationError('Instagram adresi boş olamaz.');
  const handle = /^@?([A-Za-z0-9._]{1,30})$/.exec(instagram);
  if (handle) instagram = `https://www.instagram.com/${handle[1]}/`;
  if (!/^https:\/\/(www\.)?instagram\.com\/[A-Za-z0-9._/?=&-]+$/i.test(instagram)) {
    throw new ValidationError('Instagram adresi geçersiz. Kullanıcı adını (ör. @orgulog2) ya da profil linkini yazın.');
  }

  const digits = whatsappDigits((fields.whatsapp ?? '').trim());
  if (!/^\d{8,15}$/.test(digits)) {
    throw new ValidationError('WhatsApp numarası geçersiz. Ülke koduyla yazın, ör. +90 538 727 71 85.');
  }
  const whatsappUrl = `https://wa.me/${digits}`;

  const email = (fields.email ?? '').trim();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email) || email.length > 120) {
    throw new ValidationError('E-posta adresi geçersiz.');
  }

  const next: BrandOverrides = {};
  if (name !== config.brand.name) next.name = name;
  if (instagram !== config.brand.instagramUrl) next.instagramUrl = instagram;
  if (whatsappUrl !== config.brand.whatsappUrl) next.whatsappUrl = whatsappUrl;
  if (email !== config.brand.email) next.email = email;
  return next;
}

/**
 * Dashboard pages for the site's own content (Site ayarları): brand details,
 * the site's photos and the page texts in each language. Registered inside the
 * guarded admin scope, so login and the same-origin check already apply.
 */
export function registerSettingsRoutes(
  g: FastifyInstance,
  { config, admin, siteSettings, account, ctx }: SettingsDeps,
): void {
  const renderGeneral = (
    reply: import('fastify').FastifyReply,
    extra: { notice?: string | null; error?: string | null; brandValues?: ReturnType<typeof brandFormValues> } = {},
  ) => {
    const settings = siteSettings.current();
    const urls = sitePhotoUrls(settings);
    return reply.view('admin/settings.ejs', {
      ...ctx,
      tab: 'general',
      notice: extra.notice ?? null,
      error: extra.error ?? null,
      brandValues: extra.brandValues ?? brandFormValues(effectiveBrand(config, settings)),
      photos: SITE_PHOTO_SLOTS.map((slot) => ({
        slot,
        label: PHOTO_LABELS[slot],
        url: urls[slot],
        custom: !!settings.photos[slot],
      })),
      usingDatabase: !!config.database.url,
    });
  };

  g.get<{ Querystring: { done?: string } }>('/admin/settings', async (req, reply) => {
    return renderGeneral(reply, { notice: NOTICES[req.query.done ?? ''] ?? null });
  });

  g.post<{ Body: Record<string, string | undefined> }>('/admin/settings/brand', async (req, reply) => {
    const fields = req.body ?? {};
    try {
      const brand = parseBrand(fields, config);
      await siteSettings.update({ ...siteSettings.current(), brand });
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      reply.code(400);
      return renderGeneral(reply, {
        error: err.message,
        brandValues: {
          name: fields.name ?? '',
          instagram: fields.instagram ?? '',
          whatsapp: fields.whatsapp ?? '',
          email: fields.email ?? '',
        },
      });
    }
    return reply.redirect('/admin/settings?done=brand', 303);
  });

  g.post<{ Params: { slot: string } }>('/admin/settings/photos/:slot', async (req, reply) => {
    const { slot } = req.params;
    if (!isPhotoSlot(slot)) return reply.code(404).send('Not found');
    if (!req.isMultipart()) return reply.code(400).send('Bad request');
    const form = await readMultipart(req);
    try {
      if (form.fileTooLarge) {
        throw new ValidationError(`Fotoğraf çok büyük. En fazla ${MAX_IMAGE_MB} MB olabilir. Daha küçük bir fotoğraf seçin.`);
      }
      if (form.failed) throw new ValidationError('Fotoğraf tam gönderilemedi. Bağlantınızı kontrol edip yeniden deneyin.');
      const file = form.files.find((f) => f.field === 'photo');
      if (!file) throw new ValidationError('Önce bir fotoğraf seçin.');
      const imageId = await admin.uploadImage(file.buffer, file.mimetype);
      const current = siteSettings.current();
      const previous = current.photos[slot];
      await siteSettings.update({ ...current, photos: { ...current.photos, [slot]: imageId } });
      if (previous) await admin.discardImageIfUnused(previous);
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      reply.code(400);
      return renderGeneral(reply, { error: `${PHOTO_LABELS[slot]}: ${err.message}` });
    }
    return reply.redirect('/admin/settings?done=photo#photos', 303);
  });

  g.post<{ Params: { slot: string } }>('/admin/settings/photos/:slot/reset', async (req, reply) => {
    const { slot } = req.params;
    if (!isPhotoSlot(slot)) return reply.code(404).send('Not found');
    const current = siteSettings.current();
    const previous = current.photos[slot];
    if (previous) {
      const photos = { ...current.photos };
      delete photos[slot];
      await siteSettings.update({ ...current, photos });
      await admin.discardImageIfUnused(previous);
    }
    return reply.redirect('/admin/settings?done=reset#photos', 303);
  });

  // ── page texts, one language at a time ─────────────────────────────────────
  const renderTexts = (
    reply: import('fastify').FastifyReply,
    lang: Locale,
    extra: { notice?: string | null; error?: string | null; values?: Record<string, string> } = {},
  ) => {
    const overrides = siteSettings.current().texts[lang] ?? {};
    const groups = EDITABLE_TEXT_GROUPS.map((group) => ({
      title: group.title,
      texts: group.texts.map((text) => {
        const def = defaultText(lang, text.key);
        return {
          ...text,
          value: extra.values?.[text.key] ?? overrides[text.key] ?? def,
          changed: overrides[text.key] !== undefined,
          defaultValue: def,
        };
      }),
    }));
    return reply.view('admin/settings.ejs', {
      ...ctx,
      tab: 'texts',
      lang,
      languages: LOCALES.map((l) => ({ locale: l, name: LANGUAGE_NAMES[l], active: l === lang })),
      languageName: LANGUAGE_NAMES[lang],
      groups,
      changedCount: Object.keys(overrides).length,
      maxTextLength: MAX_TEXT_LENGTH,
      notice: extra.notice ?? null,
      error: extra.error ?? null,
      usingDatabase: !!config.database.url,
    });
  };

  g.get<{ Querystring: { lang?: string; done?: string } }>('/admin/settings/texts', async (req, reply) => {
    const lang = isLocale(req.query.lang ?? '') ? (req.query.lang as Locale) : DEFAULT_LOCALE;
    return renderTexts(reply, lang, { notice: NOTICES[req.query.done ?? ''] ?? null });
  });

  g.post<{ Body: Record<string, string | undefined> }>('/admin/settings/texts', async (req, reply) => {
    const body = req.body ?? {};
    const lang = isLocale(body.lang ?? '') ? (body.lang as Locale) : null;
    if (!lang) return reply.code(400).send('Bad request');
    const values: Record<string, string> = {};
    const overrides: Record<string, string> = {};
    let tooLong: string | null = null;
    for (const key of EDITABLE_TEXT_KEYS) {
      const raw = body[key];
      if (typeof raw !== 'string') continue; // not on the form: keep the stored value
      const value = raw.replace(/\r\n?/g, '\n').trim();
      values[key] = value;
      if (value.length > MAX_TEXT_LENGTH) tooLong ??= key;
      // Empty or unchanged: the built-in text is used (and follows future updates).
      if (value && value !== defaultText(lang, key)) overrides[key] = value;
    }
    if (tooLong) {
      const label = EDITABLE_TEXT_GROUPS.flatMap((g2) => g2.texts).find((t) => t.key === tooLong)?.label ?? tooLong;
      reply.code(400);
      return renderTexts(reply, lang, {
        error: `“${label}” en fazla ${MAX_TEXT_LENGTH} karakter olabilir.`,
        values,
      });
    }
    const current = siteSettings.current();
    const kept = Object.fromEntries(
      Object.entries(current.texts[lang] ?? {}).filter(([key]) => typeof body[key] !== 'string'),
    );
    await siteSettings.update({ ...current, texts: { ...current.texts, [lang]: { ...kept, ...overrides } } });
    return reply.redirect(`/admin/settings/texts?lang=${lang}&done=texts`, 303);
  });

  // ── password ──────────────────────────────────────────────────────────────
  const renderPassword = (
    reply: import('fastify').FastifyReply,
    extra: { notice?: string | null; error?: string | null } = {},
  ) =>
    reply.view('admin/settings.ejs', {
      ...ctx,
      tab: 'password',
      adminUser: config.admin.user,
      canChange: account.canChangePassword(),
      usingPanelPassword: account.usingPanelPassword(),
      minLength: MIN_PASSWORD_LENGTH,
      notice: extra.notice ?? null,
      error: extra.error ?? null,
      usingDatabase: !!config.database.url,
    });

  g.get<{ Querystring: { done?: string } }>('/admin/settings/password', async (req, reply) => {
    return renderPassword(reply, { notice: NOTICES[req.query.done ?? ''] ?? null });
  });

  g.post<{ Body: { current?: string; next?: string; confirm?: string } }>(
    '/admin/settings/password',
    async (req, reply) => {
      if (loginThrottled(req.ip)) {
        reply.code(429);
        return renderPassword(reply, { error: 'Çok fazla yanlış deneme. Birkaç dakika sonra tekrar deneyin.' });
      }
      const { current = '', next = '', confirm = '' } = req.body ?? {};
      if (!(await account.verify(config.admin.user, current))) {
        recordFailedLogin(req.ip);
        reply.code(400);
        return renderPassword(reply, { error: 'Şu anki şifre yanlış.' });
      }
      clearFailedLogins(req.ip);
      try {
        if (next !== confirm) throw new ValidationError('Yeni şifre ile tekrarı aynı değil.');
        await account.changePassword(next);
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        reply.code(400);
        return renderPassword(reply, { error: err.message });
      }
      // Keep this device signed in with the new session version.
      setLoginCookie(reply, config, account.sessionVersion());
      return reply.redirect('/admin/settings/password?done=password', 303);
    },
  );
}

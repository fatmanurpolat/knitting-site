import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CatalogAdmin, ProductPatch } from '../../../domain/ports/in/CatalogAdmin';
import { AppConfig } from '../../../infrastructure/config';
import { photoIdsOf, Product, ProductInput, slugify, toTranslations } from '../../../domain/model/Product';
import { isProductCategory } from '../../../domain/model/ProductCategory';
import { isProductStatus, ProductStatus } from '../../../domain/model/ProductStatus';
import { parsePriceToCents, TRASH_RETENTION_DAYS, ValidationError } from '../../../application/AdminService';
import {
  filterProducts,
  isFilterActive,
  missingTranslations,
  MISSING_FILTERS,
  ProductFilter,
} from '../../../application/productFilter';
import { effectiveBrand, formatPrice } from '../web/viewModel';
import { clearLoginCookie, isAuthenticated, setLoginCookie } from './auth';
import { clearFailedLogins, loginThrottled, recordFailedLogin } from './loginThrottle';
import { AdminAccount } from '../../../domain/ports/in/AdminAccount';
import { MAX_IMAGE_BYTES, MAX_IMAGE_MB, MAX_PHOTOS, ParsedForm, readMultipart } from './multipart';
import { registerSettingsRoutes } from './settingsRoutes';
import { SiteSettingsAdmin } from '../../../domain/ports/in/SiteSettingsAdmin';
import { ProductTranslation } from '../../../domain/ports/in/ProductTranslation';
import { TranslationError } from '../../../domain/ports/out/TextTranslator';

interface AdminDeps {
  config: AppConfig;
  admin: CatalogAdmin;
  siteSettings: SiteSettingsAdmin;
  account: AdminAccount;
  translation: ProductTranslation;
}

// Each translation is a paid call to an outside service: cap how many the panel
// can start (a stuck button or a script must not run up the bill).
const TRANSLATE_WINDOW_MS = 10 * 60 * 1000;
const TRANSLATE_MAX = 40;
let translateWindow = { start: 0, count: 0 };
function translateThrottled(): boolean {
  const now = Date.now();
  if (now - translateWindow.start > TRANSLATE_WINDOW_MS) translateWindow = { start: now, count: 0 };
  translateWindow.count++;
  return translateWindow.count > TRANSLATE_MAX;
}

// ── CSRF defence: state-changing admin requests must be same-origin ──────────
function isSameOriginWrite(req: FastifyRequest): boolean {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const host = req.headers.host;
  const src = req.headers.origin || req.headers.referer;
  if (!src || !host) return false;
  try {
    return new URL(src).host === host;
  } catch {
    return false;
  }
}

/** A form's photos: ids in display order and which one is the cover. */
interface PhotoState {
  ids: string[];
  cover: string | null;
}

function photoStateOf(product?: Product): PhotoState {
  return { ids: product ? photoIdsOf(product) : [], cover: product?.imageId ?? null };
}

/**
 * Settle a submitted form's photos into `photos`. The form lists its photos in
 * hidden `photos` fields — the product's saved photos and any uploaded on an
 * earlier failed submit, so nothing has to be chosen again — with a `cover`
 * radio and `remove` checkboxes. New files are added at the end. Throws a
 * ValidationError; `photos` then holds what to show on the form again.
 */
async function resolvePhotos(
  admin: CatalogAdmin,
  form: ParsedForm,
  photos: PhotoState,
  productId?: string,
): Promise<void> {
  const listed = [...new Set((form.lists.photos ?? []).map((id) => id.trim()).filter(Boolean))];
  const remove = new Set(form.lists.remove ?? []);
  for (const id of listed) {
    if (!(await admin.canReuseImage(id, productId))) {
      throw new ValidationError('Fotoğraflardan biri artık yok. Sayfayı yenileyip yeniden deneyin.');
    }
  }
  photos.ids = listed.filter((id) => !remove.has(id));
  const chosen = (form.fields.cover ?? '').trim();
  photos.cover = photos.ids.includes(chosen) ? chosen : photos.ids[0] ?? null;
  // A removed photo that no product uses (an upload not yet saved) can go now.
  // The product's own removed photos are deleted when the product is saved.
  for (const id of listed) if (remove.has(id)) await admin.discardImageIfUnused(id);

  if (form.fileTooLarge) {
    throw new ValidationError(
      `Fotoğraf çok büyük. Her fotoğraf en fazla ${MAX_IMAGE_MB} MB olabilir. Daha küçük bir fotoğraf seçin.`,
    );
  }
  if (form.failed) {
    throw new ValidationError('Form tam gönderilemedi. Bağlantınızı kontrol edip yeniden deneyin.');
  }
  if (form.tooManyFiles || photos.ids.length + form.files.length > MAX_PHOTOS) {
    throw new ValidationError(`Bir üründe en fazla ${MAX_PHOTOS} fotoğraf olabilir. Bazılarını kaldırın.`);
  }
  for (const file of form.files) {
    const id = await admin.uploadImage(file.buffer, file.mimetype);
    photos.ids.push(id);
    photos.cover ??= id;
  }
}

/** What the form template needs to show the photo tiles. */
function photoView(photos: PhotoState, saved: readonly string[] = []) {
  const savedSet = new Set(saved);
  return {
    photoIds: photos.ids,
    coverId: photos.cover,
    newPhotoIds: photos.ids.filter((id) => !savedSet.has(id)),
  };
}

/** Build the per-locale name/description map from the form fields. */
function translationsFromFields(fields: Record<string, string>): ProductInput['translations'] {
  return toTranslations({
    tr: { name: fields.name, description: fields.description },
    en: { name: fields.name_en, description: fields.description_en },
    de: { name: fields.name_de, description: fields.description_de },
  });
}

function buildInput(
  fields: Record<string, string>,
  photos: PhotoState,
  existing?: Product,
): ProductInput {
  const translations = translationsFromFields(fields);
  if (!translations.tr.name) throw new ValidationError('İsim (TR) zorunludur.');

  const category = (fields.category ?? '').trim();
  if (!isProductCategory(category)) throw new ValidationError("Kategori 'doll' veya 'bag' olmalı.");

  const slug = (fields.slug ?? '').trim()
    ? slugify(fields.slug!)
    : slugify(existing?.slug || translations.tr.name);
  const statusRaw = (fields.status ?? existing?.status ?? 'available').trim();
  if (!isProductStatus(statusRaw)) throw new ValidationError('Durum geçersiz.');

  const orderRaw = (fields.order ?? '').trim();
  const order = orderRaw ? Number.parseInt(orderRaw, 10) : existing?.order ?? 0;
  if (!Number.isFinite(order)) throw new ValidationError('Sıra sayısı geçersiz.');

  return {
    slug,
    category,
    translations,
    priceCents: parsePriceToCents(fields.price),
    currency: ((fields.currency ?? existing?.currency ?? 'TRY').trim().toUpperCase()) || 'TRY',
    imageId: photos.cover,
    galleryImageIds: photos.ids.filter((id) => id !== photos.cover),
    etsyUrl: (fields.etsyUrl ?? '').trim(),
    instagramUrl: (fields.instagramUrl ?? '').trim(),
    featured: ['on', 'true', '1'].includes(fields.featured ?? ''),
    order,
    status: statusRaw,
  };
}

/** The list filter from the query string; unknown values are ignored. */
function readFilter(query: Record<string, string | undefined>): ProductFilter {
  const filter: ProductFilter = {};
  const q = (query.q ?? '').trim().slice(0, 100);
  if (q) filter.query = q;
  if (query.category && isProductCategory(query.category)) filter.category = query.category;
  if (query.status && isProductStatus(query.status)) filter.status = query.status;
  if (query.missing && (MISSING_FILTERS as readonly string[]).includes(query.missing)) {
    filter.missing = query.missing as ProductFilter['missing'];
  }
  return filter;
}

/** Where to go after a quick change: only an /admin page, never another site. */
function safeBackUrl(raw: string | undefined): string {
  const url = (raw ?? '').trim();
  return /^\/admin(?:[/?#]|$)/.test(url) && !url.startsWith('//') ? url : '/admin';
}

/** One-off message parameters of the list page; not kept when coming back to it. */
const NOTICE_PARAMS = new Set(['updated', 'quickError', 'optimized', 'saved', 'trashed', 'restored']);

/** The list page URL with its current filters, without the one-off messages. */
function listUrl(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (!NOTICE_PARAMS.has(key) && typeof value === 'string' && value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `/admin?${qs}` : '/admin';
}

function withParam(url: string, key: string, value: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
}

/** Cents → the price as the user types it: "250" or "250,50". */
function priceInput(cents: number): string {
  if (!cents) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
}

/** A blank product for the "new" form / for re-rendering after a validation error. */
function draftFromFields(fields: Record<string, string> = {}, photos: PhotoState = photoStateOf()): Product {
  const imageId = photos.cover;
  const galleryImageIds = photos.ids.filter((id) => id !== imageId);
  const translations = translationsFromFields(fields);
  return {
    id: '',
    slug: fields.slug ?? '',
    category: (isProductCategory(fields.category ?? '') ? fields.category : 'doll') as Product['category'],
    name: translations.tr.name,
    description: translations.tr.description,
    translations,
    priceCents: 0,
    currency: (fields.currency ?? 'TRY') || 'TRY',
    imageId,
    image: imageId ? `/media/${imageId}` : '',
    galleryImageIds,
    gallery: galleryImageIds.map((id) => `/media/${id}`),
    etsyUrl: fields.etsyUrl ?? '',
    instagramUrl: fields.instagramUrl ?? '',
    featured: ['on', 'true', '1'].includes(fields.featured ?? ''),
    order: Number.parseInt(fields.order ?? '', 10) || 0,
    status: (isProductStatus(fields.status ?? '') ? fields.status : 'available') as ProductStatus,
  };
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  { config, admin, siteSettings, account, translation }: AdminDeps,
): Promise<void> {
  const ctx = {
    // A getter: the brand name can change in Site ayarları (spreading reads it anew).
    get brandName() {
      return effectiveBrand(config, siteSettings.current()).name;
    },
    formatPrice,
    maxImageBytes: MAX_IMAGE_BYTES,
    maxPhotos: MAX_PHOTOS,
    // The product form shows "Türkçeden çevir" only when a service is configured.
    canTranslate: translation.available(),
  };

  // ── public: login / logout ────────────────────────────────────────────────
  app.get<{ Querystring: { error?: string } }>('/admin/login', async (req, reply) => {
    if (isAuthenticated(req, account.sessionVersion())) return reply.redirect('/admin');
    return reply.view('admin/login.ejs', {
      ...ctx,
      error: req.query.error ? 'Kullanıcı adı veya şifre hatalı.' : null,
      disabled: !account.enabled(),
    });
  });

  app.post<{ Body: { user?: string; password?: string } }>('/admin/login', async (req, reply) => {
    if (loginThrottled(req.ip)) {
      reply.code(429);
      return reply.view('admin/login.ejs', {
        ...ctx,
        error: 'Çok fazla başarısız deneme. Birkaç dakika sonra tekrar deneyin.',
        disabled: !account.enabled(),
      });
    }
    const user = (req.body?.user ?? config.admin.user).trim();
    const password = req.body?.password ?? '';
    if (await account.verify(user, password)) {
      clearFailedLogins(req.ip);
      setLoginCookie(reply, config, account.sessionVersion());
      return reply.redirect('/admin');
    }
    recordFailedLogin(req.ip);
    return reply.redirect('/admin/login?error=1');
  });

  app.post('/admin/logout', async (_req, reply) => {
    clearLoginCookie(reply);
    return reply.redirect('/admin/login');
  });

  // ── guarded: everything else under /admin ──────────────────────────────────
  await app.register(async (g) => {
    g.addHook('onRequest', async (req, reply) => {
      if (!isAuthenticated(req, account.sessionVersion())) {
        return reply.redirect('/admin/login');
      }
      // Block cross-site writes (create/update/delete) as CSRF defence-in-depth.
      if (!isSameOriginWrite(req)) {
        reply.code(403);
        return reply.send('Forbidden: cross-site request blocked.');
      }
    });

    g.get<{
      Querystring: {
        optimized?: string; saved?: string; updated?: string; quickError?: string;
        trashed?: string; restored?: string;
        q?: string; category?: string; status?: string; missing?: string;
      };
    }>('/admin', async (req, reply) => {
      const [allProducts, largeImages, trash] = await Promise.all([
        admin.listAll(),
        admin.countLargeImages(),
        admin.listTrash(),
      ]);
      const filter = readFilter(req.query);
      const products = filterProducts(allProducts, filter);
      const updatedId = req.query.updated ?? null;
      const updatedProduct = updatedId ? allProducts.find((p) => p.id === updatedId) : undefined;
      let notice: string | null = updatedProduct ? `“${updatedProduct.name}” güncellendi.` : null;
      const quickError = req.query.quickError ? String(req.query.quickError).slice(0, 200) : null;
      // Just trashed: the notice offers an undo.
      const trashedProduct = req.query.trashed ? trash.find((p) => p.id === req.query.trashed) ?? null : null;
      const restoredProduct = req.query.restored ? allProducts.find((p) => p.id === req.query.restored) : undefined;
      if (restoredProduct) notice = `“${restoredProduct.name}” geri alındı.`;
      if (req.query.optimized !== undefined) {
        const count = Number.parseInt(req.query.optimized, 10) || 0;
        const savedMb = (Number.parseInt(req.query.saved ?? '', 10) || 0) / (1024 * 1024);
        notice = count
          ? `${count} fotoğraf küçültüldü, ${savedMb.toFixed(1).replace('.', ',')} MB yer açıldı.`
          : 'Küçültülecek fotoğraf bulunamadı.';
      }
      return reply.view('admin/list.ejs', {
        ...ctx,
        products,
        totalCount: allProducts.length,
        filter,
        filtered: isFilterActive(filter),
        // Reordering a partial list would be confusing: only on a full category.
        sortable: !filter.query && !filter.status && !filter.missing,
        missingTranslations,
        largeImages,
        trashCount: trash.length,
        trashedProduct,
        notice,
        quickError,
        updatedId,
        backUrl: listUrl(req.query),
        priceInput,
      });
    });

    // Shrink photos stored before upload-time resizing existed (same ids, so
    // products keep their photos).
    g.post('/admin/images/optimize', async (_req, reply) => {
      const { optimized, savedBytes } = await admin.optimizeLargeImages();
      return reply.redirect(`/admin?optimized=${optimized}&saved=${savedBytes}`);
    });

    // ?from=<id> opens the form filled from another product ("Kopyala"). Its
    // photos are copied now; if the form is left unsaved, the cleanup removes them.
    g.get<{ Querystring: { from?: string } }>('/admin/products/new', async (req, reply) => {
      const source = req.query.from ? await admin.getById(req.query.from) : null;
      if (!source) {
        return reply.view('admin/form.ejs', {
          ...ctx,
          mode: 'new',
          action: '/admin/products',
          product: draftFromFields(),
          ...photoView(photoStateOf()),
          error: null,
        });
      }
      const copies = await admin.duplicateImages(photoIdsOf(source));
      const photos: PhotoState = { ids: copies, cover: copies[0] ?? null };
      const draft: Product = {
        ...draftFromFields({}, photos),
        category: source.category,
        translations: {
          ...source.translations,
          tr: { ...source.translations.tr, name: `${source.translations.tr.name} (kopya)` },
        },
        priceCents: source.priceCents,
        currency: source.currency,
        etsyUrl: source.etsyUrl,
        instagramUrl: source.instagramUrl,
      };
      return reply.view('admin/form.ejs', {
        ...ctx,
        mode: 'new',
        action: '/admin/products',
        product: draft,
        ...photoView(photos),
        copiedFrom: source.name,
        error: null,
      });
    });

    g.post('/admin/products', async (req, reply) => {
      const form = await readMultipart(req);
      const { fields } = form;
      const photos = photoStateOf();
      try {
        await resolvePhotos(admin, form, photos);
        const input = buildInput(fields, photos);
        // A slug made from the name gets a free variant ("-2") instead of an error.
        if (!(fields.slug ?? '').trim()) input.slug = await admin.uniqueSlug(input.slug);
        if (!(fields.order ?? '').trim()) input.order = await admin.nextOrder(input.category);
        await admin.createProduct(input);
        return reply.redirect('/admin');
      } catch (err) {
        return renderFormError(reply, err, {
          mode: 'new',
          action: '/admin/products',
          product: draftFromFields(fields, photos),
          priceText: fields.price ?? '',
          ...photoView(photos),
        });
      }
    });

    g.get<{ Params: { id: string } }>('/admin/products/:id/edit', async (req, reply) => {
      const product = await admin.getById(req.params.id);
      if (!product) return reply.redirect('/admin');
      return reply.view('admin/form.ejs', {
        ...ctx,
        mode: 'edit',
        action: `/admin/products/${product.id}`,
        product,
        ...photoView(photoStateOf(product), photoIdsOf(product)),
        error: null,
      });
    });

    g.post<{ Params: { id: string } }>('/admin/products/:id', async (req, reply) => {
      const existing = await admin.getById(req.params.id);
      if (!existing) return reply.redirect('/admin');
      const form = await readMultipart(req);
      const { fields } = form;
      const photos = photoStateOf(existing);
      try {
        await resolvePhotos(admin, form, photos, existing.id);
        const input = buildInput(fields, photos, existing);
        await admin.updateProduct(existing.id, input);
        return reply.redirect('/admin');
      } catch (err) {
        return renderFormError(reply, err, {
          mode: 'edit',
          action: `/admin/products/${existing.id}`,
          product: { ...draftFromFields(fields, photos), id: existing.id },
          priceText: fields.price ?? '',
          ...photoView(photos, photoIdsOf(existing)),
        });
      }
    });

    // ── quick changes from the product list (plain forms; admin.js only
    //    auto-submits the status select) ──────────────────────────────────────
    g.post<{ Params: { id: string }; Body: Record<string, string | undefined> }>(
      '/admin/products/:id/quick',
      async (req, reply) => {
        const body = req.body ?? {};
        const back = safeBackUrl(body.back);
        const patch: ProductPatch = {};
        try {
          if (body.featured !== undefined) patch.featured = body.featured === 'on';
          if (body.status !== undefined) {
            if (!isProductStatus(body.status)) throw new ValidationError('Durum geçersiz.');
            patch.status = body.status;
          }
          if (body.price !== undefined) patch.priceCents = parsePriceToCents(body.price);
          const updated = await admin.patchProduct(req.params.id, patch);
          if (!updated) return reply.redirect(back);
          return reply.redirect(withParam(back, 'updated', updated.id) + `#p-${updated.id}`);
        } catch (err) {
          if (!(err instanceof ValidationError)) throw err;
          return reply.redirect(withParam(back, 'quickError', err.message) + `#p-${req.params.id}`);
        }
      },
    );

    // ── "Türkçeden çevir" on the product form (admin.js, JSON) ─────────────────
    // Returns the EN/DE texts only; nothing is saved until the form is submitted.
    g.post<{ Body: { name?: unknown; description?: unknown } }>('/admin/products/translate', async (req, reply) => {
      const { name, description } = req.body ?? {};
      if (typeof name !== 'string' || (description !== undefined && typeof description !== 'string')) {
        reply.code(400);
        return { ok: false, error: 'Geçersiz istek.' };
      }
      if (!translation.available()) {
        reply.code(404);
        return { ok: false, error: 'Çeviri servisi ayarlanmamış.' };
      }
      if (translateThrottled()) {
        reply.code(429);
        return { ok: false, error: 'Çok fazla çeviri istendi. Birkaç dakika sonra yeniden deneyin.' };
      }
      try {
        const result = await translation.translateFromTurkish({ name, description: description ?? '' });
        return { ok: true, en: result.en, de: result.de };
      } catch (err) {
        if (err instanceof ValidationError) {
          reply.code(400);
          return { ok: false, error: err.message };
        }
        if (err instanceof TranslationError) {
          req.log.warn({ reason: err.reason, detail: err.message }, 'product translation failed');
          reply.code(502);
          return { ok: false, error: err.message };
        }
        throw err;
      }
    });

    // ── ordering: drag and drop (admin.js, JSON) and ↑/↓ buttons (plain forms) ──
    g.post<{ Body: { category?: unknown; ids?: unknown } }>('/admin/products/reorder', async (req, reply) => {
      const { category, ids } = req.body ?? {};
      if (typeof category !== 'string' || !isProductCategory(category) || !Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
        reply.code(400);
        return { ok: false, error: 'Geçersiz istek.' };
      }
      try {
        await admin.reorder(category, ids as string[]);
        return { ok: true };
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        reply.code(409);
        return { ok: false, error: err.message };
      }
    });

    g.post<{ Params: { id: string }; Body: { direction?: string; back?: string } }>(
      '/admin/products/:id/move',
      async (req, reply) => {
        const direction = req.body?.direction === 'up' ? 'up' : 'down';
        await admin.move(req.params.id, direction);
        return reply.redirect(`${safeBackUrl(req.body?.back)}#p-${req.params.id}`);
      },
    );

    // ── trash: "Sil" moves a product to the trash; it can be restored for
    //    TRASH_RETENTION_DAYS days, then the sweep in main.ts deletes it ───────
    g.post<{ Params: { id: string }; Body: { back?: string } }>('/admin/products/:id/delete', async (req, reply) => {
      const back = safeBackUrl(req.body?.back);
      const product = await admin.trashProduct(req.params.id);
      return reply.redirect(product ? withParam(back, 'trashed', product.id) : back);
    });

    g.post<{ Params: { id: string }; Body: { back?: string } }>('/admin/products/:id/restore', async (req, reply) => {
      const back = safeBackUrl(req.body?.back);
      const ok = await admin.restoreProduct(req.params.id);
      return reply.redirect(ok ? withParam(back, 'restored', req.params.id) + `#p-${req.params.id}` : back);
    });

    g.get<{ Querystring: { deleted?: string } }>('/admin/trash', async (req, reply) => {
      const trash = await admin.listTrash();
      const deleted = Number.parseInt(req.query.deleted ?? '', 10);
      return reply.view('admin/trash.ejs', {
        ...ctx,
        trash,
        retentionDays: TRASH_RETENTION_DAYS,
        notice: Number.isFinite(deleted) ? `${deleted} ürün kalıcı olarak silindi.` : null,
        formatDate: (d: Date) =>
          new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d),
        purgeDate: (d: Date) =>
          new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }).format(
            new Date(d.getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000),
          ),
      });
    });

    g.post<{ Params: { id: string } }>('/admin/products/:id/purge', async (req, reply) => {
      const ok = await admin.deleteForever(req.params.id);
      return reply.redirect(`/admin/trash?deleted=${ok ? 1 : 0}`);
    });

    g.post('/admin/trash/empty', async (_req, reply) => {
      const deleted = await admin.emptyTrash();
      return reply.redirect(`/admin/trash?deleted=${deleted}`);
    });

    registerSettingsRoutes(g, { config, admin, siteSettings, account, ctx });

    /**
     * Show the form again with everything the user entered: the price as typed
     * and the photos already uploaded (kept in hidden fields), so nothing has to
     * be entered twice.
     */
    function renderFormError(
      reply: FastifyReply,
      err: unknown,
      view: {
        mode: 'new' | 'edit';
        action: string;
        product: Product;
        priceText: string;
        photoIds: string[];
        coverId: string | null;
        newPhotoIds: string[];
      },
    ) {
      let message: string;
      if (err instanceof ValidationError) {
        message = err.message;
      } else {
        reply.log.error({ err }, 'admin product save failed');
        message = 'Bir hata oluştu. Tekrar deneyin.';
      }
      reply.code(400);
      return reply.view('admin/form.ejs', { ...ctx, ...view, error: message });
    }
  });
}

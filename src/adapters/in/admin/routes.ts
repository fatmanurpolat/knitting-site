import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CatalogAdmin, ProductPatch } from '../../../domain/ports/in/CatalogAdmin';
import { AppConfig } from '../../../infrastructure/config';
import { Product, ProductInput, slugify, toTranslations } from '../../../domain/model/Product';
import { isProductCategory } from '../../../domain/model/ProductCategory';
import { isProductStatus, ProductStatus } from '../../../domain/model/ProductStatus';
import { parsePriceToCents, ValidationError } from '../../../application/AdminService';
import { formatPrice } from '../web/viewModel';
import { checkCredentials, clearLoginCookie, isAuthenticated, setLoginCookie } from './auth';

interface AdminDeps {
  config: AppConfig;
  admin: CatalogAdmin;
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

// ── Login brute-force throttle (per client IP; requires trustProxy) ──────────
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX = 10;
const loginAttempts = new Map<string, { count: number; first: number }>();
function loginThrottled(ip: string): boolean {
  const rec = loginAttempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.delete(ip);
    return false;
  }
  return rec.count >= LOGIN_MAX;
}
function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, first: now });
  } else {
    rec.count++;
  }
}

/**
 * Largest photo the dashboard accepts. Photos are shrunk on upload, so this only
 * has to admit a full-size phone photo. The multipart limit in server.ts and the
 * nginx client_max_body_size (ansible) follow it.
 */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_MB = MAX_IMAGE_BYTES / (1024 * 1024);

interface ParsedForm {
  fields: Record<string, string>;
  file?: { buffer: Buffer; mimetype: string; filename: string };
  /** The chosen photo was larger than MAX_IMAGE_BYTES; it was cut off and dropped. */
  fileTooLarge: boolean;
  /** The upload broke off; `fields` holds what was read before that. */
  failed: boolean;
}

/**
 * Read a multipart product form: text fields + at most one uploaded file. Never
 * throws, so a bad upload re-renders the form with what the user typed instead
 * of a bare JSON error page. Needs `throwFileSizeLimit: false` (see server.ts):
 * an over-size file is then cut off and flagged, and the fields after it still parse.
 */
async function readMultipart(req: FastifyRequest): Promise<ParsedForm> {
  const form: ParsedForm = { fields: {}, fileTooLarge: false, failed: false };
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer();
        if (part.file.truncated) {
          form.fileTooLarge = true;
        } else if (part.filename && buffer.length > 0) {
          form.file = { buffer, mimetype: part.mimetype, filename: part.filename };
        }
      } else {
        form.fields[part.fieldname] = String(part.value ?? '');
      }
    }
  } catch (err) {
    req.log.warn({ err }, 'admin form upload failed');
    form.failed = true;
  }
  return form;
}

/**
 * Settle the photo for a submitted form into `image.imageId`. A photo uploaded on
 * an earlier failed submit comes back in the hidden `pendingImageId` field, so the
 * user does not have to choose it again; a newly chosen file replaces it. Throws a
 * ValidationError; `image.imageId` then holds the photo to show on the form again.
 */
async function resolveImage(
  admin: CatalogAdmin,
  form: ParsedForm,
  image: { imageId: string | null },
  productId?: string,
): Promise<void> {
  const pending = (form.fields.pendingImageId ?? '').trim();
  if (pending) {
    if (!(await admin.canReuseImage(pending, productId))) {
      throw new ValidationError('Daha önce yüklediğiniz görsel artık yok. Görseli yeniden seçin.');
    }
    image.imageId = pending;
  }
  if (form.fileTooLarge) {
    throw new ValidationError(
      `Fotoğraf çok büyük. En fazla ${MAX_IMAGE_MB} MB yükleyebilirsiniz. Daha küçük bir fotoğraf seçin.`,
    );
  }
  if (form.failed) {
    throw new ValidationError('Form tam gönderilemedi. Bağlantınızı kontrol edip yeniden deneyin.');
  }
  if (form.file) {
    const uploaded = await admin.uploadImage(form.file.buffer, form.file.mimetype);
    if (pending) await admin.discardImageIfUnused(pending);
    image.imageId = uploaded;
  }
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
  imageId: string | null,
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
    imageId,
    etsyUrl: (fields.etsyUrl ?? '').trim(),
    instagramUrl: (fields.instagramUrl ?? '').trim(),
    featured: ['on', 'true', '1'].includes(fields.featured ?? ''),
    order,
    status: statusRaw,
  };
}

/** Where to go after a quick change: only an /admin page, never another site. */
function safeBackUrl(raw: string | undefined): string {
  const url = (raw ?? '').trim();
  return /^\/admin(?:[/?#]|$)/.test(url) && !url.startsWith('//') ? url : '/admin';
}

/** One-off message parameters of the list page; not kept when coming back to it. */
const NOTICE_PARAMS = new Set(['updated', 'quickError', 'optimized', 'saved']);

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
function draftFromFields(fields: Record<string, string> = {}, imageId: string | null = null): Product {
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
    etsyUrl: fields.etsyUrl ?? '',
    instagramUrl: fields.instagramUrl ?? '',
    featured: ['on', 'true', '1'].includes(fields.featured ?? ''),
    order: Number.parseInt(fields.order ?? '', 10) || 0,
    status: (isProductStatus(fields.status ?? '') ? fields.status : 'available') as ProductStatus,
  };
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  { config, admin }: AdminDeps,
): Promise<void> {
  const ctx = { brandName: config.brand.name, formatPrice, maxImageBytes: MAX_IMAGE_BYTES };

  // ── public: login / logout ────────────────────────────────────────────────
  app.get<{ Querystring: { error?: string } }>('/admin/login', async (req, reply) => {
    if (isAuthenticated(req)) return reply.redirect('/admin');
    return reply.view('admin/login.ejs', {
      ...ctx,
      error: req.query.error ? 'Kullanıcı adı veya şifre hatalı.' : null,
      disabled: !config.admin.password,
    });
  });

  app.post<{ Body: { user?: string; password?: string } }>('/admin/login', async (req, reply) => {
    if (loginThrottled(req.ip)) {
      reply.code(429);
      return reply.view('admin/login.ejs', {
        ...ctx,
        error: 'Çok fazla başarısız deneme. Birkaç dakika sonra tekrar deneyin.',
        disabled: !config.admin.password,
      });
    }
    const user = (req.body?.user ?? config.admin.user).trim();
    const password = req.body?.password ?? '';
    if (checkCredentials(config, user, password)) {
      loginAttempts.delete(req.ip);
      setLoginCookie(reply, config);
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
      if (!isAuthenticated(req)) {
        return reply.redirect('/admin/login');
      }
      // Block cross-site writes (create/update/delete) as CSRF defence-in-depth.
      if (!isSameOriginWrite(req)) {
        reply.code(403);
        return reply.send('Forbidden: cross-site request blocked.');
      }
    });

    g.get<{ Querystring: { optimized?: string; saved?: string; updated?: string; quickError?: string } }>('/admin', async (req, reply) => {
      const [products, largeImages] = await Promise.all([admin.listAll(), admin.countLargeImages()]);
      const updatedId = req.query.updated ?? null;
      const updatedProduct = updatedId ? products.find((p) => p.id === updatedId) : undefined;
      let notice: string | null = updatedProduct ? `“${updatedProduct.name}” güncellendi.` : null;
      const quickError = req.query.quickError ? String(req.query.quickError).slice(0, 200) : null;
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
        largeImages,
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

    g.get('/admin/products/new', async (_req, reply) => {
      return reply.view('admin/form.ejs', {
        ...ctx,
        mode: 'new',
        action: '/admin/products',
        product: draftFromFields(),
        error: null,
      });
    });

    g.post('/admin/products', async (req, reply) => {
      const form = await readMultipart(req);
      const { fields } = form;
      const image = { imageId: null as string | null };
      try {
        await resolveImage(admin, form, image);
        const input = buildInput(fields, image.imageId);
        // A slug made from the name gets a free variant ("-2") instead of an error.
        if (!(fields.slug ?? '').trim()) input.slug = await admin.uniqueSlug(input.slug);
        if (!(fields.order ?? '').trim()) input.order = await admin.nextOrder(input.category);
        await admin.createProduct(input);
        return reply.redirect('/admin');
      } catch (err) {
        return renderFormError(reply, err, {
          mode: 'new',
          action: '/admin/products',
          product: draftFromFields(fields, image.imageId),
          priceText: fields.price ?? '',
          pendingImageId: image.imageId,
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
        error: null,
      });
    });

    g.post<{ Params: { id: string } }>('/admin/products/:id', async (req, reply) => {
      const existing = await admin.getById(req.params.id);
      if (!existing) return reply.redirect('/admin');
      const form = await readMultipart(req);
      const { fields } = form;
      const image = { imageId: existing.imageId };
      try {
        await resolveImage(admin, form, image, existing.id);
        const input = buildInput(fields, image.imageId, existing);
        await admin.updateProduct(existing.id, input);
        return reply.redirect('/admin');
      } catch (err) {
        return renderFormError(reply, err, {
          mode: 'edit',
          action: `/admin/products/${existing.id}`,
          product: { ...draftFromFields(fields, image.imageId), id: existing.id },
          priceText: fields.price ?? '',
          // Only a new, not yet saved upload travels in the hidden field.
          pendingImageId: image.imageId !== existing.imageId ? image.imageId : null,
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

    g.post<{ Params: { id: string } }>('/admin/products/:id/delete', async (req, reply) => {
      await admin.deleteProduct(req.params.id);
      return reply.redirect('/admin');
    });

    /**
     * Show the form again with everything the user entered: the price as typed
     * and the photo already uploaded (kept in a hidden field), so nothing has to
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
        pendingImageId: string | null;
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

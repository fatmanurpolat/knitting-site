import { CatalogAdmin } from '../domain/ports/in/CatalogAdmin';
import { ProductRepository } from '../domain/ports/out/ProductRepository';
import { ImageStore } from '../domain/ports/out/ImageStore';
import { ImageProcessor } from '../domain/ports/out/ImageProcessor';
import { byOrder, photoIdsOf, Product, ProductInput, toProductInput, TrashedProduct } from '../domain/model/Product';
import { ProductPatch } from '../domain/ports/in/CatalogAdmin';
import { ProductCategory } from '../domain/model/ProductCategory';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

// Detect the real image type from the file's magic bytes — never trust the
// client-supplied MIME string. SVG is intentionally NOT supported: served as
// image/svg+xml it can execute embedded script (stored XSS). Raster only.
function sniffImageType(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Application core for the dashboard (write side). Implements {@link CatalogAdmin}
 * over the repository + image store. No HTTP, no SQL. HTTP form parsing lives in
 * the admin adapter, which hands validated {@link ProductInput}s to these methods.
 */
export class AdminService implements CatalogAdmin {
  constructor(
    private readonly products: ProductRepository,
    private readonly images: ImageStore,
    /** Shrinks photos for the web. Without one, photos are stored as uploaded. */
    private readonly processor?: ImageProcessor,
    /** Photos used outside products (the site's own photos): never deleted or reused. */
    private readonly otherUsedImageIds: () => readonly string[] = () => [],
  ) {}

  listAll(): Promise<Product[]> {
    return this.products.findAll();
  }

  getById(id: string): Promise<Product | null> {
    return this.products.findById(id);
  }

  nextOrder(category: ProductCategory): Promise<number> {
    return this.products.maxOrder(category).then((m) => m + 1);
  }

  async uniqueSlug(base: string, exceptProductId?: string): Promise<string> {
    // Also skip slugs another product used before a rename, so its old links keep
    // redirecting to it instead of opening the new product.
    const taken = async (slug: string): Promise<boolean> => {
      if (await this.slugOwner(slug, exceptProductId)) return true;
      const previous = await this.products.findByPreviousSlug(slug);
      return !!previous && previous.id !== exceptProductId;
    };
    let candidate = base;
    for (let n = 2; await taken(candidate); n++) {
      candidate = `${base}-${n}`;
    }
    return candidate;
  }

  async createProduct(input: ProductInput): Promise<Product> {
    await this.assertSlugFree(input.slug);
    return this.products.create(input);
  }

  async updateProduct(id: string, input: ProductInput): Promise<Product | null> {
    await this.assertSlugFree(input.slug, id);
    const existing = await this.products.findById(id);
    const updated = await this.products.update(id, input);
    // Photos removed or replaced in this save are no longer used — delete them.
    if (updated && existing) {
      const kept = new Set(photoIdsOf(input));
      for (const imageId of photoIdsOf(existing)) {
        if (!kept.has(imageId)) await this.images.delete(imageId);
      }
    }
    return updated;
  }

  async reorder(category: ProductCategory, ids: readonly string[]): Promise<void> {
    const current = await this.products.findByCategory(category);
    const known = new Set(current.map((p) => p.id));
    const given = new Set(ids);
    if (given.size !== ids.length || given.size !== known.size || ids.some((id) => !known.has(id))) {
      throw new ValidationError('Ürün listesi değişmiş. Sayfayı yenileyip yeniden deneyin.');
    }
    await this.products.setOrders(ids.map((id, i) => ({ id, order: i + 1 })));
  }

  async move(id: string, direction: 'up' | 'down'): Promise<Product | null> {
    const product = await this.products.findById(id);
    if (!product) return null;
    const list = [...(await this.products.findByCategory(product.category))].sort(byOrder);
    const from = list.findIndex((p) => p.id === id);
    const to = direction === 'up' ? from - 1 : from + 1;
    if (to < 0 || to >= list.length) return product;
    [list[from], list[to]] = [list[to]!, list[from]!];
    // Write 1..n, which also repairs duplicate or missing order numbers.
    await this.products.setOrders(list.map((p, i) => ({ id: p.id, order: i + 1 })));
    return this.products.findById(id);
  }

  async patchProduct(id: string, patch: ProductPatch): Promise<Product | null> {
    const existing = await this.products.findById(id);
    if (!existing) return null;
    return this.products.update(id, { ...toProductInput(existing), ...patch });
  }

  async trashProduct(id: string): Promise<Product | null> {
    const product = await this.products.findById(id);
    if (!product || !(await this.products.trash(id))) return null;
    return product;
  }

  restoreProduct(id: string): Promise<boolean> {
    return this.products.restore(id);
  }

  listTrash(): Promise<TrashedProduct[]> {
    return this.products.findTrashed();
  }

  async deleteForever(id: string): Promise<boolean> {
    const trashed = (await this.products.findTrashed()).find((p) => p.id === id);
    if (!trashed) return false; // only from the trash
    const ok = await this.products.delete(id);
    if (ok) {
      for (const imageId of photoIdsOf(trashed)) await this.images.delete(imageId);
    }
    return ok;
  }

  async emptyTrash(cutoff?: Date): Promise<number> {
    let deleted = 0;
    for (const p of await this.products.findTrashed()) {
      if (cutoff && p.deletedAt >= cutoff) continue;
      if (await this.deleteForever(p.id)) deleted++;
    }
    return deleted;
  }

  async canReuseImage(imageId: string, productId?: string): Promise<boolean> {
    if (!(await this.images.exists(imageId))) return false;
    if (this.otherUsedImageIds().includes(imageId)) return false;
    const all = await this.allIncludingTrash();
    return !all.some((p) => p.id !== productId && photoIdsOf(p).includes(imageId));
  }

  async duplicateImages(imageIds: readonly string[]): Promise<string[]> {
    const copies: string[] = [];
    for (const id of imageIds) {
      const image = await this.images.get(id);
      if (image) copies.push(await this.images.save(image.bytes, image.contentType));
    }
    return copies;
  }

  async discardImageIfUnused(imageId: string): Promise<void> {
    if (!(await this.usedImageIds()).has(imageId)) await this.images.delete(imageId);
  }

  async purgeUnusedImages(cutoff: Date): Promise<number> {
    const [ids, used] = await Promise.all([
      this.images.listIdsCreatedBefore(cutoff),
      this.usedImageIds(),
    ]);
    const unused = ids.filter((id) => !used.has(id));
    for (const id of unused) await this.images.delete(id);
    return unused.length;
  }

  /** Every product, trashed ones included — they keep their photos and slugs. */
  private async allIncludingTrash(): Promise<Product[]> {
    const [active, trashed] = await Promise.all([this.products.findAll(), this.products.findTrashed()]);
    return [...active, ...trashed];
  }

  /** Ids of every photo in use: products' covers and galleries (trash included) and the site's own photos. */
  private async usedImageIds(): Promise<Set<string>> {
    return new Set([...(await this.allIncludingTrash()).flatMap((p) => photoIdsOf(p)), ...this.otherUsedImageIds()]);
  }

  /** The product (other than `exceptProductId`, trash included) that uses `slug`. */
  private async slugOwner(slug: string, exceptProductId?: string): Promise<Product | null> {
    const owner = await this.products.findAnyBySlug(slug);
    return owner && owner.id !== exceptProductId ? owner : null;
  }

  private async assertSlugFree(slug: string, exceptProductId?: string): Promise<void> {
    const owner = await this.slugOwner(slug, exceptProductId);
    if (owner) {
      const trashed = !(await this.products.findById(owner.id));
      throw new ValidationError(
        `“${slug}” adresini ${trashed ? 'çöp kutusundaki ' : ''}“${owner.name}” ürünü kullanıyor. ` +
          'Başka bir slug yazın ya da alanı boş bırakın.',
      );
    }
  }

  async uploadImage(bytes: Buffer, _clientType: string): Promise<string> {
    if (!bytes || bytes.length === 0) {
      throw new ValidationError('Boş dosya yüklenemez.');
    }
    // Trust the bytes, not the client's Content-Type header.
    const type = sniffImageType(bytes);
    if (!type) {
      throw new ValidationError('Desteklenmeyen veya bozuk görsel. JPEG, PNG, WebP ya da GIF yükleyin.');
    }
    let web: { bytes: Buffer; contentType: string } | null = null;
    try {
      web = (await this.processor?.prepareForWeb(bytes)) ?? null;
    } catch {
      throw new ValidationError('Görsel açılamadı, dosya bozuk olabilir. Başka bir fotoğraf deneyin.');
    }
    return web ? this.images.save(web.bytes, web.contentType) : this.images.save(bytes, type);
  }

  async countLargeImages(): Promise<number> {
    if (!this.processor) return 0;
    return (await this.images.listIdsLargerThan(LARGE_IMAGE_BYTES)).length;
  }

  async optimizeLargeImages(): Promise<{ optimized: number; savedBytes: number }> {
    let optimized = 0;
    let savedBytes = 0;
    if (!this.processor) return { optimized, savedBytes };
    for (const id of await this.images.listIdsLargerThan(LARGE_IMAGE_BYTES)) {
      const image = await this.images.get(id);
      if (!image || !sniffImageType(image.bytes)) continue;
      let web: { bytes: Buffer; contentType: string } | null;
      try {
        web = await this.processor.prepareForWeb(image.bytes);
      } catch {
        continue; // undecodable: leave it as it is
      }
      if (!web || web.bytes.length >= image.bytes.length) continue;
      await this.images.replace(id, web.bytes, web.contentType);
      optimized++;
      savedBytes += image.bytes.length - web.bytes.length;
    }
    return { optimized, savedBytes };
  }
}

/** Days a product stays in the trash before it is deleted for good. */
export const TRASH_RETENTION_DAYS = 30;

/** Stored photos over this size are offered for shrinking in the dashboard. */
const LARGE_IMAGE_BYTES = 1024 * 1024;

/** "250", "250,50", "1.250,00", "1.250", "250.50" → integer cents. Blank → 0. Pure. */
export function parsePriceToCents(raw: string | undefined): number {
  const s = (raw ?? '').trim();
  if (!s) return 0;
  const cleaned = s.replace(/[^\d.,]/g, '');
  let normalized: string;
  if (cleaned.includes(',')) {
    // Turkish/European: comma is the decimal separator, dots are grouping.
    normalized = cleaned.replace(/\./g, '').replace(/,/g, '.');
    if ((normalized.match(/\./g) ?? []).length > 1) throw new ValidationError('Fiyat geçersiz.');
  } else if (cleaned.includes('.')) {
    const dots = (cleaned.match(/\./g) ?? []).length;
    const tail = cleaned.slice(cleaned.lastIndexOf('.') + 1);
    // A single dot with a 3-digit tail is Turkish thousands grouping ("1.250" =
    // 1250); otherwise a lone dot is a decimal point ("250.50"). Multiple dots
    // are always grouping ("1.250.000").
    normalized = dots === 1 && tail.length !== 3 ? cleaned : cleaned.replace(/\./g, '');
  } else {
    normalized = cleaned;
  }
  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value) || value < 0) {
    throw new ValidationError('Fiyat geçersiz.');
  }
  return Math.round(value * 100);
}

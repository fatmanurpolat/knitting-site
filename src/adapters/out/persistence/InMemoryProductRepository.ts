import { randomUUID } from 'node:crypto';
import { ProductRepository } from '../../../domain/ports/out/ProductRepository';
import { byOrder, Product, ProductInput, TrashedProduct } from '../../../domain/model/Product';
import { DEFAULT_LOCALE } from '../../../domain/model/Locale';
import { ProductCategory } from '../../../domain/model/ProductCategory';
import { CATALOG_SEED } from './catalog.seed';

/**
 * In-memory {@link ProductRepository} — used when no DATABASE_URL is set
 * (local dev, static-site generation). Writes mutate the in-process array and
 * do not persist across restarts.
 */
export class InMemoryProductRepository implements ProductRepository {
  private readonly items: Product[];
  /** Old slug → product id, recorded when a product's slug changes. */
  private readonly previousSlugs = new Map<string, string>();
  /** Trashed products, by id. */
  private readonly trashed = new Map<string, TrashedProduct>();

  constructor(seed: readonly Product[] = CATALOG_SEED) {
    this.items = seed.map((p) => ({ ...p }));
  }

  async findAll(): Promise<Product[]> {
    return [...this.items].sort(byOrder);
  }

  async findByCategory(category: ProductCategory): Promise<Product[]> {
    return this.items.filter((p) => p.category === category).sort(byOrder);
  }

  async findFeatured(limit?: number): Promise<Product[]> {
    const featured = this.items.filter((p) => p.featured).sort(byOrder);
    return typeof limit === 'number' ? featured.slice(0, limit) : featured;
  }

  async findBySlug(slug: string): Promise<Product | null> {
    return this.items.find((p) => p.slug === slug) ?? null;
  }

  async findById(id: string): Promise<Product | null> {
    return this.items.find((p) => p.id === id) ?? null;
  }

  async findTrashed(): Promise<TrashedProduct[]> {
    return [...this.trashed.values()].sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
  }

  async findAnyBySlug(slug: string): Promise<Product | null> {
    return (await this.findBySlug(slug)) ?? [...this.trashed.values()].find((p) => p.slug === slug) ?? null;
  }

  async trash(id: string): Promise<boolean> {
    const idx = this.items.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    const [product] = this.items.splice(idx, 1);
    this.trashed.set(id, { ...product!, deletedAt: new Date() });
    return true;
  }

  async restore(id: string): Promise<boolean> {
    const product = this.trashed.get(id);
    if (!product) return false;
    this.trashed.delete(id);
    const { deletedAt: _deletedAt, ...rest } = product;
    this.items.push(rest);
    return true;
  }

  async findByPreviousSlug(slug: string): Promise<Product | null> {
    const id = this.previousSlugs.get(slug);
    return id ? this.findById(id) : null;
  }

  async create(input: ProductInput): Promise<Product> {
    // Mirror the Postgres UNIQUE(slug) constraint so both backends agree.
    if (await this.findAnyBySlug(input.slug)) {
      throw new Error(`slug already exists: ${input.slug}`);
    }
    const product = toProduct(randomUUID(), input);
    this.items.push(product);
    this.previousSlugs.delete(input.slug);
    return product;
  }

  async update(id: string, input: ProductInput): Promise<Product | null> {
    const idx = this.items.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const owner = await this.findAnyBySlug(input.slug);
    if (owner && owner.id !== id) {
      throw new Error(`slug already exists: ${input.slug}`);
    }
    const oldSlug = this.items[idx]!.slug;
    const updated = toProduct(id, input);
    this.items[idx] = updated;
    if (oldSlug !== input.slug) this.previousSlugs.set(oldSlug, id);
    this.previousSlugs.delete(input.slug);
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    const idx = this.items.findIndex((p) => p.id === id);
    if (idx === -1 && !this.trashed.has(id)) return false;
    if (idx !== -1) this.items.splice(idx, 1);
    this.trashed.delete(id);
    for (const [slug, owner] of this.previousSlugs) {
      if (owner === id) this.previousSlugs.delete(slug);
    }
    return true;
  }

  async setOrders(orders: ReadonlyArray<{ id: string; order: number }>): Promise<void> {
    for (const { id, order } of orders) {
      const idx = this.items.findIndex((p) => p.id === id);
      if (idx !== -1) this.items[idx] = { ...this.items[idx]!, order };
    }
  }

  async maxOrder(category: ProductCategory): Promise<number> {
    return this.items
      .filter((p) => p.category === category)
      .reduce((max, p) => Math.max(max, p.order), 0);
  }
}

function toProduct(id: string, input: ProductInput): Product {
  const base = input.translations[DEFAULT_LOCALE];
  return {
    id,
    slug: input.slug,
    category: input.category,
    name: base.name,
    description: base.description,
    translations: input.translations,
    priceCents: input.priceCents,
    currency: input.currency,
    imageId: input.imageId,
    image: input.imageId ? `/media/${input.imageId}` : '',
    galleryImageIds: [...input.galleryImageIds],
    gallery: input.galleryImageIds.map((id) => `/media/${id}`),
    etsyUrl: input.etsyUrl,
    instagramUrl: input.instagramUrl,
    featured: input.featured,
    order: input.order,
    status: input.status,
  };
}

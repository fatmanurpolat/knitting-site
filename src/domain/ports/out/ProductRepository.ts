import { Product, ProductInput, TrashedProduct } from '../../model/Product';
import { ProductCategory } from '../../model/ProductCategory';

/**
 * Driven (outbound) port for product storage.
 *
 * Reads are used by the public site; writes by the dashboard. The application
 * core depends on this interface, never on a concrete data source — today an
 * in-memory seed or Postgres, tomorrow anything else.
 */
export interface ProductRepository {
  // ── reads ────────────────────────────────────────────────────────────────
  // Every read except findTrashed/findAnyBySlug leaves out trashed products.
  findAll(): Promise<Product[]>;
  findByCategory(category: ProductCategory): Promise<Product[]>;
  findFeatured(limit?: number): Promise<Product[]>;
  findBySlug(slug: string): Promise<Product | null>;
  findById(id: string): Promise<Product | null>;
  /**
   * The product that used this slug before it was renamed, or null. Lets the
   * public site redirect old links (e.g. shared on Instagram) to the new URL.
   */
  findByPreviousSlug(slug: string): Promise<Product | null>;

  /** Trashed products, most recently trashed first. */
  findTrashed(): Promise<TrashedProduct[]>;
  /** The product using this slug, trashed or not (slugs stay unique across both). */
  findAnyBySlug(slug: string): Promise<Product | null>;

  // ── writes (dashboard) ─────────────────────────────────────────────────────
  // update() must remember the old slug when the slug changes (see
  // findByPreviousSlug); create()/update() release a remembered slug that a
  // product now uses again.
  create(input: ProductInput): Promise<Product>;
  update(id: string, input: ProductInput): Promise<Product | null>;
  /** Delete for good (also a trashed product). */
  delete(id: string): Promise<boolean>;
  /** Move to the trash / back out of it. False if not found in that state. */
  trash(id: string): Promise<boolean>;
  restore(id: string): Promise<boolean>;
  /** Set the order of several products at once (all or nothing). */
  setOrders(orders: ReadonlyArray<{ id: string; order: number }>): Promise<void>;
  /** Highest existing order in a category (0 if none) — for appending. */
  maxOrder(category: ProductCategory): Promise<number>;
}

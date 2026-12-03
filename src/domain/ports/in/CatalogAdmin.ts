import { Product, ProductInput, TrashedProduct } from '../../model/Product';

/** The fields the product list can change in place. */
export type ProductPatch = Partial<Pick<ProductInput, 'featured' | 'status' | 'priceCents'>>;

/**
 * Driving (inbound) port for the dashboard — the write side of the catalog.
 *
 * The public site uses {@link ../in/CatalogQueries.CatalogQueries} (reads); the
 * admin adapter uses this. Both are implemented by application services over
 * the same repository, so the public site is untouched by the dashboard.
 */
export interface CatalogAdmin {
  /** Every product (both categories), ordered — for the dashboard table. */
  listAll(): Promise<Product[]>;
  getById(id: string): Promise<Product | null>;
  createProduct(input: ProductInput): Promise<Product>;
  updateProduct(id: string, input: ProductInput): Promise<Product | null>;
  /** Move to the trash (off the site, photos kept). Returns the product. */
  trashProduct(id: string): Promise<Product | null>;
  /** Bring a trashed product back, as it was. */
  restoreProduct(id: string): Promise<boolean>;
  listTrash(): Promise<TrashedProduct[]>;
  /** Delete a trashed product and its photos for good. */
  deleteForever(id: string): Promise<boolean>;
  /** Delete every trashed product (or those trashed before `cutoff`) for good. */
  emptyTrash(cutoff?: Date): Promise<number>;
  /** Change a few fields from the product list (one click / one field). */
  patchProduct(id: string, patch: ProductPatch): Promise<Product | null>;
  /** Store an uploaded image, returning its id (for ProductInput.imageId). */
  uploadImage(bytes: Buffer, contentType: string): Promise<string>;
  /**
   * Put a category's products in the given order (1, 2, 3, …). `ids` must list
   * every product of the category exactly once; otherwise a ValidationError.
   */
  reorder(category: Product['category'], ids: readonly string[]): Promise<void>;
  /** Move a product one place up or down within its category. */
  move(id: string, direction: 'up' | 'down'): Promise<Product | null>;
  /** Next order value to append a new product within its category. */
  nextOrder(category: Product['category']): Promise<number>;
  /** `base`, or `base-2`, `base-3`, … — the first slug no other product uses. */
  uniqueSlug(base: string, exceptProductId?: string): Promise<string>;
  /**
   * True if the image exists and no product other than `productId` uses it. Guards
   * the re-use of a photo uploaded on an earlier, failed form submit.
   */
  canReuseImage(imageId: string, productId?: string): Promise<boolean>;
  /**
   * Copy images (new ids, same bytes) — for "copy this product". A photo cannot
   * be shared by two products, because saving or deleting one deletes its photos.
   */
  duplicateImages(imageIds: readonly string[]): Promise<string[]>;
  /** Delete the image unless a product uses it (a replaced, never-saved upload). */
  discardImageIfUnused(imageId: string): Promise<void>;
  /** Delete images stored before `cutoff` that no product uses. Returns the count. */
  purgeUnusedImages(cutoff: Date): Promise<number>;
  /** How many stored photos are large enough to be worth shrinking. */
  countLargeImages(): Promise<number>;
  /** Shrink the large stored photos in place (same ids). */
  optimizeLargeImages(): Promise<{ optimized: number; savedBytes: number }>;
}

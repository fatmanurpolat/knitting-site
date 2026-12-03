/**
 * Where a piece stands in the shop.
 *  • available — on sale (default)
 *  • sold      — still shown, marked "sold"; visitors can ask for a similar one
 *  • hidden    — not on the public site at all (a draft, or taken down)
 */
export const PRODUCT_STATUSES = ['available', 'sold', 'hidden'] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export function isProductStatus(value: string): value is ProductStatus {
  return (PRODUCT_STATUSES as readonly string[]).includes(value);
}

/** Shown on the public site (listings, featured, product pages, static export). */
export function isPublic(status: ProductStatus): boolean {
  return status !== 'hidden';
}

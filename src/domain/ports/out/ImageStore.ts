/**
 * Driven (outbound) port for binary image storage.
 *
 * The requirement is that product images live in the database and are served
 * from it — so this is backed by a `bytea` column in Postgres. An in-memory
 * implementation exists for running without a database.
 */
export interface StoredImage {
  readonly contentType: string;
  readonly bytes: Buffer;
}

export interface ImageStore {
  /** Persist an image and return its id (used to build "/media/<id>"). */
  save(bytes: Buffer, contentType: string): Promise<string>;
  /** Fetch an image's bytes + content type, or null if it does not exist. */
  get(id: string): Promise<StoredImage | null>;
  delete(id: string): Promise<void>;
  /** True if an image with this id exists (no bytes are read). */
  exists(id: string): Promise<boolean>;
  /** Ids of all images stored before `cutoff` — for removing unused uploads. */
  listIdsCreatedBefore(cutoff: Date): Promise<string[]>;
  /** Ids of images whose stored size is over `bytes` — for shrinking old uploads. */
  listIdsLargerThan(bytes: number): Promise<string[]>;
  /** Replace an image's bytes in place (same id, so every reference stays valid). */
  replace(id: string, bytes: Buffer, contentType: string): Promise<void>;
}

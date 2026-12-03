import { randomUUID } from 'node:crypto';
import { ImageStore, StoredImage } from '../../../domain/ports/out/ImageStore';

/** In-memory {@link ImageStore} for running without a database. Ephemeral. */
export class InMemoryImageStore implements ImageStore {
  private readonly store = new Map<string, StoredImage & { createdAt: Date }>();

  async save(bytes: Buffer, contentType: string): Promise<string> {
    const id = randomUUID();
    this.store.set(id, { bytes, contentType, createdAt: new Date() });
    return id;
  }

  async get(id: string): Promise<StoredImage | null> {
    const image = this.store.get(id);
    return image ? { bytes: image.bytes, contentType: image.contentType } : null;
  }

  async delete(id: string): Promise<void> {
    this.store.delete(id);
  }

  async exists(id: string): Promise<boolean> {
    return this.store.has(id);
  }

  async listIdsCreatedBefore(cutoff: Date): Promise<string[]> {
    return [...this.store].filter(([, image]) => image.createdAt < cutoff).map(([id]) => id);
  }

  async listIdsLargerThan(bytes: number): Promise<string[]> {
    return [...this.store].filter(([, image]) => image.bytes.length > bytes).map(([id]) => id);
  }

  async replace(id: string, bytes: Buffer, contentType: string): Promise<void> {
    const image = this.store.get(id);
    if (image) this.store.set(id, { ...image, bytes, contentType });
  }
}

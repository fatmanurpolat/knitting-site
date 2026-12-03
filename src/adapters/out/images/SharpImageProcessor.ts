import type { Sharp } from 'sharp';
import { ImageProcessor, ProcessedImage } from '../../../domain/ports/out/ImageProcessor';

type SharpFactory = (input: Buffer, options?: { failOn?: 'none' | 'truncated' | 'error' | 'warning' }) => Sharp;

/**
 * {@link ImageProcessor} backed by sharp (libvips): auto-rotates from EXIF, fits
 * the photo inside `maxEdge` × `maxEdge` (never enlarges), and encodes WebP.
 * sharp drops EXIF/GPS metadata by default.
 *
 * sharp is a native module. It is loaded on first use; if it cannot load on this
 * platform, photos are stored as uploaded (with a warning) instead of failing.
 */
export class SharpImageProcessor implements ImageProcessor {
  private sharp: Promise<SharpFactory | null> | undefined;

  constructor(
    private readonly maxEdge = 1600,
    private readonly quality = 80,
  ) {}

  private load(): Promise<SharpFactory | null> {
    this.sharp ??= import('sharp')
      .then((m) => (m.default ?? m) as unknown as SharpFactory)
      .catch((err: unknown) => {
        console.warn('[images] sharp is not available; photos are stored unresized:', err);
        return null;
      });
    return this.sharp;
  }

  async prepareForWeb(bytes: Buffer): Promise<ProcessedImage | null> {
    const sharp = await this.load();
    if (!sharp) return null;
    // 'error' (not the stricter default 'warning') still accepts photos with
    // small, harmless defects that browsers show without complaint.
    const meta = await sharp(bytes, { failOn: 'error' }).metadata();
    if ((meta.pages ?? 1) > 1) return null; // animated: resizing would drop the frames
    const out = await sharp(bytes, { failOn: 'error' })
      .rotate()
      .resize({ width: this.maxEdge, height: this.maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: this.quality })
      .toBuffer();
    return { bytes: out, contentType: 'image/webp' };
  }
}

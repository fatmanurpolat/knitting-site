/**
 * Driven (outbound) port: prepares an uploaded photo for the web.
 *
 * Phone photos are often 3–12 MB and 4000+ px wide, and carry EXIF data (camera,
 * GPS location). The site shows them at most ~1600 px wide, so storing them as
 * they are only makes pages slow. An implementation turns the photo upright,
 * shrinks it and re-encodes it, dropping the metadata.
 */
export interface ProcessedImage {
  readonly bytes: Buffer;
  readonly contentType: string;
}

export interface ImageProcessor {
  /**
   * The web version of a photo, or null to keep the original bytes (e.g. an
   * animated GIF/WebP, or no image library available). Throws if the photo
   * cannot be decoded.
   */
  prepareForWeb(bytes: Buffer): Promise<ProcessedImage | null>;
}

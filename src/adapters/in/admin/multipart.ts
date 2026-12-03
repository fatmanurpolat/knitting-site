import { FastifyRequest } from 'fastify';

/**
 * Largest photo the dashboard accepts. Photos are shrunk on upload, so this only
 * has to admit a full-size phone photo. The multipart limit in server.ts and the
 * nginx client_max_body_size (ansible) follow it.
 */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_MB = MAX_IMAGE_BYTES / (1024 * 1024);

/** Most photos one product can have (cover + gallery). */
export const MAX_PHOTOS = 10;

export interface ParsedForm {
  /** Text fields; for a repeated name, the last value. */
  fields: Record<string, string>;
  /** Every value of each text field, for repeated names (photos, remove). */
  lists: Record<string, string[]>;
  files: { field: string; buffer: Buffer; mimetype: string; filename: string }[];
  /** A chosen photo was larger than MAX_IMAGE_BYTES; it was cut off and dropped. */
  fileTooLarge: boolean;
  /** More files than MAX_PHOTOS were chosen at once. */
  tooManyFiles: boolean;
  /** The upload broke off or broke a limit; the fields hold what was read before. */
  failed: boolean;
}

/**
 * Read a multipart dashboard form: text fields + the uploaded photos. Never
 * throws, so a bad upload re-renders the form with what the user typed instead
 * of a bare JSON error page. Needs `throwFileSizeLimit: false` (see server.ts):
 * an over-size file is then cut off and flagged, and the fields after it still parse.
 */
export async function readMultipart(req: FastifyRequest): Promise<ParsedForm> {
  const form: ParsedForm = { fields: {}, lists: {}, files: [], fileTooLarge: false, tooManyFiles: false, failed: false };
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer();
        if (part.file.truncated) {
          form.fileTooLarge = true;
        } else if (part.filename && buffer.length > 0) {
          form.files.push({ field: part.fieldname, buffer, mimetype: part.mimetype, filename: part.filename });
        }
      } else {
        const value = String(part.value ?? '');
        form.fields[part.fieldname] = value;
        (form.lists[part.fieldname] ??= []).push(value);
      }
    }
  } catch (err) {
    if ((err as { code?: string }).code === 'FST_FILES_LIMIT') {
      form.tooManyFiles = true;
    } else {
      req.log.warn({ err }, 'admin form upload failed');
      form.failed = true;
    }
  }
  return form;
}

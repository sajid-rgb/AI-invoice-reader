import multer from 'multer';
import { env } from '../../config/env.ts';

export const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

export const DOCUMENT_MIME_TYPES = new Set(['application/pdf']);

const EXTENSION_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

export function mimeTypeFromFilename(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return null;
  return EXTENSION_TO_MIME[filename.slice(dot).toLowerCase()] ?? null;
}

export function normalizeMimeType(mime: string): string {
  const lower = mime.toLowerCase();
  return lower === 'image/jpg' ? 'image/jpeg' : lower;
}

export const invoiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxFileSizeBytes },
  fileFilter: (_req, file, cb) => {
    const mime = normalizeMimeType(file.mimetype);
    if (IMAGE_MIME_TYPES.has(mime) || DOCUMENT_MIME_TYPES.has(mime)) {
      cb(null, true);
      return;
    }
    cb(
      new Error(
        `Unsupported file type "${file.mimetype}". Please upload a PDF or a scanned image (PNG, JPG, WEBP, HEIC).`
      )
    );
  },
});

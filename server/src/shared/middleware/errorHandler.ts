import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({ error: 'File exceeds the 20 MB size limit.' });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(400).json({ error: message });
}

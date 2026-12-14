import fs from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';
import { env } from '../../config/env.ts';
import { extractReadableErrorMessage, getErrorStatus } from '../../shared/errors.ts';
import { mimeTypeFromFilename } from '../../shared/middleware/upload.ts';
import { analyzeInvoice, analyzeInvoiceBatch } from './invoice.service.ts';

function getSamplesDir(): string {
  return path.join(env.rootDir, 'invoices');
}

export async function analyzeInvoiceController(req: Request, res: Response): Promise<void> {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No invoice file uploaded.' });
      return;
    }

    const apiKey = env.extraction.getApiKey();
    if (!apiKey) {
      res.status(400).json({ error: 'Extraction service is not configured on the server.' });
      return;
    }

    const result = await analyzeInvoice({
      file: req.file,
      apiKey,
      requestedModel: typeof req.body?.model === 'string' ? req.body.model : '',
      allowFallback: req.body?.allowFallback !== 'false',
      customInstructions:
        typeof req.body?.customInstructions === 'string' ? req.body.customInstructions : '',
    });

    res.json(result);
  } catch (err) {
    const status = getErrorStatus(err);
    const httpStatus = status && status >= 400 && status < 600 ? status : 500;
    res.status(httpStatus).json({ error: extractReadableErrorMessage(err, 'Failed to analyze invoice.') });
  }
}

export async function analyzeBatchController(req: Request, res: Response): Promise<void> {
  try {
    const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No invoice files uploaded.' });
      return;
    }

    const apiKey = env.extraction.getApiKey();
    if (!apiKey) {
      res.status(400).json({ error: 'Extraction service is not configured on the server.' });
      return;
    }

    const autoPost =
      req.body?.autoPost === 'true' ||
      req.body?.autoPost === true ||
      req.query?.autoPost === 'true';

    const batch = await analyzeInvoiceBatch({
      files,
      apiKey,
      requestedModel: typeof req.body?.model === 'string' ? req.body.model : '',
      allowFallback: req.body?.allowFallback !== 'false',
      customInstructions:
        typeof req.body?.customInstructions === 'string' ? req.body.customInstructions : '',
      autoPost,
    });

    res.json(batch);
  } catch (err) {
    const status = getErrorStatus(err);
    const httpStatus = status && status >= 400 && status < 600 ? status : 500;
    res
      .status(httpStatus)
      .json({ error: extractReadableErrorMessage(err, 'Failed to process invoice batch.') });
  }
}

export async function listSampleInvoicesController(_req: Request, res: Response): Promise<void> {
  try {
    const dir = getSamplesDir();
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const mimeType = mimeTypeFromFilename(entry.name);
      if (!mimeType) continue;
      const stat = await fs.stat(path.join(dir, entry.name));
      files.push({ name: entry.name, size: stat.size, mimeType });
    }
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    res.json({ files });
  } catch (err) {
    res
      .status(500)
      .json({ error: extractReadableErrorMessage(err, 'Failed to list sample invoices.') });
  }
}

export async function getSampleInvoiceFileController(req: Request, res: Response): Promise<void> {
  const rawName = String(req.params.name || '');
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }

  const mimeType = mimeTypeFromFilename(safeName);
  if (!mimeType) {
    res.status(404).json({ error: 'Unsupported sample file type.' });
    return;
  }

  const fullPath = path.join(getSamplesDir(), safeName);
  try {
    const buffer = await fs.readFile(fullPath);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.send(buffer);
  } catch {
    res.status(404).json({ error: 'Sample invoice not found.' });
  }
}

export async function analyzeSamplesController(req: Request, res: Response): Promise<void> {
  try {
    const apiKey = env.extraction.getApiKey();
    if (!apiKey) {
      res.status(400).json({ error: 'Extraction service is not configured on the server.' });
      return;
    }

    const dir = getSamplesDir();
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const sorted = entries
      .filter((e) => e.isFile() && mimeTypeFromFilename(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    if (sorted.length === 0) {
      res.status(404).json({ error: 'No sample files found in invoices/ folder.' });
      return;
    }

    const files: Express.Multer.File[] = await Promise.all(
      sorted.map(async (entry) => {
        const fullPath = path.join(dir, entry.name);
        const buffer = await fs.readFile(fullPath);
        const mimetype = mimeTypeFromFilename(entry.name) || 'application/octet-stream';
        return {
          fieldname: 'invoices',
          originalname: entry.name,
          encoding: '7bit',
          mimetype,
          size: buffer.length,
          buffer,
        } as Express.Multer.File;
      })
    );

    const autoPost =
      req.body?.autoPost === true ||
      req.body?.autoPost === 'true' ||
      req.query?.autoPost === 'true';

    const batch = await analyzeInvoiceBatch({
      files,
      apiKey,
      requestedModel: typeof req.body?.model === 'string' ? req.body.model : '',
      allowFallback: req.body?.allowFallback !== false,
      autoPost,
    });

    res.json(batch);
  } catch (err) {
    const status = getErrorStatus(err);
    const httpStatus = status && status >= 400 && status < 600 ? status : 500;
    res
      .status(httpStatus)
      .json({ error: extractReadableErrorMessage(err, 'Failed to process sample invoices.') });
  }
}

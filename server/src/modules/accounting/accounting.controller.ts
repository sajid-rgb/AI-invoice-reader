import type { Request, Response } from 'express';
import { getNetworkErrorMessage } from '../../shared/errors.ts';
import type { AccountingInvoicePayload } from '../../shared/types.ts';
import {
  clearAccountingInvoices,
  getAccountingStatus,
  postAccountingInvoice,
} from './accounting.service.ts';

async function forwardProxyCall(
  res: Response,
  fn: () => Promise<{ status: number; payload: unknown }>
): Promise<void> {
  try {
    const { status, payload } = await fn();
    res.status(status).json(payload);
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: getNetworkErrorMessage(err, 'Accounting service unreachable'),
    });
  }
}

export async function getAccountingStatusController(_req: Request, res: Response): Promise<void> {
  res.json(await getAccountingStatus());
}

export async function postAccountingInvoiceController(req: Request, res: Response): Promise<void> {
  const result = await postAccountingInvoice(req.body as AccountingInvoicePayload);
  res.status(result.status).json(result);
}

export async function clearAccountingInvoicesController(
  _req: Request,
  res: Response
): Promise<void> {
  await forwardProxyCall(res, clearAccountingInvoices);
}

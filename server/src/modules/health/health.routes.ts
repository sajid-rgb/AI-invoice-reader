import { Router, type Request, type Response } from 'express';
import { env } from '../../config/env.ts';
import { getAccountingStatus } from '../accounting/accounting.service.ts';

export const healthRouter = Router();

healthRouter.get('/health', async (_req: Request, res: Response) => {
  const status = await getAccountingStatus();
  res.json({
    ok: true,
    hasServerKey: Boolean(env.extraction.getApiKey()),
    accountingOnline: status.online,
  });
});

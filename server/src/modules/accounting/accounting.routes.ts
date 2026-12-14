import { Router } from 'express';
import {
  clearAccountingInvoicesController,
  getAccountingStatusController,
  postAccountingInvoiceController,
} from './accounting.controller.ts';

// Only proxies endpoints that the accounting API actually exposes
// (GET /health, /partners, /invoices; POST /invoices; DELETE /invoices).
export const accountingRouter = Router();

accountingRouter.get('/status', getAccountingStatusController);
accountingRouter.post('/invoices', postAccountingInvoiceController);
accountingRouter.delete('/invoices', clearAccountingInvoicesController);

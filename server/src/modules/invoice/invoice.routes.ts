import { Router } from 'express';
import { invoiceUpload } from '../../shared/middleware/upload.ts';
import {
  analyzeBatchController,
  analyzeInvoiceController,
  analyzeSamplesController,
  getSampleInvoiceFileController,
  listSampleInvoicesController,
} from './invoice.controller.ts';

export const invoiceRouter = Router();

invoiceRouter.post('/analyze-invoice', invoiceUpload.single('invoice'), analyzeInvoiceController);
invoiceRouter.post('/analyze-batch', invoiceUpload.array('invoices', 50), analyzeBatchController);
invoiceRouter.get('/sample-invoices', listSampleInvoicesController);
invoiceRouter.get('/sample-invoices/:name', getSampleInvoiceFileController);
invoiceRouter.post('/analyze-samples', analyzeSamplesController);

import path from 'node:path';
import express from 'express';
import { env } from './config/env.ts';
import { accountingRouter } from './modules/accounting/accounting.routes.ts';
import { healthRouter } from './modules/health/health.routes.ts';
import { invoiceRouter } from './modules/invoice/invoice.routes.ts';
import { errorHandler } from './shared/middleware/errorHandler.ts';

export function createApp() {
  const app = express();

  app.use(express.json());

  app.use('/api', healthRouter);
  app.use('/api', invoiceRouter);
  app.use('/api/accounting', accountingRouter);

  app.use(errorHandler);

  if (env.nodeEnv === 'production') {
    app.use(express.static(env.clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(env.clientDistDir, 'index.html'));
    });
  }

  return app;
}

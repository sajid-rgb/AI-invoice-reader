import { env } from './src/config/env.ts';
import { createApp } from './src/app.ts';

const app = createApp();

app.listen(env.port, () => {
  console.log(`Invoice API server listening on http://localhost:${env.port}`);
});

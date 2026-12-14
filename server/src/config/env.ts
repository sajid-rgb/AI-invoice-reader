import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

dotenv.config({ path: path.join(rootDir, '.env') });

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3001,
  rootDir,
  clientDistDir: path.join(rootDir, 'client', 'dist'),
  maxFileSizeBytes: 20 * 1024 * 1024, // 20 MB

  extraction: {
    defaultModel: 'gemini-4-hydrogen',
    allowedModels: new Set([
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
    ]),
    fallbackChain: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    modelCooldownMs: 60_000,
    requestTimeoutMs: 25_000,
    getApiKey(): string {
      // Server-only key: never use a VITE_ prefix, which Vite would bundle into the browser build.
      return process.env.GEMINI_API_KEY?.trim() || '';
    },
  },

  accounting: {
    getApiUrl(): string {
      return (process.env.ACCOUNTING_API_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
    },
    getApiKey(): string {
      return process.env.ACCOUNTING_API_KEY || 'demo-key-1234';
    },
  },
};

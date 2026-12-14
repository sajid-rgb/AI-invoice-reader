import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const isProd = args.has('--prod');
const noOpen = args.has('--no-open') || process.env.NO_OPEN === '1';

const COLORS = {
  CLIENT: '\x1b[35m',
  SERVER: '\x1b[34m',
  'ADDITIONAL-API': '\x1b[32m',
  RESET: '\x1b[0m',
};

function ensureCommand(cmd) {
  const check = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
  if (check.error) {
    console.error(`Error: '${cmd}' is required but was not found on PATH.`);
    process.exit(1);
  }
}

function ensureSetup() {
  ensureCommand('node');
  ensureCommand('npm');
  ensureCommand('python3');

  const nodeModulesDir = path.join(rootDir, 'node_modules');
  if (!fs.existsSync(nodeModulesDir)) {
    console.log('Installing workspace dependencies...');
    const res = spawnSync('npm', ['install'], { cwd: rootDir, stdio: 'inherit' });
    if (res.status !== 0) {
      process.exit(res.status ?? 1);
    }
  }

  const envPath = path.join(rootDir, '.env');
  const envExamplePath = path.join(rootDir, '.env.example');
  if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    console.log('Created .env from .env.example.');
  }

  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    const hasGeminiKey = /^GEMINI_API_KEY=\S+/m.test(envContent);
    if (!hasGeminiKey) {
      console.warn(
        '\nWarning: GEMINI_API_KEY in .env is empty. Add your key from https://aistudio.google.com/apikey.\n'
      );
    }
  }
}

function prefixStream(stream, label, writeFn) {
  const color = COLORS[label] || '';
  const tag = `${color}[${label}]${COLORS.RESET}`;
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) writeFn(`${tag} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) writeFn(`${tag} ${buffer}\n`);
  });
}

async function isAccountingApiAlreadyRunning() {
  const baseUrl = (process.env.ACCOUNTING_API_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return false;
    const body = await res.json();
    return Boolean(body?.success && body?.data?.status === 'ok');
  } catch {
    return false;
  }
}

async function startServices() {
  if (isProd) {
    console.log('Building client bundle for production...');
    const buildRes = spawnSync('npm', ['--workspace=client', 'run', 'build'], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1);
    }
  }

  const accountingAlreadyUp = await isAccountingApiAlreadyRunning();
  const services = [];

  if (accountingAlreadyUp) {
    console.log('[ADDITIONAL-API] Accounting API already listening on port 8080; reusing existing instance.');
  } else {
    services.push({
      label: 'ADDITIONAL-API',
      cmd: 'python3',
      cmdArgs: ['-u', path.join(rootDir, 'additional-api', 'accounting_api.py')],
      cwd: path.join(rootDir, 'additional-api'),
      env: process.env,
    });
  }

  services.push(
    isProd
      ? {
          label: 'SERVER',
          cmd: 'npm',
          cmdArgs: ['--workspace=server', 'run', 'start'],
          cwd: rootDir,
          env: { ...process.env, NODE_ENV: 'production' },
        }
      : {
          label: 'SERVER',
          cmd: 'npm',
          cmdArgs: ['--workspace=server', 'run', 'dev'],
          cwd: rootDir,
          env: process.env,
        }
  );

  if (!isProd) {
    services.push({
      label: 'CLIENT',
      cmd: 'npm',
      cmdArgs: ['--workspace=client', 'run', noOpen ? 'dev:no-open' : 'dev'],
      cwd: rootDir,
      env: process.env,
    });
  }

  const children = [];
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    }
    setTimeout(() => process.exit(exitCode), 250);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  for (const svc of services) {
    const child = spawn(svc.cmd, svc.cmdArgs, {
      cwd: svc.cwd,
      env: svc.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    prefixStream(child.stdout, svc.label, (line) => process.stdout.write(line));
    prefixStream(child.stderr, svc.label, (line) => process.stderr.write(line));

    child.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(`[${svc.label}] exited with code ${code ?? 0}. Stopping all services...`);
        shutdown(code ?? 1);
      }
    });
  }

  console.log(
    isProd
      ? 'Running in production mode (App: http://localhost:3001 | Python API: http://localhost:8080)'
      : 'Running all 3 services (Client: http://localhost:7000 | Server: http://localhost:3001 | Python API: http://localhost:8080)'
  );
}

ensureSetup();
startServices();

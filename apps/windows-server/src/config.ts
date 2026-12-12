import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '@lele/shared';

export interface ServerConfig {
  port: number;
  /** Interface to bind. 0.0.0.0 by default; the request guard limits callers to private addresses. */
  bindHost: string;
  dataDir: string;
  /** Initial download directory; the setting stored in the database wins once set. */
  defaultDownloadDir: string;
  webDir: string | null;
  tls: { cert: Buffer; key: Buffer } | null;
  openBrowser: boolean;
  /** Allows the Next.js dev server origin to connect, for UI development only. */
  devOrigin: string | null;
  logLevel: string;
  version: string;
}

function defaultDataDir(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Lele');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Lele');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'lele');
}

function findWebDir(): string | null {
  if (process.env.LELE_WEB_DIR) return path.resolve(process.env.LELE_WEB_DIR);
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/ (tsx) and dist/ (bundle) both sit one level below apps/windows-server.
  const candidate = path.resolve(here, '..', '..', 'web', 'out');
  return fs.existsSync(path.join(candidate, 'index.html')) ? candidate : null;
}

function parsePort(value: string | undefined): number {
  if (!value) return DEFAULT_PORT;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`LELE_PORT must be 1-65535, got "${value}".`);
  return n;
}

export function loadConfig(argv: string[] = process.argv.slice(2), env = process.env): ServerConfig {
  const certPath = env.LELE_TLS_CERT;
  const keyPath = env.LELE_TLS_KEY;
  let tls: ServerConfig['tls'] = null;
  if (certPath || keyPath) {
    if (!certPath || !keyPath) throw new Error('Set both LELE_TLS_CERT and LELE_TLS_KEY, or neither.');
    tls = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
  }
  return {
    port: parsePort(env.LELE_PORT),
    bindHost: env.LELE_BIND ?? '0.0.0.0',
    dataDir: path.resolve(env.LELE_DATA_DIR ?? defaultDataDir()),
    defaultDownloadDir: path.resolve(env.LELE_DOWNLOAD_DIR ?? path.join(os.homedir(), 'Downloads', 'Lele')),
    webDir: findWebDir(),
    tls,
    openBrowser: !argv.includes('--no-open') && env.LELE_NO_OPEN !== '1',
    devOrigin: env.LELE_DEV_ORIGIN ?? null,
    logLevel: env.LELE_LOG_LEVEL ?? 'info',
    version: '0.1.0',
  };
}

/**
 * Entry point of the packaged Lele.exe (see build.mjs). It has no console window, so it logs to a file and shows
 * startup errors in a message box.
 *   Lele.exe          start Lele, or just open the dashboard if it is already running
 *   Lele.exe --stop   stop a running Lele and wait until it is gone (used by the installer and uninstaller)
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';

const port = Number(process.env.LELE_PORT) || 8765;
const base = `http://localhost:${port}`;
const dataDir = process.env.LELE_DATA_DIR ?? path.join(process.env.LOCALAPPDATA ?? path.dirname(process.execPath), 'Lele');
const logFile = path.join(dataDir, 'lele.log');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Text of a local request. Plain node:http, because it must work before the server's own code is loaded. */
function request(method: string, url: string, token?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    const req = http.request(base + url, { method, headers, timeout: 2000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (body += d));
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** True only if the program on our port is Lele, not just any web server. */
async function isRunning(): Promise<boolean> {
  try {
    const body = JSON.parse(await request('GET', '/api/health')) as { ok?: boolean; protocolVersion?: number };
    return body.ok === true && typeof body.protocolVersion === 'number';
  } catch {
    return false;
  }
}

async function stop(): Promise<void> {
  if (!(await isRunning())) return;
  const { token } = JSON.parse(await request('GET', '/api/host/session')) as { token: string };
  await request('POST', '/api/host/shutdown', token);
  for (let i = 0; i < 40 && (await isRunning()); i++) await sleep(250);
  await sleep(1000); // let Windows release the exe file
}

let logFd: number | null = null;
let errors = '';

/**
 * A program without a console may have no valid standard output, and then merely reading process.stdout throws.
 * Must run before anything else touches it.
 */
function replaceOutput(): void {
  for (const name of ['stdout', 'stderr'] as const) {
    const sink = new Writable({ write: (_chunk, _enc, cb) => cb() });
    // Own `write`, so pino sees a customised stream and logs through it instead of writing to fd 1.
    sink.write = ((chunk: string | Uint8Array, encoding?: unknown, cb?: unknown) => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (logFd !== null) fs.writeSync(logFd, text);
      if (name === 'stderr') errors = (errors + text).slice(-1500);
      const done = typeof encoding === 'function' ? encoding : cb;
      if (typeof done === 'function') done();
      return true;
    }) as typeof sink.write;
    Object.defineProperty(process, name, { value: sink, configurable: true });
  }
}

function showError(message: string): void {
  // The text goes through the environment, so nothing in it can be run as a command.
  const script =
    "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:LELE_ERROR, 'Lele', 'OK', 'Error')";
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: { ...process.env, LELE_ERROR: message },
  });
}

async function run(): Promise<void> {
  if (process.argv.includes('--stop')) {
    await stop().catch(() => {});
    process.exit(0);
  }
  if (await isRunning()) {
    spawn('cmd', ['/c', 'start', '""', base], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return;
  }
  process.removeAllListeners('warning'); // Node's notice that SQLite is experimental
  fs.mkdirSync(dataDir, { recursive: true });
  logFd = fs.openSync(logFile, 'w');
  process.on('uncaughtException', (err) => {
    console.error(err);
    process.exit(1);
  });
  process.on('exit', (code) => {
    if (code !== 0) showError(`${errors.trim() || 'Lele stopped unexpectedly.'}\n\nDetails: ${logFile}`);
  });
  process.env.LELE_WEB_DIR ??= path.join(path.dirname(process.execPath), 'web');
  await import('../apps/windows-server/src/main.js');
}

replaceOutput();
void run();

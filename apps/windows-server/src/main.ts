import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { buildApp } from './server/app.js';

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {
    /* the banner shows the URL anyway */
  }
}

function explainListenError(err: NodeJS.ErrnoException, port: number): string {
  switch (err.code) {
    case 'EADDRINUSE':
      return `Port ${port} is already in use. Lele may already be running: open http://localhost:${port}. Otherwise start with a different port, e.g. set LELE_PORT=8766.`;
    case 'EACCES':
      return `Windows refused to open port ${port}. Try another port with LELE_PORT, or check whether security software blocks Node.js.`;
    case 'EADDRNOTAVAIL':
      return `The address in LELE_BIND is not available on this PC.`;
    default:
      return `Could not start the server: ${err.message}`;
  }
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`\n  Lele could not start: ${(err as Error).message}\n`);
    process.exit(1);
  }

  let shuttingDown = false;
  const pidFile = path.join(config.dataDir, 'lele.pid');
  const { app, ctx, close } = await buildApp(config, {
    onShutdown: () => void shutdown('shutdown requested from the dashboard'),
  });

  async function shutdown(reason: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n  Stopping Lele (${reason})...`);
    const force = setTimeout(() => process.exit(0), 5000);
    force.unref();
    try {
      await close();
    } finally {
      fs.rmSync(pidFile, { force: true });
      process.exit(0);
    }
  }

  try {
    await app.listen({ port: config.port, host: config.bindHost });
  } catch (err) {
    console.error(`\n  ${explainListenError(err as NodeJS.ErrnoException, config.port)}\n`);
    await close().catch(() => {});
    process.exit(1);
  }

  fs.writeFileSync(pidFile, String(process.pid));
  ctx.startBackground();

  const net = ctx.network.current();
  const local = `${net.protocol}://localhost:${config.port}`;
  const lines = [
    '',
    '  Lele is running. No cloud, no cables.',
    '',
    `  On this PC:     ${local}`,
    ...net.addresses.map((a) => `  On your network: ${a.url}   (${a.interfaceName}, ${a.kind})`),
    ...(net.addresses.length === 0 ? ['  No network connection yet. Join Wi-Fi or turn on Mobile Hotspot.'] : []),
    '',
    `  Received files: ${ctx.settings.get().downloadDir}`,
    config.webDir ? '' : '  The web app is not built yet: run "npm run build" and restart.\n',
    '  Press Ctrl+C to stop.',
    '',
  ];
  console.log(lines.join('\n'));
  if (config.openBrowser) openBrowser(local);

  process.on('SIGINT', () => void shutdown('Ctrl+C'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGBREAK', () => void shutdown('console closed'));
}

void main();

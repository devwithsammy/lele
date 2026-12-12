import { execFile } from 'node:child_process';
import os from 'node:os';
import type { NetworkInfo } from '@lele/shared';
import { addressSignature, pickPrimary, rankAddresses } from './interfaces.js';

export interface NetworkMonitorOptions {
  port: number;
  protocol: 'http' | 'https';
  preferredAddress: () => string | null;
  mdnsHostname: () => string | null;
  onChange: (info: NetworkInfo) => void;
  pollMs?: number;
  readInterfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
}

type Profile = NetworkInfo['profiles'][number];

/** Reads Windows network profiles (Public/Private). Returns [] elsewhere or on any failure. */
export function readWindowsProfiles(): Promise<Profile[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const script =
    "Get-NetConnectionProfile | Select-Object @{n='name';e={$_.InterfaceAlias}},@{n='category';e={$_.NetworkCategory.ToString()}} | ConvertTo-Json -Compress";
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout.trim()) return resolve([]);
        try {
          const parsed: unknown = JSON.parse(stdout);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            list
              .filter((p): p is Profile => !!p && typeof p === 'object' && 'name' in p && 'category' in p)
              .map((p) => ({ name: String(p.name), category: String(p.category) })),
          );
        } catch {
          resolve([]);
        }
      },
    );
  });
}

/** Polls the OS for interface changes so the QR code always carries a reachable address. */
export class NetworkMonitor {
  private info: NetworkInfo;
  private signature = '';
  private timer: NodeJS.Timeout | null = null;
  private readonly read: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;

  constructor(private readonly opts: NetworkMonitorOptions) {
    this.read = opts.readInterfaces ?? (() => os.networkInterfaces());
    this.info = this.compute([]);
    this.signature = addressSignature(this.info.addresses);
  }

  start(): void {
    void this.refreshProfiles();
    this.timer = setInterval(() => this.poll(), this.opts.pollMs ?? 5000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  current(): NetworkInfo {
    return this.info;
  }

  /** Recomputes now (e.g. after the preferred address changes) and notifies if anything differs. */
  poll(force = false): void {
    const next = this.compute(this.info.profiles);
    const sig = addressSignature(next.addresses) + `#${next.primary?.address ?? ''}#${next.mdnsUrl ?? ''}`;
    if (!force && sig === this.signature) return;
    const addressesChanged = addressSignature(next.addresses) !== addressSignature(this.info.addresses);
    this.signature = sig;
    this.info = next;
    this.opts.onChange(next);
    if (addressesChanged) void this.refreshProfiles();
  }

  private async refreshProfiles(): Promise<void> {
    const profiles = await readWindowsProfiles();
    if (JSON.stringify(profiles) === JSON.stringify(this.info.profiles)) return;
    this.info = { ...this.info, profiles };
    this.opts.onChange(this.info);
  }

  private compute(profiles: Profile[]): NetworkInfo {
    const { port, protocol } = this.opts;
    const addresses = rankAddresses(this.read(), protocol, port);
    const primary = pickPrimary(addresses, this.opts.preferredAddress());
    const mdns = this.opts.mdnsHostname();
    return {
      hostname: os.hostname(),
      port,
      protocol,
      addresses,
      primary,
      mdnsUrl: mdns ? `${protocol}://${mdns}:${port}` : null,
      profiles,
      online: addresses.length > 0,
    };
  }
}

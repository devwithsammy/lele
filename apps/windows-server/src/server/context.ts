import fs from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { Device, Transfer } from '@lele/shared';
import type { ServerConfig } from '../config.js';
import { MdnsAdvertiser } from '../networking/mdns.js';
import { NetworkMonitor } from '../networking/monitor.js';
import { Auth } from '../security/auth.js';
import { DeviceService } from '../services/devices.js';
import { PairingService } from '../services/pairing.js';
import { SettingsService, ensureWritableDir } from '../services/settings.js';
import { openDatabase, type Db } from '../storage/db.js';
import { DeviceRepository, SettingsRepository, TransferRepository } from '../storage/repositories.js';
import { TransferEngine } from '../transfers/engine.js';
import { DownloadTickets } from '../transfers/tickets.js';
import { systemClock, type Clock } from '../utils/clock.js';
import { EventHub } from '../websocket/hub.js';

export interface AppContext {
  config: ServerConfig;
  db: Db;
  log: FastifyBaseLogger;
  now: Clock;
  hub: EventHub;
  settings: SettingsService;
  devices: DeviceService;
  pairing: PairingService;
  transfers: TransferEngine;
  tickets: DownloadTickets;
  auth: Auth;
  network: NetworkMonitor;
  mdns: MdnsAdvertiser;
  startBackground(): void;
  stopBackground(): Promise<void>;
}

/** What a phone may see of a transfer: never the PC's file paths. */
export function deviceView(t: Transfer): Transfer {
  const { savedPath: _hidden, ...rest } = t;
  return { ...rest, savedPath: null };
}

export interface ContextOptions {
  now?: Clock;
  /** Replace interface detection in tests. */
  readInterfaces?: () => NodeJS.Dict<import('node:os').NetworkInterfaceInfo[]>;
  /** Disable mDNS in tests. */
  mdns?: boolean;
}

export async function createContext(config: ServerConfig, log: FastifyBaseLogger, opts: ContextOptions = {}): Promise<AppContext> {
  const now = opts.now ?? systemClock;
  fs.mkdirSync(config.dataDir, { recursive: true });
  const outboxDir = path.join(config.dataDir, 'outbox');
  fs.mkdirSync(outboxDir, { recursive: true });

  const db = openDatabase(path.join(config.dataDir, 'lele.db'));
  const deviceRepo = new DeviceRepository(db);
  const transferRepo = new TransferRepository(db);

  // Late-bound references: services and the hub notify each other.
  let devices!: DeviceService;
  const hub = new EventHub((deviceId) => {
    const d = devices.get(deviceId);
    if (d) hub.toHost({ type: 'device.updated', device: d });
  });

  const protocol = config.tls ? 'https' : 'http';
  const mdns = new MdnsAdvertiser(log, config.port);

  let network!: NetworkMonitor;
  let pairing!: PairingService;
  let lastMdnsKey = '';
  const settings = new SettingsService(new SettingsRepository(db), config.defaultDownloadDir, (s) => {
    hub.toHost({ type: 'settings.updated', settings: s });
    const mdnsKey = `${s.discoveryEnabled}|${s.deviceName}`;
    if (opts.mdns !== false && mdnsKey !== lastMdnsKey) {
      lastMdnsKey = mdnsKey;
      if (s.discoveryEnabled) mdns.start(s.deviceName);
      else void mdns.stop();
    }
    network?.poll(true);
  });

  try {
    await ensureWritableDir(settings.get().downloadDir);
  } catch (err) {
    log.error({ dir: settings.get().downloadDir, err: (err as Error).message }, 'download folder is not writable; change it in Settings');
  }

  devices = new DeviceService(deviceRepo, () => settings.get().deviceSessionHours, (id) => hub.isOnline(id), now);

  pairing = new PairingService(devices, () => settings.get().requireApproval, {
    request: (request) => hub.toHost({ type: 'pairing.request', request }),
    updated: (request) => hub.toHost({ type: 'pairing.updated', request }),
    deviceCreated: (device) => hub.toHost({ type: 'device.updated', device }),
    sessionExpired: (sessionId) => hub.toHost({ type: 'pairing.session.expired', sessionId }),
  }, now);

  const transfers = new TransferEngine(transferRepo, () => settings.get(), outboxDir, {
    updated: (t) => {
      hub.toHost({ type: 'transfer.updated', transfer: t });
      hub.toDevice(t.deviceId, { type: 'transfer.updated', transfer: deviceView(t) });
    },
    progress: (p) => {
      const event = { type: 'transfer.progress' as const, id: p.id, bytesTransferred: p.bytesTransferred, receivedChunks: p.receivedChunks, speedBps: p.speedBps };
      hub.toHost(event);
      hub.toDevice(p.deviceId, event);
    },
    removed: (p) => {
      hub.toHost({ type: 'transfer.removed', id: p.id });
      hub.toDevice(p.deviceId, { type: 'transfer.removed', id: p.id });
    },
  }, now);

  network = new NetworkMonitor({
    port: config.port,
    protocol,
    preferredAddress: () => settings.get().preferredAddress,
    mdnsHostname: () => mdns.hostname,
    readInterfaces: opts.readInterfaces,
    onChange: (info) => {
      hub.toHost({ type: 'network.changed', network: info });
      pairing.expireSessionsNotIn(new Set(info.addresses.map((a) => a.address)));
    },
  });

  const auth = new Auth(devices);
  const tickets = new DownloadTickets(now);
  let maintenance: NodeJS.Timeout | null = null;

  return {
    config,
    db,
    log,
    now,
    hub,
    settings,
    devices,
    pairing,
    transfers,
    tickets,
    auth,
    network,
    mdns,
    startBackground() {
      hub.start();
      network.start();
      const s = settings.get();
      lastMdnsKey = `${s.discoveryEnabled}|${s.deviceName}`;
      if (opts.mdns !== false && s.discoveryEnabled) mdns.start(s.deviceName);
      void transfers.recover().catch((err: Error) => log.warn({ err: err.message }, 'recovery failed'));
      const runMaintenance = async () => {
        try {
          pairing.sweep();
          for (const id of devices.sweep()) {
            hub.disconnectDevice(id);
            hub.toHost({ type: 'device.removed', id });
          }
          await transfers.sweep();
        } catch (err) {
          log.warn({ err: (err as Error).message }, 'maintenance failed');
        }
      };
      void runMaintenance();
      maintenance = setInterval(runMaintenance, 10 * 60 * 1000);
      maintenance.unref();
    },
    async stopBackground() {
      if (maintenance) clearInterval(maintenance);
      network.stop();
      hub.toAll({ type: 'server.stopping' });
      hub.closeAll();
      await mdns.stop();
    },
  };
}

export type { Device };

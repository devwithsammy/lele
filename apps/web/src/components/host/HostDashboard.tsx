'use client';

import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownToLine, ArrowUpFromLine, History, Inbox, Settings as SettingsIcon, ShieldAlert, Smartphone, Trash2, WifiOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ACTIVE_STATUSES } from '@lele/shared';
import { keys, useDevices, useNetwork, useSettings, useTransfers } from '@/hooks/queries';
import { useServerEvents } from '@/hooks/useServerEvents';
import { formatRelative } from '@/lib/format';
import { buildRows, type TransferRowModel } from '@/lib/rows';
import { api } from '@/services/api';
import { useSession } from '@/stores/session';
import { useUploads } from '@/stores/uploads';
import { ThemeToggle, Wordmark } from '../Brand';
import { TransferList } from '../TransferRow';
import { TransferStage } from '../TransferStage';
import { Badge, Button, Card, Dot, EmptyState, IconButton, Notice, SectionTitle } from '../ui';
import { PendingRequests, ReceivePanel } from './ReceivePanel';
import { SendPanel } from './SendPanel';
import { SettingsSheet } from './SettingsSheet';

function ActionCard({ icon, title, text, onClick, primary }: { icon: React.ReactNode; title: string; text: string; onClick: () => void; primary?: boolean }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.985 }}
      className="group flex flex-col items-start rounded-[var(--radius-card)] border border-line bg-surface p-6 text-left shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-pop)]"
    >
      <span className={primary ? 'flex size-12 items-center justify-center rounded-2xl bg-accent text-white' : 'flex size-12 items-center justify-center rounded-2xl bg-canvas text-ink ring-1 ring-line'}>
        {icon}
      </span>
      <span className="mt-5 text-lg font-semibold tracking-tight">{title}</span>
      <span className="mt-1 text-sm leading-relaxed text-ink-2">{text}</span>
    </motion.button>
  );
}

export function HostDashboard() {
  const qc = useQueryClient();
  const socket = useSession((s) => s.socket);
  const [mode, setMode] = useState<'home' | 'receive' | 'send'>('home');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { data: settings } = useSettings();
  const { data: network } = useNetwork();
  const { data: devices } = useDevices();
  const { data: transfers } = useTransfers();
  const uploads = useUploads();
  useServerEvents((e) => {
    // Close the QR once the phone that scanned it has been approved.
    if (e.type === 'pairing.updated' && e.request.status === 'approved' && mode === 'receive') setMode('home');
  });

  const rows = useMemo(() => buildRows(uploads.items, transfers, 'host'), [uploads.items, transfers]);
  const activeRows = rows.filter((r) => r.active || r.tone === 'waiting');
  const historyRows = rows.filter((r) => !r.active && r.tone !== 'waiting').slice(0, 50);
  const publicProfiles = network?.profiles.filter((p) => p.category === 'Public') ?? [];
  const onlinePhone = devices?.find((d) => d.online);

  const actions = {
    onCancel: async (r: TransferRowModel) => {
      if (r.localId) await uploads.cancel(r.localId);
      else if (r.transferId) await api.cancel(r.transferId);
    },
    onRetry: (r: TransferRowModel) => r.localId && uploads.retry(r.localId),
    onReveal: async (r: TransferRowModel) => {
      if (r.transferId) await api.reveal(r.transferId).catch(() => {});
    },
  };

  const anyActive = (transfers ?? []).some((t) => ACTIVE_STATUSES.includes(t.status));

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-24 sm:px-8">
      <header className="flex items-center justify-between py-6">
        <Wordmark />
        <div className="flex items-center gap-1.5">
          <div className="mr-2 hidden items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] sm:flex">
            <Dot tone={socket === 'online' && network?.online ? 'ok' : socket === 'connecting' ? 'warn' : 'bad'} />
            <span className="font-medium">{settings?.deviceName ?? '…'}</span>
            {network?.primary && <span className="num text-ink-3">{network.primary.address}</span>}
          </div>
          <ThemeToggle />
          <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon className="size-4" />
          </IconButton>
        </div>
      </header>

      <div className="space-y-3">
        {network && !network.online && (
          <Notice tone="bad" icon={<WifiOff className="size-4" />}>
            <strong>This PC is not on a network.</strong> Join a Wi-Fi network or turn on Mobile Hotspot in Windows settings. Lele does not need internet, only a local network.
          </Notice>
        )}
        {publicProfiles.length > 0 && (
          <Notice tone="warn" icon={<ShieldAlert className="size-4" />}>
            <strong>{publicProfiles.map((p) => p.name).join(', ')} is set to Public.</strong> Windows blocks incoming connections on public networks, so your phone may not reach Lele. If this is your own network, set it to Private in Settings › Network &amp; internet, or see docs/setup.md for a firewall rule.
          </Notice>
        )}
        {socket === 'offline' && (
          <Notice tone="warn">Reconnecting to the Lele server… If you stopped it, start it again with the Start Lele shortcut or <code>npm start</code>.</Notice>
        )}
        {settings && !settings.acceptIncoming && (
          <Notice tone="accent" action={<Button size="sm" onClick={() => api.updateSettings({ acceptIncoming: true }).then((s) => qc.setQueryData(keys.settings, s))}>Turn on</Button>}>
            Receiving is off. Paired phones cannot send files to this PC.
          </Notice>
        )}
      </div>

      {mode !== 'receive' && (
        <div className="mt-4 space-y-2">
          <PendingRequests />
        </div>
      )}

      <section className="mt-6">
        <AnimatePresence mode="wait" initial={false}>
          {mode === 'home' && (
            <motion.div key="home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              <h1 className="max-w-xl text-[28px] leading-tight font-semibold tracking-tight sm:text-[34px]">
                No cables. No cloud. <span className="text-ink-3">Just transfer.</span>
              </h1>
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <ActionCard
                  primary
                  icon={<ArrowDownToLine className="size-6" />}
                  title="Receive files"
                  text="Show a QR code. Scan it with your iPhone and send photos, videos and files to this PC."
                  onClick={() => setMode('receive')}
                />
                <ActionCard
                  icon={<ArrowUpFromLine className="size-6" />}
                  title="Send files"
                  text="Drop files here and save them on your iPhone through Safari."
                  onClick={() => setMode('send')}
                />
              </div>
            </motion.div>
          )}
          {mode === 'receive' && (
            <motion.div key="receive" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <ReceivePanel onClose={() => setMode('home')} />
            </motion.div>
          )}
          {mode === 'send' && (
            <motion.div key="send" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <SendPanel onClose={() => setMode('home')} onPair={() => setMode('receive')} />
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-8">
          {(anyActive || activeRows.length > 0) && (
            <section>
              <SectionTitle>Active transfers</SectionTitle>
              <div className="space-y-3">
                <TransferStage rows={activeRows} phoneName={onlinePhone?.name ?? 'iPhone'} pcName={settings?.deviceName ?? 'This PC'} />
                {activeRows.length > 0 && (
                  <Card>
                    <TransferList rows={activeRows} perspective="host" actions={actions} />
                  </Card>
                )}
              </div>
            </section>
          )}

          <section>
            <SectionTitle
              action={
                uploads.items.some((u) => u.status === 'done' || u.status === 'cancelled' || u.status === 'failed') ? (
                  <Button size="sm" variant="ghost" onClick={uploads.clearFinished}>
                    Clear sent
                  </Button>
                ) : undefined
              }
            >
              Recent
            </SectionTitle>
            <Card>
              {historyRows.length === 0 ? (
                <EmptyState icon={<History className="size-5" />} title="Nothing transferred yet">
                  Files you receive are saved to {settings ? <span className="font-medium break-all text-ink-2">{settings.downloadDir}</span> : 'your Downloads folder'}.
                </EmptyState>
              ) : (
                <TransferList rows={historyRows} perspective="host" actions={actions} />
              )}
            </Card>
          </section>
        </div>

        <aside className="space-y-8">
          <section>
            <SectionTitle>Phones</SectionTitle>
            <Card>
              {!devices || devices.length === 0 ? (
                <EmptyState icon={<Smartphone className="size-5" />} title="No phones paired">
                  Choose Receive files and scan the code.
                </EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {devices.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                      <Dot tone={d.online ? 'ok' : 'idle'} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{d.name}</p>
                        <p className="num text-[12px] text-ink-3">
                          {d.online ? 'Connected' : `Seen ${formatRelative(d.lastSeenAt)}`} · {d.ip}
                        </p>
                      </div>
                      <IconButton label={`Remove ${d.name}`} onClick={() => api.revoke(d.id).then(() => qc.invalidateQueries({ queryKey: keys.devices }))}>
                        <Trash2 className="size-4" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>

          <section>
            <SectionTitle>This PC</SectionTitle>
            <Card className="space-y-3 p-4 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-ink-3">Status</span>
                <Badge tone={settings?.acceptIncoming ? 'ok' : 'neutral'}>{settings?.acceptIncoming ? 'Receiving' : 'Not receiving'}</Badge>
              </div>
              {network?.addresses.map((a) => (
                <div key={a.address} className="flex items-center justify-between gap-3">
                  <span className="truncate text-ink-3">{a.interfaceName}</span>
                  <span className="num font-medium">{a.address}</span>
                </div>
              ))}
              <div className="border-t border-line pt-3">
                <span className="text-ink-3">Saving to</span>
                <p className="mt-0.5 font-mono text-[12px] break-all text-ink-2">{settings?.downloadDir}</p>
              </div>
              <p className="flex items-center gap-1.5 border-t border-line pt-3 text-ink-3">
                <Inbox className="size-3.5" /> Files never leave your local network.
              </p>
            </Card>
          </section>
        </aside>
      </div>

      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} />
    </div>
  );
}

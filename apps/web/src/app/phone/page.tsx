'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { FolderOpen, Images, Info, Loader2, LogOut, Monitor } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LeleMark, ThemeToggle } from '@/components/Brand';
import { TransferList } from '@/components/TransferRow';
import { TransferStage } from '@/components/TransferStage';
import { Button, Card, Dot, EmptyState, IconButton, Notice, SectionTitle, cx } from '@/components/ui';
import { useIdentity, useTransfers } from '@/hooks/queries';
import { useServerEvents } from '@/hooks/useServerEvents';
import { buildRows, type TransferRowModel } from '@/lib/rows';
import { ApiError, api, configureApi } from '@/services/api';
import { clearDeviceCredentials, loadDeviceCredentials, useSession, type DeviceCredentials } from '@/stores/session';
import { useUploads } from '@/stores/uploads';

function goToPairing() {
  clearDeviceCredentials();
  window.location.replace('/connect/');
}

/** Keeps the screen on while sending, where the browser allows it (Wake Lock needs a secure context). */
function useWakeLock(active: boolean): boolean {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator && window.isSecureContext;
  useEffect(() => {
    if (!active || !supported) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = () =>
      navigator.wakeLock
        .request('screen')
        .then((l) => (lock = l))
        .catch(() => {});
    void acquire();
    const onVisible = () => document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, [active, supported]);
  return supported;
}

function PickButton({ icon, title, subtitle, accept, onFiles, primary }: { icon: React.ReactNode; title: string; subtitle: string; accept?: string; onFiles: (f: File[]) => void; primary?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={() => ref.current?.click()}
      className={cx(
        'flex min-h-[132px] flex-col items-start justify-between rounded-[22px] p-4 text-left shadow-[var(--shadow-card)]',
        primary ? 'bg-accent text-white' : 'border border-line bg-surface text-ink',
      )}
    >
      <span className={cx('flex size-11 items-center justify-center rounded-2xl', primary ? 'bg-white/20' : 'bg-canvas ring-1 ring-line')}>{icon}</span>
      <span>
        <span className="block text-[17px] font-semibold">{title}</span>
        <span className={cx('block text-[13px]', primary ? 'text-white/80' : 'text-ink-3')}>{subtitle}</span>
      </span>
      <input
        ref={ref}
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </motion.button>
  );
}

export default function PhonePage() {
  const [creds, setCreds] = useState<DeviceCredentials | null>(null);
  const setDevice = useSession((s) => s.setDevice);

  useEffect(() => {
    const c = loadDeviceCredentials();
    if (!c) {
      window.location.replace('/connect/');
      return;
    }
    configureApi({ token: () => c.token, onUnauthorized: goToPairing });
    setDevice(c);
    setCreds(c);
  }, [setDevice]);

  if (!creds) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Loader2 className="size-6 animate-spin text-ink-3" />
      </main>
    );
  }
  return <PhoneApp creds={creds} />;
}

function PhoneApp({ creds }: { creds: DeviceCredentials }) {
  const socket = useSession((s) => s.socket);
  const { data: identity } = useIdentity();
  const { data: transfers } = useTransfers();
  const uploads = useUploads();
  const resumeInterrupted = useUploads((s) => s.resumeInterrupted);
  const [incomingFlash, setIncomingFlash] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useServerEvents((e) => {
    if (e.type === 'transfer.updated' && e.transfer.direction === 'pc_to_phone' && e.transfer.status === 'ready') {
      setIncomingFlash(e.transfer.name);
      setTimeout(() => setIncomingFlash(null), 4000);
    }
  });
  useEffect(() => {
    if (socket === 'unauthorized') goToPairing();
    // Back from the background or reconnected: pick interrupted uploads up where they stopped.
    if (socket === 'online') resumeInterrupted();
  }, [socket, resumeInterrupted]);

  const rows = useMemo(() => buildRows(uploads.items, transfers, 'device'), [uploads.items, transfers]);
  const incoming = rows.filter((r) => r.direction === 'toPhone' && r.canSave);
  const outgoing = rows.filter((r) => r.direction === 'toPc');
  const activeOut = outgoing.filter((r) => r.active);
  const sending = uploads.items.some((u) => u.status === 'uploading' || u.status === 'verifying' || u.status === 'queued');
  const wakeLock = useWakeLock(sending);
  const currentFile = uploads.items.find((u) => u.status === 'uploading')?.file ?? null;
  const pcName = identity?.name ?? creds.pcName;

  // Tell the PC's log when Safari hides or freezes the page mid-upload: iOS pauses background tabs.
  useEffect(() => {
    if (!sending) return;
    const onVisibility = () => void api.diag('page.visibility', { state: document.visibilityState });
    const onFreeze = () => void api.diag('page.freeze');
    const onResume = () => void api.diag('page.resume');
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onFreeze);
      document.removeEventListener('resume', onResume);
    };
  }, [sending]);

  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [sending]);

  const actions = {
    onCancel: async (r: TransferRowModel) => {
      if (r.localId) await uploads.cancel(r.localId);
      else if (r.transferId) await api.cancel(r.transferId).catch(() => {});
    },
    onRetry: (r: TransferRowModel) => r.localId && uploads.retry(r.localId),
    onSave: async (r: TransferRowModel) => {
      if (!r.transferId) return;
      setSaveError(null);
      try {
        const { url } = await api.ticket(r.transferId);
        // Safari handles the download (Content-Disposition: attachment) and asks where to keep it.
        window.location.href = url;
      } catch (err) {
        setSaveError(err instanceof ApiError ? err.message : 'Could not start the download.');
      }
    },
  };

  const disconnect = async () => {
    await api.forgetMe().catch(() => {});
    goToPairing();
  };

  const finishedOut = outgoing.filter((r) => !r.active);

  return (
    <main className="mx-auto min-h-dvh max-w-lg px-4 pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),2rem)]">
      <header className="flex items-center justify-between py-3">
        <div className="flex items-center gap-2.5">
          <LeleMark />
          <div className="leading-tight">
            <p className="text-[15px] font-semibold">Lele</p>
            <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <Dot tone={socket === 'online' ? 'ok' : socket === 'connecting' ? 'warn' : 'bad'} />
              {socket === 'online' ? `Connected to ${pcName}` : socket === 'connecting' ? 'Connecting…' : `Can't reach ${pcName}`}
            </p>
          </div>
        </div>
        <div className="flex items-center">
          <ThemeToggle />
          <IconButton label="Disconnect from this PC" onClick={disconnect}>
            <LogOut className="size-4" />
          </IconButton>
        </div>
      </header>

      <AnimatePresence>
        {incomingFlash && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="fixed inset-x-4 top-[max(env(safe-area-inset-top),0.75rem)] z-40 mx-auto max-w-lg rounded-2xl bg-ink px-4 py-3 text-[14px] text-canvas shadow-[var(--shadow-pop)]"
          >
            <span className="font-semibold">{pcName}</span> sent you {incomingFlash}
          </motion.div>
        )}
      </AnimatePresence>

      {socket === 'offline' && (
        <div className="mt-2">
          <Notice tone="warn">
            Can&apos;t reach {pcName}. Make sure both devices are on the same Wi-Fi and Lele is running on the PC. Unfinished files resume when it is back.
          </Notice>
        </div>
      )}

      <section className="mt-4">
        <h1 className="text-[26px] leading-tight font-semibold tracking-tight">Send to {pcName}</h1>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <PickButton primary icon={<Images className="size-5" />} title="Photos" subtitle="& videos" accept="image/*,video/*" onFiles={(f) => uploads.add(f)} />
          <PickButton icon={<FolderOpen className="size-5" />} title="Files" subtitle="Documents & more" onFiles={(f) => uploads.add(f)} />
        </div>
      </section>

      <section className="mt-5">
        <TransferStage rows={activeOut} phoneName={creds.deviceName} pcName={pcName} currentFile={currentFile} />
      </section>

      {incoming.length > 0 && (
        <section className="mt-7">
          <SectionTitle>From {pcName}</SectionTitle>
          {saveError && (
            <div className="mb-2">
              <Notice tone="bad">{saveError}</Notice>
            </div>
          )}
          <Card>
            <TransferList rows={incoming} perspective="device" actions={actions} compact />
          </Card>
          <p className="mt-2 px-1 text-[12px] leading-relaxed text-ink-3">
            Safari asks before downloading and keeps files in Files › Downloads. To put a video in Photos, open it there and tap Share › Save Video.
          </p>
        </section>
      )}

      {outgoing.length > 0 && (
        <section className="mt-7">
          <SectionTitle
            action={
              uploads.items.some((u) => u.status === 'done' || u.status === 'cancelled') ? (
                <Button size="sm" variant="ghost" onClick={uploads.clearFinished}>
                  Clear
                </Button>
              ) : undefined
            }
          >
            Sent
          </SectionTitle>
          <Card>
            <TransferList rows={[...activeOut, ...finishedOut]} perspective="device" actions={actions} compact />
          </Card>
        </section>
      )}

      {outgoing.length === 0 && incoming.length === 0 && (
        <Card className="mt-7">
          <EmptyState icon={<Monitor className="size-5" />} title="Ready when you are">
            Pick photos, videos or files above. They go straight to {pcName} over your Wi-Fi, without using mobile data.
          </EmptyState>
        </Card>
      )}

      {sending && (
        <div className="mt-5">
          <Notice tone="accent" icon={<Info className="size-4" />}>
            {wakeLock
              ? 'Keep Lele open until sending finishes.'
              : 'Keep Safari open and the screen on until sending finishes. If the phone locks, come back and the upload continues where it stopped.'}
          </Notice>
        </div>
      )}
    </main>
  );
}

'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Monitor, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { etaSeconds } from '@lele/shared';
import { formatBytes, formatEta, formatSpeed } from '@/lib/format';
import type { TransferRowModel } from '@/lib/rows';
import { Card, cx } from './ui';

function DeviceTile({ kind, name, active }: { kind: 'phone' | 'pc'; name: string; active: boolean }) {
  const Icon = kind === 'phone' ? Smartphone : Monitor;
  return (
    <div className="flex w-24 flex-col items-center gap-2 text-center">
      <motion.span
        animate={active ? { boxShadow: ['0 0 0 0 rgba(10,124,255,0.0)', '0 0 0 10px rgba(10,124,255,0.10)', '0 0 0 0 rgba(10,124,255,0.0)'] } : {}}
        transition={{ duration: 2.2, repeat: Infinity }}
        className="flex size-14 items-center justify-center rounded-2xl bg-canvas text-ink ring-1 ring-line"
      >
        <Icon className="size-6" strokeWidth={1.6} />
      </motion.span>
      <span className="w-full truncate text-[12px] font-medium text-ink-2">{name}</span>
    </div>
  );
}

function Flow({ reverse }: { reverse: boolean }) {
  return (
    <div className="relative mx-2 h-1 flex-1 overflow-hidden rounded-full bg-line">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute top-0 h-1 w-8 rounded-full bg-accent/80"
          initial={{ left: reverse ? '100%' : '-15%' }}
          animate={{ left: reverse ? '-15%' : '100%' }}
          transition={{ duration: 1.6, repeat: Infinity, delay: i * 0.53, ease: 'easeInOut' }}
        />
      ))}
    </div>
  );
}

function usePreview(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !file.type.startsWith('image/') || file.size > 40 * 1024 * 1024) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

/** The "AirDrop moment": who is sending to whom, how far along, how fast. Only real measured numbers. */
export function TransferStage({
  rows,
  phoneName,
  pcName,
  currentFile,
}: {
  rows: TransferRowModel[];
  phoneName: string;
  pcName: string;
  currentFile?: File | null;
}) {
  const active = rows.filter((r) => r.active);
  const summary = useMemo(() => {
    const total = active.reduce((s, r) => s + r.size, 0);
    const done = active.reduce((s, r) => s + r.bytes, 0);
    const speeds = active.map((r) => r.speedBps).filter((v): v is number => v !== null);
    const speed = speeds.length ? speeds.reduce((a, b) => a + b, 0) : null;
    return { total, done, speed, eta: etaSeconds(total - done, speed) };
  }, [active]);
  const preview = usePreview(currentFile ?? null);
  const toPc = active.filter((r) => r.direction === 'toPc').length >= active.filter((r) => r.direction === 'toPhone').length;
  const current = active.find((r) => r.speedBps !== null) ?? active[0];

  return (
    <AnimatePresence>
      {active.length > 0 && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
          <Card className="p-5">
            <div className="flex items-center">
              <DeviceTile kind={toPc ? 'phone' : 'pc'} name={toPc ? phoneName : pcName} active />
              <Flow reverse={false} />
              <div className="relative">
                {preview && (
                  <motion.img
                    src={preview}
                    alt=""
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="absolute -top-12 left-1/2 size-12 -translate-x-1/2 rounded-xl object-cover shadow-[var(--shadow-card)] ring-2 ring-surface"
                  />
                )}
              </div>
              <Flow reverse={false} />
              <DeviceTile kind={toPc ? 'pc' : 'phone'} name={toPc ? pcName : phoneName} active />
            </div>
            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="truncate text-sm font-medium">
                  {active.length === 1 ? current?.name : `${active.length} files`}
                </p>
                <p className="num shrink-0 text-[13px] text-ink-2">
                  {summary.total > 0 ? Math.floor((summary.done / summary.total) * 100) : 0}%
                </p>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line">
                <motion.div
                  className={cx('h-full rounded-full bg-accent')}
                  animate={{ width: `${summary.total ? (summary.done / summary.total) * 100 : 0}%` }}
                  transition={{ type: 'spring', stiffness: 100, damping: 22 }}
                />
              </div>
              <div className="num mt-2 flex justify-between text-[12px] text-ink-3">
                <span>
                  {formatBytes(summary.done)} of {formatBytes(summary.total)}
                </span>
                <span>
                  {formatSpeed(summary.speed)} · {formatEta(summary.eta)}
                </span>
              </div>
            </div>
          </Card>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

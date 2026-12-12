'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownToLine, Check, FolderOpen, Monitor, RotateCw, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { formatBytes, formatEta, formatSpeed, formatTime, typeLabel } from '@/lib/format';
import type { TransferRowModel } from '@/lib/rows';
import { FileIcon } from './FileIcon';
import { Button, IconButton, Progress, cx } from './ui';

export interface RowActions {
  onCancel?(row: TransferRowModel): void;
  onRetry?(row: TransferRowModel): void;
  onReveal?(row: TransferRowModel): void;
  onSave?(row: TransferRowModel): void;
}

function DirectionTag({ row, perspective }: { row: TransferRowModel; perspective: 'host' | 'device' }) {
  const toPc = row.direction === 'toPc';
  const peer = row.deviceName || (perspective === 'host' ? 'Phone' : 'PC');
  const text =
    perspective === 'host' ? (toPc ? `from ${peer}` : `to ${peer}`) : toPc ? 'to PC' : 'from PC';
  return (
    <span className="inline-flex items-center gap-1 text-ink-3">
      {perspective === 'host' ? <Smartphone className="size-3" /> : <Monitor className="size-3" />}
      {text}
    </span>
  );
}

export function TransferRow({ row, perspective, actions, compact }: { row: TransferRowModel; perspective: 'host' | 'device'; actions: RowActions; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn?: (r: TransferRowModel) => void | Promise<void>) => {
    if (!fn) return;
    setBusy(true);
    try {
      await fn(row);
    } finally {
      setBusy(false);
    }
  };
  const showProgress = row.active || row.tone === 'waiting' || (row.tone === 'bad' && row.bytes > 0);
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0 }}
      transition={{ duration: 0.18 }}
      className="list-none"
    >
      <div className={cx('group flex items-center gap-3.5 px-4', compact ? 'py-3' : 'py-3.5')}>
        <button type="button" className="relative shrink-0" onClick={() => setOpen((v) => !v)} aria-label="Details">
          <FileIcon name={row.name} mime={row.mimeType} />
          <AnimatePresence>
            {row.tone === 'ok' && (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 500, damping: 22 }}
                className="absolute -right-1 -bottom-1 flex size-4.5 items-center justify-center rounded-full bg-ok text-white ring-2 ring-surface"
              >
                <Check className="size-3" strokeWidth={3} />
              </motion.span>
            )}
          </AnimatePresence>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate text-[14px] font-medium text-ink" title={row.name}>
              {row.name}
            </p>
            <span className="num shrink-0 text-[12px] text-ink-3">
              {row.active && row.size > 0 ? `${formatBytes(row.bytes)} / ` : ''}
              {formatBytes(row.size)}
            </span>
          </div>
          {showProgress && (
            <Progress
              className="mt-2"
              value={row.fraction}
              tone={row.tone === 'bad' ? 'bad' : row.tone === 'waiting' ? 'muted' : 'accent'}
            />
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px]">
            <span
              className={cx(
                'font-medium',
                row.tone === 'active' && 'text-accent',
                row.tone === 'ok' && 'text-ok',
                row.tone === 'bad' && 'text-bad',
                (row.tone === 'muted' || row.tone === 'waiting') && 'text-ink-3',
              )}
            >
              {row.statusLabel}
            </span>
            {row.speedBps !== null && <span className="num text-ink-2">{formatSpeed(row.speedBps)}</span>}
            {row.eta !== null && <span className="num text-ink-3">{formatEta(row.eta)}</span>}
            {!compact && <DirectionTag row={row} perspective={perspective} />}
            {!compact && <span className="text-ink-3">{typeLabel(row.name, row.mimeType)}</span>}
            {row.resumedChunks > 0 && row.active && <span className="text-ink-3">resumed</span>}
          </div>
          {row.error && <p className="mt-1 text-[12px] leading-snug text-bad">{row.error}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {row.canSave && (
            <Button size="sm" variant="primary" loading={busy} onClick={() => run(actions.onSave)}>
              <ArrowDownToLine className="size-3.5" /> Save
            </Button>
          )}
          {row.canRetry && (
            <IconButton label="Retry" disabled={busy} onClick={() => run(actions.onRetry)}>
              <RotateCw className="size-4" />
            </IconButton>
          )}
          {row.canReveal && (
            <IconButton label="Show in folder" disabled={busy} onClick={() => run(actions.onReveal)}>
              <FolderOpen className="size-4" />
            </IconButton>
          )}
          {row.canCancel && (
            <IconButton label="Cancel" disabled={busy} onClick={() => run(actions.onCancel)}>
              <X className="size-4" />
            </IconButton>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.dl
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="mx-4 mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 overflow-hidden rounded-xl bg-canvas px-3.5 py-3 text-[12px]"
          >
            <dt className="text-ink-3">Type</dt>
            <dd className="truncate text-ink-2">{row.mimeType}</dd>
            <dt className="text-ink-3">Started</dt>
            <dd className="num text-ink-2">{formatTime(row.startedAt)}</dd>
            <dt className="text-ink-3">Finished</dt>
            <dd className="num text-ink-2">{formatTime(row.completedAt)}</dd>
            {row.retries > 0 && (
              <>
                <dt className="text-ink-3">Retried chunks</dt>
                <dd className="num text-ink-2">{row.retries}</dd>
              </>
            )}
            {row.savedPath && (
              <>
                <dt className="text-ink-3">Saved to</dt>
                <dd className="break-all text-ink-2">{row.savedPath}</dd>
              </>
            )}
            {row.sha256 && (
              <>
                <dt className="text-ink-3">SHA-256</dt>
                <dd className="font-mono text-[11px] break-all text-ink-2">{row.sha256}</dd>
              </>
            )}
          </motion.dl>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

export function TransferList({ rows, perspective, actions, compact }: { rows: TransferRowModel[]; perspective: 'host' | 'device'; actions: RowActions; compact?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      <AnimatePresence initial={false}>
        {rows.map((r) => (
          <TransferRow key={r.key} row={r} perspective={perspective} actions={actions} compact={compact} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

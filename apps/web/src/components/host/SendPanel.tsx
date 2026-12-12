'use client';

import { motion } from 'framer-motion';
import { Smartphone, UploadCloud, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDevices } from '@/hooks/queries';
import { useUploads } from '@/stores/uploads';
import { Button, Card, Dot, EmptyState, IconButton, cx } from '../ui';

export function SendPanel({ onClose, onPair }: { onClose: () => void; onPair: () => void }) {
  const { data: devices } = useDevices();
  const add = useUploads((s) => s.add);
  const [target, setTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sent, setSent] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (target && devices?.some((d) => d.id === target)) return;
    const online = devices?.find((d) => d.online) ?? devices?.[0];
    setTarget(online?.id ?? null);
  }, [devices, target]);

  const send = (files: FileList | File[] | null) => {
    if (!files || !target) return;
    const list = Array.from(files).filter((f) => f.size >= 0);
    if (list.length === 0) return;
    add(list, { targetDeviceId: target });
    setSent((n) => n + list.length);
  };

  const targetDevice = devices?.find((d) => d.id === target);

  return (
    <Card className="relative p-6 sm:p-8">
      <IconButton label="Close" onClick={onClose} className="absolute top-4 right-4">
        <X className="size-4" />
      </IconButton>
      <h2 className="text-xl font-semibold tracking-tight">Send files to a phone</h2>
      <p className="mt-1.5 text-sm text-ink-2">
        Files go straight to the phone over your local network. It gets a notification in Lele and saves them with Safari.
      </p>

      {!devices || devices.length === 0 ? (
        <EmptyState icon={<Smartphone className="size-5" />} title="No phone paired yet">
          Pair your iPhone first: it takes one scan.
          <span className="mt-3 block">
            <Button size="sm" variant="primary" onClick={onPair}>
              Pair a phone
            </Button>
          </span>
        </EmptyState>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap gap-2">
            {devices.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setTarget(d.id)}
                className={cx(
                  'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition-colors',
                  target === d.id ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-2 hover:bg-raised',
                )}
              >
                <Dot tone={d.online ? 'ok' : 'idle'} />
                {d.name}
              </button>
            ))}
          </div>

          <motion.div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              send(e.dataTransfer.files);
            }}
            animate={{ scale: dragging ? 1.01 : 1 }}
            className={cx(
              'mt-4 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-12 text-center transition-colors',
              dragging ? 'border-accent bg-accent-soft' : 'border-line-strong bg-canvas',
            )}
          >
            <span className="flex size-12 items-center justify-center rounded-2xl bg-surface text-accent shadow-[var(--shadow-card)] ring-1 ring-line">
              <UploadCloud className="size-6" />
            </span>
            <p className="mt-4 text-[15px] font-medium">Drop files here</p>
            <p className="mt-1 text-[13px] text-ink-3">
              to send to {targetDevice?.name ?? 'the phone'}
              {targetDevice && !targetDevice.online && ' (it will get them next time Lele is open on it)'}
            </p>
            <Button className="mt-4" variant="primary" onClick={() => input.current?.click()} disabled={!target}>
              Choose files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                send(e.target.files);
                e.target.value = '';
              }}
            />
          </motion.div>
          {sent > 0 && <p className="mt-3 text-center text-[13px] text-ink-3">{sent} file(s) queued. Progress is below.</p>}
        </>
      )}
    </Card>
  );
}

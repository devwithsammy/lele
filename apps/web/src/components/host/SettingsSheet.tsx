'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Power } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import type { Settings } from '@lele/shared';
import { keys, useNetwork } from '@/hooks/queries';
import { api, ApiError } from '@/services/api';
import { Button, Field, Input, Notice, Sheet, Toggle } from '../ui';

const GB = 1024 ** 3;

const formSchema = z.object({
  deviceName: z.string().trim().min(1, 'Give this PC a name').max(64),
  downloadDir: z.string().trim().min(3, 'Choose a folder'),
  acceptIncoming: z.boolean(),
  requireApproval: z.boolean(),
  discoveryEnabled: z.boolean(),
  maxFileSizeGb: z.number({ error: 'Enter a number' }).min(0.01).max(1024),
  deviceSessionHours: z.number({ error: 'Enter a number' }).int().min(1).max(720),
  outboxRetentionHours: z.number({ error: 'Enter a number' }).int().min(1).max(720),
  preferredAddress: z.string(),
});
type FormValues = z.infer<typeof formSchema>;

function toForm(s: Settings): FormValues {
  return {
    deviceName: s.deviceName,
    downloadDir: s.downloadDir,
    acceptIncoming: s.acceptIncoming,
    requireApproval: s.requireApproval,
    discoveryEnabled: s.discoveryEnabled,
    maxFileSizeGb: Math.round((s.maxFileSizeBytes / GB) * 100) / 100,
    deviceSessionHours: s.deviceSessionHours,
    outboxRetentionHours: s.outboxRetentionHours,
    preferredAddress: s.preferredAddress ?? '',
  };
}

export function SettingsSheet({ open, onClose, settings }: { open: boolean; onClose: () => void; settings: Settings | undefined }) {
  const qc = useQueryClient();
  const { data: network } = useNetwork();
  const [stopping, setStopping] = useState(false);
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: settings ? toForm(settings) : undefined });

  useEffect(() => {
    if (open && settings) form.reset(toForm(settings));
  }, [open, settings, form]);

  const save = useMutation({
    mutationFn: (v: FormValues) =>
      api.updateSettings({
        deviceName: v.deviceName,
        downloadDir: v.downloadDir,
        acceptIncoming: v.acceptIncoming,
        requireApproval: v.requireApproval,
        discoveryEnabled: v.discoveryEnabled,
        maxFileSizeBytes: Math.round(v.maxFileSizeGb * GB),
        deviceSessionHours: v.deviceSessionHours,
        outboxRetentionHours: v.outboxRetentionHours,
        preferredAddress: v.preferredAddress || null,
      }),
    onSuccess: (s) => {
      qc.setQueryData(keys.settings, s);
      void qc.invalidateQueries({ queryKey: keys.network });
      onClose();
    },
  });

  const stop = async () => {
    setStopping(true);
    await api.shutdown().catch(() => {});
  };

  const err = form.formState.errors;
  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-5">
        <Field label="PC name" hint="Shown on the phone when it connects." error={err.deviceName?.message}>
          <Input {...form.register('deviceName')} />
        </Field>
        <Field
          label="Save received files to"
          hint="Full path, for example C:\Users\you\Downloads\Lele. Lele creates it if needed."
          error={err.downloadDir?.message}
        >
          <Input {...form.register('downloadDir')} spellCheck={false} className="font-mono text-[13px]" />
        </Field>

        <div className="divide-y divide-line rounded-2xl border border-line px-4">
          <Controller
            control={form.control}
            name="acceptIncoming"
            render={({ field }) => <Toggle label="Accept incoming files" description="Paired phones can send files to this PC." checked={field.value} onChange={field.onChange} />}
          />
          <Controller
            control={form.control}
            name="requireApproval"
            render={({ field }) => <Toggle label="Approve new phones" description="Ask here before a new phone can connect. Recommended." checked={field.value} onChange={field.onChange} />}
          />
          <Controller
            control={form.control}
            name="discoveryEnabled"
            render={({ field }) => (
              <Toggle label="Announce on the network (mDNS)" description="Lets name.local addresses resolve. Safari cannot browse for PCs, so the QR code stays the main way in." checked={field.value} onChange={field.onChange} />
            )}
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Max file (GB)" error={err.maxFileSizeGb?.message}>
            <Input type="number" step="0.5" {...form.register('maxFileSizeGb', { valueAsNumber: true })} />
          </Field>
          <Field label="Phone session (h)" error={err.deviceSessionHours?.message}>
            <Input type="number" {...form.register('deviceSessionHours', { valueAsNumber: true })} />
          </Field>
          <Field label="Keep sent files (h)" error={err.outboxRetentionHours?.message}>
            <Input type="number" {...form.register('outboxRetentionHours', { valueAsNumber: true })} />
          </Field>
        </div>

        {network && network.addresses.length > 0 && (
          <Field label="Network for QR codes" hint="Automatic picks Wi-Fi or Ethernet over virtual adapters.">
            <select {...form.register('preferredAddress')} className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm">
              <option value="">Automatic</option>
              {network.addresses.map((a) => (
                <option key={a.address} value={a.address}>
                  {a.interfaceName} · {a.address}
                </option>
              ))}
            </select>
          </Field>
        )}

        {save.error && <Notice tone="bad">{save.error instanceof ApiError ? save.error.message : 'Could not save settings.'}</Notice>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>

      <div className="mt-8 border-t border-line pt-5">
        <p className="text-sm font-medium">Stop Lele</p>
        <p className="mt-1 text-[13px] text-ink-3">Stops the server on this PC. Phones disconnect; unfinished uploads can resume after you start it again.</p>
        <Button className="mt-3" variant="danger" size="sm" onClick={stop} loading={stopping}>
          <Power className="size-3.5" /> Stop server
        </Button>
      </div>
    </Sheet>
  );
}

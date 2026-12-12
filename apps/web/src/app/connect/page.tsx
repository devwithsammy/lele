'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, Monitor, ShieldCheck, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { LeleMark } from '@/components/Brand';
import { Button, Card, Field, Input, Notice } from '@/components/ui';
import { useIdentity } from '@/hooks/queries';
import { guessDeviceName, guessPlatform } from '@/lib/device';
import { ApiError, api, configureApi } from '@/services/api';
import { loadDeviceCredentials, saveDeviceCredentials } from '@/stores/session';

type Phase = 'checking' | 'form' | 'waiting' | 'approved' | 'rejected';

const schema = z.object({
  deviceName: z.string().trim().min(1, 'Name this phone').max(64),
  code: z.string().optional(),
});
type Values = z.infer<typeof schema>;

export default function ConnectPage() {
  const { data: identity } = useIdentity();
  const [phase, setPhase] = useState<Phase>('checking');
  const [link, setLink] = useState<{ s: string; t: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { deviceName: '', code: '' } });

  useEffect(() => {
    stop.current = false;
    // Take the one-time token out of the URL fragment, then remove it from the address bar and history.
    const params = new URLSearchParams(window.location.hash.slice(1));
    const s = params.get('s');
    const t = params.get('t');
    if (s && t) {
      setLink({ s, t });
      history.replaceState(null, '', window.location.pathname);
    }
    form.setValue('deviceName', guessDeviceName());

    const saved = loadDeviceCredentials();
    if (!saved) {
      setPhase('form');
      return;
    }
    configureApi({ token: () => saved.token });
    api
      .me()
      // Already paired with this PC: scanning again just reopens the app (the unused code expires on its own).
      .then(() => window.location.replace('/phone/'))
      .catch(() => setPhase('form'));
    return () => {
      stop.current = true;
    };
  }, [form]);

  const poll = async (requestId: string, pollSecret: string, deviceName: string) => {
    while (!stop.current) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const st = await api.pairingStatus(requestId, pollSecret);
        if (st.status === 'approved' && st.deviceToken && st.deviceId) {
          saveDeviceCredentials({ token: st.deviceToken, deviceId: st.deviceId, deviceName, pcName: identity?.name ?? 'PC' });
          setPhase('approved');
          setTimeout(() => window.location.replace('/phone/'), 700);
          return;
        }
        if (st.status === 'rejected') {
          setPhase('rejected');
          return;
        }
        if (st.status === 'expired') {
          setError('The request timed out. Scan a new code on the PC.');
          setPhase('form');
          return;
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setError('The request expired. Scan a new code on the PC.');
          setPhase('form');
          return;
        }
        // Network blips while waiting are fine; keep polling.
      }
    }
  };

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    const platform = guessPlatform();
    try {
      let res;
      if (link) {
        res = await api.verifyPairing({ sessionId: link.s, token: link.t, deviceName: v.deviceName, platform });
      } else {
        const code = (v.code ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
        if (code.length !== 8) {
          form.setError('code', { message: 'The code has 8 characters, like K7QX-M2PD.' });
          return;
        }
        res = await api.verifyPairing({ code, deviceName: v.deviceName, platform });
      }
      setLink(null);
      if (res.status === 'approved' || res.status === 'pending') {
        setPhase('waiting');
        void poll(res.requestId, res.pollSecret, v.deviceName);
      }
    } catch (err) {
      setLink(null);
      setError(err instanceof ApiError ? err.message : 'Could not connect.');
    }
  });

  const pcName = identity?.name ?? 'your PC';

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-[max(env(safe-area-inset-top),2rem)] pb-[max(env(safe-area-inset-bottom),1.5rem)]">
      <div className="flex items-center gap-2.5">
        <LeleMark />
        <span className="text-[17px] font-semibold">Lele</span>
      </div>

      <div className="flex flex-1 flex-col justify-center py-8">
        <AnimatePresence mode="wait">
          {phase === 'checking' && (
            <motion.div key="checking" className="flex justify-center" exit={{ opacity: 0 }}>
              <Loader2 className="size-6 animate-spin text-ink-3" />
            </motion.div>
          )}

          {phase === 'form' && (
            <motion.div key="form" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div className="flex flex-col items-center text-center">
                <span className="flex size-16 items-center justify-center rounded-3xl bg-surface text-ink shadow-[var(--shadow-card)] ring-1 ring-line">
                  <Monitor className="size-7" strokeWidth={1.6} />
                </span>
                <h1 className="mt-5 text-2xl font-semibold tracking-tight">Connect to {pcName}</h1>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">
                  {link ? 'You will approve this phone on the PC. Files stay on your local network.' : 'Enter the code shown on the PC under the QR code.'}
                </p>
              </div>
              <Card className="mt-7 p-5">
                <form onSubmit={submit} className="space-y-4">
                  <Field label="This phone's name" error={form.formState.errors.deviceName?.message}>
                    <Input {...form.register('deviceName')} autoComplete="off" />
                  </Field>
                  {!link && (
                    <Field label="Pairing code" error={form.formState.errors.code?.message}>
                      <Input
                        {...form.register('code')}
                        placeholder="K7QX-M2PD"
                        autoCapitalize="characters"
                        autoComplete="one-time-code"
                        autoCorrect="off"
                        spellCheck={false}
                        className="font-mono text-lg tracking-[0.15em] uppercase"
                      />
                    </Field>
                  )}
                  {error && <Notice tone="bad">{error}</Notice>}
                  <Button type="submit" variant="primary" size="lg" className="w-full" loading={form.formState.isSubmitting}>
                    Connect
                  </Button>
                </form>
              </Card>
            </motion.div>
          )}

          {phase === 'waiting' && (
            <motion.div key="waiting" className="flex flex-col items-center text-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <motion.span
                className="flex size-20 items-center justify-center rounded-full bg-accent-soft text-accent"
                animate={{ scale: [1, 1.06, 1] }}
                transition={{ duration: 1.8, repeat: Infinity }}
              >
                <ShieldCheck className="size-9" strokeWidth={1.6} />
              </motion.span>
              <h1 className="mt-6 text-2xl font-semibold tracking-tight">Approve on the PC</h1>
              <p className="mt-2 max-w-xs text-[15px] text-ink-2">Click Allow on {pcName} to finish connecting.</p>
            </motion.div>
          )}

          {phase === 'approved' && (
            <motion.div key="ok" className="flex flex-col items-center text-center" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}>
              <span className="flex size-20 items-center justify-center rounded-full bg-ok text-white">
                <Check className="size-10" strokeWidth={2.5} />
              </span>
              <h1 className="mt-6 text-2xl font-semibold">Connected</h1>
            </motion.div>
          )}

          {phase === 'rejected' && (
            <motion.div key="no" className="flex flex-col items-center text-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <XCircle className="size-14 text-bad" strokeWidth={1.5} />
              <h1 className="mt-5 text-2xl font-semibold">Not allowed</h1>
              <p className="mt-2 text-[15px] text-ink-2">The PC declined this phone. Scan a new code to try again.</p>
              <Button className="mt-6" onClick={() => setPhase('form')}>
                Enter a code
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <p className="text-center text-[12px] text-ink-3">No cables. No cloud. No internet.</p>
    </main>
  );
}

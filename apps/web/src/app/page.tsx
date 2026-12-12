'use client';

import { Loader2, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { HostDashboard } from '@/components/host/HostDashboard';
import { Wordmark } from '@/components/Brand';
import { Button, Card } from '@/components/ui';
import { ApiError, api, configureApi } from '@/services/api';
import { loadDeviceCredentials, useSession } from '@/stores/session';

/**
 * The dashboard only works in a browser on the PC itself: the server hands the host token to loopback
 * requests only. Anyone else who lands here (a phone that typed the address) is sent to pairing.
 */
export default function HostPage() {
  const setHost = useSession((s) => s.setHost);
  const token = useSession((s) => (s.role === 'host' ? s.token : null));
  const [state, setState] = useState<'loading' | 'host' | 'remote' | 'down'>('loading');

  useEffect(() => {
    let cancelled = false;
    api
      .hostSession()
      .then(({ token: t }) => {
        if (cancelled) return;
        configureApi({ token: () => t, onUnauthorized: () => window.location.reload() });
        setHost(t);
        setState('host');
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403) {
          // Not the PC: a paired phone goes to its app, anyone else to pairing.
          window.location.replace(loadDeviceCredentials() ? '/phone/' : '/connect/');
          setState('remote');
        } else setState('down');
      });
    return () => {
      cancelled = true;
    };
  }, [setHost]);

  if (state === 'host' && token) return <HostDashboard />;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6">
      <Wordmark />
      {state === 'down' ? (
        <Card className="mt-6 max-w-sm p-6 text-center text-sm text-ink-2">
          <p className="font-medium text-ink">Cannot reach the Lele server.</p>
          <p className="mt-1">Start it on this PC (double-click “Start Lele” or run <code>npm start</code>), then reload.</p>
          <Button className="mt-4" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </Card>
      ) : state === 'remote' ? (
        <Link href="/connect/" className="mt-6 inline-flex items-center gap-2 text-sm text-accent">
          <Smartphone className="size-4" /> Connect this phone
        </Link>
      ) : (
        <Loader2 className="mt-6 size-5 animate-spin text-ink-3" />
      )}
    </main>
  );
}

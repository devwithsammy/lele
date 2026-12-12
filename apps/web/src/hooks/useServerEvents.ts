'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Device, PairingRequestView, ServerEvent, Transfer } from '@lele/shared';
import { LiveSocket } from '@/services/socket';
import { useSession } from '@/stores/session';
import { keys } from './queries';

function upsert<T extends { id: string }>(list: T[] | undefined, item: T, prepend = true): T[] {
  if (!list) return [item];
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return prepend ? [item, ...list] : [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

/** Applies server push events to the query cache. On every (re)connect it refetches, so missed events heal. */
export function useServerEvents(onEvent?: (e: ServerEvent) => void): void {
  const qc = useQueryClient();
  const token = useSession((s) => s.token);
  const setSocket = useSession((s) => s.setSocket);
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });

  useEffect(() => {
    if (!token) return;
    const socket = new LiveSocket(
      token,
      (e) => {
        switch (e.type) {
          case 'hello':
            void qc.invalidateQueries();
            break;
          case 'transfer.updated':
            qc.setQueryData<Transfer[]>(keys.transfers, (l) => upsert(l, e.transfer));
            break;
          case 'transfer.progress':
            qc.setQueryData<Transfer[]>(keys.transfers, (l) =>
              l?.map((t) =>
                t.id === e.id ? { ...t, bytesTransferred: e.bytesTransferred, receivedChunks: e.receivedChunks || t.receivedChunks, speedBps: e.speedBps, updatedAt: Date.now() } : t,
              ),
            );
            break;
          case 'transfer.removed':
            qc.setQueryData<Transfer[]>(keys.transfers, (l) => l?.filter((t) => t.id !== e.id));
            break;
          case 'device.updated':
            qc.setQueryData<Device[]>(keys.devices, (l) => upsert(l, e.device));
            break;
          case 'device.removed':
            qc.setQueryData<Device[]>(keys.devices, (l) => l?.filter((d) => d.id !== e.id));
            break;
          case 'pairing.request':
            qc.setQueryData<PairingRequestView[]>(keys.requests, (l) => upsert(l, e.request, false));
            break;
          case 'pairing.updated':
            qc.setQueryData<PairingRequestView[]>(keys.requests, (l) =>
              e.request.status === 'pending' ? upsert(l, e.request, false) : l?.filter((r) => r.id !== e.request.id),
            );
            break;
          case 'network.changed':
            qc.setQueryData(keys.network, e.network);
            break;
          case 'settings.updated':
            qc.setQueryData(keys.settings, e.settings);
            break;
          default:
            break;
        }
        handler.current?.(e);
      },
      setSocket,
    );
    socket.start();
    return () => socket.stop();
  }, [token, qc, setSocket]);
}

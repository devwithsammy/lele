'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { useSession } from '@/stores/session';

export const keys = {
  transfers: ['transfers'] as const,
  devices: ['devices'] as const,
  settings: ['settings'] as const,
  network: ['network'] as const,
  requests: ['pairing-requests'] as const,
  identity: ['identity'] as const,
};

export function useTransfers() {
  const ready = useSession((s) => !!s.token);
  return useQuery({ queryKey: keys.transfers, queryFn: api.transfers, enabled: ready, refetchInterval: 30_000 });
}

export function useDevices() {
  const host = useSession((s) => s.role === 'host');
  return useQuery({ queryKey: keys.devices, queryFn: api.devices, enabled: host, refetchInterval: 30_000 });
}

export function useSettings() {
  const host = useSession((s) => s.role === 'host');
  return useQuery({ queryKey: keys.settings, queryFn: api.settings, enabled: host });
}

export function useNetwork() {
  const host = useSession((s) => s.role === 'host');
  return useQuery({ queryKey: keys.network, queryFn: api.network, enabled: host, refetchInterval: 30_000 });
}

export function usePairingRequests() {
  const host = useSession((s) => s.role === 'host');
  return useQuery({ queryKey: keys.requests, queryFn: api.pairingRequests, enabled: host });
}

export function useIdentity() {
  return useQuery({ queryKey: keys.identity, queryFn: api.identity, staleTime: 60_000 });
}

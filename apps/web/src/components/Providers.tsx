'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // WebSocket events keep caches fresh; polling is only a slow safety net.
            staleTime: 10_000,
            refetchOnWindowFocus: true,
            retry: (count, err) => count < 2 && (err as { status?: number }).status !== 401,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

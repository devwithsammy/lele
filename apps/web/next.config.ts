import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

/**
 * Production: a static export (apps/web/out) that the Lele Windows server hosts itself, so the iPhone loads
 * the page, the API and the WebSocket from one LAN origin (no mixed content, no CORS, works offline).
 * Development: `next dev` proxies /api to the server on 127.0.0.1:8765.
 */
export default function config(phase: string): NextConfig {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    reactStrictMode: true,
    transpilePackages: ['@lele/shared'],
    trailingSlash: true,
    images: { unoptimized: true },
    poweredByHeader: false,
    ...(dev
      ? {
          async rewrites() {
            const target = process.env.LELE_SERVER ?? 'http://127.0.0.1:8765';
            return [{ source: '/api/:path*', destination: `${target}/api/:path*` }];
          },
        }
      : { output: 'export' as const }),
  };
}

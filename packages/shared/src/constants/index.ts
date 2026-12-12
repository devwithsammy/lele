export const PROTOCOL_VERSION = 1;

export const DEFAULT_PORT = 8765;

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** Size of every chunk except possibly the last. 8 MiB keeps a 2 GB video at 256 requests. */
export const CHUNK_SIZE = 8 * MiB;
/** Chunks in flight per file. Bounded so browser memory stays at roughly CHUNKS_IN_FLIGHT x CHUNK_SIZE. */
export const CHUNKS_IN_FLIGHT = 3;
/** Files uploaded at the same time from one browser. */
export const FILES_IN_FLIGHT = 2;

export const PAIRING_TTL_MS = 5 * 60 * 1000;
export const PAIRING_CODE_LENGTH = 8;
export const DOWNLOAD_TICKET_TTL_MS = 5 * 60 * 1000;
export const HOST_TOKEN_HEADER = 'authorization';

export const WS_PATH = '/ws';
export const WS_SUBPROTOCOL = 'lele.v1';
export const WS_AUTH_PREFIX = 'lele.auth.';

export const CHUNK_HASH_HEADER = 'x-chunk-sha256';
export const CONTENT_HASH_HEADER = 'x-content-sha256';
export const POLL_SECRET_HEADER = 'x-poll-secret';

export const DEFAULT_SETTINGS = {
  requireApproval: true,
  acceptIncoming: true,
  maxFileSizeBytes: 64 * GiB,
  deviceSessionHours: 12,
  outboxRetentionHours: 24,
  discoveryEnabled: true,
} as const;

export const LIMITS = {
  maxFileNameBytes: 180,
  maxDeviceNameLength: 64,
  minFreeSpaceMarginBytes: 512 * MiB,
  abandonedPartialHours: 24,
} as const;

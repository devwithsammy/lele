export type TransferDirection = 'phone_to_pc' | 'pc_to_phone';

export type TransferStatus =
  /** Declared, waiting for the first chunk. */
  | 'pending'
  /** Chunks arriving. */
  | 'uploading'
  /** All chunks in; server re-reading and hashing. */
  | 'verifying'
  /** phone_to_pc: saved in the download folder. pc_to_phone: fully downloaded by the phone at least once. */
  | 'completed'
  /** pc_to_phone: in the outbox, waiting for the phone to save it. */
  | 'ready'
  /** pc_to_phone: the phone's browser is downloading it. */
  | 'downloading'
  | 'failed'
  | 'cancelled'
  | 'expired';

export const ACTIVE_STATUSES: readonly TransferStatus[] = ['pending', 'uploading', 'verifying', 'downloading'];
export const FINISHED_STATUSES: readonly TransferStatus[] = ['completed', 'failed', 'cancelled', 'expired'];

export interface Transfer {
  id: string;
  direction: TransferDirection;
  /** Sanitised display name. For received files, the final name on disk. */
  name: string;
  mimeType: string;
  size: number;
  chunkSize: number;
  chunkCount: number;
  receivedChunks: number;
  bytesTransferred: number;
  status: TransferStatus;
  /** The paired phone: sender for phone_to_pc, recipient for pc_to_phone. */
  deviceId: string;
  deviceName: string;
  sha256: string | null;
  /** Absolute path on the PC, only included for the host. */
  savedPath?: string | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  updatedAt: number;
  /** Server-measured throughput in bytes/second over the last few seconds, null when idle. */
  speedBps: number | null;
}

export interface TransferWithChunks extends Transfer {
  /** Indices of chunks the server holds and has verified. */
  chunks: number[];
}

export interface Device {
  id: string;
  name: string;
  platform: string;
  ip: string;
  online: boolean;
  approvedAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export type InterfaceKind = 'wifi' | 'ethernet' | 'hotspot' | 'phone-hotspot' | 'virtual' | 'vpn' | 'link-local' | 'other';

export interface NetworkAddress {
  interfaceName: string;
  address: string;
  netmask: string;
  kind: InterfaceKind;
  score: number;
  url: string;
}

export interface NetworkInfo {
  hostname: string;
  port: number;
  protocol: 'http' | 'https';
  addresses: NetworkAddress[];
  /** The address used for QR codes. */
  primary: NetworkAddress | null;
  /** http://<hostname>.local:<port> when mDNS advertising is active. */
  mdnsUrl: string | null;
  /** Windows network profile per connection, when it could be read. */
  profiles: { name: string; category: 'Public' | 'Private' | 'DomainAuthenticated' | string }[];
  online: boolean;
}

export interface ServerIdentity {
  name: string;
  hostname: string;
  platform: string;
  version: string;
  protocolVersion: number;
  secure: boolean;
}

export interface Settings {
  downloadDir: string;
  deviceName: string;
  requireApproval: boolean;
  acceptIncoming: boolean;
  maxFileSizeBytes: number;
  deviceSessionHours: number;
  outboxRetentionHours: number;
  discoveryEnabled: boolean;
  preferredAddress: string | null;
}

export interface PairingSessionView {
  id: string;
  /** Only returned to the host when the session is created. */
  token?: string;
  code: string;
  address: string;
  connectUrl: string;
  manualUrl: string;
  qrSvg: string;
  expiresAt: number;
}

export type PairingRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface PairingRequestView {
  id: string;
  deviceName: string;
  platform: string;
  ip: string;
  status: PairingRequestStatus;
  createdAt: number;
  expiresAt: number;
}

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export type ApiErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'gone'
  | 'payload_too_large'
  | 'insufficient_storage'
  | 'hash_mismatch'
  | 'length_mismatch'
  | 'incomplete'
  | 'pairing_invalid'
  | 'pairing_expired'
  | 'not_accepting'
  | 'rate_limited'
  | 'internal';

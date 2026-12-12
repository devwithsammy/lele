import { z } from 'zod';
import { LIMITS } from '../constants/index';

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'expected a lowercase hex SHA-256');
const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

export const deviceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.maxDeviceNameLength);

export const createTransferSchema = z.object({
  name: z.string().min(1).max(1024),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  mimeType: z.string().max(255).default('application/octet-stream'),
  lastModified: z.number().int().nonnegative().optional(),
  /** Host only: the paired phone that should receive this file. */
  targetDeviceId: id.optional(),
});
export type CreateTransferInput = z.infer<typeof createTransferSchema>;

export const transferParamsSchema = z.object({ id });
export const chunkParamsSchema = z.object({
  id,
  index: z.coerce.number().int().nonnegative(),
});

export const listTransfersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  direction: z.enum(['phone_to_pc', 'pc_to_phone']).optional(),
});

export const createPairingSchema = z.object({
  address: z.string().max(64).optional(),
});

export const verifyPairingSchema = z.union([
  z.object({
    sessionId: id,
    token: z.string().min(16).max(128),
    deviceName: deviceNameSchema,
    platform: z.string().max(64).default('unknown'),
  }),
  z.object({
    code: z
      .string()
      .transform((v) => v.toUpperCase().replace(/[^0-9A-Z]/g, ''))
      .pipe(z.string().length(8)),
    deviceName: deviceNameSchema,
    platform: z.string().max(64).default('unknown'),
  }),
]);
export type VerifyPairingInput = z.infer<typeof verifyPairingSchema>;

export const pairingStatusQuerySchema = z.object({ requestId: id });

export const settingsPatchSchema = z
  .object({
    downloadDir: z.string().min(1).max(1024),
    deviceName: z.string().trim().min(1).max(LIMITS.maxDeviceNameLength),
    requireApproval: z.boolean(),
    acceptIncoming: z.boolean(),
    maxFileSizeBytes: z.number().int().min(1024 * 1024).max(Number.MAX_SAFE_INTEGER),
    deviceSessionHours: z.number().int().min(1).max(24 * 30),
    outboxRetentionHours: z.number().int().min(1).max(24 * 30),
    discoveryEnabled: z.boolean(),
    preferredAddress: z.string().max(64).nullable(),
  })
  .partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const chunkHashSchema = sha256Hex;
export const idSchema = id;

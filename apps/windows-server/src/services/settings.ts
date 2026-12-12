import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS, settingsPatchSchema, type Settings, type SettingsPatch } from '@lele/shared';
import type { SettingsRepository } from '../storage/repositories.js';
import { badRequest } from '../utils/errors.js';

/** Creates the directory if needed and proves we can write to it. */
export async function ensureWritableDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const probe = path.join(dir, `.lele-write-test-${process.pid}`);
  await fs.writeFile(probe, '');
  await fs.rm(probe, { force: true });
}

export class SettingsService {
  private cache: Settings;

  constructor(
    private readonly repo: SettingsRepository,
    defaultDownloadDir: string,
    private readonly onChange: (s: Settings) => void = () => {},
  ) {
    const defaults: Settings = {
      ...DEFAULT_SETTINGS,
      downloadDir: defaultDownloadDir,
      deviceName: os.hostname(),
      preferredAddress: null,
    };
    const stored = settingsPatchSchema.safeParse(repo.all());
    this.cache = { ...defaults, ...(stored.success ? stored.data : {}) };
  }

  get(): Settings {
    return this.cache;
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    const next = { ...this.cache };
    if (patch.downloadDir !== undefined) {
      const dir = patch.downloadDir.trim();
      if (!path.isAbsolute(dir)) throw badRequest('The download folder must be an absolute path, like C:\\Users\\you\\Downloads\\Lele.');
      try {
        await ensureWritableDir(path.resolve(dir));
      } catch (err) {
        throw badRequest(`Lele cannot write to that folder: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`);
      }
      next.downloadDir = path.resolve(dir);
    }
    for (const key of Object.keys(patch) as (keyof SettingsPatch)[]) {
      if (key === 'downloadDir') continue;
      const value = patch[key];
      if (value !== undefined) (next as Record<string, unknown>)[key] = value;
    }
    for (const key of Object.keys(patch) as (keyof Settings)[]) this.repo.set(key, next[key]);
    this.cache = next;
    this.onChange(next);
    return next;
  }
}

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { MarketKeyProvider } from '@family-finance/shared';

// A database backup by itself must not disclose provider keys. Create the
// sidecar only when the administrator first saves a credential.
export class MarketCredentials {
  private key?: Buffer;
  constructor(private readonly databasePath: string, private readonly customUrl?: string) {}

  private getKey(create: boolean) {
    if (this.key) return this.key;
    if (this.databasePath === ':memory:' || this.databasePath.startsWith('file::memory:')) {
      return this.key = randomBytes(32);
    }
    const path = this.databasePath + '.market.key';
    if (create) {
      try {
        writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error('Invalid market key file');
    return this.key = key;
  }

  private context(provider: MarketKeyProvider) {
    return Buffer.from(provider === 'custom' ? 'custom:' + this.customUrl : provider);
  }

  seal(provider: MarketKeyProvider, value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.getKey(true), iv);
    cipher.setAAD(this.context(provider));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  read(provider: MarketKeyProvider, sealed?: string) {
    if (!sealed) return undefined;
    try {
      const data = Buffer.from(sealed, 'base64');
      const cipher = createDecipheriv('aes-256-gcm', this.getKey(false), data.subarray(0, 12));
      cipher.setAAD(this.context(provider));
      cipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
    } catch {
      // A restored ledger without its key remains usable. Have the admin re-enter the key.
      return undefined;
    }
  }
}

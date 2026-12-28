import { describe, expect, it } from 'vitest';
import type { MarketSettings } from '@family-finance/shared';
import { globalChange, removeKey, settingsChange, testInput } from '../src/views/settings/marketSettings';

const quota = { used: 1, limit: 20, perMinute: 5 };
const saved: MarketSettings = {
  version: 4, chinaEnabled: false, globalProvider: 'twelve', autoSync: true,
  customAvailable: true, lastSyncAt: null,
  keys: { twelve: true, alpha: true, custom: true },
  quotas: { twelve: quota, alpha: quota, eastmoney: quota, custom: quota, yahoo: quota },
};

describe('administrator market settings', () => {
  it('persists one-click toggles independently of unsaved provider edits and public metadata', () => {
    expect(settingsChange(saved, { chinaEnabled: true })).toEqual({
      version: 4, globalProvider: 'twelve', autoSync: true, chinaEnabled: true,
    });
    expect(settingsChange(saved, { autoSync: false })).not.toHaveProperty('keys');
  });

  it('sends an entered key only to the intended provider and reuses saved credentials implicitly', () => {
    expect(globalChange(saved, 'alpha', ' new-key ', false).keys).toEqual({ alpha: 'new-key' });
    expect(globalChange(saved, 'twelve', '', false)).not.toHaveProperty('keys');
    expect(globalChange(saved, 'off', 'unsaved', false)).not.toHaveProperty('keys');
    expect(testInput('eastmoney', 'unsaved', false)).toEqual({ provider: 'eastmoney' });
    expect(testInput('alpha', '', false)).toEqual({ provider: 'alpha' });
    expect(testInput('custom', ' separate ', false)).toEqual({ provider: 'custom', apiKey: 'separate' });
  });

  it('sends acknowledgment only for authorized Yahoo tests and changes', () => {
    expect(testInput('yahoo', 'unsaved', true)).toEqual({ provider: 'yahoo', yahooAuthorized: true });
    expect(globalChange(saved, 'yahoo', '', false)).not.toHaveProperty('yahooAuthorized');
    expect(globalChange(saved, 'yahoo', '', true)).toHaveProperty('yahooAuthorized', true);
    expect(globalChange(saved, 'custom', 'key', true)).not.toHaveProperty('yahooAuthorized');
  });

  it('clears only the selected credential and pauses the provider if active', () => {
    expect(removeKey(saved, 'twelve')).toMatchObject({ globalProvider: 'off', keys: { twelve: null } });
    expect(removeKey(saved, 'alpha')).toMatchObject({ globalProvider: 'twelve', keys: { alpha: null } });
    expect(removeKey({ ...saved, globalProvider: 'custom' }, 'custom'))
      .toMatchObject({ globalProvider: 'off', keys: { custom: null } });
    expect(saved.keys.twelve).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { createSSRApp } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { ElButton, ElSwitch, ElTag } from 'element-plus';
import { renderToString } from 'vue/server-renderer';
import type { MarketSettings } from '@family-finance/shared';
import { setLocale, t } from '../src/i18n';
import MarketConnection from '../src/views/settings/MarketConnection.vue';
import ChinaMarketSettings from '../src/views/settings/ChinaMarketSettings.vue';
import GoldMarketSettings from '../src/views/settings/GoldMarketSettings.vue';
import MarketSyncSettings from '../src/views/settings/MarketSyncSettings.vue';
import { globalChange, removeKey, settingsChange, testInput } from '../src/views/settings/marketSettings';

const quota = { used: 1, limit: 20, perMinute: 5 };
const saved: MarketSettings = {
  version: 4, chinaEnabled: false, globalProvider: 'twelve', autoSync: true,
  customAvailable: true, lastSyncAt: null,
  keys: { twelve: true, alpha: true, custom: true },
  quotas: {
    twelve: quota, alpha: quota, custom: quota, yahoo: quota,
    eastmoney: { used: 1, perMinute: 10, limit: 500 },
    chinawealth: { used: 3, perMinute: 4, limit: 500 },
    banks: { used: 4, perMinute: 8, limit: 500 },
    xaus: { used: 2, perMinute: 4, limit: 500 },
  },
};

async function renderChina(state: Partial<MarketSettings>, supported = true) {
  const app = createSSRApp(ChinaMarketSettings, {
    saved: { ...saved, ...state }, supported, busy: false,
    results: {
      eastmoney: { ok: true, symbol: '000001', unitPrice: '1.0234', currency: 'CNY' },
      chinawealth: { ok: true, symbol: 'Z7001626000529', subShareCode: '133064A', unitPrice: '1.0123', currency: 'CNY' },
      banks: { ok: true, symbol: '23GS8689', unitPrice: '1.1348', currency: 'USD' },
    },
  });
  app.use(createRouter({
    history: createMemoryHistory(), routes: [{ path: '/holdings/bank-mappings', component: {} }],
  }));
  app.component('el-switch', ElSwitch);
  app.component('el-button', ElButton);
  app.component('el-tag', ElTag);
  const html = await renderToString(app);
  return { html, switches: html.match(/<input [^>]*role="switch"[^>]*>/g) ?? [] };
}

function renderGold(enabled?: boolean) {
  const app = createSSRApp(GoldMarketSettings, {
    enabled, quota: saved.quotas.xaus, busy: false, saving: false, testing: false,
    result: { ok: true, symbol: 'XAU', unitPrice: '765.0424', currency: 'CNY', date: '2026-05-08' },
  });
  app.component('el-switch', ElSwitch);
  app.component('el-button', ElButton);
  app.component('el-tag', ElTag);
  return renderToString(app);
}

function renderSync(state: Partial<MarketSettings>, changed = false, busy = false) {
  const app = createSSRApp(MarketSyncSettings, {
    saved: { ...saved, ...state }, timezone: 'Asia/Shanghai', busy, changed, saving: false, syncing: busy,
  });
  app.component('el-switch', ElSwitch);
  app.component('el-button', ElButton);
  return renderToString(app);
}

describe('administrator market settings', () => {
  it.each(['en', 'zh-CN'] as const)('shows the opt-in gold source and only offers a per-gram test when enabled in %s', async (language) => {
    setLocale(language);
    const off = await renderGold();
    expect(off).toContain(t('market.gold'));
    expect(off).toContain('https://xaus.com/api/');
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain('aria-disabled="false"');
    expect(off).not.toContain('<button ');
    expect(off).not.toContain('765.0424');
    const on = await renderGold(true);
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain(t('market.test'));
    expect(on).toContain('2/500');
    expect(on).toContain(language === 'en' ? '765.0424 CNY/g' : '765.0424 CNY/克');
    expect(on).toContain('datetime="2026-05-08"');
  });

  it('allows gold to enable sync independently and keeps manual refresh available without a schedule', async () => {
    const state = { globalProvider: 'off', goldEnabled: true } as const;
    const daily = await renderSync(state);
    expect(daily).toContain('aria-checked="true"');
    expect(daily).not.toMatch(/<button\b[^>]*\sdisabled\b/);
    const manual = await renderSync({ ...state, autoSync: false });
    expect(manual).toContain('aria-checked="false"');
    expect(manual).not.toMatch(/<button\b[^>]*\sdisabled\b/);
  });

  it.each(['en', 'zh-CN'] as const)('explains server setup and keeps unconfigured ChinaWealth off in %s', async (language) => {
    setLocale(language);
    const { html, switches } = await renderChina({ chinaEnabled: true });
    expect(switches).toHaveLength(3);
    expect(switches[0]).toContain('aria-checked="true"');
    expect(switches[1]).toContain('aria-checked="false"');
    expect(switches[1]).toContain('aria-disabled="true"');
    expect(html).toContain(t('market.provider.chinawealth'));
    expect(html).toContain(t('market.needsSetup'));
    expect(html).toContain('href="/holdings/bank-mappings"');
    expect(html).toContain('MARKET_CHINAWEALTH_SIGN_KEY');
    expect(html).not.toContain('Z7001626000529');
    expect(html.match(/<button /g)).toHaveLength(1);
  });

  it.each(['en', 'zh-CN'] as const)('allows ICBC independently of ChinaWealth and CMB setup in %s', async (language) => {
    setLocale(language);
    const off = await renderChina({});
    expect(off.switches[2]).toContain('aria-disabled="false"');
    expect(off.switches[2]).toContain('aria-checked="false"');
    expect(off.html).toContain(t('market.provider.banks'));
    expect(off.html).toContain(t('market.banksHint'));
    expect(off.html).toContain('MARKET_CMB_AUTH_SN');
    expect(off.html).not.toContain(t('market.testIcbc'));

    const on = await renderChina({ bankEnabled: true });
    expect(on.switches[2]).toContain('aria-checked="true"');
    expect(on.switches[1]).toContain('aria-checked="false"');
    expect(on.html).toContain(t('market.testIcbc'));
    expect(on.html).toContain('4/500');
    expect(on.html).toContain('23GS8689');
    expect(on.html).toContain('1.1348 USD');
    expect(on.html).not.toContain('Z7001626000529');
    expect(on.html.match(/<button /g)).toHaveLength(1);
    const both = await renderChina({
      bankEnabled: true, cmbAvailable: true, chinaWealthEnabled: true, chinaWealthAvailable: true,
    });
    expect(both.html).not.toContain('MARKET_CMB_AUTH_SN');
    expect(both.html.match(/<button /g)).toHaveLength(2);
    const sync = await renderSync({ globalProvider: 'off', bankEnabled: true });
    expect(sync).toContain('aria-checked="true"');
    expect(sync).not.toMatch(/<button\b[^>]*\sdisabled\b/);
  });

  it.each(['en', 'zh-CN'] as const)('keeps ChinaWealth opt-in, quotas and test results independent in %s', async (language) => {
    setLocale(language);
    const off = await renderChina({ chinaWealthAvailable: true });
    expect(off.switches[1]).toContain('aria-checked="false"');
    expect(off.switches[1]).toContain('aria-disabled="false"');
    expect(off.html).not.toContain('<button ');
    expect(off.html).not.toContain(t('market.needsSetup'));

    const enabled = { chinaWealthAvailable: true, chinaWealthEnabled: true };
    const { html, switches } = await renderChina(enabled);
    expect(switches[0]).toContain('aria-checked="false"');
    expect(switches[1]).toContain('aria-checked="true"');
    expect(html).toContain(t('market.chinaUsage'));
    expect(html).toContain(t('market.chinaWealthHint'));
    expect(html).toContain('3/500');
    expect(html).toContain('Z7001626000529');
    expect(html).toContain('133064A');
    expect(html).toContain('1.0123 CNY');
    expect(html).not.toContain('000001');
    expect(html.match(/<button /g)).toHaveLength(1);
    const both = await renderChina({ ...enabled, chinaEnabled: true });
    expect(both.html.match(/<button /g)).toHaveLength(2);
    expect(both.html).toContain('1/500');
    expect(both.html).toContain('3/500');
    expect(both.html).toContain('000001');
    expect(both.html).toContain('Z7001626000529');
  });

  it('disables mainland sources for a foreign currency and allows turning off an unconfigured saved source', async () => {
    const foreign = await renderChina({ chinaWealthAvailable: true }, false);
    expect(foreign.html).toContain(t('market.cnyOnly'));
    expect(foreign.html).not.toContain('<button ');
    for (const item of foreign.switches) expect(item).toContain('aria-disabled="true"');
    const unavailable = await renderChina({ chinaWealthEnabled: true, chinaWealthAvailable: false });
    expect(unavailable.switches[1]).toContain('aria-disabled="false"');
    expect(unavailable.html).not.toContain('<button ');
  });

  it('enables daily and manual sync when ChinaWealth is the only available source', async () => {
    const state = { globalProvider: 'off', chinaWealthEnabled: true } as const;
    const on = await renderSync({ ...state, chinaWealthAvailable: true });
    expect(on).toContain('aria-checked="true"');
    expect(on).not.toMatch(/<button\b[^>]*\sdisabled\b/);
    const unavailable = await renderSync({ ...state, chinaWealthAvailable: false });
    expect(unavailable).toContain('aria-disabled="true"');
    expect(unavailable).toMatch(/<button\b[^>]*\sdisabled\b/);
  });

  it('keeps manual sync available when the schedule is paused and renders the household time', async () => {
    setLocale('zh-CN');
    const html = await renderSync({ autoSync: false, lastSyncAt: '2026-05-08T13:30:00.000Z' });
    expect(html).toContain('立即同步');
    expect(html).toContain('21:00');
    expect(html).toContain('Asia/Shanghai');
    expect(html).toContain('21:30');
    expect(html).not.toMatch(/<button\b[^>]*\sdisabled\b/);
  });

  it('disables sync without a saved source, during a sync or with unsaved provider changes', async () => {
    setLocale('en');
    const off = await renderSync({ globalProvider: 'off' });
    expect(off).toContain('Never synced');
    expect(off).toContain(t('market.enableSource'));
    expect(off).toContain('aria-disabled="true"');
    const draft = await renderSync({}, true);
    expect(draft).toContain(t('market.saveBeforeSync'));
    for (const html of [off, draft, await renderSync({}, false, true)]) {
      expect(html).toMatch(/<button\b[^>]*\sdisabled\b/);
    }
  });

  it.each(['en', 'zh-CN'] as const)('keeps the sample quote, date and quota readable in %s', async (locale) => {
    setLocale(locale);
    const app = createSSRApp(MarketConnection, {
      quota, testing: false, disabled: false,
      result: { ok: true, symbol: '000001', unitPrice: '1.01230001', currency: 'CNY', date: '2026-05-08' },
    });
    app.component('el-button', { render: () => null });
    const html = await renderToString(app);
    expect(html).toContain(locale === 'en' ? 'Connection verified' : '连接成功');
    expect(html).toContain('1/20');
    expect(html).toContain('000001');
    expect(html).toContain('1.01230001 CNY');
    expect(html).toContain('datetime="2026-05-08"');
  });

  it('persists one-click toggles independently of unsaved provider edits and public metadata', () => {
    expect(settingsChange(saved, { chinaEnabled: true })).toEqual({
      version: 4, globalProvider: 'twelve', autoSync: true, chinaEnabled: true,
    });
    expect(settingsChange(saved, { autoSync: false })).not.toHaveProperty('keys');
    expect(settingsChange({ ...saved, chinaWealthAvailable: true }, { chinaWealthEnabled: true })).toEqual({
      version: 4, globalProvider: 'twelve', autoSync: true, chinaEnabled: false, chinaWealthEnabled: true,
    });
    expect(settingsChange({ ...saved, chinaWealthEnabled: true }, { autoSync: false }))
      .not.toHaveProperty('chinaWealthEnabled');
    expect(settingsChange({ ...saved, cmbAvailable: true }, { bankEnabled: true })).toEqual({
      version: 4, globalProvider: 'twelve', autoSync: true, chinaEnabled: false, bankEnabled: true,
    });
    expect(settingsChange({ ...saved, bankEnabled: true }, { autoSync: false })).not.toHaveProperty('bankEnabled');
    expect(settingsChange(saved, { goldEnabled: true })).toEqual({
      version: 4, globalProvider: 'twelve', autoSync: true, chinaEnabled: false, goldEnabled: true,
    });
    expect(settingsChange({ ...saved, goldEnabled: true }, { autoSync: false })).not.toHaveProperty('goldEnabled');
  });

  it('sends an entered key only to the intended provider and reuses saved credentials implicitly', () => {
    expect(globalChange(saved, 'alpha', ' new-key ', false).keys).toEqual({ alpha: 'new-key' });
    expect(globalChange(saved, 'twelve', '', false)).not.toHaveProperty('keys');
    expect(globalChange(saved, 'off', 'unsaved', false)).not.toHaveProperty('keys');
    expect(testInput('eastmoney', 'unsaved', false)).toEqual({ provider: 'eastmoney' });
    expect(testInput('chinawealth', 'unsaved', true)).toEqual({ provider: 'chinawealth' });
    expect(testInput('banks', 'unsaved', true)).toEqual({ provider: 'banks' });
    expect(testInput('xaus', 'unsaved', true)).toEqual({ provider: 'xaus' });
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

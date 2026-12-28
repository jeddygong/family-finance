import type { CurrencyCode } from '@family-finance/shared';

export const preferencesEn = {
  'preferences.currency': 'Household Currency',
  'preferences.chooseCurrency': 'Choose a currency',
  'preferences.fixedCurrency': 'One currency for all entries and holdings. Fixed after setup, with no conversion.',
  'preferences.preset': 'Institution Preset',
  'preferences.noPreset': 'None',
  'preferences.noPresetHint': 'Add your banks and brokers later in Settings.',
  'preferences.display': 'Display Preferences',
  'preferences.gainColor': 'Investment Colors',
  'preferences.gainHint': 'Only affects your view of investment gains and losses.',
  'preferences.redUp': 'Red up / Green down',
  'preferences.greenUp': 'Green up / Red down',
  'preferences.gainSaved': 'Investment colors saved',
  'preferences.invalidName': 'Enter a household name (1–20 characters)',
  'preferences.invalidNickname': 'Enter a nickname (1–12 characters)',
  'preferences.invalidEmail': 'Enter a valid email address',
  'preferences.invalidTimezone': 'Choose a valid time zone',
} as const;

export const preferencesZh: Record<keyof typeof preferencesEn, string> = {
  'preferences.currency': '家庭记账币种',
  'preferences.chooseCurrency': '请选择币种',
  'preferences.fixedCurrency': '收支和持仓共用一个币种，创建后无法修改，不自动换汇。',
  'preferences.preset': '理财机构预设',
  'preferences.noPreset': '不预设',
  'preferences.noPresetHint': '可稍后在设置中添加银行或券商。',
  'preferences.display': '显示偏好',
  'preferences.gainColor': '理财涨跌配色',
  'preferences.gainHint': '仅影响你看到的理财盈亏颜色。',
  'preferences.redUp': '红涨绿跌',
  'preferences.greenUp': '绿涨红跌',
  'preferences.gainSaved': '理财涨跌配色已保存',
  'preferences.invalidName': '家庭名称需为 1–20 个字',
  'preferences.invalidNickname': '昵称需为 1–12 个字',
  'preferences.invalidEmail': '请输入有效的邮箱地址',
  'preferences.invalidTimezone': '请选择有效时区',
};

export function currencyLabel(code: CurrencyCode, locale: string): string {
  if (!Intl.DisplayNames) return code;
  const name = new Intl.DisplayNames(locale, { type: 'currency', fallback: 'none' }).of(code);
  return name ? `${code} · ${name}` : code;
}

const commonZones: Record<string, string> = {
  'Asia/Shanghai': '中国标准时间',
  'Asia/Hong_Kong': '香港时间',
  'Asia/Taipei': '台北时间',
  'Asia/Tokyo': '东京时间',
  'Asia/Singapore': '新加坡时间',
  'America/Los_Angeles': '太平洋时间',
  'America/New_York': '美东时间',
  'Europe/London': '伦敦时间',
};

// Keep saved IANA aliases selectable even if a browser uses a different canonical name.
export function timeZoneOptions(currentZone: string, locale: string) {
  const zones = new Set([
    currentZone,
    'UTC',
    ...Object.keys(commonZones),
    ...(Intl.supportedValuesOf?.('timeZone') ?? []),
  ]);
  return Array.from(zones, (value) => ({
    label: locale === 'zh-CN' && commonZones[value] ? `${commonZones[value]} (${value})` : value,
    value,
  }));
}

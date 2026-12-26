function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

function formatGroupedYuanAndFraction(absCents: number): string {
  const yuan = String(Math.floor(absCents / 100));
  const fraction = padTwoDigits(absCents % 100);
  const grouped = yuan.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${grouped}.${fraction}`;
}

export function formatMoney(cents: number): string {
  const negative = cents < 0;
  const absCents = Math.abs(Math.trunc(cents));
  const formatted = formatGroupedYuanAndFraction(absCents);
  return negative ? `¥-${formatted}` : `¥${formatted}`;
}

export function formatSignedProfit(cents: number): string {
  const truncated = Math.trunc(cents);
  const formatted = formatGroupedYuanAndFraction(Math.abs(truncated));
  if (truncated > 0) return `+¥${formatted}`;
  if (truncated < 0) return `-¥${formatted}`;
  return `¥${formatted}`;
}

export function normalizeAmountText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/,/g, '')
    .replace(/，/g, '');
}

export function toCents(normalizedText: string): number {
  const [wholePart = '0', fractionPart = ''] = normalizedText.split('.');
  const fractionFixed = `${fractionPart}00`.slice(0, 2);
  return Number(wholePart) * 100 + Number(fractionFixed);
}

export function centsToDecimalString(cents: number): string {
  const truncated = Math.trunc(cents);
  const negative = truncated < 0;
  const absCents = Math.abs(truncated);
  const yuan = Math.floor(absCents / 100);
  const fraction = padTwoDigits(absCents % 100);
  return `${negative ? '-' : ''}${yuan}.${fraction}`;
}

import type { HoldingReturnPoint } from '@family-finance/shared';
import { t } from '../../i18n';

export function gainBasisLabel(point?: HoldingReturnPoint | null) {
  if (!point?.basis || point.kind !== 'daily' || !point.fromDate) return '';
  return t(point.basis === 'trading' ? 'performance.trading' : 'performance.disclosure', { date: point.fromDate });
}

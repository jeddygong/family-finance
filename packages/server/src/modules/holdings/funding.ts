import {
  MESSAGES, isInvestmentAccount, normalizeAmountText, toCents,
  type HoldingEventDraft, type HoldingEventType,
} from '@family-finance/shared';
import type { DbExecutor } from '../../db/client';
import type { AccountRow, HoldingEventRow } from '../../db/schema';
import { ForbiddenError, NotFoundError, ValidationError } from '../../http/errors';
import type { AuthenticatedUser } from '../../security/auth-hook';
import { canManageAccount, touchLinkedAccount } from '../accounts/service';

type FundingFields = Pick<HoldingEventRow, 'accountId' | 'feeCents' | 'reinvest'>;
type FundingInput = Pick<HoldingEventDraft, 'accountId' | 'funding' | 'fee' | 'reinvest'>;

function invalidAccount(message: string, field = 'accountId'): never {
  throw new ValidationError(message, [{ field, message }]);
}

function checkInvestmentAccount(account: AccountRow, ownerId: string, field: string) {
  if (account.ownerUserId !== ownerId) invalidAccount('资金账户与持仓必须属于同一成员', field);
  if (!isInvestmentAccount(account.type)) invalidAccount('请选择银行账户、现金或电子钱包', field);
}

// A settlement preference has no posting date and must not touch the account version.
export function checkDefaultAccount(
  actor: AuthenticatedUser,
  ownerId: string,
  account: AccountRow | undefined,
) {
  if (!account || account.familyId !== actor.familyId) throw new NotFoundError('账户不存在');
  if (!canManageAccount(actor, account)) throw new ForbiddenError('无权操作此账户');
  if (account.archivedAt) invalidAccount('账户已归档，请先取消归档', 'defaultAccountId');
  checkInvestmentAccount(account, ownerId, 'defaultAccountId');
}

// Fee precision and the gross amount have already passed the shared draft validator.
// An omitted PATCH field preserves the existing link, including pre-v1.5 history.
export function resolveFunding(
  type: HoldingEventType,
  input: FundingInput,
  previous?: FundingFields,
): FundingFields {
  const feeCents = input.fee === undefined
    ? previous?.feeCents ?? 0
    : toCents(normalizeAmountText(input.fee));
  const reinvest = input.reinvest ?? previous?.reinvest ?? false;
  if (type === 'valuation' || reinvest) {
    if (input.accountId || input.funding) invalidAccount('估值和红利再投资不能关联资金账户');
    return { feeCents, reinvest, accountId: null };
  }
  if (input.funding === 'historical') {
    if (input.accountId) invalidAccount('补录不能产生实际收付款，请清空本次收付款账户');
    return { feeCents, reinvest, accountId: null };
  }
  const accountId = input.accountId === undefined ? previous?.accountId : input.accountId;
  const keepHistory = previous && !previous.reinvest && !previous.accountId && !input.funding;
  if (!accountId && !keepHistory) invalidAccount(MESSAGES.accountRequired);
  return { accountId: accountId ?? null, feeCents, reinvest };
}

// Validate both the old and new side of a reassignment. Each affected account's
// optimistic version advances once in the same transaction as the holding mutation.
export function touchInvestmentAccounts(
  db: DbExecutor,
  actor: Pick<AuthenticatedUser, 'id' | 'familyId' | 'role'>,
  ownerId: string,
  events: readonly Pick<HoldingEventRow, 'accountId' | 'occurredOn'>[],
) {
  const dates = new Map<string, string>();
  for (const { accountId, occurredOn } of events) {
    if (!accountId) continue;
    const previous = dates.get(accountId);
    if (!previous || occurredOn < previous) dates.set(accountId, occurredOn);
  }
  for (const [id, date] of dates) {
    const account = touchLinkedAccount(db, actor, id, date);
    checkInvestmentAccount(account, ownerId, 'accountId');
  }
}

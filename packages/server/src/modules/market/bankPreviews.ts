import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  mergeBankProduct, MESSAGES, type BankPreview, type BankProductSnapshot, type MarketQuote,
} from '@family-finance/shared';
import type { HoldingRow } from '../../db/schema';
import { ValidationError } from '../../http/errors';

type VerifiedProduct = Extract<BankPreview, { ok: true }>;
type Identity = Pick<HoldingRow, 'familyId' | 'institutionId' | 'bankProvider' | 'salesCode' | 'currency'>;
interface Entry {
  key: string;
  seenAt: number;
  revision: number;
  product: VerifiedProduct;
}

const MAX_PREVIEWS = 1024;
const FORM_TTL = 24 * 60 * 60_000;
const LEGACY_LOOKUP_TTL = 15 * 60_000;

function identity({ familyId, institutionId, bankProvider, salesCode, currency }: Identity) {
  return JSON.stringify([familyId, institutionId, bankProvider, salesCode, currency]);
}

// A form can stay open longer than the 15-minute market cache. Keep verified
// data until save without writing cancelled previews to the ledger.
// API clients only return a reference, never authoritative prices or labels.
export class BankPreviews {
  private readonly entries = new Map<string, Entry>();
  private revision = 0;

  // A cached lookup keeps the original order even on retries and cache hits.
  nextRevision() {
    return ++this.revision;
  }

  clear() {
    this.entries.clear();
  }

  // A sync can correct a price while a form (or a cached preview) is still
  // open. Only advance verified NAVs, keeping each form's own product labels.
  synced(holding: HoldingRow, quote: MarketQuote) {
    const key = identity(holding);
    const revision = this.nextRevision();
    for (const entry of this.entries.values()) {
      if (entry.key !== key || (entry.product.date && quote.date < entry.product.date)) continue;
      const registration = holding.bankProduct?.prodRegCode;
      if (registration && entry.product.prodRegCode && registration !== entry.product.prodRegCode) continue;
      entry.product.date = quote.date;
      entry.product.unitPrice = quote.unitPrice;
      entry.revision = revision;
    }
  }

  remember(familyId: string, institutionId: string, preview: VerifiedProduct, now: Date, revision = this.nextRevision()) {
    const key = identity({ familyId, institutionId, bankProvider: preview.bank,
      salesCode: preview.salesCode, currency: preview.currency });
    const product = { ...mergeBankProduct(null, preview), shareLookupFailed: preview.shareLookupFailed };
    const seenAt = now.getTime();
    let id: string | undefined;
    // Refresh the lifetime and insertion order for an identical lookup, while
    // keeping other open forms' distinct verified responses intact.
    for (const [ref, entry] of this.entries) {
      if (seenAt - entry.seenAt >= FORM_TTL) {
        this.entries.delete(ref);
        continue;
      }
      if (entry.key !== key) continue;
      const prior = entry.product;
      if (product.prodRegCode && prior.prodRegCode && prior.prodRegCode !== product.prodRegCode) continue;
      if (prior.date && prior.unitPrice && entry.revision > revision && (!product.date || prior.date >= product.date)) {
        product.date = prior.date;
        product.unitPrice = prior.unitPrice;
        revision = entry.revision;
      } else if (product.date && product.date === prior.date && product.unitPrice && revision > entry.revision) {
        prior.unitPrice = product.unitPrice;
        entry.revision = revision;
      }
      // Two different previews can converge on the same price after a sync.
      // Reuse at most one ID so that neither open editor loses its reference.
      if (!id && isDeepStrictEqual(prior, product)) {
        id = ref;
        this.entries.delete(ref);
      }
    }
    id ??= randomUUID();
    if (this.entries.size >= MAX_PREVIEWS) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(id, { key, product, seenAt, revision });
    return { ...product, previewId: id };
  }

  forSave(next: Identity, previewId: string | undefined, now: Date, existing?: HoldingRow): BankProductSnapshot | null {
    const key = identity(next);
    const previous = existing && identity(existing) === key ? existing.bankProduct : null;
    if (previewId) {
      const entry = this.entries.get(previewId);
      if (!next.bankProvider || !entry || entry.key !== key || now.getTime() - entry.seenAt >= FORM_TTL) {
        throw new ValidationError(MESSAGES.bankPreviewExpired);
      }
      return mergeBankProduct(previous, entry.product);
    }
    // Existing clients do not send an ID. Allow a recent lookup to populate a
    // new link, but never replace a saved snapshot on an unrelated edit.
    if (!next.bankProvider || previous) return previous;
    let recent: VerifiedProduct | undefined;
    for (const entry of this.entries.values()) {
      if (entry.key === key && now.getTime() - entry.seenAt < LEGACY_LOOKUP_TTL) recent = entry.product;
    }
    return recent ? mergeBankProduct(null, recent) : null;
  }
}

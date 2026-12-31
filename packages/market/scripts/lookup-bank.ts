import { bankForInstitution, isBankSalesCode, todayInTimeZone } from '@family-finance/shared';
import { ProviderError } from '../src/provider';
import { bankDetails } from '../src/providers/banks';

const usage = 'lookup-bank <icbc|cmb> <sales-code> [--json] [--history (ICBC)]';

async function main(args: string[]) {
  const [institution, rawCode, ...flags] = args;
  const bank = bankForInstitution(institution ?? '');
  const symbol = rawCode?.trim().toUpperCase();
  const history = flags.includes('--history');
  if (!bank || !symbol || !isBankSalesCode(symbol) ||
      flags.some(flag => flag !== '--history' && flag !== '--json') || (history && bank !== 'icbc')) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  const now = new Date();
  const result = await bankDetails({
    provider: 'banks', now,
    request: { exchange: bank, symbol, date: todayInTimeZone('Asia/Shanghai', now), currency: 'CNY' },
    cmbAuthSn: bank === 'cmb' ? process.env.MARKET_CMB_AUTH_SN : undefined,
  }, history);

  if (flags.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const p = result.preview;
  console.log([
    [p.bank.toUpperCase(), p.salesCode, p.name].join(' · '),
    ['Registration', p.prodRegCode ?? '—'].join('  '),
    ['Issuer', p.issuer ?? '—'].join('  '),
    ['Risk / style', p.risk ?? '—', p.style ?? '—'].join('  '),
    ['Shares', p.subShareCodes.join(', ') || '—'].join('  '),
    ['NAV', p.date ?? '—', p.unitPrice ?? '—', p.currency].join('  '),
  ].join('\n'));
  if (result.history?.length) {
    const rows = result.history;
    console.log('History', rows.length, rows.at(-1)?.date, '→', rows[0]?.date);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error('Bank lookup failed', error instanceof ProviderError ? error.code : 'unavailable');
  process.exitCode = 1;
});

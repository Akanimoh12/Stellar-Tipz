/** CSV helpers for the creator payout export (issue #1901). */

export const PAYOUT_CSV_HEADER = [
  'id',
  'requested_at',
  'confirmed_at',
  'status',
  'gross_xlm',
  'fee_xlm',
  'net_xlm',
  'tx_hash',
];

/** Stroops → XLM string with exactly 7 decimals, using BigInt (no float rounding). */
export function stroopsToXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const fraction = (abs % 10_000_000n).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** RFC 4180 quoting, plus a leading quote on values a spreadsheet would run as a formula. */
export function csvCell(value: string | null | undefined): string {
  let v = value ?? '';
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function csvLine(cells: string[]): string {
  return `${cells.join(',')}\r\n`;
}

export interface PayoutCsvRow {
  id: string;
  requestedAt: Date;
  confirmedAt: Date | null;
  status: string;
  amount: bigint;
  fee: bigint;
  txHash: string | null;
}

export function payoutCsvLine(row: PayoutCsvRow): string {
  return csvLine([
    csvCell(row.id),
    row.requestedAt.toISOString(),
    row.confirmedAt?.toISOString() ?? '',
    csvCell(row.status),
    stroopsToXlm(row.amount),
    stroopsToXlm(row.fee),
    stroopsToXlm(row.amount - row.fee),
    csvCell(row.txHash),
  ]);
}

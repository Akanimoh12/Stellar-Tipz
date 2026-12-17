/** CSV helpers for the payout export (issue #1901). */

export const CSV_HEADER = ['id', 'created_at', 'updated_at', 'status', 'amount_xlm', 'destination', 'tx_hash'];

/** Stroops → XLM with exactly 7 decimals, no float rounding. */
export function stroopsToXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/** RFC 4180 quoting; also neutralises spreadsheet formula injection. */
export function csvCell(value: string | null | undefined): string {
  let v = value ?? '';
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export interface PayoutRow {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  status: string;
  amountStroops: bigint;
  destination: string;
  txHash: string | null;
}

export function toCsvLine(cells: string[]): string {
  return cells.join(',') + '\r\n';
}

export function payoutToCsvLine(p: PayoutRow): string {
  return toCsvLine([
    csvCell(p.id),
    p.createdAt.toISOString(),
    p.updatedAt.toISOString(),
    csvCell(p.status),
    stroopsToXlm(p.amountStroops),
    csvCell(p.destination),
    csvCell(p.txHash),
  ]);
}

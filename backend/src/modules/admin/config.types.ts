/**
 * Types for admin contract-config mutation endpoints.
 */

/** Returned by every prepare endpoint. */
export interface PreparedConfigTx {
  /** Base64-encoded unsigned Soroban transaction XDR for the admin to sign. */
  unsignedTxXdr: string;
  /** Human-readable description of what this transaction will do. */
  description: string;
  contractId: string;
  networkPassphrase: string;
}

/** Returned by every submit endpoint on success. */
export interface SubmittedConfigTx {
  txHash: string;
  status: 'PENDING' | 'SUCCESS' | 'ERROR';
}

/** Pending fee change as surfaced to callers (coordinates with #016). */
export interface PendingFeeChange {
  /** Proposed fee in basis points. */
  newFeeBps: number;
  /** Current fee in basis points (before change is applied). */
  currentFeeBps: number;
  /** Ledger sequence at which the change becomes effective. */
  effectiveLedger: number;
  /** Ledger sequence at which the change was proposed. */
  proposedLedger: number;
  /** True when this is a fee decrease (no timelock). */
  isDecrease: boolean;
}

/** Who made a config change, from where, and why (issue #1923). */
export interface ConfigChangeContext {
  /** Operator-supplied justification; required on every mutation. */
  reason: string;
  /** Client IP of the request. */
  ipAddress?: string | null;
}

/** A persisted config audit entry as returned by the query endpoint. */
export interface ConfigAuditEntry {
  id: string;
  actorId: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
  ipAddress: string | null;
  reason: string;
  result: string;
  txHash: string | null;
  createdAt: Date;
}

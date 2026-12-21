import { Contract, TransactionBuilder, SorobanRpc, nativeToScVal, Networks } from '@stellar/stellar-sdk';
import { Prisma } from '@prisma/client';
import { config } from '../../config/index.js';
import { prisma } from '../../db/prisma.js';
import { BadRequestError } from '../../common/errors/AppError.js';
import { logger } from '../../common/utils/logger.js';
import { rpcCall } from '../../common/stellar/rpcClient.js';
import {
  classifyFailure,
  markFailureClass,
  observeWithdrawal,
} from '../../common/observability/businessMetrics.js';
import type {
  WithdrawalResponse,
  WithdrawableBalanceResponse,
  SubmitWithdrawalResult,
} from './withdrawals.types.js';
import { recordWithdrawalStep } from './withdrawals.timeline.js';
import {
  createCursorScope,
  descendingCursorCondition,
  toCursorPage,
} from '../../common/pagination/cursor.js';

export async function getWithdrawalHistory(
  userId: string,
  limit: number,
  cursor?: string,
  offset?: number,
): Promise<{ data: WithdrawalResponse[]; nextCursor: string | null }> {
  const scope = createCursorScope('withdrawals', { userId });
  const cursorCondition = descendingCursorCondition('requestedAt', cursor, scope);
  const baseWhere: Prisma.WithdrawalWhereInput = { userId };
  const where: Prisma.WithdrawalWhereInput = cursorCondition
    ? { AND: [baseWhere, cursorCondition as Prisma.WithdrawalWhereInput] }
    : baseWhere;
  const withdrawals = await prisma.withdrawal.findMany({
    where,
    orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    ...(offset !== undefined ? { skip: offset } : {}),
    take: limit + 1,
  });
  const page = toCursorPage(withdrawals, limit, scope, (withdrawal) => withdrawal.requestedAt);

  return {
    data: page.data.map((withdrawal) => ({
      id: withdrawal.id,
      amount: withdrawal.amount.toString(),
      fee: withdrawal.fee.toString(),
      txHash: withdrawal.txHash,
      status: withdrawal.status,
      requestedAt: withdrawal.requestedAt.toISOString(),
      confirmedAt: withdrawal.confirmedAt ? withdrawal.confirmedAt.toISOString() : null,
    })),
    nextCursor: page.nextCursor,
  };
}

export async function getWithdrawableBalance(userId: string): Promise<WithdrawableBalanceResponse> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new BadRequestError('User not found');

  const [tipsResult, withdrawalsResult] = await Promise.all([
    prisma.tip.aggregate({
      where: { toAddress: user.stellarAddress, status: 'CONFIRMED' },
      _sum: { amountStroops: true },
    }),
    prisma.withdrawal.aggregate({
      where: { userId, status: { in: ['PENDING', 'CONFIRMED'] } },
      _sum: { amount: true },
    }),
  ]);

  const totalReceived = tipsResult._sum.amountStroops ?? BigInt(0);
  const totalWithdrawn = withdrawalsResult._sum.amount ?? BigInt(0);
  const withdrawableBalance =
    totalReceived > totalWithdrawn ? totalReceived - totalWithdrawn : BigInt(0);

  return {
    stellarAddress: user.stellarAddress,
    totalReceived: totalReceived.toString(),
    totalWithdrawn: totalWithdrawn.toString(),
    withdrawableBalance: withdrawableBalance.toString(),
  };
}

const BPS_DIVISOR = BigInt(10_000);

export interface WithdrawalFee {
  fee: bigint;
  netAmount: bigint;
}

/**
 * Pure function: split a gross withdrawal amount into the platform fee and
 * the net amount the user receives. Fee is floored so the platform never
 * rounds in its own favour beyond the configured rate.
 */
export function calculateWithdrawalFee(
  amount: bigint,
  feeBps: number = config.withdrawals.feeBps,
): WithdrawalFee {
  if (amount <= BigInt(0)) {
    throw new BadRequestError('Withdrawal amount must be positive');
  }
  const fee = (amount * BigInt(feeBps)) / BPS_DIVISOR;
  return { fee, netAmount: amount - fee };
}

export interface PreparedWithdrawal {
  unsignedTxXdr: string;
  destination: string;
  amount: string;
  fee: string;
  netAmount: string;
  contractId: string;
  networkPassphrase: string;
}

export async function prepareWithdrawal(
  userId: string,
  amount: string,
  opts: { signal?: AbortSignal } = {},
): Promise<PreparedWithdrawal> {
  const contractId = config.stellar.contractId;
  if (!contractId) {
    throw new BadRequestError('Contract ID is not configured');
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new BadRequestError('User not found');

  const balance = await getWithdrawableBalance(userId);
  const parsedAmount = BigInt(amount);
  if (parsedAmount <= 0) {
    throw new BadRequestError('Withdrawal amount must be positive');
  }
  if (parsedAmount > BigInt(balance.withdrawableBalance)) {
    throw new BadRequestError('Insufficient balance');
  }

  const { fee, netAmount } = calculateWithdrawalFee(parsedAmount);

  const sourceAccount = await rpcCall((server) => server.getAccount(user.stellarAddress), {
    signal: opts.signal,
    operationName: 'getAccount',
  }).catch(() => {
    throw new BadRequestError('Source account not found on network');
  });
  const networkPassphrase =
    Networks[config.stellar.network as keyof typeof Networks] ?? config.stellar.networkPassphrase;

  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(sourceAccount, {
    fee: '100',
    networkPassphrase,
  })
    .addOperation(
      contract.call(
        'withdraw',
        nativeToScVal(user.stellarAddress, { type: 'address' }),
        nativeToScVal(netAmount.toString(), { type: 'i128' }),
      ),
    )
    .setTimeout(30)
    .build();

  const simulateResponse = await rpcCall((server) => server.simulateTransaction(tx), {
    signal: opts.signal,
    operationName: 'simulateTransaction',
  }).catch((err: Error) => {
    logger.error({ err }, 'Transaction simulation failed');
    throw new BadRequestError('Transaction simulation failed');
  });

  if (SorobanRpc.Api.isSimulationError(simulateResponse)) {
    throw new BadRequestError(`Simulation error: ${simulateResponse.error}`);
  }

  const prepared = SorobanRpc.assembleTransaction(tx, simulateResponse);

  return {
    unsignedTxXdr: prepared.build().toEnvelope().toXDR('base64'),
    destination: user.stellarAddress,
    amount,
    fee: fee.toString(),
    netAmount: netAmount.toString(),
    contractId,
    networkPassphrase,
  };
}

function serializeSubmittedWithdrawal(
  withdrawal: { id: string; txHash: string | null; status: string; amount: bigint; fee: bigint },
  netAmount: bigint,
): SubmitWithdrawalResult {
  return {
    id: withdrawal.id,
    txHash: withdrawal.txHash ?? '',
    status: withdrawal.status as SubmitWithdrawalResult['status'],
    amount: withdrawal.amount.toString(),
    fee: withdrawal.fee.toString(),
    netAmount: netAmount.toString(),
  };
}

/**
 * POST /withdrawals/submit — broadcast a wallet-signed withdrawal transaction and
 * record it as a PENDING withdrawal, idempotent by the resulting txHash.
 */
export async function submitWithdrawal(
  userId: string,
  amount: string,
  signedTxXdr: string,
  opts: { signal?: AbortSignal } = {},
): Promise<SubmitWithdrawalResult> {
  try {
    const outcome = await performWithdrawalSubmission(userId, amount, signedTxXdr, opts);
    observeWithdrawal('submit', outcome.created ? 'success' : 'duplicate', outcome.created ? BigInt(amount) : undefined);
    return outcome.result;
  } catch (err) {
    observeWithdrawal('submit', classifyFailure(err));
    throw err;
  }
}

async function performWithdrawalSubmission(
  userId: string,
  amount: string,
  signedTxXdr: string,
  opts: { signal?: AbortSignal },
): Promise<{ result: SubmitWithdrawalResult; created: boolean }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new BadRequestError('User not found');

  const balance = await getWithdrawableBalance(userId);
  const parsedAmount = BigInt(amount);
  if (parsedAmount <= 0) {
    throw new BadRequestError('Withdrawal amount must be positive');
  }
  if (parsedAmount > BigInt(balance.withdrawableBalance)) {
    throw new BadRequestError('Insufficient balance');
  }

  const { fee, netAmount } = calculateWithdrawalFee(parsedAmount);

  const networkPassphrase =
    Networks[config.stellar.network as keyof typeof Networks] ?? config.stellar.networkPassphrase;
  const tx = TransactionBuilder.fromXDR(signedTxXdr, networkPassphrase);

  const sendResponse = await rpcCall((server) => server.sendTransaction(tx), {
    signal: opts.signal,
    operationName: 'sendTransaction',
  }).catch((err: Error) => {
    logger.error({ err }, 'Withdrawal transaction submission failed');
    // The RPC is the platform's dependency, not the user's mistake.
    throw markFailureClass(new BadRequestError('Failed to submit withdrawal transaction'), 'system_error');
  });

  if (sendResponse.status === 'ERROR') {
    logger.error({ hash: sendResponse.hash }, 'Withdrawal transaction rejected by the network');
    throw new BadRequestError('Withdrawal transaction rejected by the network');
  }

  const txHash = sendResponse.hash;

  const existing = await prisma.withdrawal.findUnique({ where: { txHash } });
  if (existing) {
    return { result: serializeSubmittedWithdrawal(existing, netAmount), created: false };
  }

  try {
    const withdrawal = await prisma.withdrawal.create({
      data: {
        userId,
        amount: parsedAmount,
        fee,
        txHash,
        status: 'PENDING',
      },
    });
    await recordWithdrawalStep(withdrawal.id, 'REQUESTED', { at: withdrawal.requestedAt });
    await recordWithdrawalStep(withdrawal.id, 'SUBMITTED', { txHash });
    return { result: serializeSubmittedWithdrawal(withdrawal, netAmount), created: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const withdrawal = await prisma.withdrawal.findUnique({ where: { txHash } });
      if (withdrawal) return { result: serializeSubmittedWithdrawal(withdrawal, netAmount), created: false };
    }
    throw err;
  }
}

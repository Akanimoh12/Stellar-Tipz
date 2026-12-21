export interface TipResponseDto {
  id: string;
  txHash: string;
  ledger: number;
  fromAddress: string;
  toAddress: string;
  amountStroops: string;
  status: string;
  message: string | null;
  createdAt: string;
}

export interface TipAggregateByCreatorDto {
  toAddress: string;
  totalAmountStroops: string;
  tipCount: number;
}

export interface TipReceiptDto {
  txHash: string;
  ledger: number;
  fromAddress: string;
  toAddress: string;
  amountStroops: string;
  feeStroops: string;
  tokenCode: string;
  status: string;
  message: string | null;
  createdAt: string;
  explorerUrl: string;
}

export interface TipByTxDto {
  indexed: true;
  status: string;
  tip: TipResponseDto & { isAnonymous: boolean; tokenCode: string };
}

export interface TopSupporterDto {
  rank: number;
  anonymous: boolean;
  stellarAddress: string | null;
  username: string | null;
  displayName: string | null;
  totalStroops: string;
  tipCount: number;
}

export interface TopSupportersDto {
  creatorId: string;
  period: string;
  supporters: TopSupporterDto[];
}

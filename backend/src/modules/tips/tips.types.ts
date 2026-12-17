export interface SerializedTip {
  id: string;
  txHash: string;
  ledger: number;
  fromAddress: string | null;
  toAddress: string;
  amountStroops: string;
  networkFee: string;
  tokenCode: string;
  isAnonymous: boolean;
  status: "PENDING" | "CONFIRMED" | "FAILED";
  message: string | null;
  createdAt: string;
}

export interface TipByTxResponse {
  indexed: true;
  status: SerializedTip["status"];
  tip: SerializedTip;
}

export interface TopSupporter {
  rank: number;
  anonymous: boolean;
  stellarAddress: string | null;
  username: string | null;
  displayName: string | null;
  totalStroops: string;
  tipCount: number;
}

export interface TopSupportersResponse {
  creatorId: string;
  period: string;
  supporters: TopSupporter[];
}

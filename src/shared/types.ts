export const SUPPORTED_ASSETS = ['BTC', 'ETH', 'XAUT'] as const;
export type SupportedAsset = (typeof SUPPORTED_ASSETS)[number];

export type OptionType = 'Call' | 'Put';
export type ConnectionState = 'connected' | 'connecting' | 'disconnected';
export type ArbitrageDirection = 'delta_to_bybit' | 'bybit_to_delta';
export type DirectionFilter = 'delta_to_bybit' | 'bybit_to_delta' | 'both';

export interface FeeConfig {
  deltaFeeRatePct: number; // % of underlying spot price (e.g. 0.03)
  deltaFeeCapPct: number; // % cap of option premium (e.g. 10)
  deltaGstPct: number; // optional GST on Delta fee (e.g. 0 or 18)
  bybitFeeRatePct: number; // % of underlying spot price (e.g. 0.03)
  bybitFeeCapPct: number; // % cap of option premium (e.g. 7)
  extraCostUsd: number; // additional per-unit cost/slippage buffer
  orderQtyUnderlying: number; // order size in underlying units (e.g. 1 BTC/ETH/XAUT)
  requireLiquidity: boolean; // hide/flag opportunities with insufficient top-of-book qty
  minExecutableQty: number; // minimum executable underlying qty when liquidity validation is on
  staleThresholdSec: number; // seconds before an exchange quote is considered stale
}

export const DEFAULT_FEE_CONFIG: FeeConfig = {
  deltaFeeRatePct: 0.03,
  deltaFeeCapPct: 10,
  deltaGstPct: 0,
  bybitFeeRatePct: 0.03,
  bybitFeeCapPct: 7,
  extraCostUsd: 0,
  orderQtyUnderlying: 1,
  requireLiquidity: false,
  minExecutableQty: 0.01,
  staleThresholdSec: 25,
};

export interface ExchangeAssetStatus {
  exchange: 'Delta' | 'Bybit';
  asset: SupportedAsset;
  contractCount: number;
  matchedCount: number;
  status: ConnectionState;
  wsConnected: boolean;
  lastUpdateTs: number | null;
  lastError: string | null;
}

export interface SpreadPoint {
  ts: number;
  diffUsd: number;
  revDiffUsd: number;
}

export interface NormalizedContract {
  id: string; // `${asset}|${expiryDate}|${strike}|${optionType}`
  asset: SupportedAsset;
  expiryDate: string; // YYYY-MM-DD
  strike: number;
  optionType: OptionType;

  // Exchange specs
  deltaSymbol: string;
  bybitSymbol: string;
  deltaSettlementTime: string; // ISO UTC
  bybitDeliveryTime: string; // ISO UTC
  settlementGapHours: number; // deltaSettlement - bybitDelivery in hours
  deltaContractValue: number; // underlying units per 1 Delta contract
  deltaQuoteCurrency: string;
  bybitQuoteCurrency: string;
  bybitSettleCurrency: string;
  deltaTakerCommissionRate: number;

  // Live reference & pricing (all option prices normalized per 1 unit of underlying)
  spotPrice: number;
  deltaBid: number | null;
  deltaAsk: number | null;
  deltaBidSize: number; // underlying units
  deltaAskSize: number; // underlying units
  deltaBidContracts: number;
  deltaAskContracts: number;
  deltaVolume: number;
  deltaOi: number;
  deltaIv: number | null;
  deltaUpdatedAt: number;
  deltaTradingStatus: string;

  bybitBid: number | null;
  bybitAsk: number | null;
  bybitBidSize: number; // underlying units
  bybitAskSize: number; // underlying units
  bybitVolume: number;
  bybitOi: number;
  bybitIv: number | null;
  bybitUpdatedAt: number;
  bybitStatus: string;

  // Spread history ring buffer
  spreadHistory: SpreadPoint[];
}

export interface EvaluatedOpportunity {
  rowKey: string; // `${contract.id}|${direction}`
  contract: NormalizedContract;
  direction: ArbitrageDirection;
  buyOn: 'Delta' | 'Bybit';
  sellOn: 'Bybit' | 'Delta';
  buyPrice: number | null;
  sellPrice: number | null;
  buyAvailableQty: number;
  sellAvailableQty: number;
  maxExecutableQty: number;

  grossDiffUsd: number | null;
  diffPct: number | null;
  deltaFeeUsd: number;
  bybitFeeUsd: number;
  totalFeesUsd: number;
  netEdgeUsd: number | null; // per 1 underlying unit
  totalNetProfitUsd: number | null; // scaled by executable or target qty

  deltaStale: boolean;
  bybitStale: boolean;
  isStale: boolean;
  hasQuotes: boolean;
  hasSufficientLiquidity: boolean;
  isExecutable: boolean;
  deltaAgeSec: number;
  bybitAgeSec: number;
}

export interface OpportunityHistoryEntry {
  id: string;
  contractId: string;
  asset: SupportedAsset;
  expiryDate: string;
  strike: number;
  optionType: OptionType;
  direction: ArbitrageDirection;
  buyOn: 'Delta' | 'Bybit';
  firstSeenTs: number;
  lastSeenTs: number;
  durationSec: number;
  peakDiffUsd: number;
  peakDiffPct: number;
  peakNetEdgeUsd: number;
  entryBuyPrice: number;
  entrySellPrice: number;
  latestBuyPrice: number;
  latestSellPrice: number;
  maxExecutableQty: number;
  active: boolean;
}

export interface ScannerSnapshot {
  serverTime: number;
  exchangeStatuses: ExchangeAssetStatus[];
  deltaWsStatus: ConnectionState;
  bybitWsStatus: ConnectionState;
  deltaLastTickTs: number | null;
  bybitLastTickTs: number | null;
  totalDeltaMessages: number;
  totalBybitMessages: number;
  contracts: NormalizedContract[];
  history: OpportunityHistoryEntry[];
  limitations: string[];
}

export interface OrderBookLevel {
  price: number;
  size: number; // underlying units
  rawContracts?: number;
}

export interface ContractOrderBookResponse {
  deltaSymbol: string;
  bybitSymbol: string;
  fetchedAt: number;
  deltaContractValue: number;
  delta: {
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    error?: string;
  };
  bybit: {
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    error?: string;
  };
}

import {
  ArbitrageDirection,
  EvaluatedOpportunity,
  FeeConfig,
  NormalizedContract,
} from './types';

/**
 * Calculate Delta Exchange India options fee per 1 unit of underlying.
 * Official fee structure: min(feeRate * underlyingSpot, feeCap * optionPremium), plus optional GST.
 */
export function calculateDeltaFeeUsd(
  optionPrice: number,
  spotPrice: number,
  feeConfig: FeeConfig,
): number {
  if (!Number.isFinite(optionPrice) || optionPrice <= 0) return 0;
  const spotComponent =
    spotPrice > 0 ? spotPrice * (feeConfig.deltaFeeRatePct / 100) : Number.POSITIVE_INFINITY;
  const capComponent = optionPrice * (feeConfig.deltaFeeCapPct / 100);
  const baseFee = Math.min(spotComponent, capComponent);
  const withGst = baseFee * (1 + Math.max(0, feeConfig.deltaGstPct) / 100);
  return Number.isFinite(withGst) ? withGst : 0;
}

/**
 * Calculate Bybit options fee per 1 unit of underlying.
 * Official fee structure: min(feeRate * underlyingIndex, feeCap * optionPremium).
 */
export function calculateBybitFeeUsd(
  optionPrice: number,
  spotPrice: number,
  feeConfig: FeeConfig,
): number {
  if (!Number.isFinite(optionPrice) || optionPrice <= 0) return 0;
  const spotComponent =
    spotPrice > 0 ? spotPrice * (feeConfig.bybitFeeRatePct / 100) : Number.POSITIVE_INFINITY;
  const capComponent = optionPrice * (feeConfig.bybitFeeCapPct / 100);
  const baseFee = Math.min(spotComponent, capComponent);
  return Number.isFinite(baseFee) ? baseFee : 0;
}

/**
 * Evaluate executable arbitrage metrics for a matched contract in a given direction.
 *
 * Primary ('delta_to_bybit'): BUY on Delta (Delta Ask), SELL on Bybit (Bybit Bid)
 * Reverse ('bybit_to_delta'): BUY on Bybit (Bybit Ask), SELL on Delta (Delta Bid)
 */
export function evaluateOpportunity(
  contract: NormalizedContract,
  direction: ArbitrageDirection,
  feeConfig: FeeConfig,
  nowMs: number,
): EvaluatedOpportunity {
  const isPrimary = direction === 'delta_to_bybit';
  const buyOn: 'Delta' | 'Bybit' = isPrimary ? 'Delta' : 'Bybit';
  const sellOn: 'Bybit' | 'Delta' = isPrimary ? 'Bybit' : 'Delta';

  const buyPrice = isPrimary ? contract.deltaAsk : contract.bybitAsk;
  const sellPrice = isPrimary ? contract.bybitBid : contract.deltaBid;
  const buyAvailableQty = isPrimary ? contract.deltaAskSize : contract.bybitAskSize;
  const sellAvailableQty = isPrimary ? contract.bybitBidSize : contract.deltaBidSize;

  const maxExecutableQty =
    buyAvailableQty > 0 && sellAvailableQty > 0
      ? Math.min(buyAvailableQty, sellAvailableQty)
      : 0;

  const deltaAgeSec =
    contract.deltaUpdatedAt > 0 ? Math.max(0, (nowMs - contract.deltaUpdatedAt) / 1000) : 9999;
  const bybitAgeSec =
    contract.bybitUpdatedAt > 0 ? Math.max(0, (nowMs - contract.bybitUpdatedAt) / 1000) : 9999;

  const staleLimitSec = Math.max(5, feeConfig.staleThresholdSec);
  const deltaStale = deltaAgeSec > staleLimitSec;
  const bybitStale = bybitAgeSec > staleLimitSec;
  const isStale = deltaStale || bybitStale;

  const hasQuotes =
    buyPrice !== null &&
    sellPrice !== null &&
    Number.isFinite(buyPrice) &&
    Number.isFinite(sellPrice) &&
    buyPrice > 0 &&
    sellPrice > 0;

  const requiredQty = feeConfig.requireLiquidity ? Math.max(0, feeConfig.minExecutableQty) : 0;
  const hasSufficientLiquidity = maxExecutableQty > 0 && maxExecutableQty >= requiredQty;

  const deltaOperational = contract.deltaTradingStatus === 'operational';
  const bybitOperational = contract.bybitStatus === 'Trading';

  let grossDiffUsd: number | null = null;
  let diffPct: number | null = null;
  let deltaFeeUsd = 0;
  let bybitFeeUsd = 0;
  let totalFeesUsd = 0;
  let netEdgeUsd: number | null = null;
  let totalNetProfitUsd: number | null = null;

  if (hasQuotes) {
    grossDiffUsd = sellPrice - buyPrice;
    diffPct = (grossDiffUsd / buyPrice) * 100;

    const deltaLegPrice = isPrimary ? buyPrice : sellPrice;
    const bybitLegPrice = isPrimary ? sellPrice : buyPrice;

    deltaFeeUsd = calculateDeltaFeeUsd(deltaLegPrice, contract.spotPrice, feeConfig);
    bybitFeeUsd = calculateBybitFeeUsd(bybitLegPrice, contract.spotPrice, feeConfig);
    totalFeesUsd = deltaFeeUsd + bybitFeeUsd + Math.max(0, feeConfig.extraCostUsd);
    netEdgeUsd = grossDiffUsd - totalFeesUsd;

    const qty = Math.max(0, feeConfig.orderQtyUnderlying);
    totalNetProfitUsd = netEdgeUsd * qty;
  }

  const isExecutable =
    hasQuotes &&
    !isStale &&
    hasSufficientLiquidity &&
    deltaOperational &&
    bybitOperational;

  return {
    rowKey: `${contract.id}|${direction}`,
    contract,
    direction,
    buyOn,
    sellOn,
    buyPrice,
    sellPrice,
    buyAvailableQty,
    sellAvailableQty,
    maxExecutableQty,
    grossDiffUsd,
    diffPct,
    deltaFeeUsd,
    bybitFeeUsd,
    totalFeesUsd,
    netEdgeUsd,
    totalNetProfitUsd,
    deltaStale,
    bybitStale,
    isStale,
    hasQuotes,
    hasSufficientLiquidity,
    isExecutable,
    deltaAgeSec,
    bybitAgeSec,
  };
}

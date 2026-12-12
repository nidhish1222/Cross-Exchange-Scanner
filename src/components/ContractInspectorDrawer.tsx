import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import {
  ContractOrderBookResponse,
  EvaluatedOpportunity,
  FeeConfig,
  OrderBookLevel,
} from '../shared/types';
import {
  formatAge,
  formatNet,
  formatPct,
  formatPrice,
  formatQty,
  formatStrike,
  formatTimeClock,
} from '../utils/format';

interface ContractInspectorDrawerProps {
  opportunity: EvaluatedOpportunity | null;
  feeConfig: FeeConfig;
  onClose: () => void;
}

function simulateVwap(levels: OrderBookLevel[], targetQty: number): {
  filledQty: number;
  avgPrice: number | null;
  fullFill: boolean;
} {
  if (!levels.length || targetQty <= 0) {
    return { filledQty: 0, avgPrice: null, fullFill: false };
  }
  let remaining = targetQty;
  let notional = 0;
  let filled = 0;
  for (const lvl of levels) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, lvl.size);
    if (take <= 0) continue;
    notional += take * lvl.price;
    filled += take;
    remaining -= take;
  }
  return {
    filledQty: filled,
    avgPrice: filled > 0 ? notional / filled : null,
    fullFill: remaining <= 1e-9,
  };
}

export function ContractInspectorDrawer({
  opportunity,
  feeConfig,
  onClose,
}: ContractInspectorDrawerProps) {
  const [orderBook, setOrderBook] = useState<ContractOrderBookResponse | null>(null);
  const [loadingBook, setLoadingBook] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const deltaSymbol = opportunity?.contract.deltaSymbol ?? '';
  const bybitSymbol = opportunity?.contract.bybitSymbol ?? '';

  useEffect(() => {
    if (!deltaSymbol || !bybitSymbol) {
      setOrderBook(null);
      return;
    }
    let active = true;
    setLoadingBook(true);
    setBookError(null);

    fetch(
      `/api/orderbook?deltaSymbol=${encodeURIComponent(deltaSymbol)}&bybitSymbol=${encodeURIComponent(bybitSymbol)}`,
    )
      .then((res) => {
        if (!res.ok) throw new Error(`Order book HTTP ${res.status}`);
        return res.json() as Promise<ContractOrderBookResponse>;
      })
      .then((data) => {
        if (active) setOrderBook(data);
      })
      .catch((err) => {
        if (active) setBookError(err instanceof Error ? err.message : 'Failed to load order book');
      })
      .finally(() => {
        if (active) setLoadingBook(false);
      });

    return () => {
      active = false;
    };
  }, [deltaSymbol, bybitSymbol, reloadTick]);

  const vwapAnalysis = useMemo(() => {
    if (!opportunity || !orderBook) return null;
    const targetQty = Math.max(0.01, feeConfig.orderQtyUnderlying);
    const isPrimary = opportunity.direction === 'delta_to_bybit';
    const buyLevels = isPrimary ? orderBook.delta.asks : orderBook.bybit.asks;
    const sellLevels = isPrimary ? orderBook.bybit.bids : orderBook.delta.bids;

    const buySim = simulateVwap(buyLevels, targetQty);
    const sellSim = simulateVwap(sellLevels, targetQty);
    const fillableQty = Math.min(buySim.filledQty, sellSim.filledQty);

    const vwapSpread =
      buySim.avgPrice !== null && sellSim.avgPrice !== null
        ? sellSim.avgPrice - buySim.avgPrice
        : null;
    const vwapNetPerUnit =
      vwapSpread !== null ? vwapSpread - opportunity.totalFeesUsd : null;

    return {
      targetQty,
      buySim,
      sellSim,
      fillableQty,
      vwapSpread,
      vwapNetPerUnit,
      vwapTotalNet: vwapNetPerUnit !== null ? vwapNetPerUnit * fillableQty : null,
    };
  }, [opportunity, orderBook, feeConfig.orderQtyUnderlying]);

  if (!opportunity) return null;

  const { contract } = opportunity;
  const points = contract.spreadHistory;
  const chartValues = points.map((p) =>
    opportunity.direction === 'delta_to_bybit' ? p.diffUsd : p.revDiffUsd,
  );

  const chartMin = chartValues.length ? Math.min(...chartValues) : 0;
  const chartMax = chartValues.length ? Math.max(...chartValues) : 1;
  const chartRange = chartMax - chartMin || 1;
  const chartW = 460;
  const chartH = 112;

  const polylinePoints = chartValues
    .map((v, idx) => {
      const x =
        chartValues.length === 1 ? chartW / 2 : (idx / (chartValues.length - 1)) * (chartW - 12) + 6;
      const y = chartH - 10 - ((v - chartMin) / chartRange) * (chartH - 20);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="terminal-scroll flex h-full w-full max-w-[540px] flex-col overflow-y-auto border-l border-[#1f293a] bg-[#0c1017] p-5 text-[#e6edf3] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#1c2433] pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-[18px] font-bold text-white">
                {contract.asset} {formatStrike(contract.strike)}{' '}
                <span
                  className={
                    contract.optionType === 'Call' ? 'text-[#4ade80]' : 'text-[#e06c55]'
                  }
                >
                  {contract.optionType}
                </span>
              </h2>
              <span className="font-mono-num text-[13px] text-[#8b97aa]">
                {contract.expiryDate}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-[#8b97aa]">
              Strategy: Buy on <span className="text-[#e6edf3] font-medium">{opportunity.buyOn}</span>{' '}
              ({formatPrice(opportunity.buyPrice)}) · Sell on{' '}
              <span className="text-[#e6edf3] font-medium">{opportunity.sellOn}</span> (
              {formatPrice(opportunity.sellPrice)})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close contract inspector"
            className="rounded-lg border border-[#232c3d] bg-[#111722] p-2 text-[#94a3b8] transition-colors hover:border-[#36445e] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Settlement Window / Risk Transparency Notice */}
        {Math.abs(contract.settlementGapHours) > 0 && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#3a2f18] bg-[#1d180e] px-3.5 py-2.5 text-[12px] text-[#e5c07b]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#eab308]" />
            <div>
              <span className="font-semibold text-[#f3d188]">
                Settlement offset ({contract.settlementGapHours > 0 ? '+' : ''}
                {contract.settlementGapHours}h):
              </span>{' '}
              Delta settles {contract.deltaSettlementTime.slice(11, 16)} UTC whereas Bybit delivers{' '}
              {contract.bybitDeliveryTime.slice(11, 16)} UTC. Not a risk-free expiry match if held
              into settlement.
            </div>
          </div>
        )}

        {/* Fee & Net Edge Breakdown */}
        <section className="mt-4">
          <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">
            Executable Edge & Fee Breakdown (per 1 {contract.asset})
          </h3>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-[#1d2534] bg-[#10151e] p-3">
              <div className="text-[11.5px] text-[#8b97aa]">Gross spread</div>
              <div
                className={`mt-1 font-mono-num text-[18px] font-bold ${
                  (opportunity.grossDiffUsd ?? 0) > 0 ? 'text-[#4ade80]' : 'text-[#f87171]'
                }`}
              >
                ${formatNet(opportunity.grossDiffUsd)}{' '}
                <span className="text-[12px] font-medium">({formatPct(opportunity.diffPct)})</span>
              </div>
            </div>
            <div className="rounded-lg border border-[#1d2534] bg-[#10151e] p-3">
              <div className="text-[11.5px] text-[#8b97aa]">Estimated net edge</div>
              <div
                className={`mt-1 font-mono-num text-[18px] font-bold ${
                  (opportunity.netEdgeUsd ?? 0) > 0 ? 'text-[#4ade80]' : 'text-[#94a3b8]'
                }`}
              >
                ${formatNet(opportunity.netEdgeUsd)}
              </div>
            </div>
          </div>

          <div className="mt-2.5 divide-y divide-[#1a2230] rounded-lg border border-[#1d2534] bg-[#10151e] px-3.5 text-[12.5px]">
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Delta fee ({feeConfig.deltaFeeRatePct}% spot, cap {feeConfig.deltaFeeCapPct}%)</span>
              <span className="font-mono-num text-[#cbd5e1]">-${formatNet(opportunity.deltaFeeUsd)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Bybit fee ({feeConfig.bybitFeeRatePct}% spot, cap {feeConfig.bybitFeeCapPct}%)</span>
              <span className="font-mono-num text-[#cbd5e1]">-${formatNet(opportunity.bybitFeeUsd)}</span>
            </div>
            {feeConfig.extraCostUsd > 0 && (
              <div className="flex justify-between py-2">
                <span className="text-[#8b97aa]">Extra cost / slippage buffer</span>
                <span className="font-mono-num text-[#cbd5e1]">-${formatNet(feeConfig.extraCostUsd)}</span>
              </div>
            )}
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">
                Top-of-book max executable qty
              </span>
              <span className="font-mono-num font-medium text-[#e6edf3]">
                {formatQty(opportunity.maxExecutableQty)} {contract.asset}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">
                Estimated net for {feeConfig.orderQtyUnderlying} {contract.asset}
              </span>
              <span
                className={`font-mono-num font-semibold ${
                  (opportunity.totalNetProfitUsd ?? 0) > 0 ? 'text-[#4ade80]' : 'text-[#94a3b8]'
                }`}
              >
                ${formatNet(opportunity.totalNetProfitUsd)}
              </span>
            </div>
          </div>
        </section>

        {/* Spread Movement Chart */}
        <section className="mt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">
              Live Spread Movement ($)
            </h3>
            <span className="font-mono-num text-[11.5px] text-[#64748b]">
              {points.length} samples · range ${formatNet(chartMin)} to ${formatNet(chartMax)}
            </span>
          </div>
          <div className="mt-2 rounded-lg border border-[#1d2534] bg-[#10151e] p-3">
            {chartValues.length >= 2 ? (
              <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-[112px] w-full">
                <line
                  x1="0"
                  y1={chartH - 10}
                  x2={chartW}
                  y2={chartH - 10}
                  stroke="#1f293a"
                  strokeDasharray="3 3"
                />
                <polyline
                  fill="none"
                  stroke="#4ade80"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />
              </svg>
            ) : (
              <div className="flex h-[84px] items-center justify-center text-[12.5px] text-[#64748b]">
                Collecting live spread ticks for this contract…
              </div>
            )}
          </div>
        </section>

        {/* Live L2 Order Book Depth */}
        <section className="mt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">
              Live L2 Order Book Depth
            </h3>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={loadingBook}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#638bf4] hover:text-[#89a9ff] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingBook ? 'animate-spin' : ''}`} />
              Refresh L2
            </button>
          </div>

          {bookError && (
            <div className="mt-2 rounded-lg border border-[#3f1d24] bg-[#1f1014] px-3 py-2 text-[12px] text-[#f87171]">
              {bookError}
            </div>
          )}

          {vwapAnalysis && (
            <div className="mt-2 rounded-lg border border-[#1d2534] bg-[#10151e] px-3.5 py-2.5 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="text-[#8b97aa]">
                  L2 VWAP simulation ({vwapAnalysis.targetQty} {contract.asset})
                </span>
                <span
                  className={`font-mono-num font-semibold ${
                    (vwapAnalysis.vwapNetPerUnit ?? 0) > 0 ? 'text-[#4ade80]' : 'text-[#94a3b8]'
                  }`}
                >
                  Net ${formatNet(vwapAnalysis.vwapNetPerUnit)} / unit
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono-num text-[11.5px] text-[#94a3b8]">
                <span>Buy VWAP: {formatPrice(vwapAnalysis.buySim.avgPrice)}</span>
                <span>Sell VWAP: {formatPrice(vwapAnalysis.sellSim.avgPrice)}</span>
                <span>
                  Fillable: {formatQty(vwapAnalysis.fillableQty)} {contract.asset}
                  {!vwapAnalysis.buySim.fullFill || !vwapAnalysis.sellSim.fullFill
                    ? ' (partial depth)'
                    : ' (full)'}
                </span>
              </div>
            </div>
          )}

          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {/* Delta L2 */}
            <div className="rounded-lg border border-[#1d2534] bg-[#10151e] p-3">
              <div className="mb-2 flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#e6edf3]">Delta India</span>
                <span className="font-mono-num text-[11px] text-[#64748b]">
                  1 ct = {contract.deltaContractValue} {contract.asset}
                </span>
              </div>
              {orderBook?.delta.error ? (
                <p className="text-[11.5px] text-[#f87171]">{orderBook.delta.error}</p>
              ) : loadingBook && !orderBook ? (
                <p className="text-[11.5px] text-[#64748b]">Loading L2…</p>
              ) : (
                <div className="space-y-1 font-mono-num text-[11.5px]">
                  <div className="flex justify-between text-[10.5px] text-[#64748b]">
                    <span>Ask ($)</span>
                    <span>Qty ({contract.asset})</span>
                  </div>
                  {(orderBook?.delta.asks || []).slice(0, 5).reverse().map((lvl, i) => (
                    <div key={`da-${i}`} className="flex justify-between text-[#f87171]">
                      <span>{formatPrice(lvl.price)}</span>
                      <span className="text-[#cbd5e1]">{formatQty(lvl.size)}</span>
                    </div>
                  ))}
                  <div className="my-1.5 border-t border-[#1e2736]" />
                  <div className="flex justify-between text-[10.5px] text-[#64748b]">
                    <span>Bid ($)</span>
                    <span>Qty ({contract.asset})</span>
                  </div>
                  {(orderBook?.delta.bids || []).slice(0, 5).map((lvl, i) => (
                    <div key={`db-${i}`} className="flex justify-between text-[#4ade80]">
                      <span>{formatPrice(lvl.price)}</span>
                      <span className="text-[#cbd5e1]">{formatQty(lvl.size)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bybit L2 */}
            <div className="rounded-lg border border-[#1d2534] bg-[#10151e] p-3">
              <div className="mb-2 flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#e6edf3]">Bybit</span>
                <span className="font-mono-num text-[11px] text-[#64748b]">
                  Quote {contract.bybitQuoteCurrency}
                </span>
              </div>
              {orderBook?.bybit.error ? (
                <p className="text-[11.5px] text-[#f87171]">{orderBook.bybit.error}</p>
              ) : loadingBook && !orderBook ? (
                <p className="text-[11.5px] text-[#64748b]">Loading L2…</p>
              ) : (
                <div className="space-y-1 font-mono-num text-[11.5px]">
                  <div className="flex justify-between text-[10.5px] text-[#64748b]">
                    <span>Ask ($)</span>
                    <span>Qty ({contract.asset})</span>
                  </div>
                  {(orderBook?.bybit.asks || []).slice(0, 5).reverse().map((lvl, i) => (
                    <div key={`ba-${i}`} className="flex justify-between text-[#f87171]">
                      <span>{formatPrice(lvl.price)}</span>
                      <span className="text-[#cbd5e1]">{formatQty(lvl.size)}</span>
                    </div>
                  ))}
                  <div className="my-1.5 border-t border-[#1e2736]" />
                  <div className="flex justify-between text-[10.5px] text-[#64748b]">
                    <span>Bid ($)</span>
                    <span>Qty ({contract.asset})</span>
                  </div>
                  {(orderBook?.bybit.bids || []).slice(0, 5).map((lvl, i) => (
                    <div key={`bb-${i}`} className="flex justify-between text-[#4ade80]">
                      <span>{formatPrice(lvl.price)}</span>
                      <span className="text-[#cbd5e1]">{formatQty(lvl.size)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Normalized Contract Specifications */}
        <section className="mt-5 pb-4">
          <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">
            Normalized Contract Specifications
          </h3>
          <div className="mt-2 divide-y divide-[#1a2230] rounded-lg border border-[#1d2534] bg-[#10151e] px-3.5 text-[12px]">
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Delta symbol</span>
              <span className="font-mono-num text-[#cbd5e1]">{contract.deltaSymbol}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Bybit symbol</span>
              <span className="font-mono-num text-[#cbd5e1]">{contract.bybitSymbol}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Underlying spot / index</span>
              <span className="font-mono-num text-[#cbd5e1]">${formatPrice(contract.spotPrice)}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Delta status / quote age</span>
              <span className="font-mono-num text-[#cbd5e1]">
                {contract.deltaTradingStatus} · {formatAge(opportunity.deltaAgeSec)} (
                {formatTimeClock(contract.deltaUpdatedAt)})
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Bybit status / quote age</span>
              <span className="font-mono-num text-[#cbd5e1]">
                {contract.bybitStatus} · {formatAge(opportunity.bybitAgeSec)} (
                {formatTimeClock(contract.bybitUpdatedAt)})
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">24h Volume (Delta / Bybit)</span>
              <span className="font-mono-num text-[#cbd5e1]">
                {formatQty(contract.deltaVolume)} / {formatQty(contract.bybitVolume)} {contract.asset}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#8b97aa]">Open Interest (Delta / Bybit)</span>
              <span className="font-mono-num text-[#cbd5e1]">
                {formatQty(contract.deltaOi)} / {formatQty(contract.bybitOi)} {contract.asset}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

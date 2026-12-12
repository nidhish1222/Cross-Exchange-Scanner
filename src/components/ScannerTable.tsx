import { AlertTriangle } from 'lucide-react';
import { EvaluatedOpportunity, SpreadPoint } from '../shared/types';
import {
  formatAge,
  formatNet,
  formatPct,
  formatPrice,
  formatQty,
  formatStrike,
} from '../utils/format';

interface ScannerTableProps {
  rows: EvaluatedOpportunity[];
  loading: boolean;
  extendedColumns: boolean;
  flashedRowKeys: Set<string>;
  selectedRowKey: string | null;
  onSelectRow: (opp: EvaluatedOpportunity) => void;
  orderQtyUnderlying: number;
  onResetFilters: () => void;
}

function MiniSpreadSparkline({
  points,
  direction,
}: {
  points: SpreadPoint[];
  direction: 'delta_to_bybit' | 'bybit_to_delta';
}) {
  if (points.length < 2) {
    return <span className="text-[11px] text-[#526075]">—</span>;
  }

  const vals = points.map((p) => (direction === 'delta_to_bybit' ? p.diffUsd : p.revDiffUsd));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const w = 56;
  const h = 18;

  const coords = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - 2 - ((v - min) / range) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const delta = vals[vals.length - 1] - vals[0];
  const stroke = delta > 0 ? '#4ade80' : delta < 0 ? '#f87171' : '#94a3b8';

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block align-middle">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

export function ScannerTable({
  rows,
  loading,
  extendedColumns,
  flashedRowKeys,
  selectedRowKey,
  onSelectRow,
  orderQtyUnderlying,
  onResetFilters,
}: ScannerTableProps) {
  const thBase =
    'sticky top-0 z-10 bg-[#0d1118] px-3.5 py-2.5 text-[12px] font-medium text-[#8b97aa] border-b border-[#1d2534] whitespace-nowrap select-none';

  return (
    <div className="overflow-hidden rounded-xl border border-[#1d2534] bg-[#0c1017]">
      <div className="terminal-scroll max-h-[calc(100vh-305px)] min-h-[360px] overflow-auto">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th className={`${thBase} text-left pl-4`}>Asset</th>
              <th className={`${thBase} text-left`}>Expiry</th>
              <th className={`${thBase} text-right`}>Strike</th>
              <th className={`${thBase} text-left pl-6`}>C/P</th>
              <th className={`${thBase} text-right`}>Delta bid</th>
              <th className={`${thBase} text-right`}>Delta ask</th>
              <th className={`${thBase} text-right`}>Bybit bid</th>
              <th className={`${thBase} text-right`}>Bybit ask</th>
              <th className={`${thBase} text-left pl-5`}>Buy on</th>
              <th className={`${thBase} text-right`}>Diff $</th>
              <th className={`${thBase} text-right`}>Diff %</th>
              <th className={`${thBase} text-right ${extendedColumns ? '' : 'pr-4'}`}>
                {orderQtyUnderlying !== 1 ? `Net (${orderQtyUnderlying}x)` : 'Net'}
              </th>
              {extendedColumns && (
                <>
                  <th className={`${thBase} text-right`}>Exec qty</th>
                  <th className={`${thBase} text-right`}>Est. fees</th>
                  <th className={`${thBase} text-right`}>Vol / OI</th>
                  <th className={`${thBase} text-center`}>Trend</th>
                  <th className={`${thBase} text-right pr-4`}>Age</th>
                </>
              )}
            </tr>
          </thead>

          <tbody>
            {loading && rows.length === 0 ? (
              Array.from({ length: 10 }).map((_, idx) => (
                <tr key={idx} className="border-b border-[#161d29]">
                  <td colSpan={extendedColumns ? 17 : 12} className="px-4 py-3">
                    <div className="h-4 w-full animate-pulse rounded bg-[#151c28]" />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={extendedColumns ? 17 : 12} className="px-6 py-16 text-center">
                  <div className="mx-auto max-w-md space-y-2.5">
                    <p className="text-[15px] font-semibold text-[#cbd5e1]">
                      No matching options opportunities right now
                    </p>
                    <p className="text-[13px] text-[#7f8ca0]">
                      Live quotes are streaming from Delta Exchange India and Bybit, but none match
                      your current asset, expiry, spread, or liquidity thresholds.
                    </p>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={onResetFilters}
                        className="rounded-lg bg-[#192233] px-4 py-2 text-[13px] font-medium text-[#e6edf3] transition-colors hover:bg-[#233047] cursor-pointer"
                      >
                        Reset filters
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((opp) => {
                const { contract } = opp;
                const isFlashed = flashedRowKeys.has(opp.rowKey);
                const isSelected = selectedRowKey === opp.rowKey;

                const displayedNet =
                  orderQtyUnderlying !== 1 ? opp.totalNetProfitUsd : opp.netEdgeUsd;
                const isPositiveNet =
                  displayedNet !== null && displayedNet > 0 && opp.isExecutable;
                const isPositiveDiff =
                  opp.grossDiffUsd !== null && opp.grossDiffUsd > 0 && !opp.isStale;
                const isNegativeDiff = opp.grossDiffUsd !== null && opp.grossDiffUsd < 0;

                // Row shading matches the reference screenshot's subtle dark-green tiers
                let rowBg = 'bg-[#0c1017] hover:bg-[#141b26]';
                if (opp.isStale) {
                  rowBg = 'bg-[#171316] hover:bg-[#1f191d] opacity-75';
                } else if (isPositiveNet) {
                  rowBg = 'bg-[#0e261d] hover:bg-[#143528]';
                } else if (isPositiveDiff) {
                  rowBg = 'bg-[#0c1b16] hover:bg-[#112620]';
                }

                if (isSelected) {
                  rowBg += ' ring-1 ring-inset ring-[#638bf4]/70';
                }

                const diffColor = opp.isStale
                  ? 'text-[#7f8ca0]'
                  : isPositiveDiff
                    ? 'text-[#4ade80]'
                    : isNegativeDiff
                      ? 'text-[#f87171]'
                      : 'text-[#8b97aa]';

                const netColor = opp.isStale
                  ? 'text-[#7f8ca0]'
                  : isPositiveNet
                    ? 'text-[#4ade80] font-semibold'
                    : isNegativeDiff
                      ? 'text-[#f87171]'
                      : 'text-[#7f8ea3]';

                const maxAge = Math.max(opp.deltaAgeSec, opp.bybitAgeSec);
                const combinedVol = contract.deltaVolume + contract.bybitVolume;
                const combinedOi = contract.deltaOi + contract.bybitOi;

                return (
                  <tr
                    key={opp.rowKey}
                    onClick={() => onSelectRow(opp)}
                    className={`border-b border-[#16202b] transition-colors duration-150 cursor-pointer ${rowBg} ${
                      isFlashed ? 'animate-opp-flash' : ''
                    }`}
                  >
                    {/* Asset */}
                    <td className="py-2.5 pl-4 pr-3 font-medium text-[#e6edf3] whitespace-nowrap">
                      <span>{contract.asset}</span>
                      {opp.isStale && (
                        <span
                          className="ml-2 inline-flex items-center gap-0.5 text-[11px] font-medium text-[#f59e0b]"
                          title="Exchange quote exceeded stale data threshold"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          Stale
                        </span>
                      )}
                      {!opp.isStale && !opp.hasSufficientLiquidity && (
                        <span
                          className="ml-2 text-[11px] font-medium text-[#eab308]"
                          title="Top-of-book quantity is below minimum liquidity requirement"
                        >
                          Low liq
                        </span>
                      )}
                    </td>

                    {/* Expiry */}
                    <td className="px-3.5 py-2.5 font-mono-num text-[#d1dae6] whitespace-nowrap">
                      {contract.expiryDate}
                    </td>

                    {/* Strike */}
                    <td className="px-3.5 py-2.5 text-right font-mono-num text-[#e6edf3] whitespace-nowrap">
                      {formatStrike(contract.strike)}
                    </td>

                    {/* C/P */}
                    <td
                      className={`py-2.5 pl-6 pr-3.5 font-medium whitespace-nowrap ${
                        contract.optionType === 'Call' ? 'text-[#4ade80]' : 'text-[#e06c55]'
                      }`}
                    >
                      {contract.optionType}
                    </td>

                    {/* Delta bid */}
                    <td className="px-3.5 py-2.5 text-right font-mono-num text-[#dbe3ee] whitespace-nowrap">
                      {formatPrice(contract.deltaBid)}
                    </td>

                    {/* Delta ask */}
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono-num whitespace-nowrap ${
                        opp.direction === 'delta_to_bybit'
                          ? 'text-white font-medium'
                          : 'text-[#dbe3ee]'
                      }`}
                    >
                      {formatPrice(contract.deltaAsk)}
                    </td>

                    {/* Bybit bid */}
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono-num whitespace-nowrap ${
                        opp.direction === 'delta_to_bybit'
                          ? 'text-white font-medium'
                          : 'text-[#dbe3ee]'
                      }`}
                    >
                      {formatPrice(contract.bybitBid)}
                    </td>

                    {/* Bybit ask */}
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono-num whitespace-nowrap ${
                        opp.direction === 'bybit_to_delta'
                          ? 'text-white font-medium'
                          : 'text-[#dbe3ee]'
                      }`}
                    >
                      {formatPrice(contract.bybitAsk)}
                    </td>

                    {/* Buy on */}
                    <td className="py-2.5 pl-5 pr-3.5 font-medium text-[#dbe3ee] whitespace-nowrap">
                      {opp.buyOn}
                    </td>

                    {/* Diff $ */}
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono-num font-medium whitespace-nowrap ${diffColor}`}
                    >
                      {opp.isStale ? '—' : formatNet(opp.grossDiffUsd)}
                    </td>

                    {/* Diff % */}
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono-num font-medium whitespace-nowrap ${diffColor}`}
                    >
                      {opp.isStale ? '—' : formatPct(opp.diffPct)}
                    </td>

                    {/* Net */}
                    <td
                      className={`py-2.5 pl-3.5 text-right font-mono-num whitespace-nowrap ${
                        extendedColumns ? 'pr-3.5' : 'pr-4'
                      } ${netColor}`}
                    >
                      {opp.isStale ? '—' : formatNet(displayedNet)}
                    </td>

                    {/* Extended columns */}
                    {extendedColumns && (
                      <>
                        <td
                          className="px-3.5 py-2.5 text-right font-mono-num text-[#cbd5e1] whitespace-nowrap"
                          title={`Buy leg avail: ${formatQty(opp.buyAvailableQty)} ${contract.asset} | Sell leg avail: ${formatQty(opp.sellAvailableQty)} ${contract.asset}`}
                        >
                          {formatQty(opp.maxExecutableQty)}
                        </td>
                        <td
                          className="px-3.5 py-2.5 text-right font-mono-num text-[#94a3b8] whitespace-nowrap"
                          title={`Delta fee: $${formatNet(opp.deltaFeeUsd)} | Bybit fee: $${formatNet(opp.bybitFeeUsd)}`}
                        >
                          {formatNet(opp.totalFeesUsd)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono-num text-[12px] text-[#94a3b8] whitespace-nowrap">
                          {formatQty(combinedVol)} / {formatQty(combinedOi)}
                        </td>
                        <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                          <MiniSpreadSparkline
                            points={contract.spreadHistory}
                            direction={opp.direction}
                          />
                        </td>
                        <td
                          className={`py-2.5 pl-3.5 pr-4 text-right font-mono-num text-[12px] whitespace-nowrap ${
                            opp.isStale ? 'text-[#f59e0b]' : 'text-[#7f8ea3]'
                          }`}
                          title={`Delta age: ${formatAge(opp.deltaAgeSec)} | Bybit age: ${formatAge(opp.bybitAgeSec)}`}
                        >
                          {formatAge(maxAge)}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

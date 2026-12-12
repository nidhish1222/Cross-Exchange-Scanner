import { Columns3 } from 'lucide-react';
import { ConnectionState, ExchangeAssetStatus } from '../shared/types';
import { formatTimeClock } from '../utils/format';

interface ExchangeStatusBarProps {
  statuses: ExchangeAssetStatus[];
  lastUpdatedTs: number | null;
  deltaLastTickTs: number | null;
  bybitLastTickTs: number | null;
  extendedColumns: boolean;
  onToggleExtendedColumns: () => void;
}

function getDotColor(status: ConnectionState): string {
  if (status === 'connected') return 'bg-[#22c55e]';
  if (status === 'connecting') return 'bg-[#eab308]';
  return 'bg-[#ef4444]';
}

function getStatusLabel(status: ConnectionState): string {
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting';
  return 'Disconnected';
}

export function ExchangeStatusBar({
  statuses,
  lastUpdatedTs,
  deltaLastTickTs,
  bybitLastTickTs,
  extendedColumns,
  onToggleExtendedColumns,
}: ExchangeStatusBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-1 text-[12.5px] text-[#94a3b8]">
      {/* Per-exchange per-asset live status indicators */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
        {statuses.map((item) => {
          const tooltip = [
            `${item.exchange} ${item.asset}: ${getStatusLabel(item.status)}`,
            `Active options: ${item.contractCount} (${item.matchedCount} matched)`,
            item.lastUpdateTs ? `Last update: ${formatTimeClock(item.lastUpdateTs)}` : 'Awaiting feed',
            item.lastError ? `Error: ${item.lastError}` : null,
          ]
            .filter(Boolean)
            .join('\n');

          return (
            <div
              key={`${item.exchange}-${item.asset}`}
              title={tooltip}
              className="inline-flex items-center gap-2 whitespace-nowrap"
            >
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${getDotColor(item.status)}`}
                aria-label={`${item.exchange} ${item.asset} ${getStatusLabel(item.status)}`}
              />
              <span className="text-[#9aa7bc]">
                {item.exchange} {item.asset}:{' '}
                <span className="font-mono-num text-[#cbd5e1]">{item.contractCount}</span>{' '}
                contracts
              </span>
            </div>
          );
        })}
      </div>

      {/* Right side: independent update timestamp + column density toggle */}
      <div className="flex items-center gap-4 shrink-0">
        <button
          type="button"
          onClick={onToggleExtendedColumns}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6088f4] ${
            extendedColumns
              ? 'border-[#638bf4]/60 bg-[#638bf4]/15 text-[#9bb8ff]'
              : 'border-[#232c3d] bg-[#10151e] text-[#94a3b8] hover:border-[#36445e] hover:text-[#e6edf3]'
          }`}
          title="Toggle additional Liquidity, Fees, Volume/OI, Spread Trend, and Freshness columns"
        >
          <Columns3 className="h-3.5 w-3.5" />
          {extendedColumns ? 'Extended cols' : 'Compact cols'}
        </button>

        <span
          className="font-mono-num text-[#94a3b8] whitespace-nowrap"
          title={`Delta WS tick: ${formatTimeClock(deltaLastTickTs)} | Bybit WS tick: ${formatTimeClock(bybitLastTickTs)}`}
        >
          Updated {formatTimeClock(lastUpdatedTs)}
        </span>
      </div>
    </div>
  );
}

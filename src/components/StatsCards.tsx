import { ConnectionState, DirectionFilter } from '../shared/types';
import { formatNet } from '../utils/format';

interface StatsCardsProps {
  matchedContracts: number;
  bybitDearerCount: number;
  deltaDearerCount: number;
  rowsShown: number;
  bestNetEdgeUsd: number | null;
  nextRefreshSec: number;
  paused: boolean;
  streamStatus: ConnectionState;
  deltaWsStatus: ConnectionState;
  bybitWsStatus: ConnectionState;
  directionFilter: DirectionFilter;
}

export function StatsCards({
  matchedContracts,
  bybitDearerCount,
  deltaDearerCount,
  rowsShown,
  bestNetEdgeUsd,
  nextRefreshSec,
  paused,
  streamStatus,
  deltaWsStatus,
  bybitWsStatus,
  directionFilter,
}: StatsCardsProps) {
  const cardClass =
    'rounded-xl border border-[#1d2534] bg-[#10151e] px-4 py-3.5 flex flex-col justify-between min-h-[82px]';

  const secondaryCardLabel =
    directionFilter === 'bybit_to_delta'
      ? 'Delta dearer than Bybit'
      : directionFilter === 'both'
        ? 'Positive gross spreads'
        : 'Bybit dearer than Delta';

  const secondaryCardValue =
    directionFilter === 'bybit_to_delta'
      ? deltaDearerCount
      : directionFilter === 'both'
        ? bybitDearerCount + deltaDearerCount
        : bybitDearerCount;

  const allWsConnected =
    streamStatus === 'connected' && deltaWsStatus === 'connected' && bybitWsStatus === 'connected';
  const anyWsDisconnected =
    streamStatus === 'disconnected' ||
    deltaWsStatus === 'disconnected' ||
    bybitWsStatus === 'disconnected';

  const connLabel = paused
    ? 'Feed paused'
    : allWsConnected
      ? 'Live WS'
      : anyWsDisconnected
        ? 'Reconnecting'
        : 'Connecting';

  const connTextColor = paused
    ? 'text-[#eab308]'
    : allWsConnected
      ? 'text-[#4ade80]'
      : anyWsDisconnected
        ? 'text-[#f87171]'
        : 'text-[#eab308]';

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {/* 1. Matched contracts */}
      <div className={cardClass}>
        <span className="text-[12.5px] font-medium text-[#8b97aa]">Matched contracts</span>
        <div className="mt-1.5 text-[24px] font-bold leading-none text-[#f1f5f9] font-mono-num">
          {matchedContracts.toLocaleString('en-US')}
        </div>
      </div>

      {/* 2. Bybit dearer than Delta (or direction-specific) */}
      <div className={cardClass}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12.5px] font-medium text-[#8b97aa] truncate">
            {secondaryCardLabel}
          </span>
          {directionFilter === 'delta_to_bybit' && deltaDearerCount > 0 && (
            <span className="text-[11px] text-[#64748b] font-mono-num whitespace-nowrap shrink-0">
              Rev {deltaDearerCount}
            </span>
          )}
        </div>
        <div className="mt-1.5 text-[24px] font-bold leading-none text-[#f1f5f9] font-mono-num">
          {secondaryCardValue.toLocaleString('en-US')}
        </div>
      </div>

      {/* 3. Rows shown (filtered) */}
      <div className={cardClass}>
        <span className="text-[12.5px] font-medium text-[#8b97aa]">Rows shown (filtered)</span>
        <div className="mt-1.5 text-[24px] font-bold leading-none text-[#f1f5f9] font-mono-num">
          {rowsShown.toLocaleString('en-US')}
        </div>
      </div>

      {/* 4. Best net edge (USD) */}
      <div className={cardClass}>
        <span className="text-[12.5px] font-medium text-[#8b97aa]">Best net edge (USD)</span>
        <div
          className={`mt-1.5 text-[24px] font-bold leading-none font-mono-num ${
            bestNetEdgeUsd !== null && bestNetEdgeUsd > 0 ? 'text-[#4ade80]' : 'text-[#f1f5f9]'
          }`}
        >
          {bestNetEdgeUsd !== null ? formatNet(bestNetEdgeUsd) : '0.00'}
        </div>
      </div>

      {/* 5. Next refresh + separate connection status */}
      <div className={cardClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-[#8b97aa]">Next refresh</span>
          <span className={`text-[11.5px] font-medium whitespace-nowrap ${connTextColor}`}>
            {connLabel}
          </span>
        </div>
        <div className="mt-1.5 text-[24px] font-bold leading-none text-[#f1f5f9] font-mono-num">
          {paused ? 'Paused' : `${nextRefreshSec}s`}
        </div>
      </div>
    </div>
  );
}

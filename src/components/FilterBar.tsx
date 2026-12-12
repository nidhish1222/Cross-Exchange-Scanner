import { ChevronDown, Pause, Play, RefreshCw } from 'lucide-react';
import { SupportedAsset } from '../shared/types';

export type AssetFilterValue = 'ALL' | SupportedAsset;
export type OptionTypeFilterValue = 'ALL' | 'Call' | 'Put';
export type SortOptionValue =
  | 'diff_usd_desc'
  | 'diff_pct_desc'
  | 'net_edge_desc'
  | 'liquidity_desc'
  | 'expiry_asc';

export interface ScannerFilters {
  asset: AssetFilterValue;
  expiry: string; // 'ALL' | 'TODAY' | 'TOMORROW' | 'THIS_WEEK' | 'NEXT_WEEK' | 'YYYY-MM-DD'
  optionType: OptionTypeFilterValue;
  sort: SortOptionValue;
  minDiffUsd: string;
  minDiffPct: string;
  minPriceUsd: string;
}

interface FilterBarProps {
  filters: ScannerFilters;
  onChange: (next: ScannerFilters) => void;
  availableExpiries: string[];
  paused: boolean;
  onTogglePaused: () => void;
  refreshing: boolean;
  onManualRefresh: () => void;
}

export function FilterBar({
  filters,
  onChange,
  availableExpiries,
  paused,
  onTogglePaused,
  refreshing,
  onManualRefresh,
}: FilterBarProps) {
  const update = <K extends keyof ScannerFilters>(key: K, value: ScannerFilters[K]) => {
    onChange({ ...filters, [key]: value });
  };

  const selectClass =
    'h-10 w-full appearance-none rounded-lg border border-[#242e40] bg-[#111722] pl-3 pr-8 text-[13.5px] font-medium text-[#e6edf3] transition-colors hover:border-[#36445e] focus:border-[#6088f4] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6088f4]/40 cursor-pointer';

  const inputClass =
    'h-10 w-full rounded-lg border border-[#242e40] bg-[#111722] px-3 text-[13.5px] font-mono-num text-[#e6edf3] placeholder:text-[#5b677b] transition-colors hover:border-[#36445e] focus:border-[#6088f4] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6088f4]/40';

  const labelClass = 'mb-1.5 block text-[12px] font-medium text-[#8b97aa] whitespace-nowrap';

  return (
    <div className="flex flex-wrap items-end gap-2.5">
      {/* Asset */}
      <div className="w-[178px] shrink-0">
        <label htmlFor="filter-asset" className={labelClass}>
          Asset
        </label>
        <div className="relative">
          <select
            id="filter-asset"
            value={filters.asset}
            onChange={(e) => update('asset', e.target.value as AssetFilterValue)}
            className={selectClass}
          >
            <option value="ALL">BTC + ETH + XAUT</option>
            <option value="BTC">BTC</option>
            <option value="ETH">ETH</option>
            <option value="XAUT">XAUT</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b97aa]" />
        </div>
      </div>

      {/* Expiry */}
      <div className="w-[152px] shrink-0">
        <label htmlFor="filter-expiry" className={labelClass}>
          Expiry
        </label>
        <div className="relative">
          <select
            id="filter-expiry"
            value={filters.expiry}
            onChange={(e) => update('expiry', e.target.value)}
            className={selectClass}
          >
            <option value="ALL">All expiries</option>
            <option value="TODAY">Today</option>
            <option value="TOMORROW">Tomorrow</option>
            <option value="THIS_WEEK">This week</option>
            <option value="NEXT_WEEK">Next week</option>
            {availableExpiries.length > 0 && (
              <optgroup label="Custom expiry">
                {availableExpiries.map((exp) => (
                  <option key={exp} value={exp}>
                    {exp}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b97aa]" />
        </div>
      </div>

      {/* Option Type */}
      <div className="w-[136px] shrink-0">
        <label htmlFor="filter-type" className={labelClass}>
          Type
        </label>
        <div className="relative">
          <select
            id="filter-type"
            value={filters.optionType}
            onChange={(e) => update('optionType', e.target.value as OptionTypeFilterValue)}
            className={selectClass}
          >
            <option value="ALL">Calls + Puts</option>
            <option value="Call">Calls only</option>
            <option value="Put">Puts only</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b97aa]" />
        </div>
      </div>

      {/* Sort */}
      <div className="w-[168px] shrink-0">
        <label htmlFor="filter-sort" className={labelClass}>
          Sort
        </label>
        <div className="relative">
          <select
            id="filter-sort"
            value={filters.sort}
            onChange={(e) => update('sort', e.target.value as SortOptionValue)}
            className={selectClass}
          >
            <option value="diff_usd_desc">Biggest diff $</option>
            <option value="diff_pct_desc">Biggest diff %</option>
            <option value="net_edge_desc">Highest net edge</option>
            <option value="liquidity_desc">Highest liquidity</option>
            <option value="expiry_asc">Nearest expiry</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b97aa]" />
        </div>
      </div>

      {/* Min diff ($) */}
      <div className="w-[116px] shrink-0">
        <label htmlFor="filter-min-diff-usd" className={labelClass}>
          Min diff ($)
        </label>
        <input
          id="filter-min-diff-usd"
          type="number"
          step="any"
          value={filters.minDiffUsd}
          onChange={(e) => update('minDiffUsd', e.target.value)}
          placeholder="0"
          className={inputClass}
        />
      </div>

      {/* Min diff (%) */}
      <div className="w-[116px] shrink-0">
        <label htmlFor="filter-min-diff-pct" className={labelClass}>
          Min diff (%)
        </label>
        <input
          id="filter-min-diff-pct"
          type="number"
          step="any"
          value={filters.minDiffPct}
          onChange={(e) => update('minDiffPct', e.target.value)}
          placeholder="0"
          className={inputClass}
        />
      </div>

      {/* Min price ($) */}
      <div className="w-[116px] shrink-0">
        <label htmlFor="filter-min-price" className={labelClass}>
          Min price ($)
        </label>
        <input
          id="filter-min-price"
          type="number"
          step="any"
          min="0"
          value={filters.minPriceUsd}
          onChange={(e) => update('minPriceUsd', e.target.value)}
          placeholder="0"
          className={inputClass}
        />
      </div>

      {/* Pause / Resume & Refresh */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onTogglePaused}
          className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-4.5 text-[13.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6088f4] ${
            paused
              ? 'bg-[#10b981] text-[#051a12] hover:bg-[#34d399]'
              : 'bg-[#638bf4] text-white hover:bg-[#517ae8]'
          }`}
        >
          {paused ? (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              Resume
            </>
          ) : (
            <>
              <Pause className="h-3.5 w-3.5 fill-current" />
              Pause
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onManualRefresh}
          disabled={refreshing}
          title="Force immediate exchange instrument and ticker reconciliation"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#242e40] bg-[#111722] px-3.5 text-[13px] font-medium text-[#cbd5e1] transition-colors hover:border-[#3b4b68] hover:bg-[#171f2e] hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6088f4]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>
    </div>
  );
}

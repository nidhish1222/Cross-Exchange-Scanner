/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell, History, SlidersHorizontal } from 'lucide-react';
import { ContractInspectorDrawer } from './components/ContractInspectorDrawer';
import { ExchangeStatusBar } from './components/ExchangeStatusBar';
import { FilterBar, ScannerFilters } from './components/FilterBar';
import { ScannerTable } from './components/ScannerTable';
import {
  AlertConfig,
  AlertsDrawer,
  FeeCalculatorDrawer,
  OpportunityHistoryDrawer,
  TriggeredAlertLog,
} from './components/SettingsPanels';
import { StatsCards } from './components/StatsCards';
import { useScannerStream } from './hooks/useScannerStream';
import { evaluateOpportunity } from './shared/arbitrage';
import {
  ArbitrageDirection,
  DEFAULT_FEE_CONFIG,
  DirectionFilter,
  EvaluatedOpportunity,
  FeeConfig,
} from './shared/types';
import {
  BrowserNotificationState,
  getBrowserNotificationPermission,
  playOpportunityChime,
  requestBrowserNotificationPermission,
  sendOpportunityNotification,
} from './utils/alerts';
import { formatNet, formatStrike } from './utils/format';

const DEFAULT_FILTERS: ScannerFilters = {
  asset: 'ALL',
  expiry: 'ALL',
  optionType: 'ALL',
  sort: 'diff_usd_desc',
  minDiffUsd: '0',
  minDiffPct: '0',
  minPriceUsd: '0',
};

const DEFAULT_ALERTS: AlertConfig = {
  soundEnabled: false,
  browserEnabled: false,
  minNetEdgeUsd: 5,
  cooldownSec: 20,
};

function loadSavedJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

function getUtcDateString(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function matchesExpiryFilter(expiryDate: string, filter: string): boolean {
  if (filter === 'ALL') return true;
  const today = getUtcDateString(0);
  const tomorrow = getUtcDateString(1);
  if (filter === 'TODAY') return expiryDate === today;
  if (filter === 'TOMORROW') return expiryDate === tomorrow;

  const expMs = Date.parse(`${expiryDate}T00:00:00Z`);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const diffDays = (expMs - todayMs) / 86_400_000;

  if (filter === 'THIS_WEEK') return diffDays >= 0 && diffDays <= 7;
  if (filter === 'NEXT_WEEK') return diffDays > 7 && diffDays <= 14;
  return expiryDate === filter;
}

export default function App() {
  const {
    snapshot,
    streamStatus,
    paused,
    togglePaused,
    refreshing,
    manualRefresh,
    nextRefreshSec,
    lastClientUpdateTs,
    error,
  } = useScannerStream();

  const [filters, setFilters] = useState<ScannerFilters>(DEFAULT_FILTERS);
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('delta_to_bybit');
  const [feeConfig, setFeeConfig] = useState<FeeConfig>(() =>
    loadSavedJson('ocs_fee_config_v1', DEFAULT_FEE_CONFIG),
  );
  const [alertConfig, setAlertConfig] = useState<AlertConfig>(() =>
    loadSavedJson('ocs_alert_config_v1', DEFAULT_ALERTS),
  );
  const [extendedColumns, setExtendedColumns] = useState(false);
  const [showAllSpreads, setShowAllSpreads] = useState(false);

  const [feeDrawerOpen, setFeeDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);

  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationState>(() => getBrowserNotificationPermission());
  const [recentAlerts, setRecentAlerts] = useState<TriggeredAlertLog[]>([]);
  const [flashedRowKeys, setFlashedRowKeys] = useState<Set<string>>(new Set());

  const prevPositiveKeysRef = useRef<Map<string, number>>(new Map());
  const lastAlertTsRef = useRef<number>(0);

  // Persist user fee & alert settings locally
  useEffect(() => {
    try {
      localStorage.setItem('ocs_fee_config_v1', JSON.stringify(feeConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [feeConfig]);

  useEffect(() => {
    try {
      localStorage.setItem('ocs_alert_config_v1', JSON.stringify(alertConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [alertConfig]);

  const nowMs = snapshot?.serverTime ?? Date.now();
  const contracts = snapshot?.contracts ?? [];

  // Distinct sorted expiry dates from live matched contracts
  const availableExpiries = useMemo(() => {
    const set = new Set<string>();
    for (const c of contracts) {
      if (filters.asset === 'ALL' || c.asset === filters.asset) {
        set.add(c.expiryDate);
      }
    }
    return [...set].sort();
  }, [contracts, filters.asset]);

  // Evaluate both primary (Buy Delta -> Sell Bybit) and reverse (Buy Bybit -> Sell Delta)
  const evaluation = useMemo(() => {
    const primaryAll: EvaluatedOpportunity[] = [];
    const reverseAll: EvaluatedOpportunity[] = [];

    let matchedForAsset = 0;
    let bybitDearerCount = 0;
    let deltaDearerCount = 0;

    for (const c of contracts) {
      if (filters.asset !== 'ALL' && c.asset !== filters.asset) continue;
      matchedForAsset++;

      const primary = evaluateOpportunity(c, 'delta_to_bybit', feeConfig, nowMs);
      const reverse = evaluateOpportunity(c, 'bybit_to_delta', feeConfig, nowMs);

      if (primary.hasQuotes && !primary.isStale && (primary.grossDiffUsd ?? 0) > 0) {
        bybitDearerCount++;
      }
      if (reverse.hasQuotes && !reverse.isStale && (reverse.grossDiffUsd ?? 0) > 0) {
        deltaDearerCount++;
      }

      primaryAll.push(primary);
      reverseAll.push(reverse);
    }

    const activeDirections: ArbitrageDirection[] =
      directionFilter === 'both'
        ? ['delta_to_bybit', 'bybit_to_delta']
        : [directionFilter];

    const pool: EvaluatedOpportunity[] = [];
    if (activeDirections.includes('delta_to_bybit')) pool.push(...primaryAll);
    if (activeDirections.includes('bybit_to_delta')) pool.push(...reverseAll);

    const minDiffUsd = Number(filters.minDiffUsd) || 0;
    const minDiffPct = Number(filters.minDiffPct) || 0;
    const minPriceUsd = Number(filters.minPriceUsd) || 0;

    const filtered = pool.filter((opp) => {
      if (!opp.hasQuotes) return false;
      if (!matchesExpiryFilter(opp.contract.expiryDate, filters.expiry)) return false;
      if (filters.optionType !== 'ALL' && opp.contract.optionType !== filters.optionType) {
        return false;
      }

      // By default show positive gross spreads (> 0) matching the reference scanner;
      // user can toggle "Include negative / flat spreads" inside Fee & Risk Calculator
      if (!showAllSpreads) {
        if ((opp.grossDiffUsd ?? -1) <= 0) return false;
      }

      if (feeConfig.requireLiquidity && !opp.hasSufficientLiquidity) {
        return false;
      }

      if ((opp.grossDiffUsd ?? -Infinity) < minDiffUsd) return false;
      if ((opp.diffPct ?? -Infinity) < minDiffPct) return false;
      if ((opp.buyPrice ?? 0) < minPriceUsd) return false;

      return true;
    });

    filtered.sort((a, b) => {
      // Keep stale rows below fresh rows so stale prices never top the table
      if (a.isStale !== b.isStale) return a.isStale ? 1 : -1;

      switch (filters.sort) {
        case 'diff_pct_desc':
          return (b.diffPct ?? -Infinity) - (a.diffPct ?? -Infinity);
        case 'net_edge_desc':
          return (b.netEdgeUsd ?? -Infinity) - (a.netEdgeUsd ?? -Infinity);
        case 'liquidity_desc':
          return b.maxExecutableQty - a.maxExecutableQty;
        case 'expiry_asc': {
          const cmp = a.contract.expiryDate.localeCompare(b.contract.expiryDate);
          if (cmp !== 0) return cmp;
          return (b.grossDiffUsd ?? -Infinity) - (a.grossDiffUsd ?? -Infinity);
        }
        case 'diff_usd_desc':
        default:
          return (b.grossDiffUsd ?? -Infinity) - (a.grossDiffUsd ?? -Infinity);
      }
    });

    // Best net edge across eligible (executable, non-stale) filtered opportunities
    let bestNetEdgeUsd: number | null = null;
    for (const opp of filtered) {
      if (opp.isExecutable && opp.netEdgeUsd !== null) {
        if (bestNetEdgeUsd === null || opp.netEdgeUsd > bestNetEdgeUsd) {
          bestNetEdgeUsd = opp.netEdgeUsd;
        }
      }
    }

    return {
      matchedForAsset,
      bybitDearerCount,
      deltaDearerCount,
      filtered,
      bestNetEdgeUsd,
    };
  }, [contracts, filters, directionFilter, feeConfig, nowMs, showAllSpreads]);

  // Detect newly appeared or meaningfully improved opportunities -> flash row + fire alerts
  useEffect(() => {
    if (!snapshot) return;

    const prevMap = prevPositiveKeysRef.current;
    const nextMap = new Map<string, number>();
    const newlyFlashed: string[] = [];
    let bestNewAlertCandidate: EvaluatedOpportunity | null = null;

    for (const opp of evaluation.filtered) {
      if (!opp.isExecutable || opp.netEdgeUsd === null) continue;
      nextMap.set(opp.rowKey, opp.netEdgeUsd);

      const prevNet = prevMap.get(opp.rowKey);
      const isNewPositive = prevNet === undefined && opp.netEdgeUsd > 0;
      const isImproved = prevNet !== undefined && opp.netEdgeUsd - prevNet >= 0.5;

      if (prevMap.size > 0 && (isNewPositive || isImproved)) {
        newlyFlashed.push(opp.rowKey);
        if (
          opp.netEdgeUsd >= alertConfig.minNetEdgeUsd &&
          (!bestNewAlertCandidate || opp.netEdgeUsd > (bestNewAlertCandidate.netEdgeUsd ?? 0))
        ) {
          bestNewAlertCandidate = opp;
        }
      }
    }

    prevPositiveKeysRef.current = nextMap;

    if (newlyFlashed.length > 0) {
      setFlashedRowKeys(new Set(newlyFlashed));
      const timer = window.setTimeout(() => setFlashedRowKeys(new Set()), 1250);

      if (
        bestNewAlertCandidate &&
        (alertConfig.soundEnabled || alertConfig.browserEnabled) &&
        Date.now() - lastAlertTsRef.current >= alertConfig.cooldownSec * 1000
      ) {
        lastAlertTsRef.current = Date.now();
        const c = bestNewAlertCandidate.contract;
        const summary = `${c.asset} ${c.expiryDate} ${formatStrike(c.strike)} ${c.optionType} (Buy ${bestNewAlertCandidate.buyOn})`;
        const net = bestNewAlertCandidate.netEdgeUsd ?? 0;

        if (alertConfig.soundEnabled) {
          playOpportunityChime();
        }
        if (alertConfig.browserEnabled) {
          sendOpportunityNotification(
            `Options Arbitrage: +$${formatNet(net)} Net Edge`,
            `${summary} · Gross $${formatNet(bestNewAlertCandidate.grossDiffUsd)}`,
          );
        }
        setRecentAlerts((prev) => [
          { id: `${bestNewAlertCandidate!.rowKey}-${Date.now()}`, ts: Date.now(), summary, netEdgeUsd: net },
          ...prev.slice(0, 29),
        ]);
      }

      return () => window.clearTimeout(timer);
    }
  }, [snapshot, evaluation.filtered, alertConfig]);

  const selectedOpportunity = useMemo(() => {
    if (!selectedRowKey) return null;
    return evaluation.filtered.find((r) => r.rowKey === selectedRowKey) ?? null;
  }, [selectedRowKey, evaluation.filtered]);

  const subtitleModeText =
    directionFilter === 'delta_to_bybit'
      ? 'only options cheaper on Delta and dearer on Bybit'
      : directionFilter === 'bybit_to_delta'
        ? 'reverse mode: options cheaper on Bybit and dearer on Delta'
        : 'two-way scan: Delta ↔ Bybit cross-exchange spreads';

  const staleWarning = useMemo(() => {
    if (!snapshot) return null;
    const issues: string[] = [];
    if (snapshot.deltaWsStatus === 'disconnected') issues.push('Delta India WebSocket disconnected');
    if (snapshot.bybitWsStatus === 'disconnected') issues.push('Bybit WebSocket disconnected');
    return issues.length > 0 ? issues.join(' · ') : null;
  }, [snapshot]);

  const activeHistoryCount = (snapshot?.history ?? []).filter((h) => h.active).length;

  return (
    <div className="min-h-screen bg-[#0a0d12] text-[#e6edf3]">
      <div className="mx-auto max-w-[1600px] px-4 py-4 sm:px-6">
        {/* Top Header */}
        <header className="flex flex-wrap items-start justify-between gap-4 pb-4">
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold tracking-tight text-white leading-tight">
              Options Cross Scanner
            </h1>
            <p className="mt-1 text-[13px] text-[#8b97aa]">
              Delta Exchange India vs Bybit · BTC, ETH &amp; XAUT · {subtitleModeText} · public
              data, no API keys
            </p>
          </div>

          {/* Right-side functional workspace controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Direction Mode Segmented Control */}
            <div
              role="group"
              aria-label="Arbitrage direction"
              className="inline-flex items-center rounded-lg border border-[#1f2838] bg-[#10151e] p-0.5 text-[12.5px]"
            >
              {(
                [
                  { id: 'delta_to_bybit', label: 'Buy Delta' },
                  { id: 'bybit_to_delta', label: 'Buy Bybit' },
                  { id: 'both', label: 'Both' },
                ] as Array<{ id: DirectionFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDirectionFilter(tab.id)}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    directionFilter === tab.id
                      ? 'bg-[#1d2738] text-white'
                      : 'text-[#8b97aa] hover:text-[#dbe3ee]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setFeeDrawerOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#232c3d] bg-[#111722] px-3 text-[12.5px] font-medium text-[#cbd5e1] transition-colors hover:border-[#3b4b68] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Fees
            </button>

            <button
              type="button"
              onClick={() => setHistoryDrawerOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#232c3d] bg-[#111722] px-3 text-[12.5px] font-medium text-[#cbd5e1] transition-colors hover:border-[#3b4b68] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              History
              {activeHistoryCount > 0 && (
                <span className="font-mono-num text-[11.5px] text-[#4ade80]">
                  ({activeHistoryCount})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setAlertsDrawerOpen(true)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                alertConfig.soundEnabled || alertConfig.browserEnabled
                  ? 'border-[#166534] bg-[#0e261d] text-[#4ade80] hover:border-[#22c55e]'
                  : 'border-[#232c3d] bg-[#111722] text-[#cbd5e1] hover:border-[#3b4b68] hover:text-white'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              Alerts
            </button>
          </div>
        </header>

        {/* Connection / Error Banner (only when needed) */}
        {(error || staleWarning) && (
          <div className="mb-3 flex items-center gap-2.5 rounded-lg border border-[#4a3219] bg-[#1f160c] px-4 py-2 text-[12.5px] text-[#f59e0b]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {error || staleWarning} — automatic reconnection is active; stale prices are flagged
              and excluded from executable net edge.
            </span>
          </div>
        )}

        {/* Top Filters Row */}
        <section aria-label="Scanner filters">
          <FilterBar
            filters={filters}
            onChange={setFilters}
            availableExpiries={availableExpiries}
            paused={paused}
            onTogglePaused={togglePaused}
            refreshing={refreshing}
            onManualRefresh={() => void manualRefresh()}
          />
        </section>

        {/* 5 Statistics Cards */}
        <section aria-label="Scanner summary metrics" className="mt-3.5">
          <StatsCards
            matchedContracts={evaluation.matchedForAsset}
            bybitDearerCount={evaluation.bybitDearerCount}
            deltaDearerCount={evaluation.deltaDearerCount}
            rowsShown={evaluation.filtered.length}
            bestNetEdgeUsd={evaluation.bestNetEdgeUsd}
            nextRefreshSec={nextRefreshSec}
            paused={paused}
            streamStatus={streamStatus}
            deltaWsStatus={snapshot?.deltaWsStatus ?? 'connecting'}
            bybitWsStatus={snapshot?.bybitWsStatus ?? 'connecting'}
            directionFilter={directionFilter}
          />
        </section>

        {/* Exchange Connection Status Strip */}
        <section aria-label="Exchange connection status" className="mt-2.5">
          <ExchangeStatusBar
            statuses={snapshot?.exchangeStatuses ?? []}
            lastUpdatedTs={lastClientUpdateTs ?? snapshot?.serverTime ?? null}
            deltaLastTickTs={snapshot?.deltaLastTickTs ?? null}
            bybitLastTickTs={snapshot?.bybitLastTickTs ?? null}
            extendedColumns={extendedColumns}
            onToggleExtendedColumns={() => setExtendedColumns((v) => !v)}
          />
        </section>

        {/* Main Options Scanner Table */}
        <main className="mt-2">
          <ScannerTable
            rows={evaluation.filtered}
            loading={!snapshot}
            extendedColumns={extendedColumns}
            flashedRowKeys={flashedRowKeys}
            selectedRowKey={selectedRowKey}
            onSelectRow={(opp) => setSelectedRowKey(opp.rowKey)}
            orderQtyUnderlying={feeConfig.orderQtyUnderlying}
            onResetFilters={() => {
              setFilters(DEFAULT_FILTERS);
              setShowAllSpreads(false);
            }}
          />
        </main>

        {/* Quiet Footer Note */}
        <footer className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#64748b]">
          <span>
            Click any row to inspect live L2 order book depth, VWAP slippage, spread history, and
            settlement-time offset.
          </span>
          <span>
            Displayed spreads reflect live top-of-book quotes minus configured exchange taker fees
            and are not guaranteed profit.
          </span>
        </footer>
      </div>

      {/* Drawers */}
      <ContractInspectorDrawer
        opportunity={selectedOpportunity}
        feeConfig={feeConfig}
        onClose={() => setSelectedRowKey(null)}
      />

      <FeeCalculatorDrawer
        open={feeDrawerOpen}
        onClose={() => setFeeDrawerOpen(false)}
        feeConfig={feeConfig}
        onChange={setFeeConfig}
        showAllSpreads={showAllSpreads}
        onToggleShowAllSpreads={setShowAllSpreads}
        limitations={snapshot?.limitations ?? []}
      />

      <OpportunityHistoryDrawer
        open={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        history={snapshot?.history ?? []}
      />

      <AlertsDrawer
        open={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        alertConfig={alertConfig}
        onChange={setAlertConfig}
        notificationPermission={notificationPermission}
        onRequestBrowserPermission={async () => {
          const perm = await requestBrowserNotificationPermission();
          setNotificationPermission(perm);
          if (perm === 'granted') {
            setAlertConfig((prev) => ({ ...prev, browserEnabled: true }));
          }
        }}
        recentAlerts={recentAlerts}
      />
    </div>
  );
}

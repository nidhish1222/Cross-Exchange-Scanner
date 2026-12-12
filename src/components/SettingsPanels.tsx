import { Bell, Download, RotateCcw, Volume2, X } from 'lucide-react';
import {
  DEFAULT_FEE_CONFIG,
  FeeConfig,
  OpportunityHistoryEntry,
} from '../shared/types';
import {
  BrowserNotificationState,
  playOpportunityChime,
} from '../utils/alerts';
import {
  formatDuration,
  formatNet,
  formatPct,
  formatPrice,
  formatQty,
  formatStrike,
  formatTimeClock,
} from '../utils/format';

export interface AlertConfig {
  soundEnabled: boolean;
  browserEnabled: boolean;
  minNetEdgeUsd: number;
  cooldownSec: number;
}

export interface TriggeredAlertLog {
  id: string;
  ts: number;
  summary: string;
  netEdgeUsd: number;
}

interface FeePanelProps {
  open: boolean;
  onClose: () => void;
  feeConfig: FeeConfig;
  onChange: (next: FeeConfig) => void;
  showAllSpreads: boolean;
  onToggleShowAllSpreads: (val: boolean) => void;
  limitations: string[];
}

export function FeeCalculatorDrawer({
  open,
  onClose,
  feeConfig,
  onChange,
  showAllSpreads,
  onToggleShowAllSpreads,
  limitations,
}: FeePanelProps) {
  if (!open) return null;

  const updateNum = (key: keyof FeeConfig, raw: string) => {
    const val = Number(raw);
    if (Number.isFinite(val) && val >= 0) {
      onChange({ ...feeConfig, [key]: val });
    }
  };

  const inputCls =
    'mt-1 h-9 w-full rounded-lg border border-[#242e40] bg-[#111722] px-3 font-mono-num text-[13px] text-[#e6edf3] focus:border-[#638bf4] focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="terminal-scroll flex h-full w-full max-w-[440px] flex-col overflow-y-auto border-l border-[#1f293a] bg-[#0c1017] p-5 text-[#e6edf3] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1c2433] pb-4">
          <div>
            <h2 className="text-[17px] font-bold text-white">Fee & Risk Calculator</h2>
            <p className="mt-0.5 text-[12px] text-[#8b97aa]">
              Configure exchange taker fees, liquidity filters, and stale-quote guard
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close fee calculator"
            className="rounded-lg border border-[#232c3d] bg-[#111722] p-2 text-[#94a3b8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Delta Exchange India Fees */}
          <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4">
            <h3 className="text-[13px] font-semibold text-[#e6edf3]">Delta Exchange India Fees</h3>
            <p className="mt-0.5 text-[11.5px] text-[#7f8ca0]">
              Formula: min(Fee % × Spot, Cap % × Option Price) × (1 + GST %)
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Fee (% spot)</label>
                <input
                  type="number"
                  step="0.005"
                  min="0"
                  value={feeConfig.deltaFeeRatePct}
                  onChange={(e) => updateNum('deltaFeeRatePct', e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Cap (% prem)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={feeConfig.deltaFeeCapPct}
                  onChange={(e) => updateNum('deltaFeeCapPct', e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">GST (%)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={feeConfig.deltaGstPct}
                  onChange={(e) => updateNum('deltaGstPct', e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Bybit Fees */}
          <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4">
            <h3 className="text-[13px] font-semibold text-[#e6edf3]">Bybit Options Fees</h3>
            <p className="mt-0.5 text-[11.5px] text-[#7f8ca0]">
              Formula: min(Fee % × Underlying Index, Cap % × Option Price)
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Fee (% index)</label>
                <input
                  type="number"
                  step="0.005"
                  min="0"
                  value={feeConfig.bybitFeeRatePct}
                  onChange={(e) => updateNum('bybitFeeRatePct', e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Cap (% prem)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={feeConfig.bybitFeeCapPct}
                  onChange={(e) => updateNum('bybitFeeCapPct', e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Quantity, Slippage & Protection */}
          <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4 space-y-3">
            <h3 className="text-[13px] font-semibold text-[#e6edf3]">
              Sizing, Liquidity & Stale Data Guard
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Order qty (underlying)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.001"
                  value={feeConfig.orderQtyUnderlying}
                  onChange={(e) => updateNum('orderQtyUnderlying', e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Extra cost / slippage ($)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={feeConfig.extraCostUsd}
                  onChange={(e) => updateNum('extraCostUsd', e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Min exec qty (underlying)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={feeConfig.minExecutableQty}
                  onChange={(e) => updateNum('minExecutableQty', e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Stale quote limit (sec)</label>
                <input
                  type="number"
                  step="5"
                  min="5"
                  value={feeConfig.staleThresholdSec}
                  onChange={(e) => updateNum('staleThresholdSec', e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 text-[12.5px] text-[#cbd5e1] cursor-pointer">
              <span>Enforce min executable liquidity filter</span>
              <input
                type="checkbox"
                checked={feeConfig.requireLiquidity}
                onChange={(e) => onChange({ ...feeConfig, requireLiquidity: e.target.checked })}
                className="h-4 w-4 accent-[#638bf4]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 text-[12.5px] text-[#cbd5e1] cursor-pointer">
              <span>Include negative / flat spreads in table</span>
              <input
                type="checkbox"
                checked={showAllSpreads}
                onChange={(e) => onToggleShowAllSpreads(e.target.checked)}
                className="h-4 w-4 accent-[#638bf4]"
              />
            </label>
          </div>

          {/* Exchange Limitations & Accuracy Notes */}
          {limitations.length > 0 && (
            <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4">
              <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">
                Market Structure & Accuracy Notes
              </h3>
              <ul className="mt-2 space-y-2 text-[12px] leading-relaxed text-[#8b97aa]">
                {limitations.map((note, idx) => (
                  <li key={idx}>• {note}</li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            onClick={() => onChange(DEFAULT_FEE_CONFIG)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#242e40] bg-[#111722] py-2.5 text-[13px] font-medium text-[#cbd5e1] hover:border-[#3b4b68] hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to default exchange fees
          </button>
        </div>
      </div>
    </div>
  );
}

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  history: OpportunityHistoryEntry[];
}

export function OpportunityHistoryDrawer({ open, onClose, history }: HistoryDrawerProps) {
  if (!open) return null;

  const exportCsv = () => {
    const header = [
      'Status',
      'Asset',
      'Expiry',
      'Strike',
      'Type',
      'BuyOn',
      'FirstSeen',
      'LastSeen',
      'DurationSec',
      'EntryBuy',
      'EntrySell',
      'PeakDiffUsd',
      'PeakDiffPct',
      'PeakNetEdgeUsd',
      'MaxExecQty',
    ];
    const lines = history.map((h) =>
      [
        h.active ? 'Active' : 'Closed',
        h.asset,
        h.expiryDate,
        h.strike,
        h.optionType,
        h.buyOn,
        new Date(h.firstSeenTs).toISOString(),
        new Date(h.lastSeenTs).toISOString(),
        h.durationSec,
        h.entryBuyPrice,
        h.entrySellPrice,
        h.peakDiffUsd.toFixed(2),
        h.peakDiffPct.toFixed(2),
        h.peakNetEdgeUsd.toFixed(2),
        h.maxExecutableQty.toFixed(4),
      ].join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `options-arb-history-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-[760px] flex-col border-l border-[#1f293a] bg-[#0c1017] p-5 text-[#e6edf3] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1c2433] pb-4">
          <div>
            <h2 className="text-[17px] font-bold text-white">Opportunity History</h2>
            <p className="mt-0.5 text-[12px] text-[#8b97aa]">
              Positive net-edge arbitrage windows tracked in real time across Delta and Bybit
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              disabled={history.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#232c3d] bg-[#111722] px-3 py-1.5 text-[12.5px] font-medium text-[#cbd5e1] hover:border-[#3b4b68] hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close opportunity history"
              className="rounded-lg border border-[#232c3d] bg-[#111722] p-2 text-[#94a3b8] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="terminal-scroll mt-4 flex-1 overflow-auto rounded-lg border border-[#1d2534]">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#10151e] text-[#8b97aa]">
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-left font-medium border-b border-[#1d2534]">
                  State
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-left font-medium border-b border-[#1d2534]">
                  Contract
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-left font-medium border-b border-[#1d2534]">
                  Buy on
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-right font-medium border-b border-[#1d2534]">
                  Entry Buy / Sell
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-right font-medium border-b border-[#1d2534]">
                  Peak Diff
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-right font-medium border-b border-[#1d2534]">
                  Peak Net
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-right font-medium border-b border-[#1d2534]">
                  Duration
                </th>
                <th className="sticky top-0 bg-[#10151e] px-3 py-2 text-right font-medium border-b border-[#1d2534]">
                  First seen
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#161e2b]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-[#7f8ca0]">
                    No positive net-edge opportunities recorded yet in this session.
                  </td>
                </tr>
              ) : (
                history.map((entry) => (
                  <tr
                    key={entry.id}
                    className={entry.active ? 'bg-[#0d2219]' : 'bg-[#0c1017]'}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`text-[11.5px] font-semibold ${
                          entry.active ? 'text-[#4ade80]' : 'text-[#64748b]'
                        }`}
                      >
                        {entry.active ? 'Active' : 'Closed'}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono-num">
                      <span className="font-sans font-medium text-[#e6edf3]">{entry.asset}</span>{' '}
                      <span className="text-[#94a3b8]">{entry.expiryDate}</span>{' '}
                      <span className="text-[#e6edf3]">{formatStrike(entry.strike)}</span>{' '}
                      <span
                        className={
                          entry.optionType === 'Call' ? 'text-[#4ade80]' : 'text-[#e06c55]'
                        }
                      >
                        {entry.optionType}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-[#cbd5e1]">{entry.buyOn}</td>
                    <td className="px-3 py-2 text-right font-mono-num whitespace-nowrap text-[#cbd5e1]">
                      {formatPrice(entry.entryBuyPrice)} / {formatPrice(entry.entrySellPrice)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num whitespace-nowrap text-[#4ade80]">
                      ${formatNet(entry.peakDiffUsd)} ({formatPct(entry.peakDiffPct)})
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-semibold whitespace-nowrap text-[#4ade80]">
                      ${formatNet(entry.peakNetEdgeUsd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num whitespace-nowrap text-[#cbd5e1]">
                      {formatDuration(entry.durationSec)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num whitespace-nowrap text-[#8b97aa]">
                      {formatTimeClock(entry.firstSeenTs)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  alertConfig: AlertConfig;
  onChange: (next: AlertConfig) => void;
  notificationPermission: BrowserNotificationState;
  onRequestBrowserPermission: () => Promise<void>;
  recentAlerts: TriggeredAlertLog[];
}

export function AlertsDrawer({
  open,
  onClose,
  alertConfig,
  onChange,
  notificationPermission,
  onRequestBrowserPermission,
  recentAlerts,
}: AlertsDrawerProps) {
  if (!open) return null;

  const inputCls =
    'mt-1 h-9 w-full rounded-lg border border-[#242e40] bg-[#111722] px-3 font-mono-num text-[13px] text-[#e6edf3] focus:border-[#638bf4] focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="terminal-scroll flex h-full w-full max-w-[420px] flex-col overflow-y-auto border-l border-[#1f293a] bg-[#0c1017] p-5 text-[#e6edf3] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1c2433] pb-4">
          <div>
            <h2 className="text-[17px] font-bold text-white">Real-Time Alerts</h2>
            <p className="mt-0.5 text-[12px] text-[#8b97aa]">
              Trigger sound chimes or browser alerts on high-edge opportunities
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close alerts panel"
            className="rounded-lg border border-[#232c3d] bg-[#111722] p-2 text-[#94a3b8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold text-[#e6edf3]">Sound alerts</div>
                <div className="text-[11.5px] text-[#8b97aa]">
                  Play two-tone chime when net edge exceeds threshold
                </div>
              </div>
              <input
                type="checkbox"
                checked={alertConfig.soundEnabled}
                onChange={(e) => onChange({ ...alertConfig, soundEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#638bf4] cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => playOpportunityChime()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#242e40] bg-[#141b28] px-3 py-1.5 text-[12px] font-medium text-[#cbd5e1] hover:border-[#3b4b68] hover:text-white cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Test sound chime
            </button>

            <div className="border-t border-[#1c2535] pt-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-[#e6edf3]">
                    Browser notifications
                  </div>
                  <div className="text-[11.5px] text-[#8b97aa]">
                    Permission: {notificationPermission}
                  </div>
                </div>
                {notificationPermission === 'granted' ? (
                  <input
                    type="checkbox"
                    checked={alertConfig.browserEnabled}
                    onChange={(e) =>
                      onChange({ ...alertConfig, browserEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#638bf4] cursor-pointer"
                  />
                ) : notificationPermission !== 'unsupported' ? (
                  <button
                    type="button"
                    onClick={() => void onRequestBrowserPermission()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#638bf4] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#517ae8] cursor-pointer"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    Enable
                  </button>
                ) : (
                  <span className="text-[11.5px] text-[#64748b]">Unavailable</span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 border-t border-[#1c2535] pt-3.5">
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Min Net Edge ($)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={alertConfig.minNetEdgeUsd}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 0) {
                      onChange({ ...alertConfig, minNetEdgeUsd: n });
                    }
                  }}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[#8b97aa]">Cooldown (sec)</label>
                <input
                  type="number"
                  step="5"
                  min="5"
                  value={alertConfig.cooldownSec}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 5) {
                      onChange({ ...alertConfig, cooldownSec: n });
                    }
                  }}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#1d2534] bg-[#10151e] p-4">
            <h3 className="text-[12.5px] font-semibold text-[#94a3b8]">Recent Triggered Alerts</h3>
            {recentAlerts.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#64748b]">
                No alerts triggered yet. Enable sound or browser alerts above.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2 text-[12px]">
                {recentAlerts.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 border-b border-[#1a2230] pb-2 last:border-b-0 last:pb-0"
                  >
                    <div>
                      <div className="text-[#e6edf3]">{item.summary}</div>
                      <div className="font-mono-num text-[11px] text-[#64748b]">
                        {formatTimeClock(item.ts)}
                      </div>
                    </div>
                    <span className="font-mono-num font-semibold text-[#4ade80]">
                      +${formatNet(item.netEdgeUsd)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

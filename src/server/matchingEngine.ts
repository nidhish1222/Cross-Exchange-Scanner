import { evaluateOpportunity } from '../shared/arbitrage';
import {
  ArbitrageDirection,
  ContractOrderBookResponse,
  DEFAULT_FEE_CONFIG,
  ExchangeAssetStatus,
  NormalizedContract,
  OpportunityHistoryEntry,
  ScannerSnapshot,
  SUPPORTED_ASSETS,
  SupportedAsset,
} from '../shared/types';
import { BybitAdapter } from './bybitAdapter';
import { DeltaAdapter } from './deltaAdapter';

const MAX_SPREAD_POINTS = 30;
const SPREAD_SAMPLE_INTERVAL_MS = 2_000;
const MAX_HISTORY_ENTRIES = 200;

export class MatchingEngine {
  public readonly delta: DeltaAdapter;
  public readonly bybit: BybitAdapter;

  // Matched contracts indexed by canonical key `${asset}|${expiryDate}|${strike}|${optionType}`
  private readonly contracts = new Map<string, NormalizedContract>();
  // Reverse indices for O(1) incremental tick updates without scanning the entire market
  private readonly deltaSymbolToId = new Map<string, string>();
  private readonly bybitSymbolToId = new Map<string, string>();
  private readonly lastSpreadSampleTs = new Map<string, number>();

  // Active & historical arbitrage opportunity ledger
  private readonly activeOpportunities = new Map<string, OpportunityHistoryEntry>();
  private readonly historyList: OpportunityHistoryEntry[] = [];

  private metadataInterval: NodeJS.Timeout | null = null;
  private tickerSyncInterval: NodeJS.Timeout | null = null;
  private lastManualRefreshTs = 0;

  constructor() {
    this.delta = new DeltaAdapter(
      (sym) => this.handleDeltaTick(sym),
      () => this.rebuildMatches(),
    );
    this.bybit = new BybitAdapter(
      (sym) => this.handleBybitTick(sym),
      () => this.rebuildMatches(),
    );
  }

  public async start(): Promise<void> {
    await Promise.all([this.delta.start(), this.bybit.start()]);
    this.rebuildMatches();

    // Reconcile product listings & prune expired contracts every 60 seconds
    this.metadataInterval = setInterval(() => {
      void this.refreshAllMetadata();
    }, 60_000);

    // Lightweight 15-second REST ticker verification keeps quiet illiquid contracts fresh
    // while active quotes stream tick-by-tick over WebSockets
    this.tickerSyncInterval = setInterval(() => {
      void Promise.all([this.delta.refreshTickersOnly(), this.bybit.refreshTickersOnly()]);
    }, 15_000);
  }

  public stop(): void {
    if (this.metadataInterval) clearInterval(this.metadataInterval);
    if (this.tickerSyncInterval) clearInterval(this.tickerSyncInterval);
    this.delta.stop();
    this.bybit.stop();
  }

  public async refreshAllMetadata(): Promise<void> {
    await Promise.all([
      this.delta.refreshProductsAndTickers(),
      this.bybit.refreshInstrumentsAndTickers(),
    ]);
    this.rebuildMatches();
  }

  public async manualRefresh(): Promise<{ refreshed: boolean; waitMs?: number }> {
    const now = Date.now();
    const elapsed = now - this.lastManualRefreshTs;
    if (elapsed < 3_000) {
      return { refreshed: false, waitMs: 3_000 - elapsed };
    }
    this.lastManualRefreshTs = now;
    await this.refreshAllMetadata();
    return { refreshed: true };
  }

  /**
   * Match equivalent option contracts across Delta Exchange India and Bybit
   * strictly by (asset, expiryDate, strike, optionType) and verify non-expiry.
   */
  public rebuildMatches(): void {
    const now = Date.now();
    const deltaByKey = new Map<string, string>();

    for (const prod of this.delta.products.values()) {
      if (prod.settlementMs <= now) continue;
      const key = `${prod.asset}|${prod.expiryDate}|${prod.strike}|${prod.optionType}`;
      deltaByKey.set(key, prod.symbol);
    }

    const validIds = new Set<string>();
    const matchedBybitSymbols: string[] = [];

    this.deltaSymbolToId.clear();
    this.bybitSymbolToId.clear();

    for (const inst of this.bybit.instruments.values()) {
      if (inst.deliveryMs <= now) continue;
      const key = `${inst.asset}|${inst.expiryDate}|${inst.strike}|${inst.optionType}`;
      const deltaSym = deltaByKey.get(key);
      if (!deltaSym) continue;

      const deltaProd = this.delta.products.get(deltaSym);
      if (!deltaProd) continue;

      validIds.add(key);
      matchedBybitSymbols.push(inst.symbol);
      this.deltaSymbolToId.set(deltaSym, key);
      this.bybitSymbolToId.set(inst.symbol, key);

      const dQuote = this.delta.quotes.get(deltaSym);
      const bQuote = this.bybit.quotes.get(inst.symbol);
      const existing = this.contracts.get(key);

      const settlementGapHours = Number(
        ((deltaProd.settlementMs - inst.deliveryMs) / 3_600_000).toFixed(1),
      );

      const spotPrice =
        dQuote?.spotPrice || bQuote?.indexPrice || bQuote?.underlyingPrice || existing?.spotPrice || 0;

      const normalized: NormalizedContract = {
        id: key,
        asset: inst.asset,
        expiryDate: inst.expiryDate,
        strike: inst.strike,
        optionType: inst.optionType,

        deltaSymbol: deltaProd.symbol,
        bybitSymbol: inst.symbol,
        deltaSettlementTime: deltaProd.settlementTime,
        bybitDeliveryTime: inst.deliveryTime,
        settlementGapHours,
        deltaContractValue: deltaProd.contractValue,
        deltaQuoteCurrency: deltaProd.quoteCurrency,
        bybitQuoteCurrency: inst.quoteCurrency,
        bybitSettleCurrency: inst.settleCurrency,
        deltaTakerCommissionRate: deltaProd.takerCommissionRate,

        spotPrice,
        deltaBid: dQuote?.bid ?? null,
        deltaAsk: dQuote?.ask ?? null,
        deltaBidSize: dQuote?.bidSize ?? 0,
        deltaAskSize: dQuote?.askSize ?? 0,
        deltaBidContracts: dQuote?.bidContracts ?? 0,
        deltaAskContracts: dQuote?.askContracts ?? 0,
        deltaVolume: dQuote?.volume ?? 0,
        deltaOi: dQuote?.oi ?? 0,
        deltaIv: dQuote?.iv ?? null,
        deltaUpdatedAt: dQuote?.updatedAt ?? 0,
        deltaTradingStatus: dQuote?.tradingStatus ?? deltaProd.tradingStatus,

        bybitBid: bQuote?.bid ?? null,
        bybitAsk: bQuote?.ask ?? null,
        bybitBidSize: bQuote?.bidSize ?? 0,
        bybitAskSize: bQuote?.askSize ?? 0,
        bybitVolume: bQuote?.volume ?? 0,
        bybitOi: bQuote?.oi ?? 0,
        bybitIv: bQuote?.iv ?? null,
        bybitUpdatedAt: bQuote?.updatedAt ?? 0,
        bybitStatus: inst.status,

        spreadHistory: existing?.spreadHistory ?? [],
      };

      this.contracts.set(key, normalized);
      this.recordSpreadAndHistory(normalized, now);
    }

    // Remove expired or unmatched contracts
    for (const id of this.contracts.keys()) {
      if (!validIds.has(id)) {
        this.contracts.delete(id);
        this.lastSpreadSampleTs.delete(id);
      }
    }

    // Keep Bybit WebSocket subscriptions synchronized with matched symbols
    this.bybit.syncSubscriptions(matchedBybitSymbols);
  }

  /**
   * Incremental O(1) update when a Delta WebSocket tick arrives.
   */
  private handleDeltaTick(deltaSymbol: string): void {
    const id = this.deltaSymbolToId.get(deltaSymbol);
    if (!id) return;
    const contract = this.contracts.get(id);
    const dQuote = this.delta.quotes.get(deltaSymbol);
    if (!contract || !dQuote) return;

    contract.deltaBid = dQuote.bid;
    contract.deltaAsk = dQuote.ask;
    contract.deltaBidSize = dQuote.bidSize;
    contract.deltaAskSize = dQuote.askSize;
    contract.deltaBidContracts = dQuote.bidContracts;
    contract.deltaAskContracts = dQuote.askContracts;
    contract.deltaVolume = dQuote.volume;
    contract.deltaOi = dQuote.oi;
    contract.deltaIv = dQuote.iv;
    contract.deltaUpdatedAt = dQuote.updatedAt;
    contract.deltaTradingStatus = dQuote.tradingStatus;
    if (dQuote.spotPrice > 0) {
      contract.spotPrice = dQuote.spotPrice;
    }

    this.recordSpreadAndHistory(contract, dQuote.updatedAt);
  }

  /**
   * Incremental O(1) update when a Bybit WebSocket tick arrives.
   */
  private handleBybitTick(bybitSymbol: string): void {
    const id = this.bybitSymbolToId.get(bybitSymbol);
    if (!id) return;
    const contract = this.contracts.get(id);
    const bQuote = this.bybit.quotes.get(bybitSymbol);
    if (!contract || !bQuote) return;

    contract.bybitBid = bQuote.bid;
    contract.bybitAsk = bQuote.ask;
    contract.bybitBidSize = bQuote.bidSize;
    contract.bybitAskSize = bQuote.askSize;
    contract.bybitVolume = bQuote.volume;
    contract.bybitOi = bQuote.oi;
    contract.bybitIv = bQuote.iv;
    contract.bybitUpdatedAt = bQuote.updatedAt;
    if (contract.spotPrice <= 0 && (bQuote.indexPrice > 0 || bQuote.underlyingPrice > 0)) {
      contract.spotPrice = bQuote.indexPrice || bQuote.underlyingPrice;
    }

    this.recordSpreadAndHistory(contract, bQuote.updatedAt);
  }

  private recordSpreadAndHistory(contract: NormalizedContract, now: number): void {
    const primaryDiff =
      contract.deltaAsk !== null && contract.bybitBid !== null
        ? Number((contract.bybitBid - contract.deltaAsk).toFixed(4))
        : null;
    const reverseDiff =
      contract.bybitAsk !== null && contract.deltaBid !== null
        ? Number((contract.deltaBid - contract.bybitAsk).toFixed(4))
        : null;

    if (primaryDiff !== null || reverseDiff !== null) {
      const lastTs = this.lastSpreadSampleTs.get(contract.id) ?? 0;
      if (now - lastTs >= SPREAD_SAMPLE_INTERVAL_MS) {
        this.lastSpreadSampleTs.set(contract.id, now);
        contract.spreadHistory.push({
          ts: now,
          diffUsd: primaryDiff ?? 0,
          revDiffUsd: reverseDiff ?? 0,
        });
        if (contract.spreadHistory.length > MAX_SPREAD_POINTS) {
          contract.spreadHistory.shift();
        }
      }
    }

    // Track positive net-edge opportunities in server-side ledger for both directions
    for (const direction of ['delta_to_bybit', 'bybit_to_delta'] as ArbitrageDirection[]) {
      const oppKey = `${contract.id}|${direction}`;
      const evaluated = evaluateOpportunity(contract, direction, DEFAULT_FEE_CONFIG, now);
      const isPositiveOpportunity =
        evaluated.hasQuotes &&
        !evaluated.isStale &&
        evaluated.maxExecutableQty > 0 &&
        evaluated.netEdgeUsd !== null &&
        evaluated.netEdgeUsd > 0;

      const active = this.activeOpportunities.get(oppKey);

      if (isPositiveOpportunity && evaluated.buyPrice !== null && evaluated.sellPrice !== null && evaluated.grossDiffUsd !== null && evaluated.diffPct !== null && evaluated.netEdgeUsd !== null) {
        if (!active) {
          const entry: OpportunityHistoryEntry = {
            id: `${oppKey}|${now}`,
            contractId: contract.id,
            asset: contract.asset,
            expiryDate: contract.expiryDate,
            strike: contract.strike,
            optionType: contract.optionType,
            direction,
            buyOn: evaluated.buyOn,
            firstSeenTs: now,
            lastSeenTs: now,
            durationSec: 0,
            peakDiffUsd: evaluated.grossDiffUsd,
            peakDiffPct: evaluated.diffPct,
            peakNetEdgeUsd: evaluated.netEdgeUsd,
            entryBuyPrice: evaluated.buyPrice,
            entrySellPrice: evaluated.sellPrice,
            latestBuyPrice: evaluated.buyPrice,
            latestSellPrice: evaluated.sellPrice,
            maxExecutableQty: evaluated.maxExecutableQty,
            active: true,
          };
          this.activeOpportunities.set(oppKey, entry);
          this.historyList.unshift(entry);
          if (this.historyList.length > MAX_HISTORY_ENTRIES) {
            this.historyList.pop();
          }
        } else {
          active.lastSeenTs = now;
          active.durationSec = Math.round((now - active.firstSeenTs) / 1000);
          active.latestBuyPrice = evaluated.buyPrice;
          active.latestSellPrice = evaluated.sellPrice;
          active.maxExecutableQty = Math.max(active.maxExecutableQty, evaluated.maxExecutableQty);
          if (evaluated.grossDiffUsd > active.peakDiffUsd) {
            active.peakDiffUsd = evaluated.grossDiffUsd;
          }
          if (evaluated.diffPct > active.peakDiffPct) {
            active.peakDiffPct = evaluated.diffPct;
          }
          if (evaluated.netEdgeUsd > active.peakNetEdgeUsd) {
            active.peakNetEdgeUsd = evaluated.netEdgeUsd;
          }
        }
      } else if (active) {
        active.active = false;
        active.lastSeenTs = now;
        active.durationSec = Math.round((now - active.firstSeenTs) / 1000);
        this.activeOpportunities.delete(oppKey);
      }
    }
  }

  public getSnapshot(): ScannerSnapshot {
    const now = Date.now();
    // Prune any expired contracts in-place before emitting snapshot
    for (const [id, c] of this.contracts.entries()) {
      const dMs = Date.parse(c.deltaSettlementTime);
      const bMs = Date.parse(c.bybitDeliveryTime);
      if ((Number.isFinite(dMs) && dMs <= now) || (Number.isFinite(bMs) && bMs <= now)) {
        this.contracts.delete(id);
      }
    }

    const matchedByAsset = new Map<SupportedAsset, number>();
    for (const asset of SUPPORTED_ASSETS) matchedByAsset.set(asset, 0);
    for (const c of this.contracts.values()) {
      matchedByAsset.set(c.asset, (matchedByAsset.get(c.asset) || 0) + 1);
    }

    // Order matches screenshot: XAUT, BTC, ETH (Delta then Bybit per asset)
    const displayOrder: SupportedAsset[] = ['XAUT', 'BTC', 'ETH'];
    const exchangeStatuses: ExchangeAssetStatus[] = [];

    for (const asset of displayOrder) {
      exchangeStatuses.push({
        exchange: 'Delta',
        asset,
        contractCount: this.delta.getAssetContractCount(asset),
        matchedCount: matchedByAsset.get(asset) || 0,
        status: this.delta.getAssetStatus(asset),
        wsConnected: this.delta.wsStatus === 'connected',
        lastUpdateTs: this.delta.assetLastUpdate.get(asset) ?? null,
        lastError: this.delta.assetErrors.get(asset) ?? null,
      });
      exchangeStatuses.push({
        exchange: 'Bybit',
        asset,
        contractCount: this.bybit.getAssetContractCount(asset),
        matchedCount: matchedByAsset.get(asset) || 0,
        status: this.bybit.getAssetStatus(asset),
        wsConnected: this.bybit.wsStatus === 'connected',
        lastUpdateTs: this.bybit.assetLastUpdate.get(asset) ?? null,
        lastError: this.bybit.assetErrors.get(asset) ?? null,
      });
    }

    // Update live duration for active opportunity history entries
    for (const entry of this.activeOpportunities.values()) {
      entry.durationSec = Math.round((now - entry.firstSeenTs) / 1000);
    }

    return {
      serverTime: now,
      exchangeStatuses,
      deltaWsStatus: this.delta.wsStatus,
      bybitWsStatus: this.bybit.wsStatus,
      deltaLastTickTs: this.delta.lastTickTs,
      bybitLastTickTs: this.bybit.lastTickTs,
      totalDeltaMessages: this.delta.totalMessages,
      totalBybitMessages: this.bybit.totalMessages,
      contracts: Array.from(this.contracts.values()),
      history: this.historyList.slice(0, 120),
      limitations: [
        'Settlement Window Offset: Delta Exchange India BTC/ETH options settle at 12:00 UTC (XAUT at 16:00 UTC), whereas Bybit options settle at 08:00 UTC on the same expiry date (+4h / +8h pin-risk window).',
        'Quote & Settlement Basis: Delta Exchange India quotes in USD while Bybit V5 options quote and settle in USDT; 1 USD ≈ 1 USDT parity is assumed for spread display.',
        'Order Book Depth: Main scanner table evaluates top-of-book (L1) bid/ask liquidity normalized to underlying units; click any contract row to inspect live L2 depth from both exchanges.',
      ],
    };
  }

  public async getContractOrderBook(
    deltaSymbol: string,
    bybitSymbol: string,
  ): Promise<ContractOrderBookResponse> {
    const spec = this.delta.products.get(deltaSymbol);
    const [deltaBook, bybitBook] = await Promise.all([
      this.delta.fetchL2Orderbook(deltaSymbol),
      this.bybit.fetchL2Orderbook(bybitSymbol),
    ]);
    return {
      deltaSymbol,
      bybitSymbol,
      fetchedAt: Date.now(),
      deltaContractValue: spec?.contractValue ?? 0.001,
      delta: deltaBook,
      bybit: bybitBook,
    };
  }
}

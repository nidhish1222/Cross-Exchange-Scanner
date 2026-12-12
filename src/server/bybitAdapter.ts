import WebSocket from 'ws';
import {
  ConnectionState,
  OptionType,
  OrderBookLevel,
  SUPPORTED_ASSETS,
  SupportedAsset,
} from '../shared/types';

export interface BybitInstrumentSpec {
  symbol: string;
  asset: SupportedAsset;
  optionType: OptionType;
  strike: number;
  expiryDate: string; // YYYY-MM-DD
  deliveryTime: string; // ISO UTC
  deliveryMs: number;
  quoteCurrency: string;
  settleCurrency: string;
  status: string;
}

export interface BybitQuoteState {
  symbol: string;
  asset: SupportedAsset;
  bid: number | null;
  ask: number | null;
  bidSize: number; // underlying units
  askSize: number; // underlying units
  volume: number;
  oi: number;
  underlyingPrice: number;
  indexPrice: number;
  markPrice: number | null;
  iv: number | null;
  updatedAt: number;
}

const BYBIT_REST_URL = process.env.BYBIT_REST_URL || 'https://api.bybit.com';
const BYBIT_WS_URL = process.env.BYBIT_WS_URL || 'wss://stream.bybit.com/v5/public/option';
const SYMBOL_REGEX = /^[A-Z0-9-]+$/;
const MAX_TOPICS_PER_SOCKET = 240;

function parsePositive(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseNonNeg(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

interface BybitShard {
  id: number;
  ws: WebSocket | null;
  topics: string[];
  status: ConnectionState;
  pingTimer: NodeJS.Timeout | null;
  reconnectTimer: NodeJS.Timeout | null;
  reconnectAttempt: number;
  lastActivityTs: number;
}

export class BybitAdapter {
  public readonly instruments = new Map<string, BybitInstrumentSpec>();
  public readonly quotes = new Map<string, BybitQuoteState>();
  public readonly assetErrors = new Map<SupportedAsset, string | null>();
  public readonly assetLastUpdate = new Map<SupportedAsset, number | null>();

  public lastTickTs: number | null = null;
  public totalMessages = 0;

  private shards: BybitShard[] = [];
  private subscribedSymbolsKey = '';
  private destroyed = false;
  private onQuoteUpdate: (symbol: string, asset: SupportedAsset) => void;
  private onInstrumentsRefreshed: () => void;

  constructor(
    onQuoteUpdate: (symbol: string, asset: SupportedAsset) => void,
    onInstrumentsRefreshed: () => void,
  ) {
    this.onQuoteUpdate = onQuoteUpdate;
    this.onInstrumentsRefreshed = onInstrumentsRefreshed;
    for (const asset of SUPPORTED_ASSETS) {
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, null);
    }
  }

  public get wsStatus(): ConnectionState {
    if (this.shards.length === 0) return 'connecting';
    const connectedCount = this.shards.filter((s) => s.status === 'connected').length;
    if (connectedCount === this.shards.length) return 'connected';
    if (connectedCount > 0 || this.shards.some((s) => s.status === 'connecting')) {
      return 'connecting';
    }
    return 'disconnected';
  }

  public async start(): Promise<void> {
    await this.refreshInstrumentsAndTickers();
  }

  public stop(): void {
    this.destroyed = true;
    this.closeAllShards();
  }

  public getAssetContractCount(asset: SupportedAsset): number {
    const now = Date.now();
    let count = 0;
    for (const inst of this.instruments.values()) {
      if (inst.asset === asset && inst.deliveryMs > now) {
        count++;
      }
    }
    return count;
  }

  public getAssetStatus(asset: SupportedAsset): ConnectionState {
    if (this.wsStatus === 'connected' && !this.assetErrors.get(asset)) {
      return 'connected';
    }
    if (this.wsStatus === 'connecting') return 'connecting';
    const lastUpd = this.assetLastUpdate.get(asset);
    if (lastUpd && Date.now() - lastUpd < 30_000 && !this.assetErrors.get(asset)) {
      return 'connecting';
    }
    return 'disconnected';
  }

  public async refreshInstrumentsAndTickers(): Promise<void> {
    await Promise.all(SUPPORTED_ASSETS.map((asset) => this.fetchAssetData(asset)));
    this.onInstrumentsRefreshed();
  }

  public async refreshTickersOnly(): Promise<void> {
    await Promise.all(SUPPORTED_ASSETS.map((asset) => this.fetchAssetTickers(asset)));
  }

  private async fetchAssetData(asset: SupportedAsset): Promise<void> {
    try {
      const allInstruments: Array<Record<string, any>> = [];
      let cursor = '';
      let pages = 0;

      do {
        const url = `${BYBIT_REST_URL}/v5/market/instruments-info?category=option&baseCoin=${asset}&limit=1000${
          cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
        }`;
        const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
        if (!res.ok) throw new Error(`Bybit instruments HTTP ${res.status}`);
        const json = (await res.json()) as {
          retCode?: number;
          retMsg?: string;
          result?: { list?: Array<Record<string, any>>; nextPageCursor?: string };
        };
        if (json.retCode !== 0) {
          throw new Error(`Bybit instruments err ${json.retCode}: ${json.retMsg}`);
        }
        allInstruments.push(...(json.result?.list || []));
        cursor = json.result?.nextPageCursor || '';
        pages++;
      } while (cursor && pages < 5);

      const tickRes = await fetch(
        `${BYBIT_REST_URL}/v5/market/tickers?category=option&baseCoin=${asset}`,
        { signal: AbortSignal.timeout(12_000) },
      );
      if (!tickRes.ok) throw new Error(`Bybit tickers HTTP ${tickRes.status}`);
      const tickJson = (await tickRes.json()) as {
        retCode?: number;
        retMsg?: string;
        result?: { list?: Array<Record<string, any>> };
      };
      if (tickJson.retCode !== 0) {
        throw new Error(`Bybit tickers err ${tickJson.retCode}: ${tickJson.retMsg}`);
      }

      const now = Date.now();
      const activeSymbols = new Set<string>();

      for (const raw of allInstruments) {
        const symbol = String(raw.symbol || '');
        const deliveryMs = Number(raw.deliveryTime);
        if (!symbol || !Number.isFinite(deliveryMs) || deliveryMs <= now) continue;

        const parts = symbol.split('-');
        const strike = Number(parts[2]);
        const optionsType = String(raw.optionsType || '');
        const optionType: OptionType | null =
          optionsType === 'Call' || parts[3] === 'C'
            ? 'Call'
            : optionsType === 'Put' || parts[3] === 'P'
              ? 'Put'
              : null;

        if (!optionType || !Number.isFinite(strike) || strike <= 0) continue;

        const deliveryIso = new Date(deliveryMs).toISOString();
        const spec: BybitInstrumentSpec = {
          symbol,
          asset,
          optionType,
          strike,
          expiryDate: deliveryIso.slice(0, 10),
          deliveryTime: deliveryIso,
          deliveryMs,
          quoteCurrency: String(raw.quoteCoin || 'USDT'),
          settleCurrency: String(raw.settleCoin || 'USDT'),
          status: String(raw.status || 'Trading'),
        };
        this.instruments.set(symbol, spec);
        activeSymbols.add(symbol);
      }

      // Prune expired / delisted
      for (const [sym, inst] of this.instruments.entries()) {
        if (inst.asset === asset && (!activeSymbols.has(sym) || inst.deliveryMs <= now)) {
          this.instruments.delete(sym);
          this.quotes.delete(sym);
        }
      }

      this.ingestRestTickers(asset, tickJson.result?.list || [], now);
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, now);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bybit REST error';
      this.assetErrors.set(asset, msg);
    }
  }

  private async fetchAssetTickers(asset: SupportedAsset): Promise<void> {
    try {
      const tickRes = await fetch(
        `${BYBIT_REST_URL}/v5/market/tickers?category=option&baseCoin=${asset}`,
        { signal: AbortSignal.timeout(10_000) },
      );
      if (!tickRes.ok) throw new Error(`Bybit tickers HTTP ${tickRes.status}`);
      const tickJson = (await tickRes.json()) as {
        retCode?: number;
        retMsg?: string;
        result?: { list?: Array<Record<string, any>> };
      };
      if (tickJson.retCode !== 0) {
        throw new Error(`Bybit tickers err ${tickJson.retCode}: ${tickJson.retMsg}`);
      }
      const now = Date.now();
      this.ingestRestTickers(asset, tickJson.result?.list || [], now);
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, now);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bybit REST ticker error';
      this.assetErrors.set(asset, msg);
    }
  }

  private ingestRestTickers(
    asset: SupportedAsset,
    rows: Array<Record<string, any>>,
    now: number,
  ): void {
    for (const raw of rows) {
      const symbol = String(raw.symbol || '');
      if (!this.instruments.has(symbol)) continue;

      const quote: BybitQuoteState = {
        symbol,
        asset,
        bid: parsePositive(raw.bid1Price),
        ask: parsePositive(raw.ask1Price),
        bidSize: parseNonNeg(raw.bid1Size),
        askSize: parseNonNeg(raw.ask1Size),
        volume: parseNonNeg(raw.volume24h),
        oi: parseNonNeg(raw.openInterest),
        underlyingPrice: parseNonNeg(raw.underlyingPrice),
        indexPrice: parseNonNeg(raw.indexPrice),
        markPrice: parsePositive(raw.markPrice),
        iv: parsePositive(raw.markIv),
        updatedAt: now,
      };
      this.quotes.set(symbol, quote);
      this.onQuoteUpdate(symbol, asset);
    }
  }

  /**
   * Subscribe to live WebSocket ticker streams for all matched Bybit symbols,
   * sharded cleanly across connections to respect Bybit's per-socket limits.
   */
  public syncSubscriptions(matchedBybitSymbols: string[]): void {
    const sorted = [...new Set(matchedBybitSymbols)].sort();
    const key = sorted.join(',');
    if (key === this.subscribedSymbolsKey && this.shards.length > 0) {
      return;
    }
    this.subscribedSymbolsKey = key;
    this.closeAllShards();

    if (sorted.length === 0 || this.destroyed) return;

    const allTopics = sorted.map((sym) => `tickers.${sym}`);
    let shardId = 0;
    for (let i = 0; i < allTopics.length; i += MAX_TOPICS_PER_SOCKET) {
      const topics = allTopics.slice(i, i + MAX_TOPICS_PER_SOCKET);
      const shard: BybitShard = {
        id: shardId++,
        ws: null,
        topics,
        status: 'connecting',
        pingTimer: null,
        reconnectTimer: null,
        reconnectAttempt: 0,
        lastActivityTs: Date.now(),
      };
      this.shards.push(shard);
      this.connectShard(shard);
    }
  }

  private closeAllShards(): void {
    for (const shard of this.shards) {
      if (shard.pingTimer) clearInterval(shard.pingTimer);
      if (shard.reconnectTimer) clearTimeout(shard.reconnectTimer);
      if (shard.ws) {
        shard.ws.removeAllListeners();
        shard.ws.on('error', () => {});
        shard.ws.terminate();
      }
    }
    this.shards = [];
  }

  private connectShard(shard: BybitShard): void {
    if (this.destroyed) return;
    if (shard.ws) {
      shard.ws.removeAllListeners();
      shard.ws.on('error', () => {});
      shard.ws.terminate();
      shard.ws = null;
    }
    if (shard.pingTimer) clearInterval(shard.pingTimer);

    shard.status = 'connecting';
    const ws = new WebSocket(BYBIT_WS_URL);
    shard.ws = ws;

    ws.on('open', () => {
      shard.status = 'connected';
      shard.reconnectAttempt = 0;
      shard.lastActivityTs = Date.now();

      // Send subscriptions in chunks of 10 spaced slightly to avoid flooding Bybit WS
      const chunkSize = 10;
      for (let i = 0; i < shard.topics.length; i += chunkSize) {
        const batch = shard.topics.slice(i, i + chunkSize);
        const delay = Math.floor(i / chunkSize) * 35;
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'subscribe', args: batch }));
          }
        }, delay);
      }

      shard.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ op: 'ping' }));
        }
        if (Date.now() - shard.lastActivityTs > 45_000) {
          shard.status = 'disconnected';
          this.connectShard(shard);
        }
      }, 20_000);
    });

    ws.on('message', (rawBuf) => {
      try {
        const msg = JSON.parse(rawBuf.toString()) as Record<string, any>;
        const now = Date.now();
        shard.lastActivityTs = now;

        if (msg.op === 'pong' || msg.op === 'subscribe') return;
        if (typeof msg.topic !== 'string' || !msg.topic.startsWith('tickers.') || !msg.data) {
          return;
        }

        const data = msg.data as Record<string, any>;
        const symbol = String(data.symbol || msg.topic.slice('tickers.'.length));
        const spec = this.instruments.get(symbol);
        if (!spec) return;

        const prev = this.quotes.get(symbol);
        const bid =
          data.bidPrice !== undefined ? parsePositive(data.bidPrice) : (prev?.bid ?? null);
        const ask =
          data.askPrice !== undefined ? parsePositive(data.askPrice) : (prev?.ask ?? null);
        const bidSize =
          data.bidSize !== undefined ? parseNonNeg(data.bidSize) : (prev?.bidSize ?? 0);
        const askSize =
          data.askSize !== undefined ? parseNonNeg(data.askSize) : (prev?.askSize ?? 0);

        const quote: BybitQuoteState = {
          symbol,
          asset: spec.asset,
          bid,
          ask,
          bidSize,
          askSize,
          volume:
            data.volume24h !== undefined ? parseNonNeg(data.volume24h) : (prev?.volume ?? 0),
          oi:
            data.openInterest !== undefined ? parseNonNeg(data.openInterest) : (prev?.oi ?? 0),
          underlyingPrice:
            data.underlyingPrice !== undefined
              ? parseNonNeg(data.underlyingPrice)
              : (prev?.underlyingPrice ?? 0),
          indexPrice:
            data.indexPrice !== undefined
              ? parseNonNeg(data.indexPrice)
              : (prev?.indexPrice ?? 0),
          markPrice:
            data.markPrice !== undefined
              ? parsePositive(data.markPrice)
              : (prev?.markPrice ?? null),
          iv: data.markIv !== undefined ? parsePositive(data.markIv) : (prev?.iv ?? null),
          updatedAt: now,
        };

        this.quotes.set(symbol, quote);
        this.lastTickTs = now;
        this.totalMessages++;
        this.assetLastUpdate.set(spec.asset, now);
        this.assetErrors.set(spec.asset, null);
        this.onQuoteUpdate(symbol, spec.asset);
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on('close', () => {
      shard.status = 'disconnected';
      if (shard.pingTimer) clearInterval(shard.pingTimer);
      this.scheduleShardReconnect(shard);
    });

    ws.on('error', () => {
      shard.status = 'disconnected';
    });
  }

  private scheduleShardReconnect(shard: BybitShard): void {
    if (this.destroyed || !this.shards.includes(shard)) return;
    if (shard.reconnectTimer) clearTimeout(shard.reconnectTimer);
    const delayMs = Math.min(30_000, 1500 * Math.pow(1.6, shard.reconnectAttempt));
    shard.reconnectAttempt++;
    shard.reconnectTimer = setTimeout(() => {
      if (this.shards.includes(shard)) {
        this.connectShard(shard);
      }
    }, delayMs);
  }

  public async fetchL2Orderbook(symbol: string): Promise<{
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    error?: string;
  }> {
    if (!SYMBOL_REGEX.test(symbol)) {
      return { bids: [], asks: [], error: 'Invalid Bybit symbol' };
    }
    try {
      const res = await fetch(
        `${BYBIT_REST_URL}/v5/market/orderbook?category=option&symbol=${encodeURIComponent(symbol)}&limit=25`,
        { signal: AbortSignal.timeout(8_000) },
      );
      if (!res.ok) {
        return { bids: [], asks: [], error: `Bybit L2 HTTP ${res.status}` };
      }
      const json = (await res.json()) as {
        retCode?: number;
        retMsg?: string;
        result?: {
          b?: Array<[string, string]>;
          a?: Array<[string, string]>;
        };
      };
      if (json.retCode !== 0) {
        return { bids: [], asks: [], error: `Bybit L2 err ${json.retCode}: ${json.retMsg}` };
      }
      const bids: OrderBookLevel[] = (json.result?.b || []).slice(0, 12).map(([p, s]) => ({
        price: Number(p),
        size: Number(s),
      }));
      const asks: OrderBookLevel[] = (json.result?.a || []).slice(0, 12).map(([p, s]) => ({
        price: Number(p),
        size: Number(s),
      }));
      return { bids, asks };
    } catch (err) {
      return {
        bids: [],
        asks: [],
        error: err instanceof Error ? err.message : 'Bybit L2 fetch failed',
      };
    }
  }
}

import WebSocket from 'ws';
import {
  ConnectionState,
  OptionType,
  OrderBookLevel,
  SUPPORTED_ASSETS,
  SupportedAsset,
} from '../shared/types';

export interface DeltaProductSpec {
  id: number;
  symbol: string;
  asset: SupportedAsset;
  optionType: OptionType;
  strike: number;
  expiryDate: string; // YYYY-MM-DD
  settlementTime: string; // ISO UTC
  settlementMs: number;
  contractValue: number;
  quoteCurrency: string;
  settleCurrency: string;
  takerCommissionRate: number;
  tradingStatus: string;
}

export interface DeltaQuoteState {
  symbol: string;
  asset: SupportedAsset;
  bid: number | null;
  ask: number | null;
  bidContracts: number;
  askContracts: number;
  bidSize: number; // underlying units
  askSize: number; // underlying units
  volume: number;
  oi: number;
  spotPrice: number;
  markPrice: number | null;
  iv: number | null;
  tradingStatus: string;
  updatedAt: number;
}

const SUPPORTED_SET = new Set<string>(SUPPORTED_ASSETS);
const DELTA_REST_URL = process.env.DELTA_REST_URL || 'https://api.india.delta.exchange';
const DELTA_WS_URL = process.env.DELTA_WS_URL || 'wss://socket.india.delta.exchange';
const SYMBOL_REGEX = /^[A-Z0-9-]+$/;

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

export class DeltaAdapter {
  public readonly products = new Map<string, DeltaProductSpec>();
  public readonly quotes = new Map<string, DeltaQuoteState>();
  public readonly assetErrors = new Map<SupportedAsset, string | null>();
  public readonly assetLastUpdate = new Map<SupportedAsset, number | null>();

  public wsStatus: ConnectionState = 'connecting';
  public lastTickTs: number | null = null;
  public lastHeartbeatTs: number | null = null;
  public totalMessages = 0;

  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private destroyed = false;
  private onQuoteUpdate: (symbol: string, asset: SupportedAsset) => void;
  private onProductsRefreshed: () => void;

  constructor(
    onQuoteUpdate: (symbol: string, asset: SupportedAsset) => void,
    onProductsRefreshed: () => void,
  ) {
    this.onQuoteUpdate = onQuoteUpdate;
    this.onProductsRefreshed = onProductsRefreshed;
    for (const asset of SUPPORTED_ASSETS) {
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, null);
    }
  }

  public async start(): Promise<void> {
    await this.refreshProductsAndTickers();
    this.connectWs();
  }

  public stop(): void {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.on('error', () => {});
      this.ws.terminate();
      this.ws = null;
    }
  }

  public getAssetContractCount(asset: SupportedAsset): number {
    const now = Date.now();
    let count = 0;
    for (const prod of this.products.values()) {
      if (prod.asset === asset && prod.settlementMs > now) {
        count++;
      }
    }
    return count;
  }

  public getAssetStatus(asset: SupportedAsset): ConnectionState {
    if (this.wsStatus === 'connected' && !this.assetErrors.get(asset)) {
      return 'connected';
    }
    if (this.wsStatus === 'connecting') {
      return 'connecting';
    }
    if (this.assetLastUpdate.get(asset) && Date.now() - (this.assetLastUpdate.get(asset) || 0) < 30_000) {
      return 'connecting';
    }
    return 'disconnected';
  }

  public async refreshProductsAndTickers(): Promise<void> {
    await Promise.all(SUPPORTED_ASSETS.map((asset) => this.fetchAssetData(asset)));
    this.onProductsRefreshed();
  }

  public async refreshTickersOnly(): Promise<void> {
    await Promise.all(SUPPORTED_ASSETS.map((asset) => this.fetchAssetTickers(asset)));
  }

  private async fetchAssetData(asset: SupportedAsset): Promise<void> {
    try {
      const [prodRes, tickRes] = await Promise.all([
        fetch(
          `${DELTA_REST_URL}/v2/products?contract_types=call_options,put_options&underlying_asset_symbols=${asset}&states=live`,
          { signal: AbortSignal.timeout(12_000) },
        ),
        fetch(
          `${DELTA_REST_URL}/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${asset}`,
          { signal: AbortSignal.timeout(12_000) },
        ),
      ]);

      if (!prodRes.ok) {
        throw new Error(`Delta products HTTP ${prodRes.status}`);
      }
      if (!tickRes.ok) {
        throw new Error(`Delta tickers HTTP ${tickRes.status}`);
      }

      const prodJson = (await prodRes.json()) as { result?: Array<Record<string, any>> };
      const tickJson = (await tickRes.json()) as { result?: Array<Record<string, any>> };

      const now = Date.now();
      const activeSymbols = new Set<string>();

      for (const raw of prodJson.result || []) {
        const symbol = String(raw.symbol || '');
        const settlementTime = String(raw.settlement_time || '');
        const settlementMs = Date.parse(settlementTime);
        const strike = Number(raw.strike_price);
        if (!symbol || !Number.isFinite(settlementMs) || settlementMs <= now || !Number.isFinite(strike) || strike <= 0) {
          continue;
        }
        const contractType = String(raw.contract_type || '');
        if (contractType !== 'call_options' && contractType !== 'put_options') continue;

        const spec: DeltaProductSpec = {
          id: Number(raw.id) || 0,
          symbol,
          asset,
          optionType: contractType === 'call_options' ? 'Call' : 'Put',
          strike,
          expiryDate: settlementTime.slice(0, 10),
          settlementTime,
          settlementMs,
          contractValue: parsePositive(raw.contract_value) ?? (asset === 'ETH' ? 0.01 : 0.001),
          quoteCurrency: String(raw.quoting_asset?.symbol || 'USD'),
          settleCurrency: String(raw.settling_asset?.symbol || 'USD'),
          takerCommissionRate: parseNonNeg(raw.taker_commission_rate) || 0.0001,
          tradingStatus: String(raw.trading_status || 'operational'),
        };
        this.products.set(symbol, spec);
        activeSymbols.add(symbol);
      }

      // Prune expired / delisted products for this asset
      for (const [sym, prod] of this.products.entries()) {
        if (prod.asset === asset && (!activeSymbols.has(sym) || prod.settlementMs <= now)) {
          this.products.delete(sym);
          this.quotes.delete(sym);
        }
      }

      this.ingestTickers(asset, tickJson.result || [], now);
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, now);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown Delta REST error';
      this.assetErrors.set(asset, msg);
    }
  }

  private async fetchAssetTickers(asset: SupportedAsset): Promise<void> {
    try {
      const tickRes = await fetch(
        `${DELTA_REST_URL}/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${asset}`,
        { signal: AbortSignal.timeout(10_000) },
      );
      if (!tickRes.ok) {
        throw new Error(`Delta tickers HTTP ${tickRes.status}`);
      }
      const tickJson = (await tickRes.json()) as { result?: Array<Record<string, any>> };
      const now = Date.now();
      this.ingestTickers(asset, tickJson.result || [], now);
      this.assetErrors.set(asset, null);
      this.assetLastUpdate.set(asset, now);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delta REST ticker error';
      this.assetErrors.set(asset, msg);
    }
  }

  private ingestTickers(asset: SupportedAsset, rows: Array<Record<string, any>>, now: number): void {
    for (const raw of rows) {
      const symbol = String(raw.symbol || '');
      const spec = this.products.get(symbol);
      if (!spec) continue;

      const q = raw.quotes || {};
      const bid = parsePositive(q.best_bid);
      const ask = parsePositive(q.best_ask);
      const bidContracts = parseNonNeg(q.bid_size);
      const askContracts = parseNonNeg(q.ask_size);
      const contractValue = parsePositive(raw.contract_value) ?? spec.contractValue;

      const quote: DeltaQuoteState = {
        symbol,
        asset,
        bid,
        ask,
        bidContracts,
        askContracts,
        bidSize: bidContracts * contractValue,
        askSize: askContracts * contractValue,
        volume: parseNonNeg(raw.volume),
        oi: parseNonNeg(raw.oi),
        spotPrice: parseNonNeg(raw.spot_price),
        markPrice: parsePositive(raw.mark_price),
        iv: parsePositive(q.mark_iv ?? raw.mark_vol),
        tradingStatus: String(raw.product_trading_status || spec.tradingStatus || 'operational'),
        updatedAt: now,
      };
      this.quotes.set(symbol, quote);
      this.onQuoteUpdate(symbol, asset);
    }
  }

  private connectWs(): void {
    if (this.destroyed) return;
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.on('error', () => {});
      this.ws.terminate();
      this.ws = null;
    }

    this.wsStatus = 'connecting';
    const ws = new WebSocket(DELTA_WS_URL);
    this.ws = ws;

    ws.on('open', () => {
      this.wsStatus = 'connected';
      this.reconnectAttempt = 0;
      this.lastHeartbeatTs = Date.now();

      ws.send(JSON.stringify({ type: 'enable_heartbeat' }));
      ws.send(
        JSON.stringify({
          type: 'subscribe',
          payload: {
            channels: [{ name: 'v2/ticker', symbols: ['call_options', 'put_options'] }],
          },
        }),
      );
      this.startWatchdog();
    });

    ws.on('message', (rawBuf) => {
      try {
        const msg = JSON.parse(rawBuf.toString()) as Record<string, any>;
        const now = Date.now();
        this.lastHeartbeatTs = now;

        if (msg.type === 'heartbeat') {
          return;
        }
        if (msg.type !== 'v2/ticker') {
          return;
        }

        const asset = String(msg.underlying_asset_symbol || '');
        if (!SUPPORTED_SET.has(asset)) return;

        const symbol = String(msg.symbol || '');
        const spec = this.products.get(symbol);
        if (!spec) return;

        const q = msg.quotes || {};
        const bid = parsePositive(q.best_bid);
        const ask = parsePositive(q.best_ask);
        const bidContracts = parseNonNeg(q.bid_size);
        const askContracts = parseNonNeg(q.ask_size);
        const contractValue = parsePositive(msg.contract_value) ?? spec.contractValue;

        const typedAsset = asset as SupportedAsset;
        const quote: DeltaQuoteState = {
          symbol,
          asset: typedAsset,
          bid,
          ask,
          bidContracts,
          askContracts,
          bidSize: bidContracts * contractValue,
          askSize: askContracts * contractValue,
          volume: parseNonNeg(msg.volume),
          oi: parseNonNeg(msg.oi),
          spotPrice: parseNonNeg(msg.spot_price),
          markPrice: parsePositive(msg.mark_price),
          iv: parsePositive(q.mark_iv ?? msg.mark_vol),
          tradingStatus: String(msg.product_trading_status || spec.tradingStatus || 'operational'),
          updatedAt: now,
        };

        this.quotes.set(symbol, quote);
        this.lastTickTs = now;
        this.totalMessages++;
        this.assetLastUpdate.set(typedAsset, now);
        this.assetErrors.set(typedAsset, null);
        this.onQuoteUpdate(symbol, typedAsset);
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on('close', () => {
      this.wsStatus = 'disconnected';
      this.scheduleReconnect();
    });

    ws.on('error', () => {
      this.wsStatus = 'disconnected';
    });
  }

  private startWatchdog(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (this.destroyed) return;
      const lastActivity = this.lastHeartbeatTs || 0;
      if (Date.now() - lastActivity > 40_000) {
        this.wsStatus = 'disconnected';
        this.connectWs();
      }
    }, 10_000);
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delayMs = Math.min(30_000, 1500 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => {
      this.connectWs();
    }, delayMs);
  }

  public async fetchL2Orderbook(symbol: string): Promise<{
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    error?: string;
  }> {
    if (!SYMBOL_REGEX.test(symbol)) {
      return { bids: [], asks: [], error: 'Invalid Delta symbol' };
    }
    const spec = this.products.get(symbol);
    const cv = spec?.contractValue ?? 0.001;
    try {
      const res = await fetch(
        `${DELTA_REST_URL}/v2/l2orderbook/${encodeURIComponent(symbol)}`,
        { signal: AbortSignal.timeout(8_000) },
      );
      if (!res.ok) {
        return { bids: [], asks: [], error: `Delta L2 HTTP ${res.status}` };
      }
      const json = (await res.json()) as {
        result?: {
          buy?: Array<{ price: string; size: number }>;
          sell?: Array<{ price: string; size: number }>;
        };
      };
      const bids: OrderBookLevel[] = (json.result?.buy || []).slice(0, 12).map((lvl) => ({
        price: Number(lvl.price),
        rawContracts: Number(lvl.size),
        size: Number(lvl.size) * cv,
      }));
      const asks: OrderBookLevel[] = (json.result?.sell || []).slice(0, 12).map((lvl) => ({
        price: Number(lvl.price),
        rawContracts: Number(lvl.size),
        size: Number(lvl.size) * cv,
      }));
      return { bids, asks };
    } catch (err) {
      return {
        bids: [],
        asks: [],
        error: err instanceof Error ? err.message : 'Delta L2 fetch failed',
      };
    }
  }
}

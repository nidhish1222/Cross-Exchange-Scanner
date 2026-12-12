import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { MatchingEngine } from './src/server/matchingEngine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SYMBOL_REGEX = /^[A-Z0-9-]+$/;

async function startServer() {
  const app = express();
  app.use(express.json());

  const server = http.createServer(app);
  const engine = new MatchingEngine();

  // Start exchange REST + WebSocket market-data ingestion in background
  // so HTTP server binds immediately on port 3000 without blocking startup.
  const bootPromise = engine.start().catch((err) => {
    console.error('[Scanner] Initial exchange boot warning:', err);
  });

  // WebSocket server for streaming real-time snapshots to browser clients (max 1s cadence)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/ws/scanner') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (!IS_PROD) {
      // Allow Vite dev upgrade paths if any
      socket.destroy();
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    // Send immediate snapshot on connect
    const snap = engine.getSnapshot();
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'snapshot', payload: snap }));
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', serverTime: Date.now() }));
        }
      } catch {
        // Ignore malformed client frames
      }
    });
  });

  // Broadcast live snapshot every 1,000ms to connected clients
  const broadcastInterval = setInterval(() => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'snapshot',
      payload: engine.getSnapshot(),
    });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }, 1_000);

  // REST API Routes
  app.get('/api/health', (_req, res) => {
    const snap = engine.getSnapshot();
    res.json({
      ok: true,
      serverTime: snap.serverTime,
      deltaWsStatus: snap.deltaWsStatus,
      bybitWsStatus: snap.bybitWsStatus,
      matchedContracts: snap.contracts.length,
    });
  });

  app.get('/api/snapshot', async (_req, res) => {
    // Wait briefly if initial boot hasn't populated yet
    if (engine.getSnapshot().contracts.length === 0) {
      await Promise.race([bootPromise, new Promise((r) => setTimeout(r, 4_000))]);
    }
    res.json(engine.getSnapshot());
  });

  app.post('/api/refresh', async (_req, res) => {
    const result = await engine.manualRefresh();
    res.json({
      ...result,
      snapshot: engine.getSnapshot(),
    });
  });

  // Rate-limited L2 order book inspection for a specific matched pair
  let lastOrderBookReqTs = 0;
  app.get('/api/orderbook', async (req, res) => {
    const deltaSymbol = String(req.query.deltaSymbol || '').trim();
    const bybitSymbol = String(req.query.bybitSymbol || '').trim();

    if (!SYMBOL_REGEX.test(deltaSymbol) || !SYMBOL_REGEX.test(bybitSymbol)) {
      res.status(400).json({ error: 'Invalid deltaSymbol or bybitSymbol format' });
      return;
    }

    const now = Date.now();
    if (now - lastOrderBookReqTs < 250) {
      res.status(429).json({ error: 'Too many order book requests; please retry shortly.' });
      return;
    }
    lastOrderBookReqTs = now;

    const book = await engine.getContractOrderBook(deltaSymbol, bybitSymbol);
    res.json(book);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Options Cross Scanner] Server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    clearInterval(broadcastInterval);
    engine.stop();
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('[Options Cross Scanner] Fatal startup error:', err);
  process.exit(1);
});

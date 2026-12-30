import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getConfig } from './config.js';
import { createPool, closePool, initSchema, query } from './db.js';
import { createAuthMiddleware, provisionAdminUser, provisionDemoFanUser } from './auth.js';
import { WsHub } from './wsHub.js';
import { AiService } from './ai.js';
import { MatchSimulator } from './simulator.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

export async function createAppServer(customConfig = null, options = {}) {
  const config = customConfig || getConfig();
  if (!options.skipPoolInit) {
    createPool(config);
  }
  await initSchema();
  await provisionAdminUser(config);
  await provisionDemoFanUser(config);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Minimal security headers for single-origin app
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const server = http.createServer(app);
  const wsHub = new WsHub(server, { heartbeatIntervalMs: options.heartbeatIntervalMs || 25000 });
  const aiService = new AiService(config);
  const simulator = new MatchSimulator({ config, wsHub, aiService });
  await simulator.ensureDemoMatch();

  const requireAuth = createAuthMiddleware(config);

  // Health endpoint: serves the visual StatusPage HTML to browsers (Accept: text/html)
  // and returns {"status":"ok"} JSON to automated health checks, curl, and API clients.
  app.get('/api/health', (req, res) => {
    const accept = String(req.headers.accept || '');
    const forceJson = req.query.format === 'json';
    const wantsHtml = !forceJson && accept.includes('text/html');
    const indexPath = path.join(DIST_DIR, 'index.html');
    if (wantsHtml && fs.existsSync(indexPath)) {
      return res.sendFile(indexPath);
    }
    return res.status(200).json({ status: 'ok' });
  });

  // Detailed backend status route (safe runtime diagnostics only — NEVER secrets or keys)
  app.get('/api/health/details', async (_req, res) => {
    const startedAt = Date.now();
    let dbStatus = 'ok';
    let dbLatencyMs = null;
    try {
      await query('SELECT 1');
      dbLatencyMs = Date.now() - startedAt;
    } catch {
      dbStatus = 'error';
    }

    const overallStatus = dbStatus === 'ok' ? 'ok' : 'degraded';
    return res.status(overallStatus === 'ok' ? 200 : 503).json({
      status: overallStatus,
      service: 'krikbuzz-live',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      database: {
        status: dbStatus,
        latencyMs: dbLatencyMs,
      },
      simulator: {
        enabled: Boolean(config.simulatorEnabled),
        running: Boolean(simulator.timer) && !simulator.isPaused,
        paused: Boolean(simulator.isPaused),
        intervalMs: config.simulatorIntervalMs,
      },
      websocket: {
        connectedClients: wsHub.getConnectionCount(),
        demoMatchClients: wsHub.getConnectionCount('demo'),
      },
      ai: {
        configured: aiService.isConfigured(),
        provider: aiService.isConfigured() ? config.aiProvider : 'none',
        model: aiService.isConfigured() ? aiService.getActiveModelName() : null,
        rateLimit: aiService.getRateLimitStatus(),
      },
    });
  });

  // Public runtime info (safe metadata only — NEVER secrets or keys!)
  app.get('/api/meta', (_req, res) => {
    res.status(200).json({
      brand: 'Krikbuzz Live',
      isSimulated: true,
      aiConfigured: aiService.isConfigured(),
      aiProvider: aiService.isConfigured() ? config.aiProvider : 'fallback',
      connectedFans: wsHub.getConnectionCount('demo'),
      overNumbering: '1-indexed (over 1 = legal balls 1-6)',
    });
  });

  app.use('/api/auth', createAuthRouter(config, requireAuth));
  app.use(
    '/api/matches',
    createMatchesRouter({ config, requireAuth, simulator, wsHub, aiService })
  );

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built React frontend on the same origin
  if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR, { maxAge: '1h', index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).send('Krikbuzz Live API is running. Run "npm run build" to serve the React frontend.');
    });
  }

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('[server] Unhandled error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  if (options.startSimulator !== false) {
    simulator.start();
  }

  return { app, server, wsHub, simulator, aiService, config };
}

// Run directly when executed via `node server/index.js`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  (async () => {
    try {
      const config = getConfig();
      const { server, wsHub, simulator } = await createAppServer(config);
      server.listen(config.port, config.host, () => {
        console.log(
          `[server] Krikbuzz Live listening on http://${config.host}:${config.port} (AI: ${config.aiProvider})`
        );
      });

      const shutdown = async () => {
        console.log('[server] Shutting down gracefully...');
        simulator.stop();
        wsHub.close();
        server.close(async () => {
          await closePool();
          process.exit(0);
        });
        setTimeout(() => process.exit(1), 5000).unref();
      };

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    } catch (err) {
      console.error('[server] Fatal startup error:', err.message);
      process.exit(1);
    }
  })();
}

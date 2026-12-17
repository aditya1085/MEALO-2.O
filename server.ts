// Main Express server entry point serving menu & payment QR images, Direct UPI & pending order APIs, admin image uploads, and Vite frontend on port 3000.

import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startEventOutboxSweeper } from './server/engine/eventBus.ts';
import { adminRouter } from './server/routes/adminRoutes.ts';
import { notificationRouter } from './server/routes/notificationRoutes.ts';
import { orderEngineRouter } from './server/routes/orderEngineRoutes.ts';
import { paymentRouter } from './server/routes/paymentRoutes.ts';
import { pendingOrdersRouter } from './server/routes/pendingOrdersRoutes.ts';
import { wasteRouter } from './server/routes/wasteRoutes.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'invalid_json' });
      return;
    }
    next(err);
  });

  app.use('/images/menu', express.static(path.resolve(process.cwd(), 'public', 'images', 'menu')));
  app.use('/images/menu', (_req, res) => {
    res.status(404).end();
  });
  app.use('/images/payment', express.static(path.resolve(process.cwd(), 'public', 'images', 'payment')));
  app.use('/images/payment', (_req, res) => {
    res.status(404).end();
  });
  app.use('/images/waste', express.static(path.resolve(process.cwd(), 'public', 'images', 'waste')));
  app.use('/images/waste', (_req, res) => {
    res.status(404).end();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      paymentMode: 'direct_upi',
    });
  });

  app.use('/api/admin', adminRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/orders', orderEngineRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/pending-orders', pendingOrdersRouter);
  app.use('/api/waste', wasteRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  app.use(
    '/api',
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      console.error('Unhandled API error:', err);
      res.status(500).json({ error: 'internal_server_error' });
    }
  );

  let viteClose: (() => Promise<void>) | null = null;

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false, ws: false } : { hmr: { server: httpServer } }),
      },
      ...(disableHmr
        ? {
            plugins: [
              {
                name: 'mealo-disable-hmr-client-ws',
                enforce: 'post' as const,
                transform(code: string, id: string) {
                  if (
                    id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs') &&
                    code.includes('transport.connect(createHMRHandler(handleMessage));')
                  ) {
                    return {
                      code: code.replace(
                        'transport.connect(createHMRHandler(handleMessage));',
                        '/* HMR WebSocket disabled via DISABLE_HMR=true */'
                      ),
                      map: null,
                    };
                  }
                  return undefined;
                },
              },
            ],
          }
        : {}),
      appType: 'spa',
    });
    viteClose = () => vite.close();
    app.use(vite.middlewares);

    // Fallback to index.html for SPA routes like /student, /staff, /admin.
    app.use('*', async (req, res, next) => {
      try {
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        const template = fs.readFileSync(htmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  const shutdown = () => {
    httpServer.close(async () => {
      if (viteClose) {
        await viteClose().catch(() => {});
      }
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  startEventOutboxSweeper();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MEALO server running at http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start MEALO server:', error);
  process.exit(1);
});

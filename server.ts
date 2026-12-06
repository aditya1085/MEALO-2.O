// AI-assisted draft - reviewed by team
// Main Express server entry point serving API routes and Vite frontend on port 3000.

import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { initializeDatabase } from './db/database.ts';
import { seedDatabase } from './db/seed.ts';
import { adminRouter } from './server/routes/adminRoutes.ts';
import { authRouter } from './server/routes/authRoutes.ts';
import { staffRouter } from './server/routes/staffRoutes.ts';
import { studentRouter } from './server/routes/studentRoutes.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  initializeDatabase();
  seedDatabase();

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

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  let viteClose: (() => Promise<void>) | null = null;

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(process.env.DISABLE_HMR === 'true' ? {} : { hmr: { server: httpServer } }),
      },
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MEALO server running at http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start MEALO server:', error);
  process.exit(1);
});

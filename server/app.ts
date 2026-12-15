import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { attachSession } from './auth/middleware';
import { IpLockoutLimiter, SlidingWindowRateLimiter } from './auth/rateLimit';
import type { AppConfig } from './config';
import { DatabaseManager } from './db/connection';
import { getSchemaVersion } from './db/migrate';
import { createAuthRouter } from './routes/authRoutes';
import { createCatalogMetaRouter } from './routes/catalogMetaRoutes';
import { createProductRouter } from './routes/productRoutes';
import { createReportRouter } from './routes/reportRoutes';
import { createSaleRouter } from './routes/saleRoutes';
import { createSettingsBackupRouter } from './routes/settingsBackupRoutes';
import { createStockRouter } from './routes/stockRoutes';
import { createUserRouter } from './routes/userRoutes';
import { AppError } from './util/errors';

export interface AppContext {
  app: express.Express;
  dbManager: DatabaseManager;
  config: AppConfig;
}

export function createApp(config: AppConfig): AppContext {
  const dbManager = new DatabaseManager(config.dbPath);
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));

  const apiLimiter = new SlidingWindowRateLimiter(600, 60_000);
  const loginLimiter = new IpLockoutLimiter(5, 30_000, 10 * 60_000);

  app.use('/api', (req, res, next) => {
    const key = req.ip || 'unknown';
    if (!apiLimiter.allow(key)) {
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many requests, please pause briefly',
      });
      return;
    }
    next();
  });

  app.use(attachSession(dbManager, config));

  app.get('/health', (_req, res) => {
    try {
      dbManager.db.prepare('SELECT 1').get();
      res.json({
        ok: true,
        status: 'healthy',
        schemaVersion: getSchemaVersion(dbManager.db),
        uptimeSec: Math.floor(process.uptime()),
      });
    } catch {
      res.status(503).json({ ok: false, status: 'unhealthy' });
    }
  });

  // Safe uploaded image serving confined strictly to config.uploadsDir
  app.get('/uploads/:filename', (req, res, next) => {
    const baseName = path.basename(req.params.filename || '');
    if (!baseName || baseName.startsWith('.')) {
      res.status(404).end();
      return;
    }
    const targetPath = path.resolve(config.uploadsDir, baseName);
    if (!targetPath.startsWith(config.uploadsDir + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(targetPath, (err) => {
      if (err) next(err);
    });
  });

  app.use('/api/auth', createAuthRouter(dbManager, config, loginLimiter));
  app.use('/api/users', createUserRouter(dbManager));
  app.use('/api/products', createProductRouter(dbManager, config));
  app.use('/api/meta', createCatalogMetaRouter(dbManager));
  app.use('/api/stock', createStockRouter(dbManager));
  app.use('/api/sales', createSaleRouter(dbManager));
  app.use('/api/reports', createReportRouter(dbManager));
  app.use('/api/admin', createSettingsBackupRouter(dbManager, config));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        details: err.details,
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error: 'UPLOAD_ERROR',
        message: err.message,
      });
      return;
    }
    console.error('[server] Unhandled error:', err);
    res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred',
    });
  });

  return { app, dbManager, config };
}

export function attachStaticFrontend(app: express.Express, publicDir: string): void {
  if (!fs.existsSync(publicDir)) {
    console.warn(`[server] Built frontend directory not found at ${publicDir}`);
    return;
  }

  app.use(
    express.static(publicDir, {
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith('index.html') ||
          filePath.endsWith('sw.js') ||
          filePath.endsWith('manifest.webmanifest')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );

  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/uploads/') ||
      req.path === '/health'
    ) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'index.html'));
  });
}

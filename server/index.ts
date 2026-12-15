import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { attachStaticFrontend, createApp } from './app';
import { startBackupScheduler } from './backup/backupService';
import { loadConfig } from './config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function main() {
  const config = loadConfig();
  const { app, dbManager } = createApp(config);

  const isProd = config.nodeEnv === 'production';
  if (!isProd && config.nodeEnv !== 'test') {
    const vitePkg = 'vite';
    const { createServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
      configFile: path.join(projectRoot, 'vite.config.ts'),
    });
    app.use(vite.middlewares);
  } else {
    const publicDir = path.join(projectRoot, 'dist', 'public');
    attachStaticFrontend(app, publicDir);
    // Keep fallback if dist/public is relative to dist/server.mjs
    app.use(express.static(path.join(__dirname, 'public')));
  }

  const stopScheduler = startBackupScheduler(dbManager, config);

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `ShopScan POS listening on http://${config.host}:${config.port} (${config.nodeEnv})`
    );
    console.log(`Persistent data directory: ${config.dataDir}`);
  });

  const shutdown = () => {
    stopScheduler();
    server.close(() => {
      dbManager.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});

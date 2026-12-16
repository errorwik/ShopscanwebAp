import 'dotenv/config';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function assertSupportedNodeVersion(): Promise<void> {
  const [majorStr, minorStr] = process.versions.node.split('.');
  const major = Number.parseInt(majorStr || '0', 10);
  const minor = Number.parseInt(minorStr || '0', 10);
  if (major < 22 || (major === 22 && minor < 13)) {
    console.error(
      [
        '',
        `ShopScan POS requires Node.js >= 22.13.0 (for built-in node:sqlite).`,
        `Current Node.js version: v${process.versions.node}`,
        `Fix: install Node 22 LTS (https://nodejs.org) or run "nvm install 22 && nvm use 22".`,
        '',
      ].join('\n')
    );
    process.exit(1);
  }

  try {
    const sqlite = await import('node:sqlite');
    if (typeof sqlite.DatabaseSync !== 'function') {
      throw new Error('DatabaseSync export is missing');
    }
  } catch (err) {
    console.error(
      [
        '',
        `ShopScan POS requires Node.js built-in node:sqlite support.`,
        `Error loading node:sqlite: ${err instanceof Error ? err.message : String(err)}`,
        `Fix: upgrade to Node.js 22 LTS (>= 22.13.0) with SQLite enabled.`,
        '',
      ].join('\n')
    );
    process.exit(1);
  }
}

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

async function main() {
  await assertSupportedNodeVersion();

  const { loadConfig } = await import('./config');
  const { attachStaticFrontend, createApp } = await import('./app');
  const { startBackupScheduler } = await import('./backup/backupService');

  const config = loadConfig();
  const { app, dbManager } = createApp(config);
  const httpServer = http.createServer(app);

  // Running from compiled dist/server.mjs should always serve production static assets
  const isBundledDist = path.basename(__dirname) === 'dist';
  const isProd = isBundledDist || config.nodeEnv === 'production';

  const hmrDisabled =
    process.env.DISABLE_HMR === 'true' ||
    Boolean(process.env.K_SERVICE) ||
    Boolean(process.env.APP_URL);

  if (!isProd && config.nodeEnv !== 'test') {
    const vitePkg = 'vite';
    const { createServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createServer({
      server: hmrDisabled
        ? {
            middlewareMode: true,
            hmr: false,
            ws: false,
            watch: null,
          }
        : {
            middlewareMode: true,
            hmr: true,
            ws: { server: httpServer },
          },
      appType: 'spa',
      configFile: path.join(projectRoot, 'vite.config.ts'),
    });

    if (hmrDisabled) {
      const noHmrClientShim = [
        'class ErrorOverlay extends HTMLElement {',
        '  constructor(err) { super(); this.err = err; }',
        '  close() { this.remove(); }',
        '}',
        'const sheetsMap = new Map();',
        'const linkSheetsMap = new Map();',
        "if ('document' in globalThis) {",
        "  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {",
        "    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);",
        '  });',
        '  document.querySelectorAll(\'link[rel="stylesheet"][data-vite-dev-id]\').forEach((el) => {',
        "    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);",
        '  });',
        '}',
        'function updateStyle(id, content) {',
        '  if (linkSheetsMap.has(id)) return;',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        "    style = document.createElement('style');",
        "    style.setAttribute('type', 'text/css');",
        "    style.setAttribute('data-vite-dev-id', id);",
        '    style.textContent = content;',
        '    document.head.appendChild(style);',
        '  } else if (style.textContent !== content) {',
        '    style.textContent = content;',
        '  }',
        '  sheetsMap.set(id, style);',
        '}',
        'function removeStyle(id) {',
        '  if (linkSheetsMap.has(id)) {',
        '    document.querySelectorAll(\'link[rel="stylesheet"][data-vite-dev-id="\' + CSS.escape(id) + \'"]\').forEach((el) => el.remove());',
        '    linkSheetsMap.delete(id);',
        '  }',
        '  const style = sheetsMap.get(id);',
        '  if (style) {',
        '    style.remove();',
        '    sheetsMap.delete(id);',
        '  }',
        '}',
        'function createHotContext() {',
        '  return {',
        '    data: {},',
        '    accept() {},',
        '    acceptExports() {},',
        '    dispose() {},',
        '    prune() {},',
        '    invalidate() {},',
        '    decline() {},',
        '    on() {},',
        '    off() {},',
        '    send() {},',
        '  };',
        '}',
        'function injectQuery(url, queryToInject) {',
        "  if (url[0] !== '.' && url[0] !== '/') return url;",
        "  const pathname = url.replace(/[?#].*$/, '');",
        "  const { search, hash } = new URL(url, 'http://vite.dev');",
        "  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');",
        '}',
        'export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };',
      ].join('\n');

      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noHmrClientShim);
      });
    }

    app.use(vite.middlewares);
  } else {
    const publicDir = path.join(projectRoot, 'dist', 'public');
    attachStaticFrontend(app, publicDir);
    app.use(express.static(path.join(__dirname, 'public')));
  }

  const stopScheduler = startBackupScheduler(dbManager, config);

  httpServer.listen(config.port, config.host, () => {
    const modeLabel = isProd ? 'production' : 'development';
    console.log(`ShopScan POS (${modeLabel}) listening on:`);
    console.log(`  Local:   http://localhost:${config.port}`);
    for (const ip of getLanAddresses()) {
      console.log(`  Network: http://${ip}:${config.port}`);
    }
    console.log(`  Data:    ${config.dataDir}`);
  });

  const shutdown = () => {
    stopScheduler();
    httpServer.close(() => {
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

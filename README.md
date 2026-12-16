# ShopScan POS

Offline-first, mobile-first shop & supermarket inventory and point-of-sale web application (PWA), built to run on a single Node.js 22+ process on **Homedroid** (Android ARM64 Alpine/musl proot) and served over shop Wi-Fi.

## Architecture Decisions

- **SQLite (`node:sqlite`)**: Uses Node.js 22+ built-in `node:sqlite` (`DatabaseSync` + `backup()`), eliminating C++ native compilation (`node-gyp`) on Alpine/musl ARM64. Foreign keys, WAL mode, `BEGIN IMMEDIATE` write serialization, and versioned SQL migrations run automatically at startup.
- **Barcode Scanning (`BarcodeDetector` + `@zxing/browser`)**: Uses the browser's native `BarcodeDetector` when available for hardware-accelerated speed, automatically falling back to bundled `@zxing/browser` (EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39, QR) with zero internet dependency. Hardware USB/Bluetooth HID keyboard scanners are also supported simultaneously.
- **Authentication & Sessions**: PINs are hashed with Node `crypto.scryptSync` and per-user 16-byte random salts. Sessions are persisted in SQLite (`sessions` table) via `HttpOnly` cookies paired with per-session CSRF tokens (`X-CSRF-Token`), inactivity auto-lock, and dual per-IP + per-user 5-attempt / 30-second lockouts.
- **Offline-First PWA**: Built with Vite + Workbox (`vite-plugin-pwa`). All fonts (`@fontsource/plus-jakarta-sans`, `@fontsource/jetbrains-mono`), charts (`chart.js`), PDF generation (`pdf-lib`), and scanner libraries are bundled locally. Completed checkouts made while offline queue safely in IndexedDB (`idb`) with UUID `idempotencyKey` deduplication and sync automatically when Wi-Fi returns.

---

## Deploying to Homedroid (from GitHub)

1. Push this repository to GitHub (e.g. `https://github.com/yourname/shopscan-pos`).
2. In **Homedroid** → **Deploy from GitHub**, fill in:
   - **Repository URL**: your GitHub repo URL
   - **Branch**: `main`
   - **Runtime**: Node.js 22+
   - **Install command**: `npm install`
   - **Build command**: `npm run build`
   - **Start command**: `npm start`
   - **Port**: `3000`
3. Set environment variables (optional defaults shown):
   - `PORT=3000`
   - `HOST=0.0.0.0`
   - `DATA_DIR=./data` (keep outside git; `data/` is gitignored so redeploys on push never wipe shop data)
   - `NODE_ENV=production`
4. Enable **Auto-redeploy on push**. On every `git push`, Homedroid pulls, runs `npm install && npm run build`, restarts `npm start`, and SQLite migrations run safely against the existing `DATA_DIR/shopscan.db`.
5. Health check endpoint: `GET /health` returns `{ "ok": true, "status": "healthy" }`.

---

## Accessing Over Shop Wi-Fi & Enabling HTTPS for the Camera

Mobile browsers allow camera scanning (`getUserMedia`) **only on `localhost` or `https://`**. On plain `http://192.168.x.x:3000`, ShopScan automatically shows a clear **"Camera unavailable on HTTP"** screen while keeping manual search and USB/Bluetooth scanners working.

To enable camera scanning on all staff phones over Wi-Fi, choose one of three options:

1. **Tailscale HTTPS (recommended for private shop LAN)**
   - Install Tailscale on the Homedroid phone and staff phones.
   - Run `tailscale serve 3000` to get a trusted `https://<device>.ts.net` URL automatically.
2. **Cloudflare Tunnel (zero router port-forwarding)**
   - Point a Cloudflare Tunnel (`cloudflared tunnel`) at `http://127.0.0.1:3000` for a valid public HTTPS URL.
3. **Caddy Internal TLS (100% offline LAN)**
   - Configure Homedroid's Caddy reverse proxy with `tls internal` for your local domain/IP, then export Caddy's root certificate (`root.crt`) and install it as a trusted CA certificate on each staff phone.

### Keeping the Host Phone Awake

In Android Settings on the Homedroid phone:
- Set **Battery optimization** for Termux / Homedroid to **Unrestricted**.
- Keep the phone plugged into power behind the counter.

---

## Installing as a PWA on Staff Phones

- **Android (Chrome / Edge)**: Open ShopScan POS and tap the in-app **Install App** button (or browser menu → **Add to Home screen**).
- **iPhone / iPad (Safari)**: Tap **Install iOS** in ShopScan (or Safari's **Share** button → **Add to Home Screen**).

---

## Quick User Guide

1. **First-Time Setup**: Open the app once. Enter your Shop Name, Owner Name, Currency, and a 4–6 digit Admin PIN. Once created, the setup wizard permanently locks itself.
2. **Adding Products**: Go to **Products → Add Product** (Admin only). Scan an existing barcode, type one, or tap **Gen** to generate an internal EAN-13 barcode. You can also bulk import via **Import CSV** and print barcode sheets via **Labels PDF**.
3. **Making a Sale**: On **Sell**, scan items with the camera, a USB/Bluetooth scanner, or tap from search. Tap **Charge**, pick Cash / Mobile Money / Card / Split, and print or share the 58mm/80mm PDF or image receipt.
4. **Backup & Restore**: Go to **More → Backup & Restore** and tap **Download Backup (.zip)**. The server also saves automatic daily snapshots in `DATA_DIR/backups` (retaining the last 7). To restore, upload a `.zip` backup; ShopScan verifies the SHA-256 checksum and SQLite integrity before swapping atomically.

---

## Running Locally in VS Code

1. Verify you have **Node.js 22.13+** installed (`node -v` or `npm run check:node`). Earlier versions (such as Node 18 or 20) do not include built-in `node:sqlite` and will exit with a clear version message.
2. Open the project folder in VS Code and run:
   ```bash
   npm install
   npm run dev
   ```
   Or press **F5** in VS Code using the included launch configurations (`Debug Server + Vite (Dev)`, `Debug Production Server`, `Full-Stack (Server + Chrome)`, and `Debug Vitest (Unit Tests)`).
3. Open **http://localhost:3000** in your browser (do not use `http://0.0.0.0:3000` on Windows). Camera barcode scanning works directly on `localhost`. Set `DISABLE_HMR=true` in `.env` if developing behind a reverse proxy that blocks Vite HMR WebSockets.
4. To test the production build locally:
   ```bash
   npm run build
   npm start
   ```

---

## Local Development & Verification

```bash
npm install
npm run check:node   # Validates Node.js >= 22.13.0 and built-in node:sqlite
npm run dev          # Runs Express + Vite dev server on port 3000
npm run lint         # Strict TypeScript check (alias: npm run typecheck)
npm run eslint       # ESLint check
npm run format:check # Prettier formatting check (fix with: npm run format)
npm test             # Vitest unit & DB integration tests
npm run build        # Builds client (build:client) + server bundle (build:server)
npm run verify       # Runs typecheck, eslint, format:check, tests, and build
npm start            # Runs production single-process server
npm run export:zip   # Creates shopscan-pos-source.zip excluding node_modules/dist/data
```

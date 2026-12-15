import { type DBSchema, openDB } from 'idb';
import type { OfflineQueuedSale, Product, Sale } from '@shared/types';
import { apiFetch } from '../api/client';

interface ShopScanOfflineDB extends DBSchema {
  salesQueue: {
    key: string;
    value: OfflineQueuedSale;
    indexes: { 'by-createdAt': string };
  };
  catalogCache: {
    key: number;
    value: Product;
    indexes: { 'by-barcode': string };
  };
}

const DB_NAME = 'shopscan-offline';
const DB_VERSION = 1;

function getDb() {
  return openDB<ShopScanOfflineDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('salesQueue')) {
        const queueStore = db.createObjectStore('salesQueue', { keyPath: 'idempotencyKey' });
        queueStore.createIndex('by-createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('catalogCache')) {
        const catStore = db.createObjectStore('catalogCache', { keyPath: 'id' });
        catStore.createIndex('by-barcode', 'barcode', { unique: true });
      }
    },
  });
}

export async function cacheProductsOffline(products: Product[]): Promise<void> {
  if (products.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('catalogCache', 'readwrite');
  for (const p of products) {
    await tx.store.put(p);
  }
  await tx.done;
}

export async function findOfflineProductByBarcode(barcode: string): Promise<Product | undefined> {
  const db = await getDb();
  return db.getFromIndex('catalogCache', 'by-barcode', barcode.trim());
}

export async function searchOfflineProducts(query: string): Promise<Product[]> {
  const db = await getDb();
  const all = await db.getAll('catalogCache');
  const q = query.trim().toLowerCase();
  if (!q) return all.slice(0, 40);
  return all
    .filter(
      (p) =>
        p.is_active && (p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q))
    )
    .slice(0, 40);
}

export async function enqueueOfflineSale(sale: OfflineQueuedSale): Promise<void> {
  const db = await getDb();
  await db.put('salesQueue', sale);
}

export async function getQueuedSales(): Promise<OfflineQueuedSale[]> {
  const db = await getDb();
  return db.getAllFromIndex('salesQueue', 'by-createdAt');
}

export async function removeQueuedSale(idempotencyKey: string): Promise<void> {
  const db = await getDb();
  await db.delete('salesQueue', idempotencyKey);
}

export async function syncQueuedSales(): Promise<{
  syncedCount: number;
  failedCount: number;
  syncedSales: Sale[];
}> {
  const queued = await getQueuedSales();
  let syncedCount = 0;
  let failedCount = 0;
  const syncedSales: Sale[] = [];
  const db = await getDb();

  for (const item of queued) {
    try {
      const res = await apiFetch<{ sale: Sale }>('/api/sales/checkout', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: item.idempotencyKey,
          ...item.payload,
          ignorePriceChange: true,
        }),
      });
      await db.delete('salesQueue', item.idempotencyKey);
      syncedSales.push(res.sale);
      syncedCount++;
    } catch (err) {
      failedCount++;
      const message = err instanceof Error ? err.message : 'Sync failed';
      await db.put('salesQueue', { ...item, syncError: message });
    }
  }

  return { syncedCount, failedCount, syncedSales };
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PublicUser } from '../../shared/types';
import { hashPin } from '../../server/auth/crypto';
import { createBackupZipBuffer, restoreFromZipBuffer } from '../../server/backup/backupService';
import { loadConfig } from '../../server/config';
import { DatabaseManager } from '../../server/db/connection';
import { getSchemaVersion, runMigrations } from '../../server/db/migrate';
import {
  commitCsvImport,
  createProduct,
  getProductById,
  previewCsvImport,
} from '../../server/services/productService';
import { processCheckout, voidSale } from '../../server/services/saleService';

describe('POS core DB, concurrency, voiding, CSV, and backup/restore', () => {
  let tmpDir: string;
  let dbManager: DatabaseManager;
  let adminUser: PublicUser;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopscan-test-'));
    const cfg = loadConfig({ dataDir: tmpDir });
    dbManager = new DatabaseManager(cfg.dbPath);

    const { hash, salt } = hashPin('1234');
    const now = new Date().toISOString();
    const res = dbManager.db
      .prepare(
        `INSERT INTO users (name, pin_hash, salt, role, is_active, created_at)
         VALUES ('Owner', ?, ?, 'ADMIN', 1, ?)`
      )
      .run(hash, salt, now);

    adminUser = {
      id: Number(res.lastInsertRowid),
      name: 'Owner',
      role: 'ADMIN',
      is_active: true,
      created_at: now,
    };
  });

  afterEach(() => {
    dbManager.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs migrations idempotently', () => {
    const v1 = getSchemaVersion(dbManager.db);
    expect(v1).toBeGreaterThanOrEqual(1);
    runMigrations(dbManager.db);
    expect(getSchemaVersion(dbManager.db)).toBe(v1);
  });

  it('deducts stock on checkout, enforces last-unit concurrency, and restores stock on void', () => {
    const product = createProduct(dbManager.db, adminUser.id, {
      barcode: '2001234567890',
      name: 'Olive Oil 1L',
      category_id: null,
      cost_price: 500,
      selling_price: 850,
      stock_qty: 1,
      low_stock_threshold: 2,
      unit: 'piece',
      expiry_date: null,
      image_path: null,
    });

    // First phone buys the last unit
    const sale1 = processCheckout(dbManager.db, adminUser, {
      idempotencyKey: 'idem-sale-001',
      items: [{ productId: product.id, quantity: 1 }],
      discountType: 'PERCENT',
      discountValue: 0,
      payments: [{ method: 'CASH', amount: 1000 }],
    });
    expect(sale1.total).toBe(850);
    expect(sale1.change_given).toBe(150);

    // Retrying same idempotency key returns original sale without double-charging
    const retry = processCheckout(dbManager.db, adminUser, {
      idempotencyKey: 'idem-sale-001',
      items: [{ productId: product.id, quantity: 1 }],
      discountType: 'PERCENT',
      discountValue: 0,
      payments: [{ method: 'CASH', amount: 1000 }],
    });
    expect(retry.id).toBe(sale1.id);

    // Second phone attempting to buy the last unit fails with INSUFFICIENT_STOCK
    expect(() =>
      processCheckout(dbManager.db, adminUser, {
        idempotencyKey: 'idem-sale-002',
        items: [{ productId: product.id, quantity: 1 }],
        discountType: 'PERCENT',
        discountValue: 0,
        payments: [{ method: 'CASH', amount: 850 }],
      })
    ).toThrow(/Insufficient stock/);

    expect(getProductById(dbManager.db, product.id, 'ADMIN')?.stock_qty).toBe(0);

    // Voiding restores stock and logs VOID_RETURN movement
    const voided = voidSale(dbManager.db, adminUser, sale1.id, 'Customer returned');
    expect(voided.status).toBe('VOIDED');
    expect(getProductById(dbManager.db, product.id, 'ADMIN')?.stock_qty).toBe(1);
  });

  it('parses CSV import with row-level errors and commits valid rows', () => {
    const csv = [
      'barcode,name,category,cost_price,selling_price,stock_qty,low_stock_threshold,unit,expiry_date',
      '10001,Whole Milk,Dairy,1.20,2.00,15,5,piece,2027-01-15',
      ',Missing Barcode,Dairy,1.00,2.00,5,2,piece,',
      '10002,Bad Price,Snacks,1.00,0,5,2,piece,',
      '10003,Brown Sugar,Pantry,0.80,1.50,20,4,kg,',
    ].join('\n');

    const preview = previewCsvImport(dbManager.db, csv, 2);
    expect(preview.validRows.length).toBe(2);
    expect(preview.errors.length).toBe(2);

    const committed = commitCsvImport(dbManager.db, adminUser.id, preview.validRows);
    expect(committed.importedCount).toBe(2);
  });

  it('creates a consistent backup zip and restores it atomically', async () => {
    const cfg = loadConfig({ dataDir: tmpDir });
    const prod = createProduct(dbManager.db, adminUser.id, {
      barcode: '77777777',
      name: 'Coffee Beans',
      category_id: null,
      cost_price: 400,
      selling_price: 700,
      stock_qty: 10,
      low_stock_threshold: 2,
      unit: 'pack',
      expiry_date: null,
      image_path: null,
    });

    const { buffer } = await createBackupZipBuffer(dbManager, cfg);

    // Mutate DB after backup
    createProduct(dbManager.db, adminUser.id, {
      barcode: '88888888',
      name: 'Temporary Item',
      category_id: null,
      cost_price: 100,
      selling_price: 200,
      stock_qty: 5,
      low_stock_threshold: 1,
      unit: 'piece',
      expiry_date: null,
      image_path: null,
    });

    const manifest = await restoreFromZipBuffer(dbManager, cfg, buffer);
    expect(manifest.app).toBe('shopscan-pos');
    expect(getProductById(dbManager.db, prod.id, 'ADMIN')?.name).toBe('Coffee Beans');
    const tempItem = dbManager.db
      .prepare('SELECT id FROM products WHERE barcode = ?')
      .get('88888888');
    expect(tempItem).toBeUndefined();
  });
});

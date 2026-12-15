import { DatabaseSync } from 'node:sqlite';
import { toMinorUnits } from '../../shared/money';
import type { Product, ProductUnit, UserRole } from '../../shared/types';
import { withImmediateTransaction } from '../db/connection';
import { recordAudit } from '../util/audit';
import { AppError, nowIso } from '../util/errors';
import { adjustStockInTx } from './stockService';

interface RawProductRow {
  id: number;
  barcode: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  cost_price: number;
  selling_price: number;
  stock_qty: number;
  low_stock_threshold: number;
  unit: ProductUnit;
  expiry_date: string | null;
  image_path: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export function mapProductForRole(row: RawProductRow, role: UserRole): Product {
  return {
    id: row.id,
    barcode: row.barcode,
    name: row.name,
    category_id: row.category_id,
    category_name: row.category_name,
    cost_price: role === 'ADMIN' ? row.cost_price : null,
    selling_price: row.selling_price,
    stock_qty: row.stock_qty,
    low_stock_threshold: row.low_stock_threshold,
    unit: row.unit,
    expiry_date: row.expiry_date,
    image_path: row.image_path,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT p.id, p.barcode, p.name, p.category_id, c.name AS category_name,
         p.cost_price, p.selling_price, p.stock_qty, p.low_stock_threshold,
         p.unit, p.expiry_date, p.image_path, p.is_active, p.created_at, p.updated_at
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
`;

export function listProducts(
  db: DatabaseSync,
  role: UserRole,
  options: {
    search?: string;
    categoryId?: number;
    filter?: 'all' | 'low_stock' | 'expired' | 'expiring_soon' | 'inactive';
    limit?: number;
    offset?: number;
  } = {}
): { items: Product[]; total: number } {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (options.filter === 'inactive') {
    conditions.push('p.is_active = 0');
  } else {
    conditions.push('p.is_active = 1');
  }

  if (options.search && options.search.trim().length > 0) {
    const q = `%${options.search.trim()}%`;
    conditions.push('(p.name LIKE ? OR p.barcode LIKE ?)');
    params.push(q, q);
  }

  if (options.categoryId && options.categoryId > 0) {
    conditions.push('p.category_id = ?');
    params.push(options.categoryId);
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const soonDate = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);

  if (options.filter === 'low_stock') {
    conditions.push('p.stock_qty <= p.low_stock_threshold');
  } else if (options.filter === 'expired') {
    conditions.push('p.expiry_date IS NOT NULL AND p.expiry_date < ?');
    params.push(todayStr);
  } else if (options.filter === 'expiring_soon') {
    conditions.push('p.expiry_date IS NOT NULL AND p.expiry_date >= ? AND p.expiry_date <= ?');
    params.push(todayStr, soonDate);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const countRow = db
    .prepare(`SELECT COUNT(*) AS count FROM products p ${whereSql}`)
    .get(...params) as { count: number };

  const rows = db
    .prepare(`${BASE_SELECT} ${whereSql} ORDER BY p.name ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as unknown as RawProductRow[];

  return {
    items: rows.map((r) => mapProductForRole(r, role)),
    total: countRow.count,
  };
}

export function getProductById(db: DatabaseSync, id: number, role: UserRole): Product | null {
  const row = db.prepare(`${BASE_SELECT} WHERE p.id = ?`).get(id) as RawProductRow | undefined;
  return row ? mapProductForRole(row, role) : null;
}

export function getProductByBarcode(
  db: DatabaseSync,
  barcode: string,
  role: UserRole
): Product | null {
  const row = db
    .prepare(`${BASE_SELECT} WHERE p.barcode = ? AND p.is_active = 1`)
    .get(barcode.trim()) as RawProductRow | undefined;
  return row ? mapProductForRole(row, role) : null;
}

export function createProduct(
  db: DatabaseSync,
  userId: number,
  data: {
    barcode: string;
    name: string;
    category_id: number | null;
    cost_price: number;
    selling_price: number;
    stock_qty: number;
    low_stock_threshold: number;
    unit: ProductUnit;
    expiry_date: string | null;
    image_path: string | null;
  }
): Product {
  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id, name, is_active FROM products WHERE barcode = ?')
      .get(data.barcode.trim()) as { id: number; name: string; is_active: number } | undefined;

    if (existing) {
      throw new AppError(
        409,
        'DUPLICATE_BARCODE',
        `Barcode "${data.barcode}" is already assigned to "${existing.name}"`,
        { existingProductId: existing.id, isActive: Boolean(existing.is_active) }
      );
    }

    const now = nowIso();
    const res = db
      .prepare(
        `INSERT INTO products (
           barcode, name, category_id, cost_price, selling_price,
           stock_qty, low_stock_threshold, unit, expiry_date, image_path,
           is_active, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        data.barcode.trim(),
        data.name.trim(),
        data.category_id,
        data.cost_price,
        data.selling_price,
        data.low_stock_threshold,
        data.unit,
        data.expiry_date,
        data.image_path,
        now,
        now
      );

    const newId = Number(res.lastInsertRowid);
    if (data.stock_qty > 0) {
      adjustStockInTx(db, {
        productId: newId,
        type: 'RESTOCK',
        quantityChange: data.stock_qty,
        costPrice: data.cost_price,
        reason: 'Initial stock on product creation',
        userId,
      });
    }

    recordAudit(db, {
      userId,
      action: 'PRODUCT_CREATE',
      entityType: 'product',
      entityId: newId,
      details: { barcode: data.barcode, name: data.name },
    });

    const created = getProductById(db, newId, 'ADMIN');
    if (!created) throw new AppError(500, 'CREATE_FAILED', 'Failed to read created product');
    return created;
  });
}

export function updateProduct(
  db: DatabaseSync,
  userId: number,
  productId: number,
  patch: Partial<{
    barcode: string;
    name: string;
    category_id: number | null;
    cost_price: number;
    selling_price: number;
    stock_qty: number;
    low_stock_threshold: number;
    unit: ProductUnit;
    expiry_date: string | null;
    image_path: string | null;
    is_active: boolean;
  }>
): Product {
  return withImmediateTransaction(db, () => {
    const current = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as
      RawProductRow | undefined;
    if (!current) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    if (patch.barcode && patch.barcode.trim() !== current.barcode) {
      const dup = db
        .prepare('SELECT id, name FROM products WHERE barcode = ? AND id != ?')
        .get(patch.barcode.trim(), productId) as { id: number; name: string } | undefined;
      if (dup) {
        throw new AppError(
          409,
          'DUPLICATE_BARCODE',
          `Barcode "${patch.barcode}" already belongs to "${dup.name}"`,
          { existingProductId: dup.id }
        );
      }
    }

    const now = nowIso();
    db.prepare(
      `UPDATE products
       SET barcode = ?, name = ?, category_id = ?, cost_price = ?, selling_price = ?,
           low_stock_threshold = ?, unit = ?, expiry_date = ?, image_path = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      patch.barcode !== undefined ? patch.barcode.trim() : current.barcode,
      patch.name !== undefined ? patch.name.trim() : current.name,
      patch.category_id !== undefined ? patch.category_id : current.category_id,
      patch.cost_price !== undefined ? patch.cost_price : current.cost_price,
      patch.selling_price !== undefined ? patch.selling_price : current.selling_price,
      patch.low_stock_threshold !== undefined
        ? patch.low_stock_threshold
        : current.low_stock_threshold,
      patch.unit !== undefined ? patch.unit : current.unit,
      patch.expiry_date !== undefined ? patch.expiry_date : current.expiry_date,
      patch.image_path !== undefined ? patch.image_path : current.image_path,
      patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : current.is_active,
      now,
      productId
    );

    if (patch.stock_qty !== undefined && patch.stock_qty !== current.stock_qty) {
      const delta = Number((patch.stock_qty - current.stock_qty).toFixed(4));
      adjustStockInTx(db, {
        productId,
        type: 'ADJUSTMENT',
        quantityChange: delta,
        reason: 'Stock updated from product editor',
        userId,
        allowNegativeStock: true,
      });
    }

    recordAudit(db, {
      userId,
      action: 'PRODUCT_UPDATE',
      entityType: 'product',
      entityId: productId,
      details: { fields: Object.keys(patch) },
    });

    const updated = getProductById(db, productId, 'ADMIN');
    if (!updated) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    return updated;
  });
}

export function deleteProduct(
  db: DatabaseSync,
  userId: number,
  productId: number
): { softDeleted: boolean } {
  return withImmediateTransaction(db, () => {
    const product = db.prepare('SELECT id, name FROM products WHERE id = ?').get(productId) as
      { id: number; name: string } | undefined;
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const salesCount = db
      .prepare('SELECT COUNT(*) AS count FROM sale_items WHERE product_id = ?')
      .get(productId) as { count: number };

    if (salesCount.count > 0) {
      db.prepare('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?').run(
        nowIso(),
        productId
      );
      recordAudit(db, {
        userId,
        action: 'PRODUCT_SOFT_DELETE',
        entityType: 'product',
        entityId: productId,
        details: { name: product.name },
      });
      return { softDeleted: true };
    }

    db.prepare('DELETE FROM stock_movements WHERE product_id = ?').run(productId);
    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    recordAudit(db, {
      userId,
      action: 'PRODUCT_HARD_DELETE',
      entityType: 'product',
      entityId: productId,
      details: { name: product.name },
    });
    return { softDeleted: false };
  });
}

function computeEan13CheckDigit(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number.parseInt(first12[i], 10);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

export function generateInternalBarcode(db: DatabaseSync): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    const random9 = String(Math.floor(100000000 + Math.random() * 900000000));
    const base12 = `200${random9}`;
    const candidate = `${base12}${computeEan13CheckDigit(base12)}`;
    const exists = db.prepare('SELECT 1 FROM products WHERE barcode = ?').get(candidate);
    if (!exists) return candidate;
  }
  throw new AppError(500, 'BARCODE_GEN_FAILED', 'Unable to generate unique internal barcode');
}

export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

export interface CsvImportValidRow {
  rowNumber: number;
  barcode: string;
  name: string;
  category: string;
  cost_price: number;
  selling_price: number;
  stock_qty: number;
  low_stock_threshold: number;
  unit: ProductUnit;
  expiry_date: string | null;
}

export interface CsvImportError {
  rowNumber: number;
  barcode: string;
  message: string;
}

export function previewCsvImport(
  db: DatabaseSync,
  csvText: string,
  currencyDecimals: number
): { validRows: CsvImportValidRow[]; errors: CsvImportError[] } {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          barcode: '',
          message: 'CSV must include header row and at least one product row',
        },
      ],
    };
  }

  const headers = matrix[0].map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const col = (name: string) => headers.indexOf(name);

  const idxBarcode = col('barcode');
  const idxName = col('name');
  const idxCategory = col('category');
  const idxCost = col('cost_price');
  const idxSell = col('selling_price');
  const idxStock = col('stock_qty');
  const idxThreshold = col('low_stock_threshold');
  const idxUnit = col('unit');
  const idxExpiry = col('expiry_date');

  if (idxBarcode === -1 || idxName === -1 || idxSell === -1) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          barcode: '',
          message: 'CSV header must include at minimum: barcode, name, selling_price',
        },
      ],
    };
  }

  const existingBarcodes = new Set(
    (db.prepare('SELECT barcode FROM products').all() as Array<{ barcode: string }>).map(
      (r) => r.barcode
    )
  );
  const seenInCsv = new Set<string>();
  const validRows: CsvImportValidRow[] = [];
  const errors: CsvImportError[] = [];
  const validUnits = new Set(['piece', 'kg', 'pack', 'carton']);

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    const rowNumber = i + 1;
    const barcode = (r[idxBarcode] ?? '').trim();
    const name = (r[idxName] ?? '').trim();
    const category = idxCategory >= 0 ? (r[idxCategory] ?? '').trim() : '';
    const costRaw = idxCost >= 0 ? (r[idxCost] ?? '0') : '0';
    const sellRaw = r[idxSell] ?? '';
    const stockRaw = idxStock >= 0 ? (r[idxStock] ?? '0') : '0';
    const threshRaw = idxThreshold >= 0 ? (r[idxThreshold] ?? '5') : '5';
    const unitRaw = (idxUnit >= 0 ? (r[idxUnit] ?? 'piece') : 'piece').toLowerCase();
    const expiryRaw = idxExpiry >= 0 ? (r[idxExpiry] ?? '').trim() : '';

    if (!barcode) {
      errors.push({ rowNumber, barcode, message: 'Barcode is empty' });
      continue;
    }
    if (!/^[A-Za-z0-9\-_.]+$/.test(barcode)) {
      errors.push({ rowNumber, barcode, message: 'Barcode contains invalid characters' });
      continue;
    }
    if (seenInCsv.has(barcode)) {
      errors.push({ rowNumber, barcode, message: 'Duplicate barcode inside CSV file' });
      continue;
    }
    if (existingBarcodes.has(barcode)) {
      errors.push({ rowNumber, barcode, message: 'Barcode already exists in catalog' });
      continue;
    }
    if (!name) {
      errors.push({ rowNumber, barcode, message: 'Product name is empty' });
      continue;
    }

    const costMinor = toMinorUnits(costRaw || '0', currencyDecimals);
    const sellMinor = toMinorUnits(sellRaw, currencyDecimals);
    const stockQty = Number(stockRaw || '0');
    const threshold = Number(threshRaw || '5');

    if (costMinor < 0) {
      errors.push({ rowNumber, barcode, message: 'Cost price cannot be negative' });
      continue;
    }
    if (sellMinor <= 0) {
      errors.push({ rowNumber, barcode, message: 'Selling price must be greater than zero' });
      continue;
    }
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      errors.push({ rowNumber, barcode, message: 'Invalid stock quantity' });
      continue;
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
      errors.push({ rowNumber, barcode, message: 'Invalid low stock threshold' });
      continue;
    }
    if (!validUnits.has(unitRaw)) {
      errors.push({ rowNumber, barcode, message: `Unsupported unit "${unitRaw}"` });
      continue;
    }
    if (expiryRaw && !/^\d{4}-\d{2}-\d{2}$/.test(expiryRaw)) {
      errors.push({ rowNumber, barcode, message: 'Expiry date must be YYYY-MM-DD' });
      continue;
    }

    seenInCsv.add(barcode);
    validRows.push({
      rowNumber,
      barcode,
      name,
      category,
      cost_price: costMinor,
      selling_price: sellMinor,
      stock_qty: stockQty,
      low_stock_threshold: threshold,
      unit: unitRaw as ProductUnit,
      expiry_date: expiryRaw || null,
    });
  }

  return { validRows, errors };
}

export function commitCsvImport(
  db: DatabaseSync,
  userId: number,
  rows: Array<{
    barcode: string;
    name: string;
    category: string;
    cost_price: number;
    selling_price: number;
    stock_qty: number;
    low_stock_threshold: number;
    unit: ProductUnit;
    expiry_date: string | null;
  }>
): { importedCount: number } {
  return withImmediateTransaction(db, () => {
    let importedCount = 0;
    const findCategory = db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE');
    const insertCategory = db.prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)');
    const now = nowIso();

    for (const row of rows) {
      let categoryId: number | null = null;
      if (row.category.trim()) {
        const cat = findCategory.get(row.category.trim()) as { id: number } | undefined;
        if (cat) {
          categoryId = cat.id;
        } else {
          const catRes = insertCategory.run(row.category.trim(), now);
          categoryId = Number(catRes.lastInsertRowid);
        }
      }

      const dup = db.prepare('SELECT id FROM products WHERE barcode = ?').get(row.barcode.trim());
      if (dup) {
        throw new AppError(409, 'DUPLICATE_BARCODE', `Barcode "${row.barcode}" already exists`);
      }

      const prodRes = db
        .prepare(
          `INSERT INTO products (
             barcode, name, category_id, cost_price, selling_price,
             stock_qty, low_stock_threshold, unit, expiry_date, image_path,
             is_active, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, 1, ?, ?)`
        )
        .run(
          row.barcode.trim(),
          row.name.trim(),
          categoryId,
          row.cost_price,
          row.selling_price,
          row.low_stock_threshold,
          row.unit,
          row.expiry_date,
          now,
          now
        );

      const productId = Number(prodRes.lastInsertRowid);
      if (row.stock_qty > 0) {
        adjustStockInTx(db, {
          productId,
          type: 'RESTOCK',
          quantityChange: row.stock_qty,
          costPrice: row.cost_price,
          reason: 'CSV bulk import',
          userId,
        });
      }
      importedCount++;
    }

    recordAudit(db, {
      userId,
      action: 'CSV_IMPORT',
      entityType: 'product',
      details: { importedCount },
    });

    return { importedCount };
  });
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportProductsCsv(db: DatabaseSync, currencyDecimals: number): string {
  const rows = db
    .prepare(`${BASE_SELECT} WHERE p.is_active = 1 ORDER BY p.name ASC`)
    .all() as unknown as RawProductRow[];

  const factor = Math.pow(10, currencyDecimals);
  const lines = [
    'barcode,name,category,cost_price,selling_price,stock_qty,low_stock_threshold,unit,expiry_date',
  ];

  for (const r of rows) {
    lines.push(
      [
        escapeCsvCell(r.barcode),
        escapeCsvCell(r.name),
        escapeCsvCell(r.category_name ?? ''),
        (r.cost_price / factor).toFixed(currencyDecimals),
        (r.selling_price / factor).toFixed(currencyDecimals),
        String(r.stock_qty),
        String(r.low_stock_threshold),
        r.unit,
        r.expiry_date ?? '',
      ].join(',')
    );
  }
  return lines.join('\n');
}

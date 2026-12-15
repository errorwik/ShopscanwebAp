import { DatabaseSync } from 'node:sqlite';
import type { StockMovement, StockMovementType } from '../../shared/types';
import { AppError, nowIso } from '../util/errors';

export interface AdjustStockParams {
  productId: number;
  type: StockMovementType;
  quantityChange: number; // negative for deductions, positive for restock/void return
  reason: string;
  userId: number;
  costPrice?: number | null;
  supplierId?: number | null;
  saleId?: number | null;
  allowNegativeStock?: boolean;
}

/**
 * Single authoritative function for mutating product stock.
 * MUST be invoked inside an active BEGIN IMMEDIATE transaction.
 */
export function adjustStockInTx(db: DatabaseSync, params: AdjustStockParams): number {
  const product = db
    .prepare('SELECT id, name, stock_qty, is_active FROM products WHERE id = ?')
    .get(params.productId) as
    { id: number; name: string; stock_qty: number; is_active: number } | undefined;

  if (!product) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product #${params.productId} not found`);
  }

  const nextQty = Number((product.stock_qty + params.quantityChange).toFixed(4));
  if (params.quantityChange < 0 && !params.allowNegativeStock && nextQty < 0) {
    throw new AppError(
      409,
      'INSUFFICIENT_STOCK',
      `Insufficient stock for "${product.name}": available ${product.stock_qty}, requested ${Math.abs(params.quantityChange)}`,
      {
        productId: product.id,
        productName: product.name,
        available: product.stock_qty,
        requested: Math.abs(params.quantityChange),
      }
    );
  }

  const now = nowIso();
  db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?').run(
    nextQty,
    now,
    product.id
  );

  db.prepare(
    `INSERT INTO stock_movements (product_id, type, quantity_change, cost_price, reason, user_id, supplier_id, sale_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    product.id,
    params.type,
    params.quantityChange,
    params.costPrice ?? null,
    params.reason,
    params.userId,
    params.supplierId ?? null,
    params.saleId ?? null,
    now
  );

  return nextQty;
}

export function listStockMovements(
  db: DatabaseSync,
  options: { productId?: number; limit?: number; offset?: number } = {}
): { items: StockMovement[]; total: number } {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);

  const where = options.productId ? 'WHERE sm.product_id = ?' : '';
  const args = options.productId ? [options.productId] : [];

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS count FROM stock_movements sm ${where}`)
    .get(...args) as { count: number };

  const rows = db
    .prepare(
      `SELECT sm.id, sm.product_id, p.name AS product_name, p.barcode,
              sm.type, sm.quantity_change, sm.cost_price, sm.reason,
              sm.user_id, u.name AS user_name,
              sm.supplier_id, s.name AS supplier_name,
              sm.created_at
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       JOIN users u ON u.id = sm.user_id
       LEFT JOIN suppliers s ON s.id = sm.supplier_id
       ${where}
       ORDER BY sm.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, limit, offset) as unknown as StockMovement[];

  return { items: rows, total: totalRow.count };
}

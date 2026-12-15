import { Router } from 'express';
import { restockSchema, stockAdjustmentSchema } from '../../shared/schemas';
import { requireAdmin, requireAuth } from '../auth/middleware';
import { type DatabaseManager, withImmediateTransaction } from '../db/connection';
import { adjustStockInTx, listStockMovements } from '../services/stockService';
import { recordAudit } from '../util/audit';
import { AppError, nowIso } from '../util/errors';

export function createStockRouter(dbManager: DatabaseManager): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/movements', (req, res) => {
    const productId =
      typeof req.query.productId === 'string' && req.query.productId
        ? Number.parseInt(req.query.productId, 10)
        : undefined;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;

    const result = listStockMovements(dbManager.db, {
      productId: Number.isFinite(productId) ? productId : undefined,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.json(result);
  });

  router.post('/restock', (req, res, next) => {
    try {
      const parsed = restockSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid restock'
        );
      }
      const data = parsed.data;
      const userId = req.authSession!.user.id;

      const nextQty = withImmediateTransaction(dbManager.db, () => {
        if (data.cost_price !== undefined) {
          dbManager.db
            .prepare('UPDATE products SET cost_price = ?, updated_at = ? WHERE id = ?')
            .run(data.cost_price, nowIso(), data.product_id);
        }

        const qty = adjustStockInTx(dbManager.db, {
          productId: data.product_id,
          type: 'RESTOCK',
          quantityChange: data.quantity,
          costPrice: data.cost_price ?? null,
          reason: data.note.trim() || 'Stock restock',
          userId,
          supplierId: data.supplier_id,
        });

        recordAudit(dbManager.db, {
          userId,
          action: 'STOCK_RESTOCK',
          entityType: 'product',
          entityId: data.product_id,
          details: { quantity: data.quantity, supplierId: data.supplier_id },
        });
        return qty;
      });

      res.status(201).json({ stock_qty: nextQty });
    } catch (err) {
      next(err);
    }
  });

  router.post('/adjust', (req, res, next) => {
    try {
      const parsed = stockAdjustmentSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid adjustment'
        );
      }
      const data = parsed.data;
      const userId = req.authSession!.user.id;

      const nextQty = withImmediateTransaction(dbManager.db, () => {
        const qty = adjustStockInTx(dbManager.db, {
          productId: data.product_id,
          type: 'ADJUSTMENT',
          quantityChange: data.quantity_change,
          reason: `[${data.reason_type}] ${data.reason.trim()}`,
          userId,
          allowNegativeStock: false,
        });

        recordAudit(dbManager.db, {
          userId,
          action: 'STOCK_ADJUSTMENT',
          entityType: 'product',
          entityId: data.product_id,
          details: { quantityChange: data.quantity_change, reasonType: data.reason_type },
        });
        return qty;
      });

      res.status(201).json({ stock_qty: nextQty });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

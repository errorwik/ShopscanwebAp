import { Router } from 'express';
import { checkoutSchema, heldCartSchema, voidSaleSchema } from '../../shared/schemas';
import type { HeldCart, HeldCartItem, PaymentMethod } from '../../shared/types';
import { requireAdmin, requireAuth } from '../auth/middleware';
import type { DatabaseManager } from '../db/connection';
import { getSaleById, listSales, processCheckout, voidSale } from '../services/saleService';
import { AppError, nowIso } from '../util/errors';

export function createSaleRouter(dbManager: DatabaseManager): Router {
  const router = Router();
  router.use(requireAuth);

  router.post('/checkout', (req, res, next) => {
    try {
      const parsed = checkoutSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid checkout'
        );
      }
      const sale = processCheckout(dbManager.db, req.authSession!.user, parsed.data);
      res.status(201).json({ sale });
    } catch (err) {
      next(err);
    }
  });

  router.get('/held-carts', (req, res) => {
    const rows = dbManager.db
      .prepare('SELECT * FROM held_carts WHERE user_id = ? ORDER BY id DESC')
      .all(req.authSession!.user.id) as Array<{
      id: number;
      user_id: number;
      label: string;
      items_json: string;
      discount_type: 'PERCENT' | 'FIXED';
      discount_value: number;
      customer_name: string | null;
      customer_phone: string | null;
      created_at: string;
    }>;

    const carts: HeldCart[] = rows.map((r) => ({
      id: r.id,
      user_id: r.user_id,
      label: r.label,
      items: JSON.parse(r.items_json) as HeldCartItem[],
      discount_type: r.discount_type,
      discount_value: r.discount_value,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      created_at: r.created_at,
    }));
    res.json({ heldCarts: carts });
  });

  router.post('/held-carts', (req, res, next) => {
    try {
      const parsed = heldCartSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid held cart'
        );
      }
      const data = parsed.data;
      const now = nowIso();
      const result = dbManager.db
        .prepare(
          `INSERT INTO held_carts (
             user_id, label, items_json, discount_type, discount_value, customer_name, customer_phone, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.authSession!.user.id,
          data.label,
          JSON.stringify(data.items),
          data.discount_type,
          data.discount_value,
          data.customer_name,
          data.customer_phone,
          now
        );

      res.status(201).json({
        heldCart: {
          id: Number(result.lastInsertRowid),
          user_id: req.authSession!.user.id,
          label: data.label,
          items: data.items,
          discount_type: data.discount_type,
          discount_value: data.discount_value,
          customer_name: data.customer_name,
          customer_phone: data.customer_phone,
          created_at: now,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/held-carts/:id', (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid held cart ID');
      dbManager.db
        .prepare('DELETE FROM held_carts WHERE id = ? AND user_id = ?')
        .run(id, req.authSession!.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', (req, res) => {
    const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
    const cashierId =
      typeof req.query.cashierId === 'string' && req.query.cashierId
        ? Number.parseInt(req.query.cashierId, 10)
        : undefined;
    const pmRaw = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined;
    const paymentMethod: PaymentMethod | undefined =
      pmRaw === 'CASH' || pmRaw === 'MOBILE_MONEY' || pmRaw === 'CARD' || pmRaw === 'SPLIT'
        ? pmRaw
        : undefined;
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status = statusRaw === 'COMPLETED' || statusRaw === 'VOIDED' ? statusRaw : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;

    const result = listSales(dbManager.db, req.authSession!.user, {
      from,
      to,
      cashierId: Number.isFinite(cashierId) ? cashierId : undefined,
      paymentMethod,
      status,
      search,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.json(result);
  });

  router.get('/:id', (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid sale ID');
      const sale = getSaleById(dbManager.db, id, req.authSession!.user.role);
      if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale not found');
      if (req.authSession!.user.role !== 'ADMIN' && sale.user_id !== req.authSession!.user.id) {
        throw new AppError(403, 'FORBIDDEN', 'You may only view your own sales');
      }
      res.json({ sale });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/void', requireAdmin, (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) throw new AppError(400, 'INVALID_ID', 'Invalid sale ID');
      const parsed = voidSaleSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Void reason required'
        );
      }
      const sale = voidSale(dbManager.db, req.authSession!.user, id, parsed.data.reason);
      res.json({ sale });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

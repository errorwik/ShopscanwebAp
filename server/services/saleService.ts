import { DatabaseSync } from 'node:sqlite';
import { calculateCartTotals } from '../../shared/money';
import type {
  DiscountType,
  Payment,
  PaymentMethod,
  ProductUnit,
  PublicUser,
  Sale,
  SaleItem,
  SinglePaymentMethod,
  UserRole,
} from '../../shared/types';
import { withImmediateTransaction } from '../db/connection';
import { recordAudit } from '../util/audit';
import { AppError, getLocalDateString, nowIso } from '../util/errors';
import { getSettings } from './settingsService';
import { adjustStockInTx } from './stockService';

interface SaleRow {
  id: number;
  receipt_number: string;
  user_id: number;
  cashier_name: string;
  subtotal: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  tax_amount: number;
  total: number;
  payment_method: PaymentMethod;
  amount_paid: number;
  change_given: number;
  customer_name: string | null;
  customer_phone: string | null;
  status: 'COMPLETED' | 'VOIDED';
  void_reason: string | null;
  voided_by: number | null;
  voided_at: string | null;
  idempotency_key: string;
  created_at: string;
}

export function getSaleById(db: DatabaseSync, saleId: number, role: UserRole): Sale | null {
  const sale = db
    .prepare(
      `SELECT s.*, u.name AS cashier_name
       FROM sales s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(saleId) as SaleRow | undefined;
  if (!sale) return null;

  const itemsRaw = db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id ASC')
    .all(saleId) as Array<{
    id: number;
    sale_id: number;
    product_id: number;
    name_snapshot: string;
    barcode_snapshot: string;
    unit_snapshot: ProductUnit;
    price_snapshot: number;
    cost_snapshot: number;
    quantity: number;
    line_total: number;
  }>;

  const items: SaleItem[] = itemsRaw.map((item) => ({
    ...item,
    cost_snapshot: role === 'ADMIN' ? item.cost_snapshot : null,
  }));

  const payments = db
    .prepare('SELECT id, sale_id, method, amount FROM payments WHERE sale_id = ? ORDER BY id ASC')
    .all(saleId) as unknown as Payment[];

  return {
    ...sale,
    items,
    payments,
  };
}

export function getSaleByIdempotencyKey(
  db: DatabaseSync,
  key: string,
  role: UserRole
): Sale | null {
  const row = db.prepare('SELECT id FROM sales WHERE idempotency_key = ?').get(key) as
    { id: number } | undefined;
  return row ? getSaleById(db, row.id, role) : null;
}

function generateReceiptNumber(db: DatabaseSync, timezone: string): string {
  const datePart = getLocalDateString(timezone).replace(/-/g, '');
  const prefix = `RCP-${datePart}-`;
  const last = db
    .prepare(
      `SELECT receipt_number FROM sales WHERE receipt_number LIKE ? ORDER BY id DESC LIMIT 1`
    )
    .get(`${prefix}%`) as { receipt_number: string } | undefined;

  let seq = 1;
  if (last) {
    const tail = last.receipt_number.slice(prefix.length);
    const parsed = Number.parseInt(tail, 10);
    if (Number.isFinite(parsed)) seq = parsed + 1;
  }
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

export function processCheckout(
  db: DatabaseSync,
  user: PublicUser,
  input: {
    idempotencyKey: string;
    items: Array<{ productId: number; quantity: number; expectedPrice?: number }>;
    discountType: DiscountType;
    discountValue: number;
    payments: Array<{ method: SinglePaymentMethod; amount: number }>;
    customerName?: string;
    customerPhone?: string;
    ignorePriceChange?: boolean;
  }
): Sale {
  const existingFast = getSaleByIdempotencyKey(db, input.idempotencyKey, user.role);
  if (existingFast) {
    return existingFast;
  }

  return withImmediateTransaction(db, () => {
    const existingInTx = getSaleByIdempotencyKey(db, input.idempotencyKey, user.role);
    if (existingInTx) {
      return existingInTx;
    }

    const settings = getSettings(db);

    // Aggregate duplicate productIds if passed separately
    const mergedMap = new Map<
      number,
      { productId: number; quantity: number; expectedPrice?: number }
    >();
    for (const item of input.items) {
      const prev = mergedMap.get(item.productId);
      if (prev) {
        prev.quantity = Number((prev.quantity + item.quantity).toFixed(4));
      } else {
        mergedMap.set(item.productId, { ...item });
      }
    }
    const lineRequests = Array.from(mergedMap.values());

    interface LoadedProduct {
      id: number;
      barcode: string;
      name: string;
      unit: ProductUnit;
      cost_price: number;
      selling_price: number;
      stock_qty: number;
      is_active: number;
    }

    const loadedProducts: Array<{ req: (typeof lineRequests)[number]; prod: LoadedProduct }> = [];
    const priceChanges: Array<{
      productId: number;
      name: string;
      expectedPrice: number;
      currentPrice: number;
    }> = [];

    for (const req of lineRequests) {
      const prod = db
        .prepare(
          `SELECT id, barcode, name, unit, cost_price, selling_price, stock_qty, is_active
           FROM products WHERE id = ?`
        )
        .get(req.productId) as LoadedProduct | undefined;

      if (!prod || !prod.is_active) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product #${req.productId} is unavailable`);
      }

      if (
        !input.ignorePriceChange &&
        req.expectedPrice !== undefined &&
        req.expectedPrice !== prod.selling_price
      ) {
        priceChanges.push({
          productId: prod.id,
          name: prod.name,
          expectedPrice: req.expectedPrice,
          currentPrice: prod.selling_price,
        });
      }

      loadedProducts.push({ req, prod });
    }

    if (priceChanges.length > 0) {
      throw new AppError(
        409,
        'PRICE_CHANGED',
        'One or more item prices changed since being added to the cart',
        { priceChanges }
      );
    }

    // Enforce salesperson discount limit
    const prelimTotals = calculateCartTotals({
      lines: loadedProducts.map(({ prod, req }) => ({
        unitPriceMinor: prod.selling_price,
        quantity: req.quantity,
      })),
      discountType: input.discountType,
      discountValue: input.discountValue,
      taxEnabled: settings.tax_enabled,
      taxRateBps: settings.tax_rate_bps,
    });

    if (user.role === 'SALESPERSON' && prelimTotals.subtotalMinor > 0) {
      const effectivePct = (prelimTotals.discountMinor / prelimTotals.subtotalMinor) * 100;
      if (effectivePct > settings.max_salesperson_discount_pct + 0.01) {
        throw new AppError(
          403,
          'DISCOUNT_LIMIT_EXCEEDED',
          `Salespersons may apply up to ${settings.max_salesperson_discount_pct}% discount`
        );
      }
    }

    const amountPaidMinor = input.payments.reduce((acc, p) => acc + p.amount, 0);
    if (amountPaidMinor < prelimTotals.totalMinor) {
      throw new AppError(400, 'INSUFFICIENT_PAYMENT', 'Amount paid is less than the grand total');
    }

    const changeGiven = Math.max(0, amountPaidMinor - prelimTotals.totalMinor);
    const uniqueMethods = new Set(input.payments.map((p) => p.method));
    const paymentMethod: PaymentMethod =
      uniqueMethods.size > 1 ? 'SPLIT' : input.payments[0].method;

    const receiptNumber = generateReceiptNumber(db, settings.timezone);
    const now = nowIso();

    const saleRes = db
      .prepare(
        `INSERT INTO sales (
           receipt_number, user_id, subtotal, discount_type, discount_value, discount_amount,
           tax_amount, total, payment_method, amount_paid, change_given,
           customer_name, customer_phone, status, idempotency_key, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`
      )
      .run(
        receiptNumber,
        user.id,
        prelimTotals.subtotalMinor,
        input.discountType,
        input.discountValue,
        prelimTotals.discountMinor,
        prelimTotals.taxMinor,
        prelimTotals.totalMinor,
        paymentMethod,
        amountPaidMinor,
        changeGiven,
        input.customerName?.trim() || null,
        input.customerPhone?.trim() || null,
        input.idempotencyKey,
        now
      );

    const saleId = Number(saleRes.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO sale_items (
         sale_id, product_id, name_snapshot, barcode_snapshot, unit_snapshot,
         price_snapshot, cost_snapshot, quantity, line_total
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    loadedProducts.forEach(({ prod, req }, idx) => {
      const lineTotal = prelimTotals.lineTotals[idx];
      insertItem.run(
        saleId,
        prod.id,
        prod.name,
        prod.barcode,
        prod.unit,
        prod.selling_price,
        prod.cost_price,
        req.quantity,
        lineTotal
      );

      adjustStockInTx(db, {
        productId: prod.id,
        type: 'SALE',
        quantityChange: -req.quantity,
        reason: `Sale ${receiptNumber}`,
        userId: user.id,
        saleId,
        allowNegativeStock: settings.allow_negative_stock,
      });
    });

    const insertPayment = db.prepare(
      'INSERT INTO payments (sale_id, method, amount) VALUES (?, ?, ?)'
    );
    for (const p of input.payments) {
      insertPayment.run(saleId, p.method, p.amount);
    }

    recordAudit(db, {
      userId: user.id,
      action: 'SALE_COMPLETED',
      entityType: 'sale',
      entityId: saleId,
      details: { receiptNumber, total: prelimTotals.totalMinor },
    });

    const created = getSaleById(db, saleId, user.role);
    if (!created) throw new AppError(500, 'SALE_READ_FAILED', 'Failed to read created sale');
    return created;
  });
}

export function voidSale(
  db: DatabaseSync,
  adminUser: PublicUser,
  saleId: number,
  reason: string
): Sale {
  return withImmediateTransaction(db, () => {
    const sale = db
      .prepare('SELECT id, receipt_number, status FROM sales WHERE id = ?')
      .get(saleId) as { id: number; receipt_number: string; status: string } | undefined;
    if (!sale) {
      throw new AppError(404, 'SALE_NOT_FOUND', 'Sale not found');
    }
    if (sale.status === 'VOIDED') {
      throw new AppError(409, 'ALREADY_VOIDED', 'Sale is already voided');
    }

    const now = nowIso();
    db.prepare(
      `UPDATE sales
       SET status = 'VOIDED', void_reason = ?, voided_by = ?, voided_at = ?
       WHERE id = ?`
    ).run(reason.trim(), adminUser.id, now, saleId);

    const items = db
      .prepare('SELECT product_id, quantity FROM sale_items WHERE sale_id = ?')
      .all(saleId) as Array<{ product_id: number; quantity: number }>;

    for (const item of items) {
      adjustStockInTx(db, {
        productId: item.product_id,
        type: 'VOID_RETURN',
        quantityChange: item.quantity,
        reason: `Void ${sale.receipt_number}: ${reason.trim()}`,
        userId: adminUser.id,
        saleId,
        allowNegativeStock: true,
      });
    }

    recordAudit(db, {
      userId: adminUser.id,
      action: 'SALE_VOIDED',
      entityType: 'sale',
      entityId: saleId,
      details: { receiptNumber: sale.receipt_number, reason: reason.trim() },
    });

    const updated = getSaleById(db, saleId, adminUser.role);
    if (!updated) throw new AppError(500, 'SALE_READ_FAILED', 'Failed to read voided sale');
    return updated;
  });
}

export function listSales(
  db: DatabaseSync,
  user: PublicUser,
  filters: {
    from?: string;
    to?: string;
    cashierId?: number;
    paymentMethod?: PaymentMethod;
    status?: 'COMPLETED' | 'VOIDED';
    search?: string;
    limit?: number;
    offset?: number;
  } = {}
): { items: Sale[]; total: number } {
  const limit = Math.min(200, Math.max(1, filters.limit ?? 50));
  const offset = Math.max(0, filters.offset ?? 0);

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (user.role !== 'ADMIN') {
    conditions.push('s.user_id = ?');
    params.push(user.id);
  } else if (filters.cashierId) {
    conditions.push('s.user_id = ?');
    params.push(filters.cashierId);
  }

  if (filters.from) {
    conditions.push('s.created_at >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push('s.created_at <= ?');
    params.push(filters.to);
  }
  if (filters.paymentMethod) {
    conditions.push('s.payment_method = ?');
    params.push(filters.paymentMethod);
  }
  if (filters.status) {
    conditions.push('s.status = ?');
    params.push(filters.status);
  }
  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim()}%`;
    conditions.push(
      '(s.receipt_number LIKE ? OR s.customer_name LIKE ? OR s.customer_phone LIKE ?)'
    );
    params.push(q, q, q);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const countRow = db
    .prepare(`SELECT COUNT(*) AS count FROM sales s ${whereSql}`)
    .get(...params) as { count: number };

  const rows = db
    .prepare(
      `SELECT s.*, u.name AS cashier_name
       FROM sales s
       JOIN users u ON u.id = s.user_id
       ${whereSql}
       ORDER BY s.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as unknown as SaleRow[];

  return { items: rows, total: countRow.count };
}

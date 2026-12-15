import { DatabaseSync } from 'node:sqlite';
import type {
  DashboardStats,
  EndOfDayClose,
  PublicUser,
  ReportData,
  UserRole,
} from '../../shared/types';
import { AppError, getLocalDateString, nowIso } from '../util/errors';
import { listProducts } from './productService';
import { getSettings } from './settingsService';

export function getDashboardStats(db: DatabaseSync, role: UserRole): DashboardStats {
  const settings = getSettings(db);
  const todayDate = getLocalDateString(settings.timezone);
  const startOfDay = `${todayDate}T00:00:00.000Z`;
  const endOfDay = `${todayDate}T23:59:59.999Z`;

  // Use local business date prefix on ISO or full range around today
  const dayAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) AS sales_total, COUNT(*) AS tx_count
       FROM sales
       WHERE status = 'COMPLETED' AND created_at >= ? AND created_at <= ?`
    )
    .get(startOfDay, endOfDay) as { sales_total: number; tx_count: number };

  let todayEstimatedProfit: number | null = null;
  if (role === 'ADMIN') {
    const profitAgg = db
      .prepare(
        `SELECT COALESCE(SUM(si.line_total - ROUND(si.cost_snapshot * si.quantity)), 0) -
                COALESCE((SELECT SUM(discount_amount) FROM sales WHERE status = 'COMPLETED' AND created_at >= ? AND created_at <= ?), 0) AS profit
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?`
      )
      .get(startOfDay, endOfDay, startOfDay, endOfDay) as { profit: number };
    todayEstimatedProfit = profitAgg.profit;
  }

  const topSellersToday = db
    .prepare(
      `SELECT si.product_id, si.name_snapshot AS name,
              SUM(si.quantity) AS qty_sold,
              SUM(si.line_total) AS revenue
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY si.product_id, si.name_snapshot
       ORDER BY qty_sold DESC, revenue DESC
       LIMIT 5`
    )
    .all(startOfDay, endOfDay) as Array<{
    product_id: number;
    name: string;
    qty_sold: number;
    revenue: number;
  }>;

  const lowStockRes = listProducts(db, role, { filter: 'low_stock', limit: 20 });
  const expiringRes = listProducts(db, role, { filter: 'expiring_soon', limit: 20 });

  let backupOverdueDays: number | null = null;
  if (role === 'ADMIN') {
    if (!settings.last_backup_at) {
      backupOverdueDays = 999;
    } else {
      const diffMs = Date.now() - Date.parse(settings.last_backup_at);
      const days = Math.floor(diffMs / 86400_000);
      if (days >= 7) backupOverdueDays = days;
    }
  }

  return {
    todaySalesTotal: dayAgg.sales_total,
    todayTransactions: dayAgg.tx_count,
    todayEstimatedProfit,
    lowStockCount: lowStockRes.total,
    expiringSoonCount: expiringRes.total,
    topSellersToday,
    lowStockItems: lowStockRes.items,
    expiringItems: expiringRes.items,
    backupOverdueDays,
  };
}

export function getReportData(
  db: DatabaseSync,
  role: UserRole,
  fromIso: string,
  toIso: string
): ReportData {
  if (role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Reports are available to Admins only');
  }

  const summaryAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) AS sales_total,
              COUNT(*) AS tx_count,
              COALESCE(SUM(discount_amount), 0) AS total_discounts,
              COALESCE(SUM(tax_amount), 0) AS total_tax
       FROM sales
       WHERE status = 'COMPLETED' AND created_at >= ? AND created_at <= ?`
    )
    .get(fromIso, toIso) as {
    sales_total: number;
    tx_count: number;
    total_discounts: number;
    total_tax: number;
  };

  const voidAgg = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
       FROM sales
       WHERE status = 'VOIDED' AND created_at >= ? AND created_at <= ?`
    )
    .get(fromIso, toIso) as { count: number; total: number };

  const profitAgg = db
    .prepare(
      `SELECT COALESCE(SUM(si.line_total - ROUND(si.cost_snapshot * si.quantity)), 0) AS gross_margin
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?`
    )
    .get(fromIso, toIso) as { gross_margin: number };

  const stockVal = db
    .prepare(
      `SELECT COALESCE(SUM(ROUND(cost_price * MAX(stock_qty, 0))), 0) AS cost_val,
              COALESCE(SUM(ROUND(selling_price * MAX(stock_qty, 0))), 0) AS retail_val
       FROM products
       WHERE is_active = 1`
    )
    .get() as { cost_val: number; retail_val: number };

  const dailySeries = db
    .prepare(
      `SELECT substr(s.created_at, 1, 10) AS date,
              COALESCE(SUM(s.total), 0) AS total,
              COUNT(DISTINCT s.id) AS count,
              COALESCE((
                SELECT SUM(si.line_total - ROUND(si.cost_snapshot * si.quantity))
                FROM sale_items si
                JOIN sales s2 ON s2.id = si.sale_id
                WHERE s2.status = 'COMPLETED' AND substr(s2.created_at, 1, 10) = substr(s.created_at, 1, 10)
              ), 0) - COALESCE(SUM(s.discount_amount), 0) AS profit
       FROM sales s
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY substr(s.created_at, 1, 10)
       ORDER BY date ASC`
    )
    .all(fromIso, toIso) as Array<{ date: string; total: number; profit: number; count: number }>;

  const byCategory = db
    .prepare(
      `SELECT COALESCE(c.name, 'Uncategorized') AS category,
              COALESCE(SUM(si.line_total), 0) AS total,
              COALESCE(SUM(si.quantity), 0) AS qty
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       LEFT JOIN products p ON p.id = si.product_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY COALESCE(c.name, 'Uncategorized')
       ORDER BY total DESC`
    )
    .all(fromIso, toIso) as Array<{ category: string; total: number; qty: number }>;

  const byCashier = db
    .prepare(
      `SELECT u.name AS cashier,
              COALESCE(SUM(s.total), 0) AS total,
              COUNT(*) AS count
       FROM sales s
       JOIN users u ON u.id = s.user_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY u.id, u.name
       ORDER BY total DESC`
    )
    .all(fromIso, toIso) as Array<{ cashier: string; total: number; count: number }>;

  const byPaymentMethod = db
    .prepare(
      `SELECT p.method AS method,
              COALESCE(SUM(p.amount), 0) AS total,
              COUNT(*) AS count
       FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY p.method
       ORDER BY total DESC`
    )
    .all(fromIso, toIso) as Array<{ method: string; total: number; count: number }>;

  const bestSellers = db
    .prepare(
      `SELECT si.product_id, si.name_snapshot AS name,
              SUM(si.quantity) AS qty,
              SUM(si.line_total) AS revenue
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY si.product_id, si.name_snapshot
       ORDER BY qty DESC, revenue DESC
       LIMIT 10`
    )
    .all(fromIso, toIso) as Array<{
    product_id: number;
    name: string;
    qty: number;
    revenue: number;
  }>;

  const worstSellers = db
    .prepare(
      `SELECT p.id AS product_id, p.name,
              COALESCE(SUM(CASE WHEN s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ? THEN si.quantity ELSE 0 END), 0) AS qty,
              COALESCE(SUM(CASE WHEN s.status = 'COMPLETED' AND s.created_at >= ? AND s.created_at <= ? THEN si.line_total ELSE 0 END), 0) AS revenue
       FROM products p
       LEFT JOIN sale_items si ON si.product_id = p.id
       LEFT JOIN sales s ON s.id = si.sale_id
       WHERE p.is_active = 1
       GROUP BY p.id, p.name
       ORDER BY qty ASC, revenue ASC
       LIMIT 10`
    )
    .all(fromIso, toIso, fromIso, toIso) as Array<{
    product_id: number;
    name: string;
    qty: number;
    revenue: number;
  }>;

  const avgTicket =
    summaryAgg.tx_count > 0 ? Math.round(summaryAgg.sales_total / summaryAgg.tx_count) : 0;

  return {
    range: { from: fromIso, to: toIso },
    summary: {
      salesTotal: summaryAgg.sales_total,
      transactions: summaryAgg.tx_count,
      avgTicket,
      estimatedProfit: profitAgg.gross_margin - summaryAgg.total_discounts,
      totalDiscounts: summaryAgg.total_discounts,
      totalTax: summaryAgg.total_tax,
      voidedCount: voidAgg.count,
      voidedTotal: voidAgg.total,
      stockValuationCost: stockVal.cost_val,
      stockValuationRetail: stockVal.retail_val,
    },
    dailySeries,
    byCategory,
    byCashier,
    byPaymentMethod,
    bestSellers,
    worstSellers,
  };
}

export function getExpectedCashForToday(db: DatabaseSync): {
  businessDate: string;
  cashSales: number;
  cashChangeGiven: number;
  netCashReceived: number;
} {
  const settings = getSettings(db);
  const businessDate = getLocalDateString(settings.timezone);
  const start = `${businessDate}T00:00:00.000Z`;
  const end = `${businessDate}T23:59:59.999Z`;

  const cashIn = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS total
       FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.status = 'COMPLETED' AND p.method = 'CASH' AND s.created_at >= ? AND s.created_at <= ?`
    )
    .get(start, end) as { total: number };

  const changeRow = db
    .prepare(
      `SELECT COALESCE(SUM(change_given), 0) AS total
       FROM sales
       WHERE status = 'COMPLETED' AND created_at >= ? AND created_at <= ?`
    )
    .get(start, end) as { total: number };

  return {
    businessDate,
    cashSales: cashIn.total,
    cashChangeGiven: changeRow.total,
    netCashReceived: Math.max(0, cashIn.total - changeRow.total),
  };
}

export function createEndOfDayClose(
  db: DatabaseSync,
  user: PublicUser,
  input: { opening_cash: number; counted_cash: number; notes: string }
): EndOfDayClose {
  const expectedInfo = getExpectedCashForToday(db);
  const expectedCash = input.opening_cash + expectedInfo.netCashReceived;
  const difference = input.counted_cash - expectedCash;
  const now = nowIso();

  const res = db
    .prepare(
      `INSERT INTO end_of_day_closes (
         business_date, user_id, opening_cash, expected_cash, counted_cash, difference, notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      expectedInfo.businessDate,
      user.id,
      input.opening_cash,
      expectedCash,
      input.counted_cash,
      difference,
      input.notes.trim(),
      now
    );

  const row = db
    .prepare(
      `SELECT e.*, u.name AS user_name
       FROM end_of_day_closes e
       JOIN users u ON u.id = e.user_id
       WHERE e.id = ?`
    )
    .get(Number(res.lastInsertRowid)) as unknown as EndOfDayClose;

  return row;
}

export function listEndOfDayCloses(db: DatabaseSync): EndOfDayClose[] {
  return db
    .prepare(
      `SELECT e.*, u.name AS user_name
       FROM end_of_day_closes e
       JOIN users u ON u.id = e.user_id
       ORDER BY e.id DESC
       LIMIT 30`
    )
    .all() as unknown as EndOfDayClose[];
}

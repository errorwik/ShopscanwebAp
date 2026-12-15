export type UserRole = 'ADMIN' | 'SALESPERSON';

export type ProductUnit = 'piece' | 'kg' | 'pack' | 'carton';

export type PaymentMethod = 'CASH' | 'MOBILE_MONEY' | 'CARD' | 'SPLIT';

export type SinglePaymentMethod = 'CASH' | 'MOBILE_MONEY' | 'CARD';

export type SaleStatus = 'COMPLETED' | 'VOIDED';

export type StockMovementType = 'SALE' | 'RESTOCK' | 'ADJUSTMENT' | 'VOID_RETURN';

export type AdjustmentReasonType = 'DAMAGED' | 'EXPIRED' | 'LOST' | 'CORRECTION';

export type ThemeMode = 'dark' | 'light' | 'system';

export type DiscountType = 'PERCENT' | 'FIXED';

export interface PublicUser {
  id: number;
  name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface ShopSettings {
  shop_name: string;
  shop_address: string;
  shop_phone: string;
  logo_path: string | null;
  receipt_footer: string;
  currency_symbol: string;
  currency_decimals: number;
  tax_enabled: boolean;
  tax_rate_bps: number; // 750 = 7.50%
  default_low_stock_threshold: number;
  allow_negative_stock: boolean;
  max_salesperson_discount_pct: number;
  beep_enabled: boolean;
  vibrate_enabled: boolean;
  inactivity_lock_minutes: number;
  theme: ThemeMode;
  timezone: string;
  backup_mirror_dir: string;
  last_backup_at: string | null;
}

export interface Category {
  id: number;
  name: string;
  created_at: string;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  notes: string;
  created_at: string;
}

export interface Product {
  id: number;
  barcode: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  cost_price: number | null; // null when accessed by SALESPERSON
  selling_price: number;
  stock_qty: number;
  low_stock_threshold: number;
  unit: ProductUnit;
  expiry_date: string | null;
  image_path: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  name_snapshot: string;
  barcode_snapshot: string;
  unit_snapshot: ProductUnit;
  price_snapshot: number;
  cost_snapshot: number | null; // null for SALESPERSON
  quantity: number;
  line_total: number;
}

export interface Payment {
  id: number;
  sale_id: number;
  method: SinglePaymentMethod;
  amount: number;
}

export interface Sale {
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
  status: SaleStatus;
  void_reason: string | null;
  voided_by: number | null;
  voided_at: string | null;
  idempotency_key: string;
  created_at: string;
  items?: SaleItem[];
  payments?: Payment[];
}

export interface StockMovement {
  id: number;
  product_id: number;
  product_name?: string;
  barcode?: string;
  type: StockMovementType;
  quantity_change: number;
  cost_price: number | null;
  reason: string;
  user_id: number;
  user_name?: string;
  supplier_id: number | null;
  supplier_name?: string | null;
  created_at: string;
}

export interface HeldCartItem {
  productId: number;
  barcode: string;
  name: string;
  unit: ProductUnit;
  unitPrice: number;
  quantity: number;
}

export interface HeldCart {
  id: number;
  user_id: number;
  label: string;
  items: HeldCartItem[];
  discount_type: DiscountType;
  discount_value: number;
  customer_name: string | null;
  customer_phone: string | null;
  created_at: string;
}

export interface DashboardStats {
  todaySalesTotal: number;
  todayTransactions: number;
  todayEstimatedProfit: number | null;
  lowStockCount: number;
  expiringSoonCount: number;
  topSellersToday: Array<{
    product_id: number;
    name: string;
    qty_sold: number;
    revenue: number;
  }>;
  lowStockItems: Product[];
  expiringItems: Product[];
  backupOverdueDays: number | null;
}

export interface ReportData {
  range: { from: string; to: string };
  summary: {
    salesTotal: number;
    transactions: number;
    avgTicket: number;
    estimatedProfit: number | null;
    totalDiscounts: number;
    totalTax: number;
    voidedCount: number;
    voidedTotal: number;
    stockValuationCost: number | null;
    stockValuationRetail: number;
  };
  dailySeries: Array<{ date: string; total: number; profit: number | null; count: number }>;
  byCategory: Array<{ category: string; total: number; qty: number }>;
  byCashier: Array<{ cashier: string; total: number; count: number }>;
  byPaymentMethod: Array<{ method: string; total: number; count: number }>;
  bestSellers: Array<{ product_id: number; name: string; qty: number; revenue: number }>;
  worstSellers: Array<{ product_id: number; name: string; qty: number; revenue: number }>;
}

export interface EndOfDayClose {
  id: number;
  business_date: string;
  user_id: number;
  user_name: string;
  opening_cash: number;
  expected_cash: number;
  counted_cash: number;
  difference: number;
  notes: string;
  created_at: string;
}

export interface BackupManifest {
  app: 'shopscan-pos';
  schemaVersion: number;
  createdAt: string;
  dbSha256: string;
  uploadsCount: number;
}

export interface OfflineQueuedSale {
  idempotencyKey: string;
  createdAt: string;
  payload: {
    items: Array<{ productId: number; quantity: number; expectedPrice?: number }>;
    discountType: DiscountType;
    discountValue: number;
    payments: Array<{ method: SinglePaymentMethod; amount: number }>;
    customerName?: string;
    customerPhone?: string;
  };
  estimatedTotal: number;
  syncError?: string;
}

export interface AuthSessionStatus {
  needsSetup: boolean;
  authenticated: boolean;
  user: PublicUser | null;
  csrfToken: string | null;
  settings: Pick<
    ShopSettings,
    | 'shop_name'
    | 'shop_address'
    | 'shop_phone'
    | 'logo_path'
    | 'receipt_footer'
    | 'currency_symbol'
    | 'currency_decimals'
    | 'tax_enabled'
    | 'tax_rate_bps'
    | 'default_low_stock_threshold'
    | 'allow_negative_stock'
    | 'max_salesperson_discount_pct'
    | 'beep_enabled'
    | 'vibrate_enabled'
    | 'inactivity_lock_minutes'
    | 'theme'
    | 'timezone'
  > | null;
}

import { z } from 'zod';

export const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,6}$/, 'PIN must be 4 to 6 digits');

export const setupAdminSchema = z.object({
  adminName: z.string().trim().min(2, 'Admin name must be at least 2 characters').max(80),
  pin: pinSchema,
  shopName: z.string().trim().min(2, 'Shop name must be at least 2 characters').max(120),
  shopAddress: z.string().trim().max(240).optional().default(''),
  shopPhone: z.string().trim().max(40).optional().default(''),
  currencySymbol: z.string().trim().min(1).max(6).optional().default('$'),
  currencyDecimals: z.number().int().min(0).max(3).optional().default(2),
});

export const loginSchema = z.object({
  userId: z.number().int().positive(),
  pin: pinSchema,
});

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  pin: pinSchema,
  role: z.enum(['ADMIN', 'SALESPERSON']),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: z.enum(['ADMIN', 'SALESPERSON']).optional(),
  is_active: z.boolean().optional(),
});

export const resetPinSchema = z.object({
  pin: pinSchema,
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(60),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(100),
  phone: z.string().trim().max(40).optional().default(''),
  notes: z.string().trim().max(300).optional().default(''),
});

export const createProductSchema = z.object({
  barcode: z
    .string()
    .trim()
    .min(1, 'Barcode is required')
    .max(64)
    .regex(/^[A-Za-z0-9\-_.]+$/, 'Barcode contains unsupported characters'),
  name: z.string().trim().min(1, 'Product name is required').max(140),
  category_id: z.number().int().positive().nullable().optional().default(null),
  cost_price: z.number().int().min(0, 'Cost price cannot be negative'),
  selling_price: z.number().int().positive('Selling price must be greater than zero'),
  stock_qty: z.number().min(0, 'Initial stock cannot be negative'),
  low_stock_threshold: z.number().min(0).default(5),
  unit: z.enum(['piece', 'kg', 'pack', 'carton']).default('piece'),
  expiry_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry date must be YYYY-MM-DD')
    .nullable()
    .optional()
    .default(null),
  image_path: z.string().trim().max(300).nullable().optional().default(null),
});

export const updateProductSchema = createProductSchema.partial();

export const restockSchema = z.object({
  product_id: z.number().int().positive(),
  quantity: z.number().positive('Restock quantity must be positive'),
  cost_price: z.number().int().min(0).optional(),
  supplier_id: z.number().int().positive().nullable().optional().default(null),
  note: z.string().trim().max(240).optional().default(''),
});

export const stockAdjustmentSchema = z.object({
  product_id: z.number().int().positive(),
  quantity_change: z.number().refine((v) => v !== 0, 'Adjustment cannot be zero'),
  reason_type: z.enum(['DAMAGED', 'EXPIRED', 'LOST', 'CORRECTION']),
  reason: z.string().trim().min(2, 'Adjustment reason is required').max(240),
});

export const checkoutItemSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().positive('Quantity must be greater than zero'),
  expectedPrice: z.number().int().nonnegative().optional(),
});

export const checkoutPaymentSchema = z.object({
  method: z.enum(['CASH', 'MOBILE_MONEY', 'CARD']),
  amount: z.number().int().positive('Payment amount must be greater than zero'),
});

export const checkoutSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  items: z.array(checkoutItemSchema).min(1, 'Cart cannot be empty').max(200),
  discountType: z.enum(['PERCENT', 'FIXED']).default('PERCENT'),
  discountValue: z.number().min(0).default(0),
  payments: z.array(checkoutPaymentSchema).min(1, 'At least one payment is required').max(10),
  customerName: z.string().trim().max(100).optional().default(''),
  customerPhone: z.string().trim().max(40).optional().default(''),
  ignorePriceChange: z.boolean().optional().default(false),
});

export const voidSaleSchema = z.object({
  reason: z.string().trim().min(3, 'Void reason is required').max(240),
});

export const heldCartSchema = z.object({
  label: z.string().trim().min(1).max(80),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        barcode: z.string().min(1).max(64),
        name: z.string().min(1).max(140),
        unit: z.enum(['piece', 'kg', 'pack', 'carton']),
        unitPrice: z.number().int().nonnegative(),
        quantity: z.number().positive(),
      })
    )
    .min(1),
  discount_type: z.enum(['PERCENT', 'FIXED']).default('PERCENT'),
  discount_value: z.number().min(0).default(0),
  customer_name: z.string().trim().max(100).nullable().optional().default(null),
  customer_phone: z.string().trim().max(40).nullable().optional().default(null),
});

export const updateSettingsSchema = z.object({
  shop_name: z.string().trim().min(1).max(120).optional(),
  shop_address: z.string().trim().max(240).optional(),
  shop_phone: z.string().trim().max(40).optional(),
  logo_path: z.string().trim().max(300).nullable().optional(),
  receipt_footer: z.string().trim().max(240).optional(),
  currency_symbol: z.string().trim().min(1).max(6).optional(),
  currency_decimals: z.number().int().min(0).max(3).optional(),
  tax_enabled: z.boolean().optional(),
  tax_rate_bps: z.number().int().min(0).max(5000).optional(),
  default_low_stock_threshold: z.number().min(0).max(10000).optional(),
  allow_negative_stock: z.boolean().optional(),
  max_salesperson_discount_pct: z.number().int().min(0).max(100).optional(),
  beep_enabled: z.boolean().optional(),
  vibrate_enabled: z.boolean().optional(),
  inactivity_lock_minutes: z.number().int().min(1).max(240).optional(),
  theme: z.enum(['dark', 'light', 'system']).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  backup_mirror_dir: z.string().trim().max(260).optional(),
});

export const eodCloseSchema = z.object({
  opening_cash: z.number().int().min(0),
  counted_cash: z.number().int().min(0),
  notes: z.string().trim().max(300).optional().default(''),
});

export const csvImportRowSchema = z.object({
  barcode: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(140),
  category: z.string().trim().max(60).optional().default(''),
  cost_price: z.number().int().min(0),
  selling_price: z.number().int().positive(),
  stock_qty: z.number().min(0),
  low_stock_threshold: z.number().min(0).default(5),
  unit: z.enum(['piece', 'kg', 'pack', 'carton']).default('piece'),
  expiry_date: z.string().trim().nullable().optional().default(null),
});

export const csvImportConfirmSchema = z.object({
  rows: z.array(csvImportRowSchema).min(1).max(5000),
});

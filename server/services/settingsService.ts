import { DatabaseSync } from 'node:sqlite';
import type { ShopSettings, ThemeMode } from '../../shared/types';

export const DEFAULT_SETTINGS: ShopSettings = {
  shop_name: 'ShopScan Store',
  shop_address: '',
  shop_phone: '',
  logo_path: null,
  receipt_footer: 'Thank you for shopping with us!',
  currency_symbol: '$',
  currency_decimals: 2,
  tax_enabled: false,
  tax_rate_bps: 750,
  default_low_stock_threshold: 5,
  allow_negative_stock: false,
  max_salesperson_discount_pct: 10,
  beep_enabled: true,
  vibrate_enabled: true,
  inactivity_lock_minutes: 5,
  theme: 'dark',
  timezone: 'UTC',
  backup_mirror_dir: '',
  last_backup_at: null,
};

export function getSettings(db: DatabaseSync): ShopSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map<string, string>(rows.map((r) => [r.key, r.value]));

  const parseBool = (k: string, def: boolean) => {
    const v = map.get(k);
    if (v === undefined) return def;
    return v === 'true' || v === '1';
  };
  const parseIntVal = (k: string, def: number) => {
    const v = map.get(k);
    if (v === undefined) return def;
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : def;
  };
  const parseNumVal = (k: string, def: number) => {
    const v = map.get(k);
    if (v === undefined) return def;
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  };

  const themeRaw = map.get('theme');
  const theme: ThemeMode =
    themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'system'
      ? themeRaw
      : DEFAULT_SETTINGS.theme;

  return {
    shop_name: map.get('shop_name') ?? DEFAULT_SETTINGS.shop_name,
    shop_address: map.get('shop_address') ?? DEFAULT_SETTINGS.shop_address,
    shop_phone: map.get('shop_phone') ?? DEFAULT_SETTINGS.shop_phone,
    logo_path: map.get('logo_path') || null,
    receipt_footer: map.get('receipt_footer') ?? DEFAULT_SETTINGS.receipt_footer,
    currency_symbol: map.get('currency_symbol') ?? DEFAULT_SETTINGS.currency_symbol,
    currency_decimals: parseIntVal('currency_decimals', DEFAULT_SETTINGS.currency_decimals),
    tax_enabled: parseBool('tax_enabled', DEFAULT_SETTINGS.tax_enabled),
    tax_rate_bps: parseIntVal('tax_rate_bps', DEFAULT_SETTINGS.tax_rate_bps),
    default_low_stock_threshold: parseNumVal(
      'default_low_stock_threshold',
      DEFAULT_SETTINGS.default_low_stock_threshold
    ),
    allow_negative_stock: parseBool('allow_negative_stock', DEFAULT_SETTINGS.allow_negative_stock),
    max_salesperson_discount_pct: parseIntVal(
      'max_salesperson_discount_pct',
      DEFAULT_SETTINGS.max_salesperson_discount_pct
    ),
    beep_enabled: parseBool('beep_enabled', DEFAULT_SETTINGS.beep_enabled),
    vibrate_enabled: parseBool('vibrate_enabled', DEFAULT_SETTINGS.vibrate_enabled),
    inactivity_lock_minutes: parseIntVal(
      'inactivity_lock_minutes',
      DEFAULT_SETTINGS.inactivity_lock_minutes
    ),
    theme,
    timezone: map.get('timezone') ?? DEFAULT_SETTINGS.timezone,
    backup_mirror_dir: map.get('backup_mirror_dir') ?? DEFAULT_SETTINGS.backup_mirror_dir,
    last_backup_at: map.get('last_backup_at') || null,
  };
}

export function updateSettings(db: DatabaseSync, patch: Partial<ShopSettings>): ShopSettings {
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );

  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    upsert.run(k, v === null ? '' : String(v));
  }
  return getSettings(db);
}

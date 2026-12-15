import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bell, Camera, PackageMinus, PackagePlus, Search, X } from 'lucide-react';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@shared/money';
import type {
  AdjustmentReasonType,
  AuthSessionStatus,
  DashboardStats,
  Product,
  StockMovement,
  Supplier,
} from '@shared/types';
import { apiFetch } from '../api/client';
import { BarcodeScanner } from '../scanner/BarcodeScanner';

interface StockPageProps {
  session: AuthSessionStatus;
}

export const StockPage: React.FC<StockPageProps> = ({ session }) => {
  const settings = session.settings!;
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [mode, setMode] = useState<'restock' | 'adjust' | null>(null);
  const [showScanner, setShowScanner] = useState(false);

  const [qty, setQty] = useState('1');
  const [costStr, setCostStr] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [reasonType, setReasonType] = useState<AdjustmentReasonType>('DAMAGED');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);

  const loadData = useCallback(async () => {
    const [dashRes, movRes, supRes] = await Promise.all([
      apiFetch<DashboardStats>('/api/reports/dashboard'),
      apiFetch<{ items: StockMovement[] }>('/api/stock/movements?limit=60'),
      apiFetch<{ suppliers: Supplier[] }>('/api/meta/suppliers'),
    ]);
    setStats(dashRes);
    setMovements(movRes.items);
    setSuppliers(supRes.suppliers);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const t = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ items: Product[] }>(
          `/api/products?search=${encodeURIComponent(search)}&limit=15`
        );
        setSearchResults(res.items);
      } catch {
        // Ignore
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [search]);

  const openActionForProduct = (p: Product, actionMode: 'restock' | 'adjust') => {
    setSelectedProduct(p);
    setMode(actionMode);
    setQty(actionMode === 'restock' ? '10' : '-1');
    setCostStr(
      p.cost_price !== null ? fromMinorUnits(p.cost_price, settings.currency_decimals) : '0'
    );
    setNote('');
  };

  const handleBarcodeMatch = async (code: string) => {
    try {
      const res = await apiFetch<{ product: Product }>(
        `/api/products/barcode/${encodeURIComponent(code)}`
      );
      setShowScanner(false);
      openActionForProduct(res.product, 'restock');
    } catch {
      setMsg(`No product found for barcode ${code}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || !mode) return;
    setMsg(null);
    try {
      if (mode === 'restock') {
        await apiFetch('/api/stock/restock', {
          method: 'POST',
          body: JSON.stringify({
            product_id: selectedProduct.id,
            quantity: Number(qty),
            cost_price: toMinorUnits(costStr || '0', settings.currency_decimals),
            supplier_id: supplierId ? Number(supplierId) : null,
            note,
          }),
        });
        setMsg(`Restocked ${selectedProduct.name} (+${qty}).`);
      } else {
        await apiFetch('/api/stock/adjust', {
          method: 'POST',
          body: JSON.stringify({
            product_id: selectedProduct.id,
            quantity_change: Number(qty),
            reason_type: reasonType,
            reason: note,
          }),
        });
        setMsg(`Adjusted stock for ${selectedProduct.name}.`);
      }
      setMode(null);
      setSelectedProduct(null);
      await loadData();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Stock update failed');
    }
  };

  const handleNotifyAlerts = async () => {
    if (typeof Notification === 'undefined') {
      setNotifStatus('Browser notifications are unavailable here. View alerts below.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted' && stats) {
      new Notification('ShopScan Stock Alert', {
        body: `${stats.lowStockCount} low-stock and ${stats.expiringSoonCount} expiring items.`,
      });
      setNotifStatus('Stock alert notification sent.');
    } else {
      setNotifStatus('Notifications blocked by browser. Alerts remain visible below.');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 pb-28 pt-4 sm:px-6 lg:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Stock Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Restock, adjust inventory, and monitor low-stock & expiry alerts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleNotifyAlerts()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Bell className="h-4 w-4 text-amber-500" />
            Alert Ping
          </button>
          <button
            type="button"
            onClick={() => setShowScanner((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
          >
            <Camera className="h-4 w-4" />
            {showScanner ? 'Close Scanner' : 'Scan to Restock'}
          </button>
        </div>
      </div>

      {notifStatus && (
        <div className="rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          {notifStatus}
        </div>
      )}

      {msg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-300">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {showScanner && <BarcodeScanner compact onDetected={(c) => void handleBarcodeMatch(c)} />}

      {/* Alerts Row */}
      {stats && (stats.lowStockItems.length > 0 || stats.expiringItems.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
              Low Stock ({stats.lowStockCount})
            </div>
            <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
              {stats.lowStockItems.length === 0 ? (
                <div className="text-slate-500">All items well stocked.</div>
              ) : (
                stats.lowStockItems.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-800 dark:text-slate-200">{p.name}</span>
                    <button
                      type="button"
                      onClick={() => openActionForProduct(p, 'restock')}
                      className="shrink-0 font-mono-num font-semibold text-amber-600 underline dark:text-amber-400"
                    >
                      {p.stock_qty} {p.unit} · Restock
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4" />
              Expiring Within 30 Days ({stats.expiringSoonCount})
            </div>
            <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
              {stats.expiringItems.length === 0 ? (
                <div className="text-slate-500">No items expiring soon.</div>
              ) : (
                stats.expiringItems.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-800 dark:text-slate-200">{p.name}</span>
                    <span className="shrink-0 font-mono-num text-rose-500">{p.expiry_date}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Search product to restock / adjust */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find product by name or barcode to restock or adjust…"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:text-white"
          />
        </div>

        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {searchResults.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                  {p.name}
                </div>
                <div className="text-xs text-slate-500">
                  <span className="font-mono">{p.barcode}</span> · Stock:{' '}
                  <strong className="font-mono-num">
                    {p.stock_qty} {p.unit}
                  </strong>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openActionForProduct(p, 'restock')}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/25 dark:text-emerald-400"
                >
                  <PackagePlus className="h-3.5 w-3.5" />
                  Restock
                </button>
                <button
                  type="button"
                  onClick={() => openActionForProduct(p, 'adjust')}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <PackageMinus className="h-3.5 w-3.5" />
                  Adjust
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Movement Ledger */}
      <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26]">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
          Recent Stock Movements
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {movements.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No stock movements logged yet.
            </div>
          ) : (
            movements.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-white">{m.product_name}</div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {m.type} · {m.reason || '—'} · {m.user_name}
                    {m.supplier_name ? ` · ${m.supplier_name}` : ''} ·{' '}
                    {new Date(m.created_at).toLocaleString()}
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div
                    className={`text-sm font-bold ${
                      m.quantity_change > 0 ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change}
                  </div>
                  {m.cost_price !== null && (
                    <div className="text-[11px] text-slate-500">Cost {fmt(m.cost_price)}</div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Restock / Adjust Modal */}
      {mode && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {mode === 'restock' ? 'Restock Product' : 'Adjust Stock'}
              </h3>
              <button type="button" onClick={() => setMode(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {selectedProduct.name} · Current stock: {selectedProduct.stock_qty}{' '}
              {selectedProduct.unit}
            </p>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {mode === 'restock' ? 'Quantity Added' : 'Quantity Change (e.g. -2 or +3)'}
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                />
              </div>

              {mode === 'restock' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Unit Cost Price ({settings.currency_symbol})
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={costStr}
                      onChange={(e) => setCostStr(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Supplier (optional)
                    </label>
                    <select
                      value={supplierId}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="">None</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reason Category
                  </label>
                  <select
                    value={reasonType}
                    onChange={(e) => setReasonType(e.target.value as AdjustmentReasonType)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="DAMAGED">Damaged</option>
                    <option value="EXPIRED">Expired</option>
                    <option value="LOST">Lost / Shrinkage</option>
                    <option value="CORRECTION">Inventory Count Correction</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {mode === 'restock' ? 'Note (optional)' : 'Mandatory Reason'}
                </label>
                <input
                  type="text"
                  required={mode === 'adjust'}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    mode === 'restock' ? 'Invoice # or delivery note' : 'Explain stock adjustment'
                  }
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                />
              </div>

              <button
                type="submit"
                className="min-h-[48px] w-full rounded-xl bg-emerald-500 text-sm font-bold text-slate-950"
              >
                Confirm Stock Update
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

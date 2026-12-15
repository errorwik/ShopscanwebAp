import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import { calculateCartTotals, formatMoney, fromMinorUnits, toMinorUnits } from '@shared/money';
import type {
  AuthSessionStatus,
  DiscountType,
  HeldCart,
  Product,
  Sale,
  SinglePaymentMethod,
} from '@shared/types';
import { ApiError, apiFetch } from '../api/client';
import {
  cacheProductsOffline,
  enqueueOfflineSale,
  findOfflineProductByBarcode,
  searchOfflineProducts,
} from '../offline/queueDb';
import { useOnlineStatus } from '../offline/usePWAInstall';
import { ReceiptModal } from '../receipt/ReceiptModal';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { useKeyboardScanner } from '../scanner/useKeyboardScanner';
import { useCartStore } from '../store/cartStore';
import { playErrorBeep, playScanBeep, triggerVibrate } from '../util/audio';

interface SellPageProps {
  session: AuthSessionStatus;
  onOfflineQueueChange: () => void;
}

export const SellPage: React.FC<SellPageProps> = ({ session, onOfflineQueueChange }) => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const settings = session.settings!;
  const user = session.user!;

  const cart = useCartStore();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [scannerOpen, setScannerOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);

  const [notFoundBarcode, setNotFoundBarcode] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{
    type: 'info' | 'warn' | 'error';
    text: string;
  } | null>(null);

  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [showHeldDrawer, setShowHeldDrawer] = useState(false);

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentRows, setPaymentRows] = useState<
    Array<{ method: SinglePaymentMethod; amountStr: string }>
  >([]);
  const [submittingSale, setSubmittingSale] = useState(false);
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);

  const fmt = (minor: number) =>
    formatMoney(minor, settings.currency_symbol, settings.currency_decimals);

  // Sync catalog slice into IndexedDB on mount for offline selling
  useEffect(() => {
    apiFetch<{ items: Product[] }>('/api/products?limit=200')
      .then((res) => {
        setSearchResults(res.items.slice(0, 12));
        return cacheProductsOffline(res.items);
      })
      .catch(async () => {
        const cached = await searchOfflineProducts('');
        setSearchResults(cached.slice(0, 12));
      });
  }, []);

  const loadHeldCarts = async () => {
    try {
      const res = await apiFetch<{ heldCarts: HeldCart[] }>('/api/sales/held-carts');
      setHeldCarts(res.heldCarts);
    } catch {
      // Ignore when offline
    }
  };

  useEffect(() => {
    void loadHeldCarts();
  }, []);

  // Debounced search (server first, IndexedDB offline fallback)
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        if (isOnline) {
          const res = await apiFetch<{ items: Product[] }>(
            `/api/products?search=${encodeURIComponent(searchQuery)}&limit=24`
          );
          setSearchResults(res.items);
          void cacheProductsOffline(res.items);
        } else {
          const offline = await searchOfflineProducts(searchQuery);
          setSearchResults(offline);
        }
      } catch {
        const offline = await searchOfflineProducts(searchQuery);
        setSearchResults(offline);
      } finally {
        setSearching(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery, isOnline]);

  const handleBarcodeLookup = async (barcode: string) => {
    const clean = barcode.trim();
    if (!clean) return;
    setNotFoundBarcode(null);
    setBannerMsg(null);

    try {
      let product: Product | undefined;
      if (isOnline) {
        try {
          const res = await apiFetch<{ product: Product }>(
            `/api/products/barcode/${encodeURIComponent(clean)}`
          );
          product = res.product;
          void cacheProductsOffline([product]);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            product = undefined;
          } else {
            product = await findOfflineProductByBarcode(clean);
          }
        }
      } else {
        product = await findOfflineProductByBarcode(clean);
      }

      if (!product) {
        playErrorBeep(settings.beep_enabled);
        setNotFoundBarcode(clean);
        return;
      }

      if (!settings.allow_negative_stock && product.stock_qty <= 0) {
        playErrorBeep(settings.beep_enabled);
        setBannerMsg({
          type: 'warn',
          text: `"${product.name}" is out of stock (0 available).`,
        });
        return;
      }

      playScanBeep(settings.beep_enabled);
      triggerVibrate(settings.vibrate_enabled, 35);
      cart.addOrIncrementProduct(product, 1);
      setBannerMsg({
        type: 'info',
        text: `Added ${product.name} (${fmt(product.selling_price)})`,
      });
    } catch {
      playErrorBeep(settings.beep_enabled);
      setNotFoundBarcode(clean);
    }
  };

  useKeyboardScanner((code) => {
    void handleBarcodeLookup(code);
  }, !showPaymentModal && !completedSale);

  const totals = useMemo(() => {
    const discountVal =
      cart.discountType === 'PERCENT'
        ? cart.discountValue
        : toMinorUnits(cart.discountValue, settings.currency_decimals);
    return calculateCartTotals({
      lines: cart.items.map((i) => ({ unitPriceMinor: i.unitPrice, quantity: i.quantity })),
      discountType: cart.discountType,
      discountValue: discountVal,
      taxEnabled: settings.tax_enabled,
      taxRateBps: settings.tax_rate_bps,
    });
  }, [cart.items, cart.discountType, cart.discountValue, settings]);

  const discountInputMinorOrPct =
    cart.discountType === 'PERCENT'
      ? cart.discountValue
      : toMinorUnits(cart.discountValue, settings.currency_decimals);

  const openPaymentModal = () => {
    if (cart.items.length === 0) return;
    if (!settings.allow_negative_stock) {
      const overStock = cart.items.find((i) => i.quantity > i.stockQty);
      if (overStock) {
        setBannerMsg({
          type: 'error',
          text: `"${overStock.name}" exceeds available stock (${overStock.stockQty}).`,
        });
        return;
      }
    }
    setPaymentRows([
      { method: 'CASH', amountStr: fromMinorUnits(totals.totalMinor, settings.currency_decimals) },
    ]);
    setShowPaymentModal(true);
  };

  const totalTenderedMinor = paymentRows.reduce(
    (acc, r) => acc + toMinorUnits(r.amountStr || '0', settings.currency_decimals),
    0
  );
  const changeMinor = Math.max(0, totalTenderedMinor - totals.totalMinor);

  const handleCompleteSale = async (ignorePriceChange = false) => {
    if (submittingSale || totalTenderedMinor < totals.totalMinor) return;
    setSubmittingSale(true);
    setBannerMsg(null);

    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const payload = {
      items: cart.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        expectedPrice: i.originalPrice,
      })),
      discountType: cart.discountType,
      discountValue: discountInputMinorOrPct,
      payments: paymentRows
        .map((r) => ({
          method: r.method,
          amount: toMinorUnits(r.amountStr || '0', settings.currency_decimals),
        }))
        .filter((p) => p.amount > 0),
      customerName: cart.customerName.trim() || undefined,
      customerPhone: cart.customerPhone.trim() || undefined,
    };

    try {
      if (!isOnline) {
        await enqueueOfflineSale({
          idempotencyKey,
          createdAt: new Date().toISOString(),
          payload,
          estimatedTotal: totals.totalMinor,
        });
        onOfflineQueueChange();
        cart.clearCart();
        setShowPaymentModal(false);
        setBannerMsg({
          type: 'info',
          text: 'Offline sale queued safely. It will sync automatically when Wi-Fi returns.',
        });
        return;
      }

      const res = await apiFetch<{ sale: Sale }>('/api/sales/checkout', {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey, ...payload, ignorePriceChange }),
      });

      cart.clearCart();
      setShowPaymentModal(false);
      setCompletedSale(res.sale);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
        const changes = (
          err.details as {
            priceChanges?: Array<{ productId: number; currentPrice: number; name: string }>;
          }
        )?.priceChanges;
        if (changes && changes.length > 0) {
          for (const c of changes) {
            cart.acknowledgePriceUpdate(c.productId, c.currentPrice);
          }
          setShowPaymentModal(false);
          setBannerMsg({
            type: 'warn',
            text: `Prices updated for: ${changes.map((c) => c.name).join(', ')}. Review updated total and charge again.`,
          });
          return;
        }
      }

      if (!(err instanceof ApiError)) {
        // Network error while claiming online -> queue safely offline
        await enqueueOfflineSale({
          idempotencyKey,
          createdAt: new Date().toISOString(),
          payload,
          estimatedTotal: totals.totalMinor,
        });
        onOfflineQueueChange();
        cart.clearCart();
        setShowPaymentModal(false);
        setBannerMsg({
          type: 'warn',
          text: 'Connection lost during checkout. Sale queued locally and will sync automatically.',
        });
        return;
      }

      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleHoldCart = async () => {
    if (cart.items.length === 0) return;
    const label = cart.customerName.trim() || `Cart ${new Date().toLocaleTimeString().slice(0, 5)}`;
    try {
      await apiFetch('/api/sales/held-carts', {
        method: 'POST',
        body: JSON.stringify({
          label,
          items: cart.items.map((i) => ({
            productId: i.productId,
            barcode: i.barcode,
            name: i.name,
            unit: i.unit,
            unitPrice: i.unitPrice,
            quantity: i.quantity,
          })),
          discount_type: cart.discountType,
          discount_value: discountInputMinorOrPct,
          customer_name: cart.customerName || null,
          customer_phone: cart.customerPhone || null,
        }),
      });
      cart.clearCart();
      await loadHeldCarts();
      setBannerMsg({ type: 'info', text: `Held cart "${label}" saved.` });
    } catch (err) {
      setBannerMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to hold cart while offline',
      });
    }
  };

  const handleResumeHeld = async (held: HeldCart) => {
    cart.loadFromHeldCart(held);
    try {
      await apiFetch(`/api/sales/held-carts/${held.id}`, { method: 'DELETE' });
      await loadHeldCarts();
    } catch {
      // Ignore
    }
    setShowHeldDrawer(false);
  };

  return (
    <div className="mx-auto max-w-7xl px-3 pb-28 pt-3 sm:px-6 lg:pb-8">
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left column: Scanner + Search + Catalog Lookup */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">New Sale</h1>
            <button
              type="button"
              onClick={() => setScannerOpen((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Camera className="h-4 w-4 text-emerald-500" />
              {scannerOpen ? 'Hide Camera' : 'Open Camera'}
            </button>
          </div>

          {scannerOpen && (
            <BarcodeScanner
              active={scannerOpen && !showPaymentModal && !completedSale}
              onDetected={(code) => void handleBarcodeLookup(code)}
              onManualFocusRequested={() => searchInputRef.current?.focus()}
            />
          )}

          {/* Manual search / barcode input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (/^\d{4,}$/.test(searchQuery.trim())) {
                void handleBarcodeLookup(searchQuery);
                setSearchQuery('');
              }
            }}
            className="relative"
          >
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Scan barcode or search product name…"
              aria-label="Search product name or barcode"
              className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-24 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
            />
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => {
                  void handleBarcodeLookup(searchQuery);
                  setSearchQuery('');
                }}
                className="absolute right-2 top-1/2 min-h-[36px] -translate-y-1/2 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-slate-950"
              >
                Scan Code
              </button>
            )}
          </form>

          {notFoundBarcode && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <Barcode className="h-4 w-4 shrink-0" />
                <span>
                  Product not found for barcode{' '}
                  <strong className="font-mono">{notFoundBarcode}</strong>
                </span>
              </div>
              {user.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/products?addBarcode=${encodeURIComponent(notFoundBarcode)}`)
                  }
                  className="min-h-[36px] rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950"
                >
                  Add Product
                </button>
              )}
            </div>
          )}

          {bannerMsg && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                bannerMsg.type === 'error'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  : bannerMsg.type === 'warn'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <span>{bannerMsg.text}</span>
              <button type="button" onClick={() => setBannerMsg(null)} aria-label="Dismiss">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Product quick-pick list */}
          <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span>
                {searching ? 'Searching catalog…' : `Catalog (${searchResults.length} shown)`}
              </span>
              <span>Tap to add</span>
            </div>

            {searchResults.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching products found.
              </div>
            ) : (
              <div className="grid divide-y divide-slate-100 dark:divide-slate-800 sm:grid-cols-2 sm:divide-y-0 sm:gap-px sm:bg-slate-100 dark:sm:bg-slate-800">
                {searchResults.map((p) => {
                  const out = !settings.allow_negative_stock && p.stock_qty <= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={out}
                      onClick={() => {
                        playScanBeep(settings.beep_enabled);
                        triggerVibrate(settings.vibrate_enabled, 25);
                        cart.addOrIncrementProduct(p, 1);
                      }}
                      className="flex min-h-[62px] items-center justify-between gap-3 bg-white px-4 py-2.5 text-left transition hover:bg-slate-50 disabled:opacity-50 dark:bg-[#131A26] dark:hover:bg-slate-800/70"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {p.name}
                        </div>
                        <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{p.barcode}</span> ·{' '}
                          <span
                            className={p.stock_qty <= p.low_stock_threshold ? 'text-amber-500' : ''}
                          >
                            {p.stock_qty} {p.unit}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 font-mono-num text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                        {fmt(p.selling_price)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right column: Active Cart + Sticky Checkout */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26] lg:sticky lg:top-4">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-emerald-500" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Cart ({cart.items.reduce((a, b) => a + b.quantity, 0)})
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                {heldCarts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowHeldDrawer(true)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <PlayCircle className="h-3.5 w-3.5 text-emerald-500" />
                    Held ({heldCarts.length})
                  </button>
                )}
                {cart.items.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleHoldCart()}
                      title="Hold current cart"
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <PauseCircle className="h-3.5 w-3.5" />
                      Hold
                    </button>
                    <button
                      type="button"
                      onClick={() => cart.clearCart()}
                      aria-label="Clear cart"
                      className="inline-flex min-h-[36px] items-center justify-center rounded-lg px-2 text-xs text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {cart.items.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Scan a barcode or tap a product to start ringing up a sale.
              </div>
            ) : (
              <div className="max-h-[42vh] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {cart.items.map((item, idx) => {
                  const overStock = !settings.allow_negative_stock && item.quantity > item.stockQty;
                  return (
                    <div key={item.productId} className="px-4 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {fmt(item.unitPrice)} / {item.unit} · Stock: {item.stockQty}
                          </div>
                          {item.priceChangedNotice && (
                            <div className="mt-1 flex items-center gap-1 text-xs text-amber-500">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Price updated to {fmt(item.unitPrice)}
                            </div>
                          )}
                          {overStock && (
                            <div className="mt-1 text-xs font-medium text-rose-500">
                              Exceeds available stock ({item.stockQty})
                            </div>
                          )}
                        </div>
                        <div className="font-mono-num text-sm font-semibold text-slate-900 dark:text-white">
                          {fmt(totals.lineTotals[idx] ?? 0)}
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => cart.updateQuantity(item.productId, item.quantity - 1)}
                            aria-label="Decrease quantity"
                            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            step={item.unit === 'kg' ? '0.1' : '1'}
                            min="0"
                            value={item.quantity}
                            onChange={(e) =>
                              cart.updateQuantity(item.productId, Number(e.target.value))
                            }
                            aria-label="Item quantity"
                            className="min-h-[40px] w-16 rounded-lg border border-slate-300 bg-transparent text-center font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => cart.updateQuantity(item.productId, item.quantity + 1)}
                            aria-label="Increase quantity"
                            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => cart.removeItem(item.productId)}
                          className="min-h-[40px] px-2 text-xs text-rose-500 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Discount & Customer */}
            {cart.items.length > 0 && (
              <div className="space-y-3 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-900">
                    {(['PERCENT', 'FIXED'] as DiscountType[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => cart.setDiscount(t, 0)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                          cart.discountType === t
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {t === 'PERCENT' ? '%' : settings.currency_symbol}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={cart.discountValue || ''}
                    onChange={(e) => cart.setDiscount(cart.discountType, Number(e.target.value))}
                    placeholder={
                      cart.discountType === 'PERCENT'
                        ? user.role === 'SALESPERSON'
                          ? `Discount % (max ${settings.max_salesperson_discount_pct}%)`
                          : 'Discount %'
                        : 'Discount amount'
                    }
                    className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-transparent px-3 text-xs text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={cart.customerName}
                    onChange={(e) => cart.setCustomer(e.target.value, cart.customerPhone)}
                    placeholder="Customer name (optional)"
                    className="min-h-[40px] rounded-xl border border-slate-300 bg-transparent px-3 text-xs text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                  <input
                    type="tel"
                    value={cart.customerPhone}
                    onChange={(e) => cart.setCustomer(cart.customerName, e.target.value)}
                    placeholder="Phone (optional)"
                    className="min-h-[40px] rounded-xl border border-slate-300 bg-transparent px-3 text-xs text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
              </div>
            )}

            {/* Totals & Charge CTA */}
            <div className="border-t border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="space-y-1 text-xs tabular-nums">
                <div className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>Subtotal</span>
                  <span>{fmt(totals.subtotalMinor)}</span>
                </div>
                {totals.discountMinor > 0 && (
                  <div className="flex justify-between text-amber-600 dark:text-amber-400">
                    <span>Discount</span>
                    <span>-{fmt(totals.discountMinor)}</span>
                  </div>
                )}
                {settings.tax_enabled && (
                  <div className="flex justify-between text-slate-500 dark:text-slate-400">
                    <span>Tax ({(settings.tax_rate_bps / 100).toFixed(2)}%)</span>
                    <span>{fmt(totals.taxMinor)}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between pt-1 text-base font-bold text-slate-900 dark:text-white">
                  <span>Grand Total</span>
                  <span className="font-mono-num text-xl text-emerald-600 dark:text-emerald-400">
                    {fmt(totals.totalMinor)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={cart.items.length === 0}
                onClick={openPaymentModal}
                className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
              >
                <Check className="h-4 w-4" />
                Charge {cart.items.length > 0 ? fmt(totals.totalMinor) : ''}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Held Carts Modal */}
      {showHeldDrawer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Held Carts</h3>
              <button type="button" onClick={() => setShowHeldDrawer(false)} className="p-2">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {heldCarts.map((hc) => (
                <div
                  key={hc.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      {hc.label}
                    </div>
                    <div className="text-xs text-slate-500">
                      {hc.items.length} items · {new Date(hc.created_at).toLocaleTimeString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResumeHeld(hc)}
                    className="min-h-[40px] rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-slate-950"
                  >
                    Resume
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {showPaymentModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26] sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Complete Payment
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Total due:{' '}
                  <strong className="font-mono-num text-emerald-500">
                    {fmt(totals.totalMinor)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPaymentModal(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {paymentRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={row.method}
                    onChange={(e) =>
                      setPaymentRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, method: e.target.value as SinglePaymentMethod } : r
                        )
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="CASH">Cash</option>
                    <option value="MOBILE_MONEY">Mobile Money</option>
                    <option value="CARD">Card</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={row.amountStr}
                    onChange={(e) =>
                      setPaymentRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, amountStr: e.target.value } : r))
                      )
                    }
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                  {paymentRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPaymentRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="min-h-[44px] px-2 text-rose-500"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}

              <button
                type="button"
                onClick={() => {
                  const remaining = Math.max(0, totals.totalMinor - totalTenderedMinor);
                  setPaymentRows((prev) => [
                    ...prev,
                    {
                      method: 'MOBILE_MONEY',
                      amountStr: fromMinorUnits(remaining, settings.currency_decimals),
                    },
                  ]);
                }}
                className="text-xs font-medium text-emerald-500 hover:underline"
              >
                + Add split payment
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-slate-100 p-3 text-xs tabular-nums dark:bg-slate-900">
              <div className="flex justify-between">
                <span className="text-slate-500">Tendered</span>
                <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
                  {fmt(totalTenderedMinor)}
                </span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-slate-500">Change Due</span>
                <span className="font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {fmt(changeMinor)}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={submittingSale || totalTenderedMinor < totals.totalMinor}
              onClick={() => void handleCompleteSale()}
              className="mt-4 min-h-[48px] w-full rounded-xl bg-emerald-500 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
            >
              {submittingSale ? 'Saving Sale…' : 'Confirm & Print Receipt'}
            </button>
          </div>
        </div>
      )}

      {completedSale && (
        <ReceiptModal
          sale={completedSale}
          settings={settings}
          onClose={() => setCompletedSale(null)}
        />
      )}
    </div>
  );
};

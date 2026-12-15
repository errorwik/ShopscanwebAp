import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Camera,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@shared/money';
import type { AuthSessionStatus, Category, Product, ProductUnit } from '@shared/types';
import { ApiError, apiFetch, apiUpload } from '../api/client';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { cacheProductsOffline, searchOfflineProducts } from '../offline/queueDb';
import { useOnlineStatus } from '../offline/usePWAInstall';
import { generateBarcodeLabelsPdf } from '../receipt/barcodeLabelsPdf';
import { shareOrDownloadFile } from '../receipt/receiptExport';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { resizeImageFile } from '../util/imageResize';

interface ProductsPageProps {
  session: AuthSessionStatus;
}

export const ProductsPage: React.FC<ProductsPageProps> = ({ session }) => {
  const isAdmin = session.user?.role === 'ADMIN';
  const settings = session.settings!;
  const isOnline = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();

  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'low_stock' | 'expiring_soon' | 'expired'>('all');
  const [categoryId, setCategoryId] = useState<string>('');
  const [offset, setOffset] = useState(0);
  const limit = 40;
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  // Add/Edit Modal state
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showFormModal, setShowFormModal] = useState(false);
  const [showScanInForm, setShowScanInForm] = useState(false);
  const [duplicateProductId, setDuplicateProductId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [fBarcode, setFBarcode] = useState('');
  const [fName, setFName] = useState('');
  const [fCategoryId, setFCategoryId] = useState<string>('');
  const [fNewCategory, setFNewCategory] = useState('');
  const [fCost, setFCost] = useState('');
  const [fSell, setFSell] = useState('');
  const [fQty, setFQty] = useState('0');
  const [fThreshold, setFThreshold] = useState(String(settings.default_low_stock_threshold));
  const [fUnit, setFUnit] = useState<ProductUnit>('piece');
  const [fExpiry, setFExpiry] = useState('');
  const [fImagePath, setFImagePath] = useState<string | null>(null);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  // CSV Import Modal
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvPreview, setCsvPreview] = useState<{
    validRows: Array<{
      rowNumber: number;
      barcode: string;
      name: string;
      category: string;
      cost_price: number;
      selling_price: number;
      stock_qty: number;
      low_stock_threshold: number;
      unit: ProductUnit;
      expiry_date: string | null;
    }>;
    errors: Array<{ rowNumber: number; barcode: string; message: string }>;
  } | null>(null);

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiFetch<{ categories: Category[] }>('/api/meta/categories');
      setCategories(res.categories);
    } catch {
      // Offline
    }
  }, []);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      if (isOnline) {
        const qs = new URLSearchParams({
          limit: String(limit),
          offset: String(offset),
          filter,
        });
        if (search.trim()) qs.set('search', search.trim());
        if (categoryId) qs.set('categoryId', categoryId);

        const res = await apiFetch<{ items: Product[]; total: number }>(
          `/api/products?${qs.toString()}`
        );
        setItems(res.items);
        setTotal(res.total);
        void cacheProductsOffline(res.items);
      } else {
        const offline = await searchOfflineProducts(search);
        setItems(offline);
        setTotal(offline.length);
      }
    } catch {
      const offline = await searchOfflineProducts(search);
      setItems(offline);
      setTotal(offline.length);
    } finally {
      setLoading(false);
    }
  }, [isOnline, offset, filter, search, categoryId]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadProducts(), 180);
    return () => window.clearTimeout(t);
  }, [loadProducts]);

  const openAddForm = (prefillBarcode = '') => {
    setEditingProduct(null);
    setDuplicateProductId(null);
    setFormError(null);
    setFBarcode(prefillBarcode);
    setFName('');
    setFCategoryId('');
    setFNewCategory('');
    setFCost('0');
    setFSell('');
    setFQty('0');
    setFThreshold(String(settings.default_low_stock_threshold));
    setFUnit('piece');
    setFExpiry('');
    setFImagePath(null);
    setShowFormModal(true);
  };

  const openEditForm = (p: Product) => {
    setEditingProduct(p);
    setDuplicateProductId(null);
    setFormError(null);
    setFBarcode(p.barcode);
    setFName(p.name);
    setFCategoryId(p.category_id ? String(p.category_id) : '');
    setFNewCategory('');
    setFCost(
      p.cost_price !== null ? fromMinorUnits(p.cost_price, settings.currency_decimals) : '0'
    );
    setFSell(fromMinorUnits(p.selling_price, settings.currency_decimals));
    setFQty(String(p.stock_qty));
    setFThreshold(String(p.low_stock_threshold));
    setFUnit(p.unit);
    setFExpiry(p.expiry_date || '');
    setFImagePath(p.image_path);
    setShowFormModal(true);
  };

  useEffect(() => {
    const addBarcode = searchParams.get('addBarcode');
    if (addBarcode && isAdmin) {
      openAddForm(addBarcode);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, isAdmin]);

  const handleGenerateBarcode = async () => {
    try {
      const res = await apiFetch<{ barcode: string }>('/api/products/generate-barcode');
      setFBarcode(res.barcode);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to generate barcode');
    }
  };

  const handlePhotoUpload = async (file: File) => {
    try {
      const resized = await resizeImageFile(file, 800, 0.82);
      const fd = new FormData();
      fd.append('image', resized);
      const res = await apiUpload<{ path: string }>('/api/products/upload-image', fd);
      setFImagePath(res.path);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Photo upload failed');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setDuplicateProductId(null);

    try {
      let resolvedCatId: number | null = fCategoryId ? Number(fCategoryId) : null;
      if (fNewCategory.trim()) {
        const catRes = await apiFetch<{ category: Category }>('/api/meta/categories', {
          method: 'POST',
          body: JSON.stringify({ name: fNewCategory.trim() }),
        });
        resolvedCatId = catRes.category.id;
        await loadCategories();
      }

      const payload = {
        barcode: fBarcode.trim(),
        name: fName.trim(),
        category_id: resolvedCatId,
        cost_price: toMinorUnits(fCost || '0', settings.currency_decimals),
        selling_price: toMinorUnits(fSell, settings.currency_decimals),
        stock_qty: Number(fQty || '0'),
        low_stock_threshold: Number(fThreshold || '5'),
        unit: fUnit,
        expiry_date: fExpiry.trim() || null,
        image_path: fImagePath,
      };

      if (editingProduct) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setMessage(`Updated "${payload.name}".`);
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Added "${payload.name}".`);
      }
      setShowFormModal(false);
      await loadProducts();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_BARCODE') {
        const dupId = (err.details as { existingProductId?: number })?.existingProductId;
        if (dupId) setDuplicateProductId(dupId);
      }
      setFormError(err instanceof Error ? err.message : 'Failed to save product');
    }
  };

  const handleOpenDuplicate = async () => {
    if (!duplicateProductId) return;
    try {
      const res = await apiFetch<{ product: Product }>(`/api/products/${duplicateProductId}`);
      openEditForm(res.product);
    } catch {
      // Ignore
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiFetch<{ softDeleted: boolean }>(`/api/products/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setMessage(
        res.softDeleted
          ? `"${deleteTarget.name}" archived (preserved in sales history).`
          : `"${deleteTarget.name}" deleted.`
      );
      setDeleteTarget(null);
      await loadProducts();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handlePrintLabels = async () => {
    if (items.length === 0) return;
    const blob = await generateBarcodeLabelsPdf(
      items.slice(0, 42),
      settings.currency_symbol,
      settings.currency_decimals,
      1
    );
    await shareOrDownloadFile(blob, 'shopscan-barcode-labels.pdf', 'Barcode Labels');
  };

  const handleCsvFile = async (file: File) => {
    const text = await file.text();
    const res = await apiFetch<{
      validRows: NonNullable<typeof csvPreview>['validRows'];
      errors: NonNullable<typeof csvPreview>['errors'];
    }>('/api/products/import-csv/preview', {
      method: 'POST',
      body: JSON.stringify({ csv: text }),
    });
    setCsvPreview(res);
  };

  const handleCommitCsv = async () => {
    if (!csvPreview || csvPreview.validRows.length === 0) return;
    const res = await apiFetch<{ importedCount: number }>('/api/products/import-csv/commit', {
      method: 'POST',
      body: JSON.stringify({ rows: csvPreview.validRows }),
    });
    setShowCsvModal(false);
    setCsvPreview(null);
    setMessage(`Imported ${res.importedCount} products from CSV.`);
    await loadCategories();
    await loadProducts();
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-3 pb-28 pt-4 sm:px-6 lg:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {isAdmin ? 'Products' : 'Price & Stock Lookup'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {total.toLocaleString()} active items
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePrintLabels()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Printer className="h-4 w-4" />
              Labels PDF
            </button>
            <button
              type="button"
              onClick={() => {
                setCsvPreview(null);
                setShowCsvModal(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Upload className="h-4 w-4" />
              Import CSV
            </button>
            <a
              href="/api/products/export-csv"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              Export CSV
            </a>
            <button
              type="button"
              onClick={() => openAddForm()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" />
              Add Product
            </button>
          </div>
        )}
      </div>

      {message && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setOffset(0);
              setSearch(e.target.value);
            }}
            placeholder="Search name or barcode…"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
          />
        </div>

        <select
          value={categoryId}
          onChange={(e) => {
            setOffset(0);
            setCategoryId(e.target.value);
          }}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900">
          {(
            [
              ['all', 'All'],
              ['low_stock', 'Low Stock'],
              ['expiring_soon', 'Expiring'],
              ['expired', 'Expired'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setOffset(0);
                setFilter(key);
              }}
              className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-medium transition ${
                filter === key
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Product Table / List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26]">
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-12 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/60"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No products match your filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((p) => {
              const low = p.stock_qty <= p.low_stock_threshold;
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {p.image_path ? (
                      <img
                        src={p.image_path}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="h-11 w-11 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 font-mono text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        {p.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {p.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{p.barcode}</span>
                        {p.category_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{p.category_name}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className={low ? 'font-medium text-amber-500' : ''}>
                          {p.stock_qty} {p.unit} {low ? '(Low)' : ''}
                        </span>
                        {p.expiry_date && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Exp {p.expiry_date}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right font-mono-num">
                      <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {fmt(p.selling_price)}
                      </div>
                      {isAdmin && p.cost_price !== null && (
                        <div className="text-[11px] text-slate-500">Cost {fmt(p.cost_price)}</div>
                      )}
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(p)}
                          aria-label={`Edit ${p.name}`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(p)}
                          aria-label={`Delete ${p.name}`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {total > limit && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs dark:border-slate-800">
            <span className="text-slate-500">
              Showing {offset + 1}–{Math.min(total, offset + limit)} of {total}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="min-h-[36px] rounded-lg border border-slate-300 px-3 disabled:opacity-40 dark:border-slate-700"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={offset + limit >= total}
                onClick={() => setOffset(offset + limit)}
                className="min-h-[36px] rounded-lg border border-slate-300 px-3 disabled:opacity-40 dark:border-slate-700"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Product Modal */}
      {showFormModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26] sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingProduct ? 'Edit Product' : 'Add Product'}
              </h2>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {showScanInForm && (
              <div className="mt-3">
                <BarcodeScanner
                  compact
                  onDetected={(code) => {
                    setFBarcode(code);
                    setShowScanInForm(false);
                  }}
                />
              </div>
            )}

            <form onSubmit={(e) => void handleSaveProduct(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Barcode
                </label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={fBarcode}
                    onChange={(e) => setFBarcode(e.target.value)}
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-transparent px-3 font-mono text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowScanInForm((v) => !v)}
                    title="Scan with camera"
                    className="flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 px-3 text-xs dark:border-slate-700"
                  >
                    <Camera className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateBarcode()}
                    title="Generate internal barcode"
                    className="flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 px-3 text-xs dark:border-slate-700"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Gen
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Category
                  </label>
                  <select
                    value={fCategoryId}
                    onChange={(e) => setFCategoryId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="">Uncategorized</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Or New Category
                  </label>
                  <input
                    type="text"
                    value={fNewCategory}
                    onChange={(e) => setFNewCategory(e.target.value)}
                    placeholder="e.g. Beverages"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cost Price ({settings.currency_symbol})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={fCost}
                    onChange={(e) => setFCost(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Selling Price ({settings.currency_symbol})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={fSell}
                    onChange={(e) => setFSell(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Stock Qty
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={fQty}
                    onChange={(e) => setFQty(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Low Alert
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={fThreshold}
                    onChange={(e) => setFThreshold(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Unit
                  </label>
                  <select
                    value={fUnit}
                    onChange={(e) => setFUnit(e.target.value as ProductUnit)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="piece">piece</option>
                    <option value="kg">kg</option>
                    <option value="pack">pack</option>
                    <option value="carton">carton</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Expiry Date (optional)
                  </label>
                  <input
                    type="date"
                    value={fExpiry}
                    onChange={(e) => setFExpiry(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm text-slate-900 dark:border-slate-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Product Photo (optional)
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePhotoUpload(f);
                    }}
                    className="mt-1 block w-full text-xs text-slate-500 file:mr-2 file:min-h-[40px] file:rounded-xl file:border-0 file:bg-slate-200 file:px-3 file:text-xs file:font-medium dark:file:bg-slate-800 dark:file:text-slate-200"
                  />
                </div>
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-500">
                  <div>{formError}</div>
                  {duplicateProductId && (
                    <button
                      type="button"
                      onClick={() => void handleOpenDuplicate()}
                      className="mt-2 rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950"
                    >
                      Open Existing Product
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="min-h-[48px] w-full rounded-xl bg-emerald-500 text-sm font-bold text-slate-950 hover:bg-emerald-400"
              >
                {editingProduct ? 'Save Changes' : 'Save Product'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {showCsvModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-5 w-5 text-emerald-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  CSV Product Import
                </h2>
              </div>
              <button type="button" onClick={() => setShowCsvModal(false)} className="p-2">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Columns:{' '}
              <code className="font-mono">
                barcode,name,category,cost_price,selling_price,stock_qty,low_stock_threshold,unit,expiry_date
              </code>
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleCsvFile(file);
              }}
              className="mt-3 block w-full text-xs text-slate-500 file:mr-3 file:min-h-[40px] file:rounded-xl file:border-0 file:bg-emerald-500 file:px-4 file:font-semibold file:text-slate-950"
            />

            {csvPreview && (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex gap-4">
                  <span className="font-semibold text-emerald-500">
                    Valid rows: {csvPreview.validRows.length}
                  </span>
                  <span className="font-semibold text-rose-500">
                    Errors: {csvPreview.errors.length}
                  </span>
                </div>

                {csvPreview.errors.length > 0 && (
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-rose-500/30 bg-rose-500/10 p-2">
                    {csvPreview.errors.map((err, idx) => (
                      <div key={idx} className="py-0.5 text-rose-400">
                        Row {err.rowNumber} ({err.barcode || 'no barcode'}): {err.message}
                      </div>
                    ))}
                  </div>
                )}

                {csvPreview.validRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleCommitCsv()}
                    className="min-h-[44px] w-full rounded-xl bg-emerald-500 font-bold text-slate-950"
                  >
                    Import {csvPreview.validRows.length} Valid Products
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Product"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.name}"? Products with past sales are archived so receipts remain intact.`
            : ''
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

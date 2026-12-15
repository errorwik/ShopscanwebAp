import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Receipt, Search, X } from 'lucide-react';
import { formatMoney } from '@shared/money';
import type { AuthSessionStatus, PaymentMethod, PublicUser, Sale } from '@shared/types';
import { apiFetch } from '../api/client';
import { ReceiptModal } from '../receipt/ReceiptModal';

interface HistoryPageProps {
  session: AuthSessionStatus;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({ session }) => {
  const isAdmin = session.user?.role === 'ADMIN';
  const settings = session.settings!;

  const [sales, setSales] = useState<Sale[]>([]);
  const [total, setTotal] = useState(0);
  const [staff, setStaff] = useState<PublicUser[]>([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [cashierId, setCashierId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [voidTarget, setVoidTarget] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);

  const loadSales = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '50', offset: '0' });
      if (fromDate) qs.set('from', `${fromDate}T00:00:00.000Z`);
      if (toDate) qs.set('to', `${toDate}T23:59:59.999Z`);
      if (cashierId) qs.set('cashierId', cashierId);
      if (paymentMethod) qs.set('paymentMethod', paymentMethod);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiFetch<{ items: Sale[]; total: number }>(`/api/sales?${qs.toString()}`);
      setSales(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, cashierId, paymentMethod, search]);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  useEffect(() => {
    if (isAdmin) {
      apiFetch<{ users: PublicUser[] }>('/api/users')
        .then((res) => setStaff(res.users))
        .catch(() => undefined);
    }
  }, [isAdmin]);

  const openReceipt = async (saleId: number) => {
    const res = await apiFetch<{ sale: Sale }>(`/api/sales/${saleId}`);
    setSelectedSale(res.sale);
  };

  const handleVoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    try {
      await apiFetch(`/api/sales/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason }),
      });
      setMsg(`Sale ${voidTarget.receipt_number} voided and stock restored.`);
      setVoidTarget(null);
      setVoidReason('');
      await loadSales();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Void failed');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-3 pb-28 pt-4 sm:px-6 lg:pb-8">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          {isAdmin ? 'Sales History' : 'My Sales'}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {total.toLocaleString()} transactions
        </p>
      </div>

      {msg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-300">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Receipt #, customer name or phone…"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
          />
        </div>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          aria-label="From date"
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          aria-label="To date"
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
        />
        <select
          value={paymentMethod}
          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod | '')}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
        >
          <option value="">All Payment Methods</option>
          <option value="CASH">Cash</option>
          <option value="MOBILE_MONEY">Mobile Money</option>
          <option value="CARD">Card</option>
          <option value="SPLIT">Split</option>
        </select>
      </div>

      {isAdmin && staff.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Cashier:</span>
          <select
            value={cashierId}
            onChange={(e) => setCashierId(e.target.value)}
            className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#131A26] dark:text-white"
          >
            <option value="">All Staff</option>
            {staff.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Sales List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26]">
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-14 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
        ) : sales.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No sales found for this filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {sales.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                      {s.receipt_number}
                    </span>
                    {s.status === 'VOIDED' && (
                      <span className="text-xs font-bold text-rose-500">VOIDED</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {new Date(s.created_at).toLocaleString()} · {s.cashier_name} ·{' '}
                    {s.payment_method}
                    {s.customer_name ? ` · ${s.customer_name}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    className={`font-mono-num text-sm font-bold ${
                      s.status === 'VOIDED'
                        ? 'text-slate-400 line-through'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {fmt(s.total)}
                  </div>
                  <button
                    type="button"
                    onClick={() => void openReceipt(s.id)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Receipt className="h-3.5 w-3.5" />
                    Receipt
                  </button>
                  {isAdmin && s.status === 'COMPLETED' && (
                    <button
                      type="button"
                      onClick={() => setVoidTarget(s)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-rose-500/30 px-2.5 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Void
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Void Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Void {voidTarget.receipt_number}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Voiding restores item quantities back into stock and keeps a permanent audit record.
            </p>
            <form onSubmit={(e) => void handleVoidSubmit(e)} className="mt-4 space-y-3">
              <input
                type="text"
                required
                minLength={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Mandatory void reason (e.g. Customer return)"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm text-slate-900 dark:border-slate-700 dark:text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-medium dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-xs font-bold text-white"
                >
                  Void Sale
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedSale && (
        <ReceiptModal
          sale={selectedSale}
          settings={settings}
          onClose={() => setSelectedSale(null)}
        />
      )}
    </div>
  );
};

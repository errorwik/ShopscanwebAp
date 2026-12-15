import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { AlertTriangle, Download, FileText, Wallet } from 'lucide-react';
import { formatMoney, toMinorUnits } from '@shared/money';
import type { AuthSessionStatus, DashboardStats, EndOfDayClose, ReportData } from '@shared/types';
import { apiFetch } from '../api/client';
import { ChartCanvas } from '../components/ChartCanvas';
import { shareOrDownloadFile } from '../receipt/receiptExport';

interface ReportsPageProps {
  session: AuthSessionStatus;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({ session }) => {
  const settings = session.settings!;
  const todayStr = new Date().toISOString().slice(0, 10);

  const [dashboard, setDashboard] = useState<DashboardStats | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [eodToday, setEodToday] = useState<{
    businessDate: string;
    cashSales: number;
    cashChangeGiven: number;
    netCashReceived: number;
  } | null>(null);
  const [eodHistory, setEodHistory] = useState<EndOfDayClose[]>([]);

  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'custom'>('month');
  const [fromDate, setFromDate] = useState(
    new Date(Date.now() - 29 * 86400_000).toISOString().slice(0, 10)
  );
  const [toDate, setToDate] = useState(todayStr);

  const [openingCash, setOpeningCash] = useState('0');
  const [countedCash, setCountedCash] = useState('0');
  const [eodNotes, setEodNotes] = useState('');
  const [eodMsg, setEodMsg] = useState<string | null>(null);

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);

  const applyPreset = (p: 'today' | 'week' | 'month' | 'custom') => {
    setPreset(p);
    const now = new Date();
    const to = now.toISOString().slice(0, 10);
    if (p === 'today') {
      setFromDate(to);
      setToDate(to);
    } else if (p === 'week') {
      setFromDate(new Date(Date.now() - 6 * 86400_000).toISOString().slice(0, 10));
      setToDate(to);
    } else if (p === 'month') {
      setFromDate(new Date(Date.now() - 29 * 86400_000).toISOString().slice(0, 10));
      setToDate(to);
    }
  };

  const loadAll = useCallback(async () => {
    const [dashRes, repRes, eodRes] = await Promise.all([
      apiFetch<DashboardStats>('/api/reports/dashboard'),
      apiFetch<ReportData>(`/api/reports/reports?from=${fromDate}&to=${toDate}`),
      apiFetch<{
        today: {
          businessDate: string;
          cashSales: number;
          cashChangeGiven: number;
          netCashReceived: number;
        };
        history: EndOfDayClose[];
      }>('/api/reports/eod'),
    ]);
    setDashboard(dashRes);
    setReport(repRes);
    setEodToday(eodRes.today);
    setEodHistory(eodRes.history);
  }, [fromDate, toDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const dailyChartConfig = useMemo(() => {
    const series = report?.dailySeries ?? [];
    const factor = Math.pow(10, settings.currency_decimals);
    return {
      type: 'line' as const,
      data: {
        labels: series.map((d) => d.date.slice(5)),
        datasets: [
          {
            label: 'Sales',
            data: series.map((d) => Number((d.total / factor).toFixed(2))),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.15)',
            tension: 0.25,
          },
          {
            label: 'Profit',
            data: series.map((d) => Number(((d.profit ?? 0) / factor).toFixed(2))),
            borderColor: '#38bdf8',
            backgroundColor: 'rgba(56, 189, 248, 0.15)',
            tension: 0.25,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#94a3b8' } } },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
          y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
        },
      },
    };
  }, [report, settings.currency_decimals]);

  const paymentChartConfig = useMemo(() => {
    const rows = report?.byPaymentMethod ?? [];
    const factor = Math.pow(10, settings.currency_decimals);
    return {
      type: 'bar' as const,
      data: {
        labels: rows.map((r) => r.method),
        datasets: [
          {
            label: 'Revenue',
            data: rows.map((r) => Number((r.total / factor).toFixed(2))),
            backgroundColor: ['#10b981', '#0ea5e9', '#f59e0b'],
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { display: false } },
          y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
        },
      },
    };
  }, [report, settings.currency_decimals]);

  const exportCsv = async () => {
    if (!report) return;
    const lines = [
      'Date,Transactions,Sales,Estimated Profit',
      ...report.dailySeries.map(
        (d) =>
          `${d.date},${d.count},${(d.total / Math.pow(10, settings.currency_decimals)).toFixed(settings.currency_decimals)},${((d.profit ?? 0) / Math.pow(10, settings.currency_decimals)).toFixed(settings.currency_decimals)}`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    await shareOrDownloadFile(blob, `shopscan-report-${fromDate}-to-${toDate}.csv`, 'Sales Report');
  };

  const exportPdf = async () => {
    if (!report) return;
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(StandardFonts.Helvetica);

    let y = 790;
    const draw = (txt: string, size = 11, bold = false) => {
      page.drawText(txt, {
        x: 44,
        y,
        size,
        font: bold ? fontBold : fontReg,
        color: rgb(0.08, 0.1, 0.16),
      });
      y -= size + 8;
    };

    draw(`${settings.shop_name} — Sales & Inventory Report`, 16, true);
    draw(`Period: ${fromDate} to ${toDate}`, 10);
    y -= 8;
    draw(
      `Total Sales: ${fmt(report.summary.salesTotal)} (${report.summary.transactions} transactions)`,
      11,
      true
    );
    draw(`Estimated Profit: ${fmt(report.summary.estimatedProfit ?? 0)}`, 11, true);
    draw(`Average Ticket: ${fmt(report.summary.avgTicket)}`);
    draw(`Discounts: ${fmt(report.summary.totalDiscounts)} | Tax: ${fmt(report.summary.totalTax)}`);
    draw(
      `Stock Valuation: Cost ${fmt(report.summary.stockValuationCost ?? 0)} | Retail ${fmt(report.summary.stockValuationRetail)}`
    );
    y -= 10;
    draw('Top Sellers', 12, true);
    for (const item of report.bestSellers.slice(0, 10)) {
      draw(`• ${item.name} — Qty ${item.qty} — ${fmt(item.revenue)}`, 10);
    }

    const bytes = await doc.save();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    await shareOrDownloadFile(blob, `shopscan-report-${fromDate}-to-${toDate}.pdf`, 'Sales Report');
  };

  const expectedTotal =
    toMinorUnits(openingCash || '0', settings.currency_decimals) + (eodToday?.netCashReceived ?? 0);
  const countedMinor = toMinorUnits(countedCash || '0', settings.currency_decimals);
  const eodDiff = countedMinor - expectedTotal;

  const handleSaveEod = async (e: React.FormEvent) => {
    e.preventDefault();
    setEodMsg(null);
    await apiFetch('/api/reports/eod', {
      method: 'POST',
      body: JSON.stringify({
        opening_cash: toMinorUnits(openingCash || '0', settings.currency_decimals),
        counted_cash: countedMinor,
        notes: eodNotes,
      }),
    });
    setEodNotes('');
    setEodMsg('End-of-day cash close recorded.');
    await loadAll();
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 pb-28 pt-4 sm:px-6 lg:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Dashboard & Reports</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sales performance, profit, stock valuation, and daily cash reconciliation
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void exportCsv()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => void exportPdf()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
          >
            <FileText className="h-4 w-4" />
            Export PDF
          </button>
        </div>
      </div>

      {dashboard?.backupOverdueDays && dashboard.backupOverdueDays >= 7 && (
        <div className="flex items-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            No manual backup downloaded or run in{' '}
            {dashboard.backupOverdueDays === 999
              ? '7+ days'
              : `${dashboard.backupOverdueDays} days`}
            . Visit More → Backup & Restore to download a .zip backup.
          </span>
        </div>
      )}

      {/* Today KPI Strip */}
      {dashboard && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="text-xs text-slate-500">Today&apos;s Sales</div>
            <div className="mt-1 font-mono-num text-xl font-bold text-emerald-600 dark:text-emerald-400">
              {fmt(dashboard.todaySalesTotal)}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="text-xs text-slate-500">Today&apos;s Transactions</div>
            <div className="mt-1 font-mono-num text-xl font-bold text-slate-900 dark:text-white">
              {dashboard.todayTransactions}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="text-xs text-slate-500">Today&apos;s Est. Profit</div>
            <div className="mt-1 font-mono-num text-xl font-bold text-sky-500">
              {fmt(dashboard.todayEstimatedProfit ?? 0)}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
            <div className="text-xs text-slate-500">Low Stock Alerts</div>
            <div className="mt-1 font-mono-num text-xl font-bold text-amber-500">
              {dashboard.lowStockCount}
            </div>
          </div>
        </div>
      )}

      {/* Range Selector */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900">
          {(
            [
              ['today', 'Today'],
              ['week', '7 Days'],
              ['month', '30 Days'],
              ['custom', 'Custom'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => applyPreset(k)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium ${
                preset === k
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setPreset('custom');
            setFromDate(e.target.value);
          }}
          className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-800 dark:bg-[#131A26]"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setPreset('custom');
            setToDate(e.target.value);
          }}
          className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-800 dark:bg-[#131A26]"
        />
      </div>

      {/* Period Summary + Charts */}
      {report && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <div className="text-xs text-slate-500">Range Sales</div>
              <div className="mt-1 font-mono-num text-lg font-bold text-slate-900 dark:text-white">
                {fmt(report.summary.salesTotal)}
              </div>
              <div className="text-xs text-slate-500">
                {report.summary.transactions} sales · Avg {fmt(report.summary.avgTicket)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <div className="text-xs text-slate-500">Range Profit</div>
              <div className="mt-1 font-mono-num text-lg font-bold text-emerald-500">
                {fmt(report.summary.estimatedProfit ?? 0)}
              </div>
              <div className="text-xs text-slate-500">
                Voided: {report.summary.voidedCount} ({fmt(report.summary.voidedTotal)})
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <div className="text-xs text-slate-500">Stock Valuation (Cost)</div>
              <div className="mt-1 font-mono-num text-lg font-bold text-slate-900 dark:text-white">
                {fmt(report.summary.stockValuationCost ?? 0)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <div className="text-xs text-slate-500">Stock Valuation (Retail)</div>
              <div className="mt-1 font-mono-num text-lg font-bold text-slate-900 dark:text-white">
                {fmt(report.summary.stockValuationRetail)}
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26] lg:col-span-2">
              <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                Sales & Profit Trend
              </h2>
              <ChartCanvas config={dailyChartConfig} heightClass="h-64" />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                By Payment Method
              </h2>
              <ChartCanvas config={paymentChartConfig} heightClass="h-64" />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Best Sellers</h3>
              <div className="mt-2 space-y-2 text-xs">
                {report.bestSellers.slice(0, 6).map((b) => (
                  <div key={b.product_id} className="flex justify-between gap-2">
                    <span className="truncate">{b.name}</span>
                    <span className="shrink-0 font-mono-num text-emerald-500">
                      {b.qty} · {fmt(b.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">By Category</h3>
              <div className="mt-2 space-y-2 text-xs">
                {report.byCategory.slice(0, 6).map((c) => (
                  <div key={c.category} className="flex justify-between gap-2">
                    <span className="truncate">{c.category}</span>
                    <span className="shrink-0 font-mono-num">{fmt(c.total)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#131A26]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">By Cashier</h3>
              <div className="mt-2 space-y-2 text-xs">
                {report.byCashier.map((c) => (
                  <div key={c.cashier} className="flex justify-between gap-2">
                    <span className="truncate">{c.cashier}</span>
                    <span className="shrink-0 font-mono-num">
                      {c.count} · {fmt(c.total)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* End-of-Day Cash Close */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131A26]">
        <div className="flex items-center gap-2">
          <Wallet className="h-5 w-5 text-emerald-500" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            End-of-Day Cash Close
          </h2>
        </div>

        <form onSubmit={(e) => void handleSaveEod(e)} className="mt-4 grid gap-3 sm:grid-cols-4">
          <div>
            <label className="block text-xs text-slate-500">Opening Cash</label>
            <input
              type="number"
              step="any"
              min="0"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500">Expected Cash</label>
            <div className="mt-1 flex min-h-[44px] items-center rounded-xl bg-slate-100 px-3 font-mono-num text-sm font-bold dark:bg-slate-900">
              {fmt(expectedTotal)}
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500">Counted Cash</label>
            <input
              type="number"
              step="any"
              min="0"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 font-mono-num text-sm dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500">Difference</label>
            <div
              className={`mt-1 flex min-h-[44px] items-center rounded-xl bg-slate-100 px-3 font-mono-num text-sm font-bold dark:bg-slate-900 ${
                eodDiff === 0 ? 'text-emerald-500' : eodDiff > 0 ? 'text-sky-500' : 'text-rose-500'
              }`}
            >
              {fmt(eodDiff)}
            </div>
          </div>

          <div className="sm:col-span-3">
            <input
              type="text"
              value={eodNotes}
              onChange={(e) => setEodNotes(e.target.value)}
              placeholder="Drawer note (optional)"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950"
          >
            Save Cash Close
          </button>
        </form>

        {eodMsg && <p className="mt-2 text-xs text-emerald-500">{eodMsg}</p>}

        {eodHistory.length > 0 && (
          <div className="mt-4 divide-y divide-slate-100 border-t border-slate-200 pt-2 text-xs dark:divide-slate-800 dark:border-slate-800">
            {eodHistory.slice(0, 5).map((e) => (
              <div key={e.id} className="flex justify-between py-2">
                <span>
                  {e.business_date} · {e.user_name} {e.notes ? `· ${e.notes}` : ''}
                </span>
                <span className="font-mono-num">
                  Counted {fmt(e.counted_cash)} (Diff {fmt(e.difference)})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

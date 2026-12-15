import React, { useState } from 'react';
import { Bluetooth, FileDown, ImageDown, Printer, Share2, X } from 'lucide-react';
import { formatMoney } from '@shared/money';
import type { Sale, ShopSettings } from '@shared/types';
import {
  generateReceiptImageBlob,
  generateReceiptPdfBlob,
  printEscPosBluetooth,
  shareOrDownloadFile,
} from './receiptExport';

interface ReceiptModalProps {
  sale: Sale;
  settings: Pick<
    ShopSettings,
    | 'shop_name'
    | 'shop_address'
    | 'shop_phone'
    | 'receipt_footer'
    | 'currency_symbol'
    | 'currency_decimals'
  >;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ sale, settings, onClose }) => {
  const [paperWidth, setPaperWidth] = useState<'80mm' | '58mm'>('80mm');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);

  const handlePrint = () => {
    document.documentElement.style.setProperty('--receipt-width', paperWidth);
    window.print();
  };

  const handlePdf = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const blob = await generateReceiptPdfBlob(sale, settings);
      const mode = await shareOrDownloadFile(
        blob,
        `${sale.receipt_number}.pdf`,
        `Receipt ${sale.receipt_number}`
      );
      setStatusMsg(mode === 'shared' ? 'PDF receipt shared.' : 'PDF receipt downloaded.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImage = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const blob = await generateReceiptImageBlob(sale, settings);
      const mode = await shareOrDownloadFile(
        blob,
        `${sale.receipt_number}.png`,
        `Receipt ${sale.receipt_number}`
      );
      setStatusMsg(mode === 'shared' ? 'Image receipt shared.' : 'Image receipt downloaded.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Image export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleBluetoothPrint = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await printEscPosBluetooth(sale, settings);
      setStatusMsg('Sent receipt to Bluetooth ESC/POS printer.');
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? `${err.message} Use Thermal Print as fallback.`
          : 'Bluetooth print failed. Use Thermal Print as fallback.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sale Receipt"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131A26] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Receipt {sale.receipt_number}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {new Date(sale.created_at).toLocaleString()} · {sale.cashier_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable thermal preview */}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Thermal paper width
            </span>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
              {(['58mm', '80mm'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setPaperWidth(w)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                    paperWidth === w
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div
            id="thermal-receipt-print"
            style={{ maxWidth: paperWidth === '58mm' ? '260px' : '340px' }}
            className="mx-auto rounded-xl border border-slate-200 bg-white p-4 font-mono text-xs text-slate-900 shadow-sm"
          >
            <div className="text-center">
              <div className="text-sm font-bold">{settings.shop_name}</div>
              {settings.shop_address && <div className="text-[11px]">{settings.shop_address}</div>}
              {settings.shop_phone && <div className="text-[11px]">Tel: {settings.shop_phone}</div>}
            </div>

            <div className="my-2 border-t border-dashed border-slate-400" />
            <div className="space-y-0.5 text-[11px]">
              <div className="flex justify-between">
                <span>Receipt</span>
                <span className="font-bold">{sale.receipt_number}</span>
              </div>
              <div className="flex justify-between">
                <span>Date</span>
                <span>{new Date(sale.created_at).toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span>Cashier</span>
                <span>{sale.cashier_name}</span>
              </div>
              {sale.customer_name && (
                <div className="flex justify-between">
                  <span>Customer</span>
                  <span>{sale.customer_name}</span>
                </div>
              )}
              {sale.status === 'VOIDED' && (
                <div className="mt-1 bg-rose-100 py-0.5 text-center font-bold text-rose-700">
                  VOIDED: {sale.void_reason}
                </div>
              )}
            </div>

            <div className="my-2 border-t border-dashed border-slate-400" />
            <div className="space-y-1.5">
              {(sale.items ?? []).map((item) => (
                <div key={item.id}>
                  <div className="font-semibold">{item.name_snapshot}</div>
                  <div className="flex justify-between text-[11px] tabular-nums">
                    <span>
                      {item.quantity} {item.unit_snapshot} x {fmt(item.price_snapshot)}
                    </span>
                    <span>{fmt(item.line_total)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="my-2 border-t border-dashed border-slate-400" />
            <div className="space-y-0.5 text-[11px] tabular-nums">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{fmt(sale.subtotal)}</span>
              </div>
              {sale.discount_amount > 0 && (
                <div className="flex justify-between">
                  <span>Discount</span>
                  <span>-{fmt(sale.discount_amount)}</span>
                </div>
              )}
              {sale.tax_amount > 0 && (
                <div className="flex justify-between">
                  <span>Tax</span>
                  <span>{fmt(sale.tax_amount)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1 text-sm font-bold">
                <span>TOTAL</span>
                <span>{fmt(sale.total)}</span>
              </div>
            </div>

            <div className="my-2 border-t border-dashed border-slate-400" />
            <div className="space-y-0.5 text-[11px] tabular-nums">
              {(sale.payments ?? []).map((p) => (
                <div key={p.id} className="flex justify-between">
                  <span>Paid ({p.method})</span>
                  <span>{fmt(p.amount)}</span>
                </div>
              ))}
              {sale.change_given > 0 && (
                <div className="flex justify-between font-bold">
                  <span>Change</span>
                  <span>{fmt(sale.change_given)}</span>
                </div>
              )}
            </div>

            {settings.receipt_footer && (
              <div className="mt-3 border-t border-dashed border-slate-400 pt-2 text-center text-[11px]">
                {settings.receipt_footer}
              </div>
            )}
          </div>

          {statusMsg && (
            <p className="mt-3 text-center text-xs text-emerald-600 dark:text-emerald-400">
              {statusMsg}
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="grid grid-cols-2 gap-2 border-t border-slate-200 p-4 dark:border-slate-800 sm:grid-cols-4">
          <button
            type="button"
            onClick={handlePrint}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Printer className="h-4 w-4" />
            Print ({paperWidth})
          </button>
          <button
            type="button"
            onClick={() => void handlePdf()}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            {typeof navigator.share === 'function' ? (
              <Share2 className="h-4 w-4" />
            ) : (
              <FileDown className="h-4 w-4" />
            )}
            PDF
          </button>
          <button
            type="button"
            onClick={() => void handleImage()}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ImageDown className="h-4 w-4" />
            Image
          </button>
          <button
            type="button"
            onClick={() => void handleBluetoothPrint()}
            disabled={busy}
            title="Web Bluetooth ESC/POS (Chromium on HTTPS only)"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Bluetooth className="h-4 w-4" />
            ESC/POS
          </button>
        </div>
      </div>
    </div>
  );
};

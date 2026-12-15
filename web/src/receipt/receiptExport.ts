import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatMoney } from '@shared/money';
import type { Sale, ShopSettings } from '@shared/types';

export async function generateReceiptPdfBlob(
  sale: Sale,
  settings: Pick<
    ShopSettings,
    | 'shop_name'
    | 'shop_address'
    | 'shop_phone'
    | 'receipt_footer'
    | 'currency_symbol'
    | 'currency_decimals'
  >
): Promise<Blob> {
  const doc = await PDFDocument.create();
  const items = sale.items ?? [];
  const lineHeight = 14;
  const pageWidth = 226; // ~80mm thermal width in points
  const estimatedHeight = Math.max(320, 230 + items.length * 28);
  const page = doc.addPage([pageWidth, estimatedHeight]);

  const fontRegular = await doc.embedFont(StandardFonts.Courier);
  const fontBold = await doc.embedFont(StandardFonts.CourierBold);

  const fmt = (minor: number) =>
    formatMoney(minor, settings.currency_symbol, settings.currency_decimals);

  let y = estimatedHeight - 24;
  const left = 14;
  const right = pageWidth - 14;

  const drawCentered = (text: string, size = 10, bold = false) => {
    const f = bold ? fontBold : fontRegular;
    const w = f.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: Math.max(left, (pageWidth - w) / 2),
      y,
      size,
      font: f,
      color: rgb(0, 0, 0),
    });
    y -= lineHeight;
  };

  const drawPair = (label: string, val: string, bold = false, size = 9) => {
    const f = bold ? fontBold : fontRegular;
    page.drawText(label, { x: left, y, size, font: f, color: rgb(0, 0, 0) });
    const valW = f.widthOfTextAtSize(val, size);
    page.drawText(val, { x: Math.max(left, right - valW), y, size, font: f, color: rgb(0, 0, 0) });
    y -= lineHeight;
  };

  const drawDivider = () => {
    page.drawText('----------------------------------', {
      x: left,
      y,
      size: 9,
      font: fontRegular,
      color: rgb(0.3, 0.3, 0.3),
    });
    y -= lineHeight;
  };

  drawCentered(settings.shop_name, 12, true);
  if (settings.shop_address) drawCentered(settings.shop_address.slice(0, 34), 8);
  if (settings.shop_phone) drawCentered(`Tel: ${settings.shop_phone}`, 8);
  drawDivider();

  drawPair('Receipt:', sale.receipt_number, true);
  drawPair('Date:', new Date(sale.created_at).toLocaleString().slice(0, 22));
  drawPair('Cashier:', sale.cashier_name);
  if (sale.customer_name) drawPair('Customer:', sale.customer_name);
  if (sale.status === 'VOIDED') {
    drawCentered('*** VOIDED RECEIPT ***', 10, true);
  }
  drawDivider();

  for (const item of items) {
    page.drawText(item.name_snapshot.slice(0, 32), {
      x: left,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0, 0, 0),
    });
    y -= 12;
    drawPair(`  ${item.quantity} x ${fmt(item.price_snapshot)}`, fmt(item.line_total), false, 8.5);
  }

  drawDivider();
  drawPair('Subtotal', fmt(sale.subtotal));
  if (sale.discount_amount > 0) {
    drawPair('Discount', `-${fmt(sale.discount_amount)}`);
  }
  if (sale.tax_amount > 0) {
    drawPair('Tax', fmt(sale.tax_amount));
  }
  drawPair('TOTAL', fmt(sale.total), true, 11);
  drawDivider();
  drawPair(`Paid (${sale.payment_method})`, fmt(sale.amount_paid));
  if (sale.change_given > 0) {
    drawPair('Change', fmt(sale.change_given), true);
  }

  y -= 6;
  if (settings.receipt_footer) {
    drawCentered(settings.receipt_footer.slice(0, 36), 8);
  }

  const bytes = await doc.save();
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

export async function generateReceiptImageBlob(
  sale: Sale,
  settings: Pick<
    ShopSettings,
    | 'shop_name'
    | 'shop_address'
    | 'shop_phone'
    | 'receipt_footer'
    | 'currency_symbol'
    | 'currency_decimals'
  >
): Promise<Blob> {
  const items = sale.items ?? [];
  const width = 440;
  const height = Math.max(460, 330 + items.length * 42);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#0f172a';

  const fmt = (minor: number) =>
    formatMoney(minor, settings.currency_symbol, settings.currency_decimals);

  let y = 38;
  const pad = 26;

  const centerText = (text: string, font: string) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.fillText(text, width / 2, y);
    y += 22;
  };

  const pairText = (leftTxt: string, rightTxt: string, bold = false) => {
    ctx.font = bold ? 'bold 14px monospace' : '14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(leftTxt, pad, y);
    ctx.textAlign = 'right';
    ctx.fillText(rightTxt, width - pad, y);
    y += 21;
  };

  const divider = () => {
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y - 6);
    ctx.lineTo(width - pad, y - 6);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 12;
  };

  centerText(settings.shop_name, 'bold 20px sans-serif');
  if (settings.shop_address) centerText(settings.shop_address, '13px sans-serif');
  if (settings.shop_phone) centerText(`Tel: ${settings.shop_phone}`, '13px sans-serif');
  divider();

  pairText('Receipt', sale.receipt_number, true);
  pairText('Date', new Date(sale.created_at).toLocaleString());
  pairText('Cashier', sale.cashier_name);
  if (sale.customer_name) pairText('Customer', sale.customer_name);
  divider();

  for (const item of items) {
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.name_snapshot.slice(0, 38), pad, y);
    y += 18;
    pairText(`  ${item.quantity} x ${fmt(item.price_snapshot)}`, fmt(item.line_total));
  }

  divider();
  pairText('Subtotal', fmt(sale.subtotal));
  if (sale.discount_amount > 0) pairText('Discount', `-${fmt(sale.discount_amount)}`);
  if (sale.tax_amount > 0) pairText('Tax', fmt(sale.tax_amount));
  pairText('TOTAL', fmt(sale.total), true);
  divider();
  pairText(`Paid (${sale.payment_method})`, fmt(sale.amount_paid));
  if (sale.change_given > 0) pairText('Change', fmt(sale.change_given), true);

  if (settings.receipt_footer) {
    y += 14;
    centerText(settings.receipt_footer, '13px sans-serif');
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render receipt image'));
    }, 'image/png');
  });
}

export async function shareOrDownloadFile(
  blob: Blob,
  filename: string,
  title: string
): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], filename, { type: blob.type });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ title, files: [file] });
      return 'shared';
    } catch {
      // Fall back to direct download if share dismissed or blocked
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return 'downloaded';
}

export async function printEscPosBluetooth(
  sale: Sale,
  settings: Pick<
    ShopSettings,
    | 'shop_name'
    | 'shop_address'
    | 'shop_phone'
    | 'receipt_footer'
    | 'currency_symbol'
    | 'currency_decimals'
  >
): Promise<void> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }) => Promise<{
        gatt?: {
          connect: () => Promise<{
            getPrimaryServices: () => Promise<
              Array<{
                getCharacteristics: () => Promise<
                  Array<{
                    properties: { write?: boolean; writeWithoutResponse?: boolean };
                    writeValue: (val: BufferSource) => Promise<void>;
                  }>
                >;
              }>
            >;
          }>;
        };
      }>;
    };
  };

  if (!nav.bluetooth) {
    throw new Error('Web Bluetooth is only supported in Chromium browsers on HTTPS.');
  }

  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb'],
  });
  const server = await device.gatt?.connect();
  if (!server) throw new Error('Could not connect to Bluetooth thermal printer');

  const services = await server.getPrimaryServices();
  let writableChar: { writeValue: (val: BufferSource) => Promise<void> } | null = null;
  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    for (const ch of chars) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) {
        writableChar = ch;
        break;
      }
    }
    if (writableChar) break;
  }

  if (!writableChar) {
    throw new Error('No writable ESC/POS characteristic found on this printer');
  }

  const fmt = (m: number) => formatMoney(m, settings.currency_symbol, settings.currency_decimals);
  const lines = [
    settings.shop_name,
    settings.shop_address,
    settings.shop_phone ? `Tel: ${settings.shop_phone}` : '',
    '--------------------------------',
    `Receipt: ${sale.receipt_number}`,
    `Cashier: ${sale.cashier_name}`,
    `Date: ${new Date(sale.created_at).toLocaleString()}`,
    '--------------------------------',
    ...(sale.items ?? []).flatMap((i) => [
      i.name_snapshot,
      `  ${i.quantity} x ${fmt(i.price_snapshot)} = ${fmt(i.line_total)}`,
    ]),
    '--------------------------------',
    `Subtotal: ${fmt(sale.subtotal)}`,
    ...(sale.discount_amount > 0 ? [`Discount: -${fmt(sale.discount_amount)}`] : []),
    ...(sale.tax_amount > 0 ? [`Tax: ${fmt(sale.tax_amount)}`] : []),
    `TOTAL: ${fmt(sale.total)}`,
    `Paid (${sale.payment_method}): ${fmt(sale.amount_paid)}`,
    ...(sale.change_given > 0 ? [`Change: ${fmt(sale.change_given)}`] : []),
    '--------------------------------',
    settings.receipt_footer || '',
    '\n\n\n',
  ].filter(Boolean);

  const encoder = new TextEncoder();
  const initBytes = new Uint8Array([0x1b, 0x40]); // ESC @ initialize
  const bodyBytes = encoder.encode(lines.join('\n'));
  const cutBytes = new Uint8Array([0x1d, 0x56, 0x41, 0x10]); // GS V cut
  const payload = new Uint8Array(initBytes.length + bodyBytes.length + cutBytes.length);
  payload.set(initBytes, 0);
  payload.set(bodyBytes, initBytes.length);
  payload.set(cutBytes, initBytes.length + bodyBytes.length);

  // Send in 100-byte BLE chunks
  for (let i = 0; i < payload.length; i += 100) {
    await writableChar.writeValue(payload.slice(i, i + 100));
  }
}

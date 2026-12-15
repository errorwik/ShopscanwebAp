import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatMoney } from '@shared/money';
import type { Product } from '@shared/types';

// Deterministic barcode stripe pattern encoder (Code-39 / visual EAN-like encoding for offline label sheets)
const CODE39_MAP: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '*': 'nwnnwnwnn',
};

function encodeCode39Bars(text: string): number[] {
  const safe = `*${text.toUpperCase().replace(/[^0-9A-Z\-. ]/g, '-')}*`;
  const widths: number[] = [];
  for (let idx = 0; idx < safe.length; idx++) {
    const pattern = CODE39_MAP[safe[idx]] || CODE39_MAP['-'];
    for (let j = 0; j < pattern.length; j++) {
      widths.push(pattern[j] === 'w' ? 2.4 : 1.0);
    }
    widths.push(1.0); // inter-character narrow space
  }
  return widths;
}

export async function generateBarcodeLabelsPdf(
  products: Product[],
  currencySymbol: string,
  currencyDecimals: number,
  copiesPerProduct = 1
): Promise<Blob> {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const labels: Product[] = [];
  for (const p of products) {
    for (let i = 0; i < copiesPerProduct; i++) {
      labels.push(p);
    }
  }

  const pageW = 595; // A4
  const pageH = 842;
  const cols = 3;
  const rows = 7;
  const marginX = 24;
  const marginY = 28;
  const cellW = (pageW - marginX * 2) / cols;
  const cellH = (pageH - marginY * 2) / rows;
  const perPage = cols * rows;

  for (let i = 0; i < labels.length; i += perPage) {
    const page = doc.addPage([pageW, pageH]);
    const slice = labels.slice(i, i + perPage);

    slice.forEach((product, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = marginX + col * cellW;
      const y = pageH - marginY - (row + 1) * cellH;

      page.drawRectangle({
        x: x + 4,
        y: y + 4,
        width: cellW - 8,
        height: cellH - 8,
        borderColor: rgb(0.82, 0.85, 0.9),
        borderWidth: 0.75,
      });

      const title = product.name.slice(0, 24);
      page.drawText(title, {
        x: x + 12,
        y: y + cellH - 22,
        size: 9,
        font: fontBold,
        color: rgb(0.06, 0.09, 0.16),
      });

      const priceText = formatMoney(product.selling_price, currencySymbol, currencyDecimals);
      page.drawText(priceText, {
        x: x + 12,
        y: y + cellH - 35,
        size: 10,
        font: fontBold,
        color: rgb(0.02, 0.55, 0.35),
      });

      const widths = encodeCode39Bars(product.barcode);
      const totalUnits = widths.reduce((a, b) => a + b, 0);
      const maxBarW = cellW - 24;
      const unitPx = Math.min(1.4, maxBarW / totalUnits);
      let bx = x + (cellW - totalUnits * unitPx) / 2;
      const barY = y + 24;
      const barH = 34;

      widths.forEach((w, wIdx) => {
        const pxW = w * unitPx;
        if (wIdx % 2 === 0) {
          page.drawRectangle({
            x: bx,
            y: barY,
            width: pxW,
            height: barH,
            color: rgb(0, 0, 0),
          });
        }
        bx += pxW;
      });

      page.drawText(product.barcode, {
        x: x + 12,
        y: y + 11,
        size: 8,
        font: fontMono,
        color: rgb(0.2, 0.25, 0.3),
      });
    });
  }

  const bytes = await doc.save();
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

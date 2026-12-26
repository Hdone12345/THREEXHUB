import { jsPDF } from 'jspdf';
import {
  formatReceiptNaira,
  inferProviderTheme,
  type BrandedReceiptData,
  type BrandedReceiptRow,
} from '../components/BrandedReceiptCard';
import { BRAND_LOGO_URL } from '../components/PageLoader';

export interface VtuOrderReceiptModel {
  id: string;
  reference: string;
  providerReference?: string;
  serviceType: string;
  serviceLabel: string;
  providerName: string;
  target: string;
  planLabel: string;
  quantity: number;
  amountCharged: number;
  status: 'pending' | 'success' | 'failed';
  refunded?: boolean;
  message: string;
  createdAt: string;
  updatedAt: string;
  userName?: string;
  meta?: {
    customerName?: string;
    customerAddress?: string;
    meterType?: 'prepaid' | 'postpaid';
    meterToken?: string;
    units?: string;
    subscriptionType?: 'renew' | 'change';
    vouchers?: Array<{
      pin: string;
      serial: string;
      loadCode: string;
      network: string;
      amount: number;
    }>;
    educationPins?: Array<{
      pin: string;
      serial: string;
      exam: string;
    }>;
    senderId?: string;
    recipientCount?: number;
    smsPages?: number;
    smsJobId?: string;
    deliveryReport?: string;
    socialPlatform?: string;
    socialServiceId?: string;
    socialLink?: string;
    socialOrderId?: string;
    socialStartCount?: number;
    socialRemains?: number;
  };
}

let cachedBrandLogoImg: HTMLImageElement | null = null;
let brandLogoPromise: Promise<HTMLImageElement | null> | null = null;

export function preloadBrandLogo(): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedBrandLogoImg && cachedBrandLogoImg.complete && cachedBrandLogoImg.naturalWidth > 0) {
    return Promise.resolve(cachedBrandLogoImg);
  }
  if (!brandLogoPromise) {
    brandLogoPromise = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        cachedBrandLogoImg = img;
        resolve(img);
      };
      img.onerror = () => {
        resolve(null);
      };
      img.src = BRAND_LOGO_URL;
    });
  }
  return brandLogoPromise;
}

// Kick off logo preload on module import so synchronous blob exports also get the real logo
if (typeof window !== 'undefined') {
  void preloadBrandLogo();
}

function sanitizeGatewayCopy(raw: string, status: 'pending' | 'success' | 'failed'): string {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/[^\s]*bigisub[^\s]*/gi, '3XHUB')
    .replace(/https?:\/\/[^\s]*verifyplatform[^\s]*/gi, '3XHUB')
    .replace(/\b(?:api\.)?bigisub(?:\.ng|\.com)?\b/gi, '3XHUB')
    .replace(/\brif\s*africa\b/gi, '3XHUB')
    .replace(/verifyplatform/gi, '3XHUB')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return status === 'success'
      ? 'TRANSACTION SUCCESSFUL'
      : status === 'failed'
        ? 'TRANSACTION FAILED'
        : 'TRANSACTION PROCESSING';
  }
  return cleaned;
}

export function vtuOrderToBrandedReceipt(order: VtuOrderReceiptModel): BrandedReceiptData {
  const provider = (order.providerName || '3X HUB').trim();
  const isPhoneService = order.serviceType === 'airtime' || order.serviceType === 'data';

  let serviceDisplay = order.serviceLabel || 'VTU Transaction';
  if (order.serviceType === 'airtime') {
    serviceDisplay = `${provider} Airtime`;
  } else if (order.serviceType === 'data') {
    serviceDisplay = order.planLabel || `${provider} Data`;
  } else if (order.planLabel && order.planLabel.toLowerCase() !== serviceDisplay.toLowerCase()) {
    serviceDisplay = `${serviceDisplay} · ${order.planLabel}`;
  }

  const rows: BrandedReceiptRow[] = [
    { label: 'Service', value: serviceDisplay },
    { label: 'Amount Paid', value: formatReceiptNaira(order.amountCharged) },
    { label: 'Transaction ID', value: order.reference, mono: true },
  ];

  if (order.meta?.customerName) {
    rows.push({
      label: 'Customer Name',
      value: order.meta.customerName.trim(),
      highlight: true,
    });
  }

  if (order.target) {
    rows.push({
      label: isPhoneService ? 'Phone Number' : 'Account / Target',
      value: order.target,
      mono: true,
    });
  }

  if (order.quantity && order.quantity > 1) {
    rows.push({ label: 'Quantity', value: String(order.quantity) });
  }

  if (order.meta?.meterType) {
    rows.push({ label: 'Meter Type', value: order.meta.meterType.toUpperCase() });
  }

  if (order.meta?.educationPins && order.meta.educationPins.length > 0) {
    order.meta.educationPins.forEach((ep, idx) => {
      rows.push({
        label: order.meta!.educationPins!.length > 1 ? `Exam PIN #${idx + 1}` : 'Exam PIN',
        value: `${ep.pin} (S/N: ${ep.serial})`,
        mono: true,
      });
    });
  }

  if (order.meta?.vouchers && order.meta.vouchers.length > 0) {
    const shown = order.meta.vouchers.slice(0, 4);
    shown.forEach((v, idx) => {
      rows.push({
        label: `Voucher PIN #${idx + 1}`,
        value: `${v.pin} · Dial ${v.loadCode}`,
        mono: true,
      });
    });
    if (order.meta.vouchers.length > 4) {
      rows.push({
        label: 'Additional PINs',
        value: `+${order.meta.vouchers.length - 4} more (download A4 sheet)`,
      });
    }
  }

  rows.push({ label: 'Date & Time', value: order.createdAt || new Date().toLocaleString() });

  if (order.userName && order.userName.trim()) {
    rows.push({
      label: 'Processed By (Agent)',
      value: order.userName.trim(),
    });
  }

  return {
    status: order.status,
    amount: order.amountCharged,
    rows,
    providerLabel: provider.toUpperCase(),
    providerTheme: inferProviderTheme(provider, false),
    responseTitle: 'Network Response',
    responseText: sanitizeGatewayCopy(order.message, order.status),
    extraToken: order.meta?.meterToken
      ? {
          label: 'Prepaid Electricity Meter Token',
          value: order.meta.meterToken,
          subtext: order.meta.units ? `Units Issued: ${order.meta.units}` : undefined,
        }
      : undefined,
    brandName: '3XHUB · RC9322100',
    supportEmail: 'abba3timescyberguru@gmail.com',
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapReceiptCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const raw = String(text || '').trim();
  if (!raw) return ['-'];
  const words = raw.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function renderBrandedReceiptToCanvas(
  receipt: BrandedReceiptData,
  logoImg: HTMLImageElement | null,
  baseWidthPx = 420,
  options?: { nonEditableWatermark?: boolean }
): HTMLCanvasElement {
  const scale = 3;
  const W = baseWidthPx * scale;
  const padX = 24 * scale;
  const contentW = W - padX * 2;
  const centerX = W / 2;

  const brandName = receipt.brandName || '3XHUB · RC9322100';
  const supportEmail = receipt.supportEmail || 'abba3timescyberguru@gmail.com';
  const fontSans = '"Plus Jakarta Sans", "DM Sans", system-ui, -apple-system, sans-serif';
  const fontMono = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  // Measure dynamic height first using a scratch canvas
  const scratch = document.createElement('canvas');
  scratch.width = W;
  scratch.height = 100;
  const mctx = scratch.getContext('2d')!;

  const rowLayouts = receipt.rows.map((row) => {
    const valFontSize = (row.mono ? 11.5 : 12.5) * scale;
    mctx.font = `700 ${valFontSize}px ${row.mono ? fontMono : fontSans}`;
    const maxValW = contentW * 0.56;
    const lines = wrapReceiptCanvasText(
      mctx,
      row.highlight ? row.value.toUpperCase() : row.value,
      maxValW
    );
    const lineH = valFontSize * 1.38;
    const rowH = Math.max(38 * scale, lines.length * lineH + 18 * scale);
    return { row, lines, lineH, rowH, valFontSize };
  });

  const respFontSize = 11.5 * scale;
  mctx.font = `800 ${respFontSize}px ${fontMono}`;
  const respLines = wrapReceiptCanvasText(
    mctx,
    receipt.responseText.toUpperCase(),
    contentW - 32 * scale
  );
  const respBoxH = 34 * scale + respLines.length * (respFontSize * 1.45) + 12 * scale;

  const extraTokenH = receipt.extraToken
    ? (receipt.extraToken.subtext ? 84 : 68) * scale
    : 0;
  const detailsCardH = rowLayouts.reduce((sum, item) => sum + item.rowH, 0) + 10 * scale;

  const totalH = Math.ceil(
    28 * scale + // top padding
      38 * scale + // brand logo row
      20 * scale + // gap
      54 * scale + // status circle
      30 * scale + // status text
      (receipt.amount > 0 ? 40 * scale : 8 * scale) + // hero amount
      (extraTokenH > 0 ? extraTokenH + 16 * scale : 0) +
      20 * scale + // gap before details card
      detailsCardH +
      14 * scale + // gap
      48 * scale + // provider badge box
      12 * scale + // gap
      respBoxH +
      22 * scale + // gap before footer divider
      54 * scale + // footer lines + bottom padding
      18 * scale
  );

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  // Clean crisp white card background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, totalH);

  // Optional subtle diagonal security watermark for verification receipts
  if (options?.nonEditableWatermark) {
    ctx.save();
    ctx.translate(W / 2, totalH / 2);
    ctx.rotate(-0.34);
    ctx.fillStyle = 'rgba(46, 125, 50, 0.04)';
    ctx.font = `800 ${26 * scale}px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.fillText('3X HUB OFFICIAL RECEIPT', 0, -45 * scale);
    ctx.fillText('VERIFIED · NON-EDITABLE', 0, 45 * scale);
    ctx.restore();
  }

  let y = 26 * scale;

  // 1. Top Brand Logo + Name (Centered)
  const logoSize = 34 * scale;
  ctx.font = `900 ${21 * scale}px ${fontSans}`;
  const brandTextW = ctx.measureText(brandName).width;
  const logoGap = 10 * scale;
  const lockupW = logoSize + logoGap + brandTextW;
  const lockupX = centerX - lockupW / 2;

  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    ctx.save();
    drawRoundedRectPath(ctx, lockupX, y, logoSize, logoSize, 8 * scale);
    ctx.clip();
    ctx.drawImage(logoImg, lockupX, y, logoSize, logoSize);
    ctx.restore();
    drawRoundedRectPath(ctx, lockupX, y, logoSize, logoSize, 8 * scale);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1 * scale;
    ctx.stroke();
  } else {
    drawRoundedRectPath(ctx, lockupX, y, logoSize, logoSize, 8 * scale);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.fillStyle = '#38BDF8';
    ctx.font = `900 ${14 * scale}px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('3X', lockupX + logoSize / 2, y + logoSize / 2 + 1 * scale);
  }

  ctx.fillStyle = '#232145';
  ctx.font = `900 ${21 * scale}px ${fontSans}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(brandName, lockupX + logoSize + logoGap, y + logoSize / 2 + 1 * scale);

  y += logoSize + 24 * scale;

  // 2. Centered Pastel Status Circle + Checkmark/Icon
  const statusStyles =
    receipt.status === 'success'
      ? { label: 'Successful', circle: '#E6F4EA', accent: '#2E7D32' }
      : receipt.status === 'failed'
        ? { label: 'Failed', circle: '#FEE2E2', accent: '#DC2626' }
        : { label: 'Pending', circle: '#FEF3C7', accent: '#D97706' };

  const circleR = 26 * scale;
  const circleCy = y + circleR;
  ctx.beginPath();
  ctx.arc(centerX, circleCy, circleR, 0, Math.PI * 2);
  ctx.fillStyle = statusStyles.circle;
  ctx.fill();

  ctx.strokeStyle = statusStyles.accent;
  ctx.lineWidth = 3.2 * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (receipt.status === 'success') {
    ctx.beginPath();
    ctx.moveTo(centerX - 9.5 * scale, circleCy + 1 * scale);
    ctx.lineTo(centerX - 2.5 * scale, circleCy + 8 * scale);
    ctx.lineTo(centerX + 10 * scale, circleCy - 7.5 * scale);
    ctx.stroke();
  } else if (receipt.status === 'failed') {
    ctx.beginPath();
    ctx.moveTo(centerX - 8 * scale, circleCy - 8 * scale);
    ctx.lineTo(centerX + 8 * scale, circleCy + 8 * scale);
    ctx.moveTo(centerX + 8 * scale, circleCy - 8 * scale);
    ctx.lineTo(centerX - 8 * scale, circleCy + 8 * scale);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(centerX, circleCy, 10 * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(centerX, circleCy - 5 * scale);
    ctx.lineTo(centerX, circleCy + 1 * scale);
    ctx.lineTo(centerX + 4.5 * scale, circleCy + 3.5 * scale);
    ctx.stroke();
  }

  y += circleR * 2 + 22 * scale;

  // Status Label
  ctx.fillStyle = statusStyles.accent;
  ctx.font = `800 ${18 * scale}px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(statusStyles.label, centerX, y);

  // Hero Amount
  if (receipt.amount > 0) {
    y += 34 * scale;
    ctx.fillStyle = '#232145';
    ctx.font = `900 ${28 * scale}px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.fillText(formatReceiptNaira(receipt.amount), centerX, y);
  }

  // Optional Prepaid Token Highlight
  if (receipt.extraToken) {
    y += 18 * scale;
    drawRoundedRectPath(ctx, padX, y, contentW, extraTokenH, 14 * scale);
    ctx.fillStyle = '#ECFDF5';
    ctx.fill();
    ctx.strokeStyle = '#A7F3D0';
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();

    ctx.fillStyle = '#047857';
    ctx.font = `800 ${9.5 * scale}px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.fillText(receipt.extraToken.label.toUpperCase(), centerX, y + 18 * scale);

    ctx.fillStyle = '#0F172A';
    ctx.font = `900 ${16 * scale}px ${fontMono}`;
    ctx.fillText(receipt.extraToken.value, centerX, y + 43 * scale);

    if (receipt.extraToken.subtext) {
      ctx.fillStyle = '#065F46';
      ctx.font = `600 ${10.5 * scale}px ${fontSans}`;
      ctx.fillText(receipt.extraToken.subtext, centerX, y + 66 * scale);
    }
    y += extraTokenH;
  }

  y += 22 * scale;

  // 3. Clean Rounded Details Card (#F8F9FB)
  drawRoundedRectPath(ctx, padX, y, contentW, detailsCardH, 14 * scale);
  ctx.fillStyle = '#F8F9FB';
  ctx.fill();
  ctx.strokeStyle = '#EDF0F5';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();

  let rowY = y + 5 * scale;
  rowLayouts.forEach((item, idx) => {
    const innerPad = 16 * scale;
    const textTop = rowY + 14 * scale;

    ctx.fillStyle = '#8B92A5';
    ctx.font = `500 ${12 * scale}px ${fontSans}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(item.row.label, padX + innerPad, textTop);

    ctx.fillStyle = item.row.highlight ? '#0F172A' : '#232145';
    ctx.font = `700 ${item.valFontSize}px ${item.row.mono ? fontMono : fontSans}`;
    ctx.textAlign = 'right';
    item.lines.forEach((line, lineIdx) => {
      ctx.fillText(line, padX + contentW - innerPad, textTop + lineIdx * item.lineH);
    });

    rowY += item.rowH;

    if (idx < rowLayouts.length - 1) {
      ctx.beginPath();
      ctx.strokeStyle = '#E9EDF3';
      ctx.lineWidth = 1 * scale;
      ctx.moveTo(padX + innerPad, rowY);
      ctx.lineTo(padX + contentW - innerPad, rowY);
      ctx.stroke();
    }
  });

  y += detailsCardH + 14 * scale;

  // 4. Provider Pill Box
  const providerBoxH = 48 * scale;
  drawRoundedRectPath(ctx, padX, y, contentW, providerBoxH, 11 * scale);
  ctx.fillStyle = '#F8F9FB';
  ctx.fill();
  ctx.strokeStyle = '#E5E9F0';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();

  const badgeSize = 26 * scale;
  const badgeX = padX + 14 * scale;
  const badgeY = y + (providerBoxH - badgeSize) / 2;
  const theme = receipt.providerTheme || 'default';
  const badgeStyle =
    theme === 'airtel'
      ? { bg: '#E11D48', fg: '#FFFFFF', text: 'a' }
      : theme === 'mtn'
        ? { bg: '#FACC15', fg: '#1E1B4B', text: 'MTN' }
        : theme === 'glo'
          ? { bg: '#16A34A', fg: '#FFFFFF', text: 'glo' }
          : theme === '9mobile'
            ? { bg: '#047857', fg: '#D1FAE5', text: '9m' }
            : theme === 'verify'
              ? { bg: '#0F172A', fg: '#38BDF8', text: 'ID' }
              : {
                  bg: '#1E293B',
                  fg: '#FFFFFF',
                  text: receipt.providerLabel.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2) || '3X',
                };

  drawRoundedRectPath(ctx, badgeX, badgeY, badgeSize, badgeSize, 6 * scale);
  ctx.fillStyle = badgeStyle.bg;
  ctx.fill();
  ctx.fillStyle = badgeStyle.fg;
  ctx.font = `900 ${9 * scale}px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeStyle.text, badgeX + badgeSize / 2, badgeY + badgeSize / 2 + 0.5 * scale);

  ctx.fillStyle = '#232145';
  ctx.font = `800 ${13 * scale}px ${fontSans}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    receipt.providerLabel.toUpperCase(),
    badgeX + badgeSize + 12 * scale,
    y + providerBoxH / 2 + 0.5 * scale
  );

  y += providerBoxH + 12 * scale;

  // 5. Network / Verification Response Box
  drawRoundedRectPath(ctx, padX, y, contentW, respBoxH, 11 * scale);
  ctx.fillStyle = '#F8F9FB';
  ctx.fill();
  ctx.strokeStyle = '#E5E9F0';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();

  ctx.fillStyle = '#8B92A5';
  ctx.font = `500 ${11 * scale}px ${fontSans}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(receipt.responseTitle || 'Network Response', padX + 16 * scale, y + 12 * scale);

  ctx.fillStyle = '#232145';
  ctx.font = `800 ${respFontSize}px ${fontMono}`;
  respLines.forEach((line, idx) => {
    ctx.fillText(line, padX + 16 * scale, y + 31 * scale + idx * (respFontSize * 1.45));
  });

  y += respBoxH + 20 * scale;

  // 6. Subtle Divider + Footer
  ctx.beginPath();
  ctx.strokeStyle = '#EDF0F5';
  ctx.lineWidth = 1 * scale;
  ctx.moveTo(padX, y);
  ctx.lineTo(W - padX, y);
  ctx.stroke();

  y += 18 * scale;
  ctx.fillStyle = '#8B92A5';
  ctx.font = `500 ${11.5 * scale}px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`Thank you for using ${brandName}`, centerX, y);

  y += 18 * scale;
  ctx.fillStyle = '#98A0B3';
  ctx.font = `500 ${11 * scale}px ${fontSans}`;
  ctx.fillText(`For support, contact ${supportEmail}`, centerX, y);

  return canvas;
}

export function buildBrandedReceiptPdfDoc(
  receipt: BrandedReceiptData,
  paperWidthMm = 105,
  options?: { nonEditableWatermark?: boolean; logoImg?: HTMLImageElement | null }
): jsPDF {
  const logoImg = options?.logoImg !== undefined ? options.logoImg : cachedBrandLogoImg;
  const baseWidthPx = paperWidthMm <= 62 ? 320 : 420;
  const canvas = renderBrandedReceiptToCanvas(receipt, logoImg, baseWidthPx, {
    nonEditableWatermark: options?.nonEditableWatermark,
  });
  const heightMm = Number(((canvas.height / canvas.width) * paperWidthMm).toFixed(1));
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [paperWidthMm, heightMm],
  });
  doc.addImage(canvas.toDataURL('image/png', 1.0), 'PNG', 0, 0, paperWidthMm, heightMm);
  return doc;
}

export async function downloadBrandedReceiptPdf(
  receipt: BrandedReceiptData,
  fileName: string,
  paperWidthMm = 105,
  options?: { nonEditableWatermark?: boolean }
): Promise<void> {
  const logoImg = await preloadBrandLogo();
  const doc = buildBrandedReceiptPdfDoc(receipt, paperWidthMm, {
    ...options,
    logoImg,
  });
  doc.save(fileName);
}

function printJsPdfViaIframe(doc: jsPDF): void {
  const blobUrl = URL.createObjectURL(doc.output('blob'));
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = blobUrl;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        URL.revokeObjectURL(blobUrl);
      }, 2500);
    }
  };
  document.body.appendChild(iframe);
}

export async function printBrandedReceipt(
  receipt: BrandedReceiptData,
  paperWidthMm = 105,
  options?: { nonEditableWatermark?: boolean }
): Promise<void> {
  const logoImg = await preloadBrandLogo();
  const doc = buildBrandedReceiptPdfDoc(receipt, paperWidthMm, {
    ...options,
    logoImg,
  });
  printJsPdfViaIframe(doc);
}

function buildVtuReceiptDoc(order: VtuOrderReceiptModel): jsPDF {
  return buildBrandedReceiptPdfDoc(vtuOrderToBrandedReceipt(order), 105);
}

export function buildVtuReceiptFilename(order: VtuOrderReceiptModel): string {
  const safeRef = String(order.reference || order.id || Date.now())
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64) || String(Date.now());
  return `3XHUB_Receipt_${safeRef}.pdf`;
}

export function buildVtuReceiptPdfBlob(order: VtuOrderReceiptModel): {
  blob: Blob;
  fileName: string;
} {
  const doc = buildVtuReceiptDoc(order);
  return {
    blob: doc.output('blob'),
    fileName: buildVtuReceiptFilename(order),
  };
}

export function downloadVtuReceiptPdf(order: VtuOrderReceiptModel): void {
  void downloadBrandedReceiptPdf(
    vtuOrderToBrandedReceipt(order),
    buildVtuReceiptFilename(order),
    105
  );
}

export function printVtuReceipt(order: VtuOrderReceiptModel): void {
  void printBrandedReceipt(vtuOrderToBrandedReceipt(order), 105);
}

function getNetworkRgb(network: string): [number, number, number] {
  const upper = network.toUpperCase();
  if (upper.includes('MTN')) return [234, 179, 8];
  if (upper.includes('GLO')) return [22, 163, 74];
  if (upper.includes('AIRTEL')) return [220, 38, 38];
  return [16, 185, 129];
}

function buildRechargeVouchersA4Doc(order: VtuOrderReceiptModel): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [210, 297] });
  const vouchers = order.meta?.vouchers || [];

  const marginX = 12;
  const marginY = 14;
  const gapX = 6;
  const gapY = 5;
  const cols = 2;
  const rowsPerPage = 5;
  const perPage = cols * rowsPerPage;
  const cardW = (210 - marginX * 2 - gapX) / cols; // 90mm
  const cardH = (297 - marginY * 2 - gapY * (rowsPerPage - 1)) / rowsPerPage; // 49.8mm

  const drawPageHeader = (pageIndex: number, totalPages: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `3X HUB PRINTABLE RECHARGE VOUCHERS · Ref: ${order.reference} · Page ${pageIndex + 1} of ${totalPages}`,
      105,
      8.5,
      { align: 'center' }
    );
  };

  const totalPages = Math.max(1, Math.ceil(vouchers.length / perPage));
  drawPageHeader(0, totalPages);

  vouchers.forEach((voucher, idx) => {
    const pageIdx = Math.floor(idx / perPage);
    const localIdx = idx % perPage;
    if (idx > 0 && localIdx === 0) {
      doc.addPage([210, 297], 'portrait');
      drawPageHeader(pageIdx, totalPages);
    }

    const col = localIdx % cols;
    const row = Math.floor(localIdx / cols);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);

    // Dashed cut border
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([1.6, 1.2], 0);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'S');
    doc.setLineDashPattern([], 0);

    // Top network color strip
    const [r, g, b] = getNetworkRgb(voucher.network);
    doc.setFillColor(r, g, b);
    doc.roundedRect(x + 1.5, y + 1.5, cardW - 3, 10, 1.5, 1.5, 'F');

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`3X HUB · ${voucher.network}`, x + 4.5, y + 7.8);

    doc.setFontSize(10.5);
    doc.text(`NGN ${voucher.amount.toLocaleString()}`, x + cardW - 4.5, y + 7.8, { align: 'right' });

    // PIN highlight block
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x + 4, y + 14.5, cardW - 8, 14, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('RECHARGE PIN', x + cardW / 2, y + 18.8, { align: 'center' });

    doc.setFont('courier', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(voucher.pin, x + cardW / 2, y + 25.5, { align: 'center' });

    // Serial & Load Code
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(`Serial: ${voucher.serial}`, x + 4.5, y + 35);
    doc.setFont('helvetica', 'bold');
    doc.text(`Load Code: ${voucher.loadCode}`, x + 4.5, y + 40.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`3X Hub · #${idx + 1} · ${order.createdAt}`, x + 4.5, y + 46.5);
  });

  return doc;
}

export function downloadRechargeVouchersA4Pdf(order: VtuOrderReceiptModel): void {
  if (!order.meta?.vouchers || order.meta.vouchers.length === 0) {
    downloadVtuReceiptPdf(order);
    return;
  }
  const doc = buildRechargeVouchersA4Doc(order);
  const safeRef = String(order.reference || order.id || Date.now())
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48) || String(Date.now());
  doc.save(`3XHUB_Vouchers_${safeRef}.pdf`);
}

export function printRechargeVouchersA4(order: VtuOrderReceiptModel): void {
  if (!order.meta?.vouchers || order.meta.vouchers.length === 0) {
    printVtuReceipt(order);
    return;
  }
  const doc = buildRechargeVouchersA4Doc(order);
  printJsPdfViaIframe(doc);
}

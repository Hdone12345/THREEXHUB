import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { apiFetch } from '../services/apiClient';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

const VERIFYPLATFORM_BRAND_REGEX = /verify\s*platform(?:\.[a-z]{2,6})?|www\.verifyplatform/i;
const ADJACENT_ATTRIBUTION_REGEX = /^(?:powered\s+by|generated\s+(?:by|on|via)|verified\s+(?:by|via)|https?:\/\/|www\.)$/i;

/**
 * Strips any `Verifyplatform` text/branding from plain strings shown in PDFs or UI.
 */
export function stripVerifyPlatformText(input?: string | null): string {
  return String(input || '')
    .replace(/https?:\/\/(?:www\.)?verifyplatform\.[a-z]{2,6}[^\s]*/gi, '')
    .replace(/https?:\/\/(?:www\.|api\.)?bigisub\.[a-z]{2,6}[^\s]*/gi, '')
    .replace(/(?:powered\s+by|generated\s+by|via)\s+(?:verify\s*platform|bigisub|rif\s*africa)(?:\.[a-z]{2,6})?/gi, '')
    .replace(/verify\s*platform(?:\.[a-z]{2,6})?/gi, '3XHUB')
    .replace(/\bbigisub(?:\.[a-z]{2,6})?\b/gi, '3XHUB')
    .replace(/\brif\s*africa\b/gi, '3XHUB')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Normalizes a raw base64 PDF string (with or without data URL prefix) into a clean `data:application/pdf;base64,...` string.
 */
export function normalizePdfToDataUrl(raw?: string | null): string | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^data:application\/pdf(?:;[^,]*)?;base64,/i, '')
    .replace(/^data:application\/octet-stream;base64,/i, '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (cleaned.length < 100) return null;
  const mod = cleaned.length % 4;
  const padded = mod === 2 ? `${cleaned}==` : mod === 3 ? `${cleaned}=` : cleaned;
  return `data:application/pdf;base64,${padded}`;
}

/**
 * Converts a base64 PDF string into a valid `Uint8Array`.
 */
export function base64ToPdfBytes(raw?: string | null): Uint8Array | null {
  try {
    const dataUrl = normalizePdfToDataUrl(raw);
    if (!dataUrl) return null;
    const base64Body = dataUrl.slice('data:application/pdf;base64,'.length);
    const binary = window.atob(base64Body);
    if (binary.length < 100) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Converts a raw or prefixed base64 PDF string into a valid `Blob` with `type: 'application/pdf'`.
 */
export function base64ToValidPdfBlob(raw?: string | null): Blob | null {
  const bytes = base64ToPdfBytes(raw);
  if (!bytes) return null;
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

/**
 * Converts a Blob into a base64 string (`data:application/pdf;base64,...` or raw base64).
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      resolve(res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode PDF Blob.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Builds a clean, safe PDF download filename such as `3XHub_Verification_<ref>.pdf`.
 */
export function buildCleanVerificationPdfFilename(
  reference: string,
  subjectName?: string | null,
  serviceTag?: string | null
): string {
  const cleanRef = String(reference || 'SLIP')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const cleanSubject = String(subjectName || '')
    .replace(/[^a-zA-Z0-9 _-]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .toUpperCase()
    .slice(0, 36);
  const cleanTag = String(serviceTag || 'Verification')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  if (cleanSubject) {
    return `3XHUB_${cleanTag}_${cleanSubject}_${cleanRef || 'SLIP'}.pdf`;
  }
  return `3XHUB_Verification_${cleanRef || 'SLIP'}.pdf`;
}

export type Branded3XHubFileKind = 'nin' | 'bvn' | 'slip' | 'receipt' | 'document';

/**
 * Formats standardized white-labeled 3XHUB PDF filenames:
 * - slip     -> `3XHUB_Slip_<ref>.pdf`
 * - nin      -> `3XHUB_NIN_Slip_<ref>.pdf`
 * - bvn      -> `3XHUB_BVN_Slip_<ref>.pdf`
 * - receipt  -> `3XHUB_Receipt_<ref>.pdf`
 * - document -> `3XHUB_Document_<ref>.pdf`
 */
export function build3XHubFilename(
  kind: Branded3XHubFileKind,
  reference?: string | null,
  ext = 'pdf'
): string {
  const cleanRef = String(reference || `REF_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'DOC';
  const safeExt = String(ext || 'pdf').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'pdf';
  if (kind === 'slip') return `3XHUB_Slip_${cleanRef}.${safeExt}`;
  if (kind === 'nin') return `3XHUB_NIN_Slip_${cleanRef}.${safeExt}`;
  if (kind === 'bvn') return `3XHUB_BVN_Slip_${cleanRef}.${safeExt}`;
  if (kind === 'receipt') return `3XHUB_Receipt_${cleanRef}.${safeExt}`;
  return `3XHUB_Document_${cleanRef}.${safeExt}`;
}

export interface ThreeXHubReceiptPdfParams {
  reference: string;
  serviceName: string;
  statusLabel?: string;
  amount?: number;
  dateLabel?: string;
  message?: string;
  customerName?: string;
  accentHex?: string;
  photoUrl?: string | null;
  details?: Array<{ label: string; value: string }>;
}

function hexToRgbTuple(hex?: string): [number, number, number] {
  const cleaned = String(hex || '').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return [16, 185, 129]; // 3X Hub Emerald default
}

/**
 * Generates a clean, white-labeled 3X Hub PDF Receipt (`3XHub_Receipt_<ref>.pdf`)
 * for ANY service (NIN, BVN, Lookups, IPE, Validation, Manual Orders, CAC, TIN, VTU, Airtime/Data).
 */
export async function generate3XHubReceiptPdfBlob(
  params: ThreeXHubReceiptPdfParams
): Promise<Blob> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  const ref = stripVerifyPlatformText(params.reference || `3XH-${Date.now()}`);
  const serviceName = stripVerifyPlatformText(params.serviceName || '3X Hub Digital Service');
  const statusLabel = stripVerifyPlatformText(params.statusLabel || 'Successful');
  const dateLabel = stripVerifyPlatformText(
    params.dateLabel || new Date().toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })
  );
  const message = stripVerifyPlatformText(params.message || '');
  const accentRgb = hexToRgbTuple(params.accentHex);

  doc.setProperties({
    title: `3X Hub Receipt - ${ref}`,
    creator: '3X Hub Digital Agency Portal',
    author: '3X Hub',
  });

  const pageWidth = doc.internal.pageSize.getWidth();

  // Dark Navy Header Band + Theme Accent Bar
  doc.setFillColor(11, 18, 36);
  doc.rect(0, 0, pageWidth, 38, 'F');
  doc.setFillColor(...accentRgb);
  doc.rect(0, 38, pageWidth, 2.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('3X HUB', 16, 17);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(186, 204, 226);
  doc.text('OFFICIAL TRANSACTION RECEIPT · DIGITAL AGENCY PORTAL', 16, 25);

  // Status Pill on Right of Header
  doc.setFillColor(...accentRgb);
  doc.roundedRect(pageWidth - 62, 12, 46, 11, 3, 3, 'F');
  doc.setTextColor(11, 18, 36);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(statusLabel.toUpperCase().slice(0, 18), pageWidth - 39, 19, { align: 'center' });

  let cursorY = 50;

  // Amount & Summary Hero Card
  doc.setFillColor(246, 249, 253);
  doc.setDrawColor(218, 227, 238);
  doc.roundedRect(16, cursorY, pageWidth - 32, 34, 4, 4, 'FD');

  let textStartX = 22;
  if (params.photoUrl) {
    try {
      const safeImg = await resolveCorsSafeImageForPdf(params.photoUrl);
      if (safeImg) {
        doc.setDrawColor(203, 213, 225);
        doc.rect(21.5, cursorY + 4.5, 21, 25, 'S');
        doc.addImage(safeImg.dataUrl, safeImg.format, 22, cursorY + 5, 20, 24);
        textStartX = 48;
      }
    } catch {
      textStartX = 22;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SERVICE DESCRIPTION', textStartX, cursorY + 10);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(serviceName.slice(0, 44), textStartX, cursorY + 18);

  if (message) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const wrappedMsg = doc.splitTextToSize(message, pageWidth - textStartX - 66) as string[];
    doc.text(wrappedMsg.slice(0, 2), textStartX, cursorY + 24);
  }

  // Right-aligned Amount Paid
  if (typeof params.amount === 'number' && Number.isFinite(params.amount)) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('AMOUNT CHARGED', pageWidth - 22, cursorY + 11, { align: 'right' });

    doc.setFontSize(15);
    doc.setTextColor(...accentRgb);
    doc.text(`NGN ${params.amount.toLocaleString()}.00`, pageWidth - 22, cursorY + 20, {
      align: 'right',
    });
  }

  cursorY += 44;

  // Transaction Details Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('TRANSACTION SUMMARY', 16, cursorY);
  cursorY += 4;

  const rows: Array<[string, string]> = [
    ['3X Hub Reference ID', ref],
    ['Service Name', serviceName],
    ['Status', statusLabel],
    ['Date & Time', dateLabel],
    ...(typeof params.amount === 'number' && Number.isFinite(params.amount)
      ? [['Amount Charged', `NGN ${params.amount.toLocaleString()}.00`] as [string, string]]
      : []),
    ...(params.customerName
      ? [['Customer / Account', stripVerifyPlatformText(params.customerName)] as [string, string]]
      : []),
    ...(params.details || [])
      .filter((d) => d && d.label && d.value)
      .map((d): [string, string] => [
        stripVerifyPlatformText(d.label),
        stripVerifyPlatformText(d.value),
      ]),
  ];

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);

  rows.forEach(([label, value], idx) => {
    const wrapped = doc.splitTextToSize(value, 108) as string[];
    const rowH = Math.max(10, wrapped.length * 5 + 4.5);
    if (cursorY + rowH > 268) return;

    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(16, cursorY, pageWidth - 32, rowH, 'F');
    }
    doc.rect(16, cursorY, pageWidth - 32, rowH, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(label, 20, cursorY + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(wrapped, 80, cursorY + 6.5);

    cursorY += rowH;
  });

  // Footer & Verification Stamp
  const footerY = Math.max(cursorY + 14, 260);
  doc.setDrawColor(226, 232, 240);
  doc.line(16, footerY - 6, pageWidth - 16, footerY - 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('3XHUB (RC9322100) · VERIFIED ELECTRONIC RECEIPT', 16, footerY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'This receipt was generated electronically by 3XHUB (RC9322100) and requires no physical signature.',
    16,
    footerY + 5
  );
  doc.text(`Ref: ${ref} · abba3timescyberguru@gmail.com`, pageWidth - 16, footerY + 5, { align: 'right' });

  const outBlob = doc.output('blob');
  return outBlob.type === 'application/pdf'
    ? outBlob
    : new Blob([outBlob], { type: 'application/pdf' });
}

export async function download3XHubReceiptPdf(params: ThreeXHubReceiptPdfParams): Promise<void> {
  const blob = await generate3XHubReceiptPdfBlob(params);
  triggerPdfBlobDownload(blob, build3XHubFilename('receipt', params.reference));
}

export async function open3XHubReceiptPdfInNewTab(params: ThreeXHubReceiptPdfParams): Promise<void> {
  const blob = await generate3XHubReceiptPdfBlob(params);
  openPdfUrlOrBlobInNewTab(blob);
}

/**
 * Triggers a clean browser file download from a `Blob` (never navigating away).
 */
export function triggerPdfBlobDownload(blob: Blob, filename: string): void {
  const pdfBlob =
    blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
  const safeName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const url = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Opens a permanent URL or PDF Blob in a new browser tab safely without `window.open`
 * (compatible with sandboxed iframes and mobile browsers).
 */
export function openPdfUrlOrBlobInNewTab(target: string | Blob): void {
  if (typeof target === 'string') {
    const trimmed = target.trim();
    if (!trimmed) return;
    const link = document.createElement('a');
    link.href = trimmed;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return;
  }

  const pdfBlob =
    target.type === 'application/pdf' ? target : new Blob([target], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 180_000);
}

/**
 * Fetches a remote Firebase Storage / HTTPS PDF into a valid `Blob` (`type: 'application/pdf'`),
 * automatically falling back to our authenticated server proxy if bucket CORS blocks direct fetch.
 */
export async function fetchRemotePdfBlob(
  url: string,
  authSessionToken?: string | null
): Promise<Blob | null> {
  const trimmed = String(url || '').trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed)) return null;

  // 1. Direct CORS fetch
  try {
    const res = await fetch(trimmed, { mode: 'cors', credentials: 'omit' });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength >= 100) {
        return new Blob([buf], { type: 'application/pdf' });
      }
    }
  } catch {
    // Fall through to backend proxy for Firebase Storage URLs
  }

  // 2. Same-origin authenticated backend proxy for Firebase Storage URLs
  if (/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(trimmed)) {
    try {
      const proxyRes = await apiFetch(
        `/api/identity/records/pdf-proxy?url=${encodeURIComponent(trimmed)}`,
        {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }
      );
      if (proxyRes.ok) {
        const buf = await proxyRes.arrayBuffer();
        if (buf.byteLength >= 100) {
          return new Blob([buf], { type: 'application/pdf' });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return null;
}

/**
 * CORS-safe image resolver for embedding verified portrait photos inside `jsPDF` documents.
 * Handles data URLs, raw base64, and Firebase Storage HTTPS URLs via canvas JPEG re-encoding
 * so missing, WebP, or CORS-restricted images NEVER crash PDF generation.
 */
export async function resolveCorsSafeImageForPdf(
  rawPhoto?: string | null
): Promise<{ dataUrl: string; format: 'JPEG' } | null> {
  const raw = String(rawPhoto || '').trim();
  if (!raw) return null;

  const drawBlobOrUrlToJpeg = (srcUrl: string): Promise<{ dataUrl: string; format: 'JPEG' } | null> =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 5000);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const w = Math.min(400, Math.max(1, img.naturalWidth || img.width || 240));
          const h = Math.min(520, Math.max(1, img.naturalHeight || img.height || 300));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          canvas.width = 0;
          canvas.height = 0;
          resolve(dataUrl.startsWith('data:image/jpeg;base64,') ? { dataUrl, format: 'JPEG' } : null);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      img.src = srcUrl;
    });

  // Case 1: Already a data:image/* URL
  if (/^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(raw)) {
    return drawBlobOrUrlToJpeg(raw);
  }

  // Case 2: Raw base64 without data: prefix
  if (!/^https?:\/\//i.test(raw) && !/^data:/i.test(raw)) {
    const compact = raw.replace(/\s+/g, '');
    if (compact.length >= 64) {
      const mime = compact.startsWith('iVBOR')
        ? 'image/png'
        : compact.startsWith('UklGR')
          ? 'image/webp'
          : 'image/jpeg';
      return drawBlobOrUrlToJpeg(`data:${mime};base64,${compact}`);
    }
    return null;
  }

  // Case 3: HTTPS URL (e.g. Firebase Storage) — fetch as Blob first for clean CORS canvas draw
  if (/^https:\/\//i.test(raw)) {
    try {
      const res = await fetch(raw, { mode: 'cors', credentials: 'omit' });
      if (res.ok) {
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
          return await drawBlobOrUrlToJpeg(objUrl);
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      }
    } catch {
      // Fallback: direct crossOrigin Image load
      return drawBlobOrUrlToJpeg(raw);
    }
  }

  return null;
}

function sampleLocalBackgroundColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): string {
  try {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const samplePoints: Array<[number, number]> = [
      [Math.max(0, Math.floor(x - 3)), Math.max(0, Math.floor(y - 3))],
      [Math.min(cw - 1, Math.floor(x + w + 3)), Math.max(0, Math.floor(y - 3))],
      [Math.max(0, Math.floor(x - 3)), Math.min(ch - 1, Math.floor(y + h + 3))],
      [Math.min(cw - 1, Math.floor(x + w + 3)), Math.min(ch - 1, Math.floor(y + h + 3))],
      [Math.min(cw - 1, Math.max(0, Math.floor(x + w / 2))), Math.max(0, Math.floor(y - 4))],
    ];
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (const [sx, sy] of samplePoints) {
      const px = ctx.getImageData(sx, sy, 1, 1).data;
      rSum += px[0];
      gSum += px[1];
      bSum += px[2];
      count += 1;
    }
    if (count > 0) {
      const r = Math.round(rSum / count);
      const g = Math.round(gSum / count);
      const b = Math.round(bSum / count);
      return `rgb(${r}, ${g}, ${b})`;
    }
  } catch {
    // ignore
  }
  return '#FFFFFF';
}

export interface RedactionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Finds the exact viewport-space bounding boxes of any `Verifyplatform` text tokens
 * (plus immediately adjacent "Powered by" / "Generated by" attribution on the same line)
 * on a rendered PDF page so they can be seamlessly masked out.
 */
export async function detectVerifyPlatformTextBoxesOnPage(
  page: pdfjsLib.PDFPageProxy,
  viewport: pdfjsLib.PageViewport
): Promise<RedactionBox[]> {
  const boxes: RedactionBox[] = [];
  try {
    const tc = await page.getTextContent();
    const mapped: Array<{
      str: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }> = [];

    for (const rawItem of tc.items) {
      if (!('str' in rawItem) || typeof rawItem.str !== 'string') continue;
      const text = rawItem.str.trim();
      if (!text) continue;
      const item = rawItem as { str: string; transform: number[]; width: number; height: number };
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.max(8, Math.hypot(tx[2], tx[3]) || (item.height || 10) * viewport.scale);
      const x = tx[4];
      const y = tx[5] - fontHeight * 0.88;
      const width = Math.max(fontHeight * 0.6, (item.width || text.length * 5) * viewport.scale);
      const height = fontHeight * 1.25;
      mapped.push({ str: text, x, y, width, height });
    }

    const flaggedIndices = new Set<number>();
    mapped.forEach((m, idx) => {
      if (VERIFYPLATFORM_BRAND_REGEX.test(m.str)) {
        flaggedIndices.add(idx);
        // Also flag adjacent tokens on the same horizontal line (e.g. "Powered by" right before "Verifyplatform")
        mapped.forEach((other, oIdx) => {
          if (oIdx === idx) return;
          const sameLine = Math.abs(other.y - m.y) <= Math.max(m.height, other.height) * 0.75;
          const closeHoriz =
            (other.x + other.width >= m.x - 140 && other.x <= m.x + m.width + 140);
          if (sameLine && closeHoriz && (ADJACENT_ATTRIBUTION_REGEX.test(other.str) || VERIFYPLATFORM_BRAND_REGEX.test(other.str))) {
            flaggedIndices.add(oIdx);
          }
        });
      }
    });

    for (const idx of flaggedIndices) {
      const m = mapped[idx];
      boxes.push({
        x: Math.max(0, m.x - 4),
        y: Math.max(0, m.y - 3),
        width: m.width + 8,
        height: m.height + 6,
      });
    }
  } catch {
    // Non-fatal
  }
  return boxes;
}

/**
 * Automatically checks an official verification PDF for any embedded `Verifyplatform` text/watermarks.
 * - If none exist, returns the original PDF Blob untouched instantly.
 * - If `Verifyplatform` text IS present, seamlessly removes/masks it on every page at crisp 2.2x DPI
 *   and returns a clean `application/pdf` Blob with 3X Hub metadata.
 */
export async function stripVerifyPlatformFromPdfBytes(
  bytes: Uint8Array
): Promise<{ blob: Blob; cleaned: boolean }> {
  const originalBlob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  if (typeof window === 'undefined' || !bytes || bytes.byteLength < 100) {
    return { blob: originalBlob, cleaned: false };
  }

  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(0), verbosity: 0 });
    pdfDoc = await loadingTask.promise;
    const totalPages = Math.min(pdfDoc.numPages, 6);

    // Quick text scan first: if no page mentions Verifyplatform, return original bytes immediately!
    let hasBrandText = false;
    for (let p = 1; p <= totalPages; p += 1) {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const joined = tc.items
        .map((it) => ('str' in it && typeof it.str === 'string' ? it.str : ''))
        .join(' ');
      if (VERIFYPLATFORM_BRAND_REGEX.test(joined)) {
        hasBrandText = true;
        break;
      }
    }

    if (!hasBrandText) {
      return { blob: originalBlob, cleaned: false };
    }

    // Re-render pages cleanly with Verifyplatform text seamlessly masked out
    let outPdf: jsPDF | null = null;
    const renderScale = 2.2;

    for (let p = 1; p <= totalPages; p += 1) {
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const hiVp = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(hiVp.width));
      canvas.height = Math.max(1, Math.round(hiVp.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: hiVp, canvas }).promise;

      // Mask every Verifyplatform text occurrence using sampled surrounding background
      const redactions = await detectVerifyPlatformTextBoxesOnPage(page, hiVp);
      for (const box of redactions) {
        const bg = sampleLocalBackgroundColor(ctx, box.x, box.y, box.width, box.height);
        ctx.fillStyle = bg;
        ctx.fillRect(box.x, box.y, box.width, box.height);
      }

      const ptW = baseVp.width;
      const ptH = baseVp.height;
      const orientation = ptW > ptH ? 'landscape' : 'portrait';
      const imgData = canvas.toDataURL('image/jpeg', 0.94);

      if (!outPdf) {
        outPdf = new jsPDF({
          orientation,
          unit: 'pt',
          format: [ptW, ptH],
        });
        outPdf.setProperties({
          title: '3X Hub Official Verification Slip',
          creator: '3X Hub Digital Agency Portal',
          author: '3X Hub',
        });
      } else {
        outPdf.addPage([ptW, ptH], orientation);
      }
      outPdf.addImage(imgData, 'JPEG', 0, 0, ptW, ptH, undefined, 'FAST');

      canvas.width = 0;
      canvas.height = 0;
    }

    if (!outPdf) {
      return { blob: originalBlob, cleaned: false };
    }

    const cleanedBlob = outPdf.output('blob');
    return {
      blob:
        cleanedBlob.type === 'application/pdf'
          ? cleanedBlob
          : new Blob([cleanedBlob], { type: 'application/pdf' }),
      cleaned: true,
    };
  } catch {
    return { blob: originalBlob, cleaned: false };
  } finally {
    if (pdfDoc) {
      try {
        await (pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy?.();
      } catch {
        // ignore
      }
    }
  }
}

export async function stripVerifyPlatformFromPdfBase64(
  pdfBase64: string
): Promise<{ blob: Blob; base64: string; cleaned: boolean } | null> {
  const bytes = base64ToPdfBytes(pdfBase64);
  if (!bytes) return null;
  const { blob, cleaned } = await stripVerifyPlatformFromPdfBytes(bytes);
  if (!cleaned) {
    return { blob, base64: pdfBase64, cleaned: false };
  }
  const dataUrl = await blobToBase64(blob);
  const rawB64 = dataUrl.replace(/^data:application\/pdf;base64,/i, '');
  return { blob, base64: rawB64, cleaned: true };
}

import { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import { jsPDF } from 'jspdf';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  IdCard,
  Landmark,
  Loader2,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import FullScreenPdfStudio, {
  type PdfStudioWalletTransaction,
} from './FullScreenPdfStudio';
import BrandedReceiptCard, {
  formatReceiptNaira,
  type BrandedReceiptData,
} from './BrandedReceiptCard';
import { downloadBrandedReceiptPdf } from '../utils/vtuReceipts';
import { apiFetch } from '../services/apiClient';
import {
  base64ToPdfBytes,
  blobToBase64,
  build3XHubFilename,
  fetchRemotePdfBlob,
  openPdfUrlOrBlobInNewTab,
  resolveCorsSafeImageForPdf,
  stripVerifyPlatformText,
  triggerPdfBlobDownload,
} from '../utils/pdfActions';
import { normalizeVerifiedPhotoSrc } from '../utils/pdfPortraitExtractor';

export type NinSlipType =
  | 'information_slip'
  | 'basic_slip'
  | 'regular_slip'
  | 'standard_slip'
  | 'premium_slip'
  | 'vnin_slip';

export const NIN_SLIP_FORMAT_LIST: Array<{ id: NinSlipType; label: string }> = [
  { id: 'basic_slip', label: 'Basic slip' },
  { id: 'regular_slip', label: 'Regular slip' },
  { id: 'standard_slip', label: 'Standard slip' },
  { id: 'premium_slip', label: 'Premium slip' },
  { id: 'vnin_slip', label: 'VNIN slip' },
];

export interface VerifiedIdentitySlipData {
  id?: string;
  identityType:
    | 'nin'
    | 'bvn'
    | 'nin_validation'
    | 'bvn_retrieve'
    | 'cac_basic'
    | 'cac_premium'
    | 'kyb_tin'
    | 'nuban_resolve'
    | 'nuban_banks'
    | 'face_match'
    | 'liveness';
  reference: string;
  apiReference?: string | null;
  maskedValue: string;
  slipType?: NinSlipType;
  bvnSlipType?: string | null;
  slipLabel?: string;
  method?: string;
  fee: number;
  verifiedAt: string;
  agentName: string;
  agentUsername?: string;
  recovered?: boolean;
  nin?: string | null;
  bvn?: string | null;
  fullName: string | null;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  stateOfOrigin: string | null;
  address: string | null;
  photo?: string | null;
  trackingId?: string | null;
  residenceLga?: string | null;
  companyName?: string | null;
  rcNumber?: string | null;
  companyStatus?: string | null;
  tinNumber?: string | null;
  accountName?: string | null;
  bankName?: string | null;
  possibleBanks?: string[];
  matchScore?: string | null;
  livenessStatus?: string | null;
  officialPdfBase64?: string | null;
  pdfUrl?: string | null;
  downloadURL?: string | null;
  hasOriginalPdf?: boolean;
  rawUserData?: Record<string, string> | null;
  slipDetectedField?: string | null;
  slipMissingWarning?: boolean;
  providerTopLevelKeys?: string[];
  providerResponseKeys?: string[];
}

interface VerifiedSlipModalProps {
  isOpen: boolean;
  onClose: () => void;
  slip: VerifiedIdentitySlipData | null;
  initialMode?: 'slip' | 'thermal';
  accountUsername?: string;
  authSessionToken?: string | null;
  walletBalance?: number;
  onWalletUpdated?: (newBalance: number, transaction?: PdfStudioWalletTransaction | null) => void;
  onOpenFundWallet?: () => void;
  onRecordUpdated?: (update: {
    id?: string;
    reference: string;
    downloadURL?: string | null;
    pdfUrl?: string | null;
    officialPdfBase64?: string | null;
    photoDownloadURL?: string | null;
    biodata?: Record<string, unknown> | null;
  }) => void;
}

function getIdentityHeading(slip: VerifiedIdentitySlipData): {
  category: 'NIN' | 'BVN';
  title: string;
  subtitle: string;
  badge: string;
  idFieldLabel: string;
} {
  if (slip.identityType === 'cac_basic' || slip.identityType === 'cac_premium') {
    const isPrem = slip.identityType === 'cac_premium';
    return {
      category: 'BVN',
      title: isPrem ? 'KYB CAC PREMIUM VERIFICATION CERTIFICATE' : 'KYB CAC BASIC VERIFICATION SLIP',
      subtitle: 'Corporate Affairs Commission Live Lookup · 3X Hub Agency Desk',
      badge: isPrem ? 'KYB · CAC PREMIUM' : 'KYB · CAC BASIC',
      idFieldLabel: 'RC / BN Number',
    };
  }
  if (slip.identityType === 'kyb_tin') {
    return {
      category: 'BVN',
      title: 'KYB TAX IDENTIFICATION NUMBER (TIN) SLIP',
      subtitle: 'JTB / FIRS Live Tax Verification · 3X Hub Agency Desk',
      badge: 'KYB · TIN VERIFIED',
      idFieldLabel: 'Verified TIN',
    };
  }
  if (slip.identityType === 'nuban_resolve' || slip.identityType === 'nuban_banks') {
    return {
      category: 'BVN',
      title:
        slip.identityType === 'nuban_banks'
          ? 'NUBAN POSSIBLE BANKS LOOKUP SLIP'
          : 'NUBAN BANK ACCOUNT VERIFICATION SLIP',
      subtitle: 'Nigerian Interbank NUBAN Resolution · 3X Hub Agency Desk',
      badge: slip.identityType === 'nuban_banks' ? 'NUBAN · POSSIBLE BANKS' : 'NUBAN · ACCOUNT RESOLVE',
      idFieldLabel: 'Account Number',
    };
  }
  if (slip.identityType === 'face_match' || slip.identityType === 'liveness') {
    return {
      category: 'NIN',
      title:
        slip.identityType === 'face_match'
          ? 'BIOMETRICS 1:1 FACE MATCH VERIFICATION SLIP'
          : 'BIOMETRICS PASSIVE LIVENESS VERIFICATION SLIP',
      subtitle: 'AI Biometric Identity Assurance · 3X Hub Agency Desk',
      badge: slip.identityType === 'face_match' ? 'BIOMETRICS · FACE MATCH' : 'BIOMETRICS · LIVENESS',
      idFieldLabel: 'Check Type',
    };
  }

  const isBvn = slip.identityType === 'bvn' || slip.identityType === 'bvn_retrieve';
  if (isBvn) {
    const isBvnRetrieve = slip.identityType === 'bvn_retrieve';
    return {
      category: 'BVN',
      title: isBvnRetrieve
        ? 'BVN RETRIEVAL VERIFICATION SLIP'
        : 'BANK VERIFICATION NUMBER (BVN) SLIP',
      subtitle: isBvnRetrieve
        ? 'Verified via BVN Retrieval Desk · 3X Hub Agency Desk'
        : 'Verified via 11-Digit BVN · 3X Hub Agency Desk',
      badge: isBvnRetrieve
        ? 'BVN RETRIEVAL'
        : slip.slipLabel
          ? `BVN · ${slip.slipLabel.toUpperCase()}`
          : 'BVN · BY BVN',
      idFieldLabel: 'Verified BVN',
    };
  }
  const slipName = slip.slipLabel || 'Premium Slip';
  return {
    category: 'NIN',
    title: `NATIONAL IDENTITY NUMBER (NIN) · ${slipName.toUpperCase()}`,
    subtitle:
      slip.method === 'phone'
        ? 'Verified via Linked Phone Number · 3X Hub Agency Desk'
        : 'Verified via 11-Digit NIN · 3X Hub Agency Desk',
    badge: `NIN · ${slipName.toUpperCase()}`,
    idFieldLabel: slip.method === 'phone' ? 'Verified Phone' : 'Verified NIN',
  };
}

function formatMethodLabel(slip: VerifiedIdentitySlipData): string {
  if (slip.identityType === 'cac_basic') return 'CAC BASIC API';
  if (slip.identityType === 'cac_premium') return 'CAC PREMIUM API';
  if (slip.identityType === 'kyb_tin') return 'KYB TIN API';
  if (slip.identityType === 'nuban_resolve') return 'NUBAN RESOLVE';
  if (slip.identityType === 'nuban_banks') return 'NUBAN POSSIBLE BANKS';
  if (slip.identityType === 'face_match') return 'BIOMETRIC FACE MATCH';
  if (slip.identityType === 'liveness') return 'PASSIVE LIVENESS';
  if (slip.identityType === 'bvn') {
    return 'BY BVN';
  }
  if (slip.identityType === 'bvn_retrieve') {
    return 'BVN RETRIEVAL';
  }
  if (slip.identityType === 'nin') {
    return slip.method === 'phone' ? 'PHONE LOOKUP' : 'NIN NUMBER';
  }
  return 'NIN VALIDATION';
}

export function normalizePdfBase64String(pdfBase64?: string | null): string | null {
  if (!pdfBase64 || typeof pdfBase64 !== 'string') return null;
  let clean = pdfBase64.trim();
  if (!clean || /^https?:\/\//i.test(clean)) return null;
  while (/^data:[^;,]+(?:;[^;,]+)*;base64,/i.test(clean)) {
    clean = clean.replace(/^data:[^;,]+(?:;[^;,]+)*;base64,/i, '').trim();
  }
  clean = clean
    .replace(/\\\//g, '/')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (clean.length < 64) return null;
  const mod = clean.length % 4;
  if (mod === 2) clean += '==';
  else if (mod === 3) clean += '=';
  else if (mod === 1) return null;
  return clean;
}

export function decodePdfBase64ToBlob(pdfBase64?: string | null): Blob | null {
  const clean = normalizePdfBase64String(pdfBase64);
  if (!clean) return null;
  try {
    const binary = window.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: 'application/pdf' });
  } catch {
    return null;
  }
}

/**
 * Builds an OS-safe uppercase PDF filename containing the person's name and service + 3XHUB.
 * Example: "ABUBAKAR MUSA NIN - 3XHUB.pdf" (since "/" is disallowed in filenames on Windows/macOS/Android).
 */
export function buildBrandedPdfFilename(
  subjectName: string | null | undefined,
  serviceTag: string | null | undefined,
  ext = 'pdf'
): string {
  const cleanName = String(subjectName || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 64);
  const cleanService = String(serviceTag || 'SLIP')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 32);

  const prefix = [cleanName, cleanService].filter(Boolean).join(' ') || 'DOCUMENT';
  return `${prefix} - 3XHUB.${ext}`;
}

function getShortServiceTagForSlip(slip: VerifiedIdentitySlipData): string {
  switch (slip.identityType) {
    case 'nin':
      return 'NIN';
    case 'nin_validation':
      return 'NIN VALIDATION';
    case 'bvn':
      return 'BVN';
    case 'bvn_retrieve':
      return 'BVN RETRIEVE';
    case 'cac_basic':
    case 'cac_premium':
      return 'CAC';
    case 'kyb_tin':
      return 'TIN';
    case 'nuban_resolve':
    case 'nuban_banks':
      return 'BANK VERIFY';
    case 'face_match':
      return 'FACE MATCH';
    case 'liveness':
      return 'FACE LIVENESS';
    default:
      return slip.slipLabel?.trim() || 'SLIP';
  }
}

export function buildOfficialSlipFilename(slip: VerifiedIdentitySlipData): string {
  const ref = slip.reference || slip.trackingId || slip.nin || slip.bvn || 'SLIP';
  return build3XHubFilename('slip', ref, 'pdf');
}

export function downloadOfficialPdfBlob(pdfBase64: string, filename: string): boolean {
  const blob = decodePdfBase64ToBlob(pdfBase64);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

export function printOfficialPdfBlob(pdfBase64: string): boolean {
  const blob = decodePdfBase64ToBlob(pdfBase64);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = url;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // ignore embedded browser print restrictions
    }
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      URL.revokeObjectURL(url);
    }, 60000);
  };
  document.body.appendChild(iframe);
  return true;
}

function getSafeDisplayEntity(slip: VerifiedIdentitySlipData): string {
  return slip.fullName || slip.companyName || slip.accountName || slip.maskedValue;
}

function getSafeCompanyStatus(slip: VerifiedIdentitySlipData): string | null {
  if (!slip.companyStatus) return null;
  const lower = slip.companyStatus.trim().toLowerCase();
  if (['success', 'ok', 'true', 'verified', 'completed'].includes(lower)) return null;
  return slip.companyStatus.trim();
}

export function getSafeExternalPdfUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getSafeFirebasePdfUrl(rawUrl?: string | null): string | null {
  const safe = getSafeExternalPdfUrl(rawUrl);
  if (!safe) return null;
  if (/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(safe)) {
    return safe;
  }
  return null;
}

/**
 * Generates a valid, clean 3X Hub A4 verification slip PDF Blob (works for ALL verification types
 * including NIN, BVN, CAC, TIN, NUBAN, and Biometrics) with CORS-safe portrait photo loading
 * so missing or external images never crash PDF creation.
 */
export async function generateVerifiedSlipPdfBlob(
  slip: VerifiedIdentitySlipData
): Promise<Blob> {
  const meta = getIdentityHeading(slip);
  const isNin = meta.category === 'NIN';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  doc.setProperties({
    title: `${stripVerifyPlatformText(meta.title)} - ${slip.reference}`,
    creator: '3X Hub Digital Agency Portal',
    author: '3X Hub',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const primaryRgb: [number, number, number] = isNin ? [0, 107, 63] : [15, 29, 58];
  const accentRgb: [number, number, number] = isNin ? [16, 185, 129] : [14, 165, 233];

  // Top Header Band
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(...accentRgb);
  doc.rect(0, 34, pageWidth, 2.2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('3X HUB DIGITAL AGENCY PORTAL · OFFICIAL VERIFICATION DOCUMENT', pageWidth / 2, 12, {
    align: 'center',
  });

  doc.setFontSize(15);
  doc.text(stripVerifyPlatformText(meta.title), pageWidth / 2, 21, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(220, 238, 235);
  doc.text(stripVerifyPlatformText(meta.subtitle), pageWidth / 2, 28, { align: 'center' });

  // Status & Reference Strip
  doc.setFillColor(244, 247, 251);
  doc.setDrawColor(215, 224, 234);
  doc.roundedRect(14, 43, pageWidth - 28, 18, 3, 3, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`REFERENCE: ${slip.reference}`, 19, 50);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Verified On: ${slip.verifiedAt}`, 19, 56);

  // Verified Pill on right
  doc.setFillColor(...primaryRgb);
  doc.roundedRect(pageWidth - 64, 46.5, 45, 11, 2.5, 2.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('VERIFIED · 3X HUB', pageWidth - 41.5, 53.5, { align: 'center' });

  let cursorY = 69;

  // Card Cut-out Preview Box
  const isCardLayout = !isNin || slip.slipType !== 'information_slip';
  if (isCardLayout) {
    doc.setDrawColor(...primaryRgb);
    doc.setLineWidth(0.7);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, cursorY, pageWidth - 28, 66, 4, 4, 'FD');

    // Left vertical security stripe
    doc.setFillColor(...primaryRgb);
    doc.rect(14, cursorY, 5, 66, 'F');

    // Card header inside box
    doc.setTextColor(...primaryRgb);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(
      isNin ? 'FEDERAL REPUBLIC OF NIGERIA · DIGITAL NIN SLIP' : 'NIGERIA BANK VERIFICATION RECORD',
      24,
      cursorY + 9
    );

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(24, cursorY + 13, pageWidth - 20, cursorY + 13);

    // CORS-safe verified portrait photo embedding (handles HTTPS Firebase Storage URLs, data URLs, and raw base64)
    let textStartX = 24;
    if (slip.photo) {
      try {
        const safeImg = await resolveCorsSafeImageForPdf(slip.photo);
        if (safeImg) {
          doc.setDrawColor(203, 213, 225);
          doc.rect(23.5, cursorY + 16.5, 25, 29, 'S');
          doc.addImage(safeImg.dataUrl, safeImg.format, 24, cursorY + 17, 24, 28);
          textStartX = 53;
        }
      } catch {
        textStartX = 24;
      }
    }

    // Biodata inside card
    const displayEntity = stripVerifyPlatformText(getSafeDisplayEntity(slip));
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.text('FULL NAME / ENTITY', textStartX, cursorY + 21);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.text(displayEntity.toUpperCase().slice(0, 38), textStartX, cursorY + 28);

    const cardCols: Array<{ label: string; value: string }> = [
      ...(slip.dateOfBirth ? [{ label: 'DATE OF BIRTH', value: slip.dateOfBirth }] : []),
      ...(slip.gender ? [{ label: 'GENDER', value: slip.gender.toUpperCase() }] : []),
      ...(slip.phoneNumber ? [{ label: 'PHONE NUMBER', value: slip.phoneNumber }] : []),
    ];
    cardCols.forEach((col, idx) => {
      const colX = textStartX + idx * 42;
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(col.label, colX, cursorY + 37);
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text(col.value, colX, cursorY + 43);
    });

    // Highlighted Identity Number Strip
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(24, cursorY + 48, pageWidth - 44, 13, 2, 2, 'F');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(meta.idFieldLabel.toUpperCase(), 29, cursorY + 56);
    doc.setFont('courier', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...primaryRgb);
    doc.text(slip.nin || slip.bvn || slip.maskedValue, pageWidth - 25, cursorY + 56.5, { align: 'right' });

    cursorY += 75;
  }

  // Detailed Verification Summary Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('VERIFICATION DETAILS & BIODATA RECORD', 14, cursorY);
  cursorY += 4;

  const safeCompanyStatus = getSafeCompanyStatus(slip);
  const detailRows: Array<[string, string]> = [
    ['Service Type', stripVerifyPlatformText(meta.badge)],
    ['Verification Method', stripVerifyPlatformText(formatMethodLabel(slip))],
    [meta.idFieldLabel, slip.nin || slip.bvn || slip.maskedValue],
    ...(slip.fullName ? [['Full Name', slip.fullName] as [string, string]] : []),
    ...(slip.companyName && slip.companyName !== slip.fullName
      ? [['Company / Business Name', slip.companyName] as [string, string]]
      : []),
    ...(slip.accountName && slip.accountName !== slip.fullName
      ? [['Account Name', slip.accountName] as [string, string]]
      : []),
    ...(slip.nin ? [['NIN', slip.nin] as [string, string]] : []),
    ...(slip.bvn ? [['BVN', slip.bvn] as [string, string]] : []),
    ...(slip.trackingId && slip.trackingId !== slip.nin && slip.trackingId !== slip.bvn
      ? [['Tracking / Central ID', slip.trackingId] as [string, string]]
      : []),
    ...(safeCompanyStatus ? [['Company Status', safeCompanyStatus] as [string, string]] : []),
    ...(slip.rcNumber ? [['RC / Registration Number', slip.rcNumber] as [string, string]] : []),
    ...(slip.tinNumber ? [['TIN Number', slip.tinNumber] as [string, string]] : []),
    ...(slip.bankName ? [['Bank Name', slip.bankName] as [string, string]] : []),
    ...(slip.possibleBanks && slip.possibleBanks.length > 0
      ? [['Possible Banks', slip.possibleBanks.join(', ')] as [string, string]]
      : []),
    ...(slip.matchScore ? [['Biometric Match Score', slip.matchScore] as [string, string]] : []),
    ...(slip.livenessStatus ? [['Liveness Verdict', slip.livenessStatus] as [string, string]] : []),
    ...(slip.dateOfBirth ? [['Date of Birth', slip.dateOfBirth] as [string, string]] : []),
    ...(slip.gender ? [['Gender', slip.gender] as [string, string]] : []),
    ...(slip.phoneNumber ? [['Phone Number', slip.phoneNumber] as [string, string]] : []),
    ...(slip.stateOfOrigin ? [['State of Origin', slip.stateOfOrigin] as [string, string]] : []),
    ...(slip.address ? [['Address', slip.address] as [string, string]] : []),
    ['Reference Number', slip.reference],
    ['Verification Fee', `NGN ${slip.fee.toLocaleString()}.00`],
    ['Processed By', `${slip.agentName} (3X Hub)`],
    ['Verification Timestamp', slip.verifiedAt],
  ];

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);

  detailRows.forEach(([label, value], idx) => {
    const isAlt = idx % 2 === 0;
    const wrapped = doc.splitTextToSize(stripVerifyPlatformText(value), 110) as string[];
    const rowH = Math.max(9.5, wrapped.length * 5 + 4);

    if (isAlt) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, cursorY, pageWidth - 28, rowH, 'F');
    }
    doc.rect(14, cursorY, pageWidth - 28, rowH, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(label, 18, cursorY + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(wrapped, 78, cursorY + 6);

    cursorY += rowH;
  });

  // Security Barcode Visual Footer
  cursorY += 8;
  const barcodeY = Math.min(cursorY, 262);
  doc.setFillColor(15, 23, 42);
  let bx = 14;
  for (let i = 0; i < 48; i++) {
    const charCode = slip.reference.charCodeAt(i % slip.reference.length) || 65;
    const barW = (charCode + i) % 3 === 0 ? 1.4 : 0.7;
    doc.rect(bx, barcodeY, barW, 10, 'F');
    bx += barW + 0.9;
    if (bx > 88) break;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Generated electronically by 3X Hub Verification Desk. Data subject consent acknowledged prior to lookup.',
    14,
    barcodeY + 15
  );
  doc.text(`Ref: ${slip.reference} · 3X Hub`, pageWidth - 14, barcodeY + 15, { align: 'right' });

  const outBlob = doc.output('blob');
  return outBlob.type === 'application/pdf'
    ? outBlob
    : new Blob([outBlob], { type: 'application/pdf' });
}

async function fetchOriginalPdfFromServerEndpoint(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null
): Promise<Blob | null> {
  const candidates = [slip.id, slip.reference]
    .map((v) => String(v || '').trim())
    .filter((v) => v.length >= 3 && v.length <= 140 && /^[a-zA-Z0-9_.\-]+$/.test(v));
  const uniqueCandidates = Array.from(new Set(candidates));

  for (const idOrRef of uniqueCandidates) {
    try {
      const res = await apiFetch(
        `/api/identity/records/${encodeURIComponent(idOrRef)}/pdf`,
        {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }
      );
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('pdf')) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 100) continue;
      return new Blob([buf], { type: 'application/pdf' });
    } catch {
      // try next candidate
    }
  }
  return null;
}

export interface RefetchedOfficialSlipResult {
  ok: boolean;
  officialPdfBase64?: string | null;
  downloadURL?: string | null;
  pdfUrl?: string | null;
  storagePath?: string | null;
  hasOriginalPdf?: boolean;
  apiReference?: string | null;
  photoDownloadURL?: string | null;
  biodata?: Record<string, unknown> | null;
  record?: Record<string, unknown> | null;
  error?: string;
}

/**
 * Calls the authenticated 3XHUB backend to re-fetch and permanently archive the exact original
 * PDF slip and real portrait photo for any record missing a reachable `downloadURL`/`pdfUrl`.
 */
export async function refetchOfficialSlipPdfFromServer(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null,
  options?: { forceRefetch?: boolean }
): Promise<RefetchedOfficialSlipResult> {
  const candidates = [slip.id, slip.reference]
    .map((v) => String(v || '').trim())
    .filter((v) => v.length >= 3 && v.length <= 140 && /^[a-zA-Z0-9_.\-]+$/.test(v));
  const uniqueCandidates = Array.from(new Set(candidates));

  const recoveryPayload: Record<string, unknown> = {
    reference: slip.reference,
    identityType: slip.identityType,
    ...(slip.method ? { method: slip.method } : {}),
    ...(slip.slipType ? { slipType: slip.slipType } : {}),
    ...(slip.bvnSlipType ? { bvnSlipType: slip.bvnSlipType } : {}),
    ...(slip.slipLabel ? { slipLabel: slip.slipLabel } : {}),
    ...(slip.bvn ? { bvn: slip.bvn } : {}),
    ...(slip.nin ? { nin: slip.nin } : {}),
    ...(slip.phoneNumber ? { phoneNumber: slip.phoneNumber } : {}),
    ...(slip.firstName ? { firstName: slip.firstName } : {}),
    ...(slip.lastName ? { lastName: slip.lastName } : {}),
    ...(slip.dateOfBirth ? { dateOfBirth: slip.dateOfBirth } : {}),
    ...(slip.gender ? { gender: slip.gender } : {}),
    ...(options?.forceRefetch ? { forceRefetch: true } : {}),
  };

  let lastError = '3XHUB could not recover the original PDF slip right now.';
  for (const idOrRef of uniqueCandidates) {
    try {
      const res = await apiFetch(
        `/api/identity/records/${encodeURIComponent(idOrRef)}/refetch-pdf`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(recoveryPayload),
          tokenOverride: authSessionToken ?? undefined,
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        officialPdfBase64?: string | null;
        downloadURL?: string | null;
        pdfUrl?: string | null;
        storagePath?: string | null;
        hasOriginalPdf?: boolean;
        apiReference?: string | null;
        photoDownloadURL?: string | null;
        photoUrl?: string | null;
        biodata?: Record<string, unknown> | null;
        record?: Record<string, unknown> | null;
        error?: string;
      };
      if (res.ok && data.ok && (data.officialPdfBase64 || data.downloadURL || data.pdfUrl)) {
        const permanentUrl = data.pdfUrl || data.downloadURL || null;
        return {
          ok: true,
          officialPdfBase64: data.officialPdfBase64 || null,
          downloadURL: data.downloadURL || permanentUrl,
          pdfUrl: permanentUrl,
          storagePath: data.storagePath || null,
          hasOriginalPdf: Boolean(data.hasOriginalPdf || permanentUrl || data.officialPdfBase64),
          apiReference: data.apiReference || null,
          photoDownloadURL: data.photoDownloadURL || data.photoUrl || null,
          biodata: data.biodata || null,
          record: data.record || null,
        };
      }
      if (data.error) {
        lastError = stripVerifyPlatformText(data.error);
      }
      if (res.status === 402 || res.status === 403) {
        return { ok: false, error: lastError };
      }
    } catch {
      lastError = 'Network issue while recovering the original 3XHUB PDF slip.';
    }
  }
  return { ok: false, error: lastError };
}

/**
 * Resolves the exact, unaltered original upstream PDF Blob (`type: 'application/pdf'`) along with
 * whether it is the authentic original PDF (`isOriginal: true`) or the fallback 3XHUB summary PDF.
 */
export async function resolveVerifiedSlipPdfWithMeta(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null,
  forceRegenerate = false,
  allowFallbackGenerate = true
): Promise<{ blob: Blob | null; isOriginal: boolean; error?: string }> {
  if (!forceRegenerate) {
    // Priority 1: Exact raw original PDF Base64 bytes (untouched!)
    if (slip.officialPdfBase64) {
      const bytes = base64ToPdfBytes(slip.officialPdfBase64);
      if (bytes) {
        return { blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), isOriginal: true };
      }
    }

    // Priority 2: Permanent Firebase Storage PDF URL (untouched exact bytes!)
    const remoteUrl =
      getSafeFirebasePdfUrl(slip.downloadURL) ||
      getSafeFirebasePdfUrl(slip.pdfUrl) ||
      getSafeExternalPdfUrl(slip.pdfUrl);
    if (remoteUrl) {
      const fetched = await fetchRemotePdfBlob(remoteUrl, authSessionToken);
      if (fetched) {
        return { blob: fetched, isOriginal: true };
      }
    }

    // Priority 3: Authenticated backend endpoint (in-memory, Firestore pdfUrl/downloadURL, or allowlisted upstream URL)
    const serverBlob = await fetchOriginalPdfFromServerEndpoint(slip, authSessionToken);
    if (serverBlob) {
      return { blob: serverBlob, isOriginal: true };
    }
  }

  if (!allowFallbackGenerate) {
    return {
      blob: null,
      isOriginal: false,
      error: 'Original 3XHUB PDF slip is not stored yet for this record.',
    };
  }

  // Priority 4: Fallback 3XHUB summary PDF only when explicitly permitted
  const fallbackBlob = await generateVerifiedSlipPdfBlob(slip);
  return { blob: fallbackBlob, isOriginal: false };
}

/**
 * Strictly opens or downloads the exact original PDF slip from Firebase Storage / backend archive,
 * automatically calling `POST /api/identity/records/:id/refetch-pdf` if an older record is missing
 * `downloadURL`/`pdfUrl` or the stored link failed. Never alters the PDF bytes or substitutes a fake slip.
 */
export async function recoverExactOfficialSlipPdfAction(
  slip: VerifiedIdentitySlipData,
  mode: 'download' | 'open',
  authSessionToken?: string | null,
  forceRefetch = false
): Promise<{
  ok: boolean;
  error?: string;
  refetched?: RefetchedOfficialSlipResult;
}> {
  const filename = buildOfficialSlipFilename(slip);

  if (!forceRefetch) {
    // Fast path: check saved officialPdfBase64 -> Firebase Storage pdfUrl/downloadURL -> /api/identity/records/:id/pdf
    const direct = await resolveVerifiedSlipPdfWithMeta(slip, authSessionToken, false, false);
    if (direct.isOriginal && direct.blob) {
      if (mode === 'download') {
        triggerPdfBlobDownload(direct.blob, filename);
      } else {
        openPdfUrlOrBlobInNewTab(direct.blob);
      }
      return { ok: true };
    }

    // Direct URL fallback for opening in a new tab if CORS blocked blob fetch on Firebase Storage
    const safeCloudUrl =
      getSafeFirebasePdfUrl(slip.downloadURL) ||
      getSafeFirebasePdfUrl(slip.pdfUrl) ||
      getSafeExternalPdfUrl(slip.pdfUrl);
    if (mode === 'open' && safeCloudUrl) {
      openPdfUrlOrBlobInNewTab(safeCloudUrl);
      return { ok: true };
    }
  }

  // Refetch exact original PDF from 3XHUB backend and permanently persist it to Firebase Storage & Firestore
  const refetched = await refetchOfficialSlipPdfFromServer(slip, authSessionToken, { forceRefetch });
  if (!refetched.ok) {
    return {
      ok: false,
      error: refetched.error || '3XHUB could not recover the original PDF slip for this record.',
    };
  }

  let recoveredBlob: Blob | null = null;
  if (refetched.officialPdfBase64) {
    const bytes = base64ToPdfBytes(refetched.officialPdfBase64);
    if (bytes) {
      recoveredBlob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    }
  }
  if (!recoveredBlob && (refetched.downloadURL || refetched.pdfUrl)) {
    const url =
      getSafeFirebasePdfUrl(refetched.downloadURL) ||
      getSafeFirebasePdfUrl(refetched.pdfUrl) ||
      getSafeExternalPdfUrl(refetched.pdfUrl);
    if (url) {
      const fetched = await fetchRemotePdfBlob(url, authSessionToken);
      if (fetched) {
        recoveredBlob = fetched;
      } else if (mode === 'open') {
        openPdfUrlOrBlobInNewTab(url);
        return { ok: true, refetched };
      }
    }
  }

  if (!recoveredBlob) {
    return {
      ok: false,
      refetched,
      error: '3XHUB recovered the record metadata, but the PDF file could not be loaded right now.',
    };
  }

  if (mode === 'download') {
    triggerPdfBlobDownload(recoveredBlob, filename);
  } else {
    openPdfUrlOrBlobInNewTab(recoveredBlob);
  }
  return { ok: true, refetched };
}

/**
 * Resolves the cleanest, ready-to-view/download PDF Blob (`type: 'application/pdf'`) for any
 * verification record, stripping any embedded upstream branding and falling back to a
 * valid 3XHUB verification slip PDF only if the original PDF is unavailable.
 */
export async function resolveVerifiedSlipPdfBlob(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null,
  forceRegenerate = false
): Promise<Blob> {
  const { blob } = await resolveVerifiedSlipPdfWithMeta(slip, authSessionToken, forceRegenerate, true);
  if (blob) return blob;
  return generateVerifiedSlipPdfBlob(slip);
}

export async function downloadVerifiedSlipPdf(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null,
  forceRegenerate = false
): Promise<boolean> {
  try {
    const isOfficialSlipType =
      slip.identityType === 'nin' ||
      slip.identityType === 'bvn' ||
      slip.identityType === 'nin_validation';
    if (!forceRegenerate && isOfficialSlipType) {
      const strictRes = await recoverExactOfficialSlipPdfAction(slip, 'download', authSessionToken);
      return strictRes.ok;
    }
    const filename = buildOfficialSlipFilename(slip);
    const blob = await resolveVerifiedSlipPdfBlob(slip, authSessionToken, forceRegenerate);
    triggerPdfBlobDownload(blob, filename);
    return true;
  } catch (err) {
    console.warn('[VerifiedSlipModal] PDF download error:', err);
    return false;
  }
}

export async function openVerifiedSlipPdfInNewTab(
  slip: VerifiedIdentitySlipData,
  authSessionToken?: string | null,
  forceRegenerate = false
): Promise<boolean> {
  try {
    const isOfficialSlipType =
      slip.identityType === 'nin' ||
      slip.identityType === 'bvn' ||
      slip.identityType === 'nin_validation';
    if (!forceRegenerate && isOfficialSlipType) {
      const strictRes = await recoverExactOfficialSlipPdfAction(slip, 'open', authSessionToken);
      return strictRes.ok;
    }
    const blob = await resolveVerifiedSlipPdfBlob(slip, authSessionToken, forceRegenerate);
    openPdfUrlOrBlobInNewTab(blob);
    return true;
  } catch (err) {
    console.warn('[VerifiedSlipModal] Open PDF error:', err);
    const fallbackUrl =
      getSafeFirebasePdfUrl(slip.downloadURL) || getSafeExternalPdfUrl(slip.pdfUrl);
    if (fallbackUrl) {
      openPdfUrlOrBlobInNewTab(fallbackUrl);
      return true;
    }
    return false;
  }
}

function getReceiptServiceName(slip: VerifiedIdentitySlipData): string {
  switch (slip.identityType) {
    case 'nin': {
      const tier = slip.slipLabel?.trim();
      if (tier && !/^\d+$/.test(tier)) {
        return tier.toLowerCase().includes('nin') ? tier : `NIN Verification (${tier})`;
      }
      return 'NIN Verification';
    }
    case 'bvn':
      return 'BVN Verification';
    case 'nin_validation':
      return 'NIN Validation';
    case 'bvn_retrieve':
      return 'BVN Retrieval';
    case 'cac_basic':
      return 'CAC Search (Basic)';
    case 'cac_premium':
      return 'CAC Search (Premium)';
    case 'kyb_tin':
      return 'TIN Verification';
    case 'nuban_resolve':
      return 'Bank Account Verification';
    case 'nuban_banks':
      return 'Bank Lookup Service';
    case 'face_match':
      return 'Face Match Verification';
    case 'liveness':
      return 'Liveness Check';
    default:
      return '3X Hub Service';
  }
}

function getReceiptAgentDetails(
  slip: VerifiedIdentitySlipData,
  fallbackUsername?: string
): { fullName: string; username: string; display: string } {
  const fullName = (slip.agentName || '3X Hub Agent').trim();
  const rawUser = (slip.agentUsername || fallbackUsername || '').trim().replace(/^@+/, '');
  const display = rawUser ? `${fullName} (@${rawUser})` : fullName;
  return { fullName, username: rawUser, display };
}

function getReceiptVerifiedSubjectName(slip: VerifiedIdentitySlipData): string {
  const direct =
    slip.fullName?.trim() ||
    slip.companyName?.trim() ||
    slip.accountName?.trim() ||
    '';
  if (direct) return direct.toUpperCase();

  const raw = slip.rawUserData;
  if (raw && typeof raw === 'object') {
    const pick = (keys: string[]) => {
      for (const k of keys) {
        const val = raw[k];
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
      return '';
    };
    const combined = [
      pick(['firstname', 'first_name', 'firstName']),
      pick(['middlename', 'middle_name', 'middleName']),
      pick(['surname', 'lastname', 'last_name', 'lastName']),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (combined) return combined.toUpperCase();

    const single = pick([
      'fullName',
      'full_name',
      'name',
      'companyName',
      'company_name',
      'accountName',
      'account_name',
      'taxpayerName',
    ]);
    if (single) return single.toUpperCase();
  }

  return (slip.maskedValue || 'VERIFIED RECORD').trim().toUpperCase();
}

function getVerificationProviderLabel(slip: VerifiedIdentitySlipData): string {
  switch (slip.identityType) {
    case 'nin':
    case 'nin_validation':
      return 'NIMC · NIN VERIFICATION';
    case 'bvn':
    case 'bvn_retrieve':
      return 'NIBSS · BVN VERIFICATION';
    case 'cac_basic':
    case 'cac_premium':
      return 'CAC · BUSINESS SEARCH';
    case 'kyb_tin':
      return 'FIRS · TIN VERIFICATION';
    case 'nuban_resolve':
    case 'nuban_banks':
      return 'NIBSS · BANK VERIFICATION';
    case 'face_match':
    case 'liveness':
      return '3X HUB · BIOMETRICS';
    default:
      return '3X HUB · VERIFICATION';
  }
}

export function buildVerificationBrandedReceipt(
  slip: VerifiedIdentitySlipData,
  fallbackUsername?: string
): BrandedReceiptData {
  const serviceName = getReceiptServiceName(slip);
  const verifiedSubjectName = getReceiptVerifiedSubjectName(slip);
  const agent = getReceiptAgentDetails(slip, fallbackUsername);

  const rows: BrandedReceiptData['rows'] = [
    {
      label: 'Verified Name',
      value: verifiedSubjectName,
      highlight: true,
    },
    {
      label: 'Service',
      value: serviceName,
    },
    {
      label: 'Amount Paid',
      value: formatReceiptNaira(slip.fee),
    },
    {
      label: 'Transaction ID',
      value: slip.reference,
      mono: true,
    },
    {
      label: 'Date & Time',
      value: slip.verifiedAt,
    },
    {
      label: 'Processed By (Agent)',
      value: agent.display,
    },
  ];

  return {
    status: 'success',
    amount: slip.fee,
    rows,
    providerLabel: getVerificationProviderLabel(slip),
    providerTheme: 'verify',
    responseTitle: 'Verification Response',
    responseText: 'VERIFICATION SUCCESSFUL',
    brandName: '3XHUB · RC9322100',
    supportEmail: 'abba3timescyberguru@gmail.com',
  };
}

export function downloadThermalReceiptPdf(
  slip: VerifiedIdentitySlipData,
  paperWidthMm: 58 | 80,
  fallbackUsername?: string
): void {
  const receipt = buildVerificationBrandedReceipt(slip, fallbackUsername);
  const fileName = build3XHubFilename('receipt', slip.reference || 'RECEIPT', 'pdf');
  void downloadBrandedReceiptPdf(receipt, fileName, paperWidthMm, {
    nonEditableWatermark: true,
  });
}

export default function VerifiedSlipModal({
  isOpen,
  onClose,
  slip,
  initialMode = 'slip',
  accountUsername,
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onRecordUpdated,
}: VerifiedSlipModalProps) {
  const [viewMode, setViewMode] = useState<'slip' | 'thermal'>(initialMode);
  const [thermalWidth, setThermalWidth] = useState<58 | 80>(80);
  const [copiedRef, setCopiedRef] = useState(false);
  const [officialPdfUrl, setOfficialPdfUrl] = useState<string | null>(null);
  const [resolvedOriginalBase64, setResolvedOriginalBase64] = useState<string | null>(
    slip?.officialPdfBase64 || null
  );
  const [loadingOriginalPdf, setLoadingOriginalPdf] = useState(false);
  const [pdfActionBusy, setPdfActionBusy] = useState<'download' | 'open' | 'retry' | null>(null);
  const [pdfActionError, setPdfActionError] = useState<string | null>(null);
  const [pdfRetryTick, setPdfRetryTick] = useState(0);
  const [selectedSlipFormat, setSelectedSlipFormat] = useState<NinSlipType>(
    slip?.slipType || 'premium_slip'
  );

  useEffect(() => {
    if (isOpen) {
      setViewMode(initialMode);
      setSelectedSlipFormat(slip?.slipType || 'premium_slip');
      setPdfActionError(null);
      setResolvedOriginalBase64(slip?.officialPdfBase64 || null);
    }
  }, [isOpen, initialMode, slip?.slipType, slip?.reference, slip?.officialPdfBase64]);

  const slipRef = useRef<VerifiedIdentitySlipData | null>(slip);
  slipRef.current = slip;
  const onRecordUpdatedRef = useRef(onRecordUpdated);
  onRecordUpdatedRef.current = onRecordUpdated;

  const slipKeyId = slip?.id || '';
  const slipKeyRef = slip?.reference || '';
  const slipKeyBase64 = slip?.officialPdfBase64 || '';
  const slipKeyDownloadUrl = slip?.downloadURL || '';
  const slipKeyPdfUrl = slip?.pdfUrl || '';

  // Resolve the authentic original PDF template directly from base64, permanent Firebase Storage URL,
  // or authenticated backend /api/identity/records/:id/pdf (never altering bytes or substituting a fake slip).
  useEffect(() => {
    const activeSlip = slipRef.current;
    if (!isOpen || !activeSlip) {
      setOfficialPdfUrl(null);
      setResolvedOriginalBase64(null);
      setLoadingOriginalPdf(false);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;

    const preparePdf = async () => {
      try {
        const currentSlip = slipRef.current;
        if (!currentSlip) return;
        const hasDirectSource = Boolean(
          currentSlip.officialPdfBase64 ||
            getSafeFirebasePdfUrl(currentSlip.downloadURL) ||
            getSafeExternalPdfUrl(currentSlip.pdfUrl)
        );
        const canQueryServer = Boolean(currentSlip.id || currentSlip.reference);
        if (!hasDirectSource && !canQueryServer && pdfRetryTick === 0) {
          setOfficialPdfUrl(null);
          setResolvedOriginalBase64(null);
          setLoadingOriginalPdf(false);
          return;
        }
        if (!currentSlip.officialPdfBase64 && (hasDirectSource || canQueryServer)) {
          setLoadingOriginalPdf(true);
        }
        const isOfficialSlipType =
          currentSlip.identityType === 'nin' ||
          currentSlip.identityType === 'bvn' ||
          currentSlip.identityType === 'nin_validation';
        const { blob, isOriginal } = await resolveVerifiedSlipPdfWithMeta(
          currentSlip,
          authSessionToken,
          !hasDirectSource && !canQueryServer && !isOfficialSlipType,
          !isOfficialSlipType
        );
        if (cancelled) return;
        if (isOriginal && blob) {
          createdUrl = URL.createObjectURL(blob);
          setOfficialPdfUrl(createdUrl);
          if (currentSlip.officialPdfBase64) {
            setResolvedOriginalBase64(currentSlip.officialPdfBase64);
          } else {
            const dataUrl = await blobToBase64(blob);
            const rawB64 = dataUrl.replace(/^data:[^;]+;base64,/i, '');
            if (!cancelled && rawB64.length >= 100) {
              setResolvedOriginalBase64(rawB64);
            }
          }
          setPdfActionError(null);
        } else if (!isOriginal && isOfficialSlipType && canQueryServer) {
          // Automatically attempt one-shot server recovery for records missing a reachable PDF URL
          const refetched = await refetchOfficialSlipPdfFromServer(currentSlip, authSessionToken);
          if (cancelled) return;
          if (refetched.ok && refetched.officialPdfBase64) {
            const bytes = base64ToPdfBytes(refetched.officialPdfBase64);
            if (bytes) {
              const exactBlob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
              createdUrl = URL.createObjectURL(exactBlob);
              setOfficialPdfUrl(createdUrl);
              setResolvedOriginalBase64(refetched.officialPdfBase64);
              setPdfActionError(null);
              onRecordUpdatedRef.current?.({
                id: currentSlip.id,
                reference: currentSlip.reference,
                downloadURL: refetched.downloadURL,
                pdfUrl: refetched.pdfUrl,
                officialPdfBase64: refetched.officialPdfBase64,
                photoDownloadURL: refetched.photoDownloadURL,
                biodata: refetched.biodata,
              });
              return;
            }
          }
          if (refetched.ok && (refetched.downloadURL || refetched.pdfUrl)) {
            const permanentUrl =
              getSafeFirebasePdfUrl(refetched.downloadURL) ||
              getSafeFirebasePdfUrl(refetched.pdfUrl) ||
              getSafeExternalPdfUrl(refetched.pdfUrl);
            if (permanentUrl) {
              const fetched = await fetchRemotePdfBlob(permanentUrl, authSessionToken);
              if (cancelled) return;
              if (fetched) {
                createdUrl = URL.createObjectURL(fetched);
                setOfficialPdfUrl(createdUrl);
                const dataUrl = await blobToBase64(fetched);
                const rawB64 = dataUrl.replace(/^data:[^;]+;base64,/i, '');
                if (!cancelled && rawB64.length >= 100) {
                  setResolvedOriginalBase64(rawB64);
                }
              } else {
                setOfficialPdfUrl(permanentUrl);
              }
              setPdfActionError(null);
              onRecordUpdatedRef.current?.({
                id: currentSlip.id,
                reference: currentSlip.reference,
                downloadURL: refetched.downloadURL || permanentUrl,
                pdfUrl: refetched.pdfUrl || permanentUrl,
                officialPdfBase64: refetched.officialPdfBase64,
                photoDownloadURL: refetched.photoDownloadURL,
                biodata: refetched.biodata,
              });
              return;
            }
          }
          setOfficialPdfUrl(null);
          setResolvedOriginalBase64(null);
          if (refetched.error) {
            setPdfActionError(refetched.error);
          }
        } else if (blob) {
          createdUrl = URL.createObjectURL(blob);
          setOfficialPdfUrl(createdUrl);
          setResolvedOriginalBase64(null);
          setPdfActionError(null);
        } else {
          setOfficialPdfUrl(null);
          setResolvedOriginalBase64(null);
        }
      } catch {
        if (!cancelled) {
          setOfficialPdfUrl(null);
          setResolvedOriginalBase64(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingOriginalPdf(false);
        }
      }
    };

    void preparePdf();
    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [
    isOpen,
    slipKeyId,
    slipKeyRef,
    slipKeyBase64,
    slipKeyDownloadUrl,
    slipKeyPdfUrl,
    authSessionToken,
    pdfRetryTick,
  ]);

  if (!isOpen || !slip) return null;

  const safeProviderPdfUrl = getSafeExternalPdfUrl(slip.pdfUrl);
  const safeCloudPdfUrl = getSafeFirebasePdfUrl(slip.downloadURL);
  const activePdfUrl = officialPdfUrl || safeProviderPdfUrl || safeCloudPdfUrl;
  const activeOriginalPdfBase64 = resolvedOriginalBase64 || slip.officialPdfBase64 || null;
  const hasOfficialPdf = Boolean(activeOriginalPdfBase64 || activePdfUrl);
  const normalizedPortraitSrc = normalizeVerifiedPhotoSrc(slip.photo);
  const safeCompanyStatus = getSafeCompanyStatus(slip);
  const primaryDisplayNumber = slip.nin || slip.bvn || slip.maskedValue;
  const isNinSlipSwitchable = false;
  const activeFormatMeta = NIN_SLIP_FORMAT_LIST.find((f) => f.id === selectedSlipFormat);
  const effectiveSlip: VerifiedIdentitySlipData = isNinSlipSwitchable
    ? {
        ...slip,
        slipType: selectedSlipFormat,
        slipLabel: activeFormatMeta?.label || slip.slipLabel || 'Premium slip',
      }
    : slip;

  const meta = getIdentityHeading(effectiveSlip);
  const isNin = meta.category === 'NIN';

  const triggerDirectPrint = (mode: 'a4' | 'thermal-58' | 'thermal-80') => {
    if (mode === 'a4' && activeOriginalPdfBase64) {
      if (printOfficialPdfBlob(activeOriginalPdfBase64)) {
        return;
      }
    }
    const printableRemoteUrl = safeProviderPdfUrl || safeCloudPdfUrl;
    if (mode === 'a4' && printableRemoteUrl) {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = printableRemoteUrl;
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          // ignore cross-origin print restrictions
        }
        window.setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 60000);
      };
      document.body.appendChild(iframe);
      return;
    }

    document.body.classList.add('printing-verified-slip');
    document.body.setAttribute('data-print-mode', mode);

    const cleanup = () => {
      document.body.classList.remove('printing-verified-slip');
      document.body.removeAttribute('data-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };

    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      // Fallback cleanup in case afterprint does not fire in embedded browsers
      window.setTimeout(cleanup, 1200);
    }, 60);
  };

  const handleCopyRef = () => {
    void copyTextToClipboard(effectiveSlip.reference);
    setCopiedRef(true);
    window.setTimeout(() => setCopiedRef(false), 1800);
  };

  const officialFilename = buildOfficialSlipFilename(effectiveSlip);

  // Build structured verified biodata summary for the full-screen PDF studio OCR/Inspector drawer
  const biodataSummary: Array<{ label: string; value: string }> = [
    ...(slip.fullName ? [{ label: 'Full Name', value: slip.fullName }] : []),
    ...(slip.nin ? [{ label: 'NIN', value: slip.nin }] : []),
    ...(slip.bvn ? [{ label: 'BVN', value: slip.bvn }] : []),
    ...(slip.dateOfBirth ? [{ label: 'Date of Birth', value: slip.dateOfBirth }] : []),
    ...(slip.gender ? [{ label: 'Gender', value: slip.gender.toUpperCase() }] : []),
    ...(slip.phoneNumber ? [{ label: 'Phone', value: slip.phoneNumber }] : []),
    ...(slip.stateOfOrigin ? [{ label: 'State', value: slip.stateOfOrigin }] : []),
    ...(slip.address ? [{ label: 'Address', value: slip.address }] : []),
    ...(slip.trackingId ? [{ label: 'Tracking ID', value: slip.trackingId }] : []),
  ];

  // Show brief loader while fetching the original verification PDF template from Firebase/backend
  if (viewMode === 'slip' && loadingOriginalPdf && !activeOriginalPdfBase64) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4">
        <div className="rounded-3xl bg-[#0B1224] border border-white/10 p-8 flex flex-col items-center gap-3 text-center max-w-xs w-full shadow-2xl">
          <Loader2 className="w-9 h-9 text-emerald-400 animate-spin" />
          <p className="text-sm font-bold text-white">Loading Official PDF Slip...</p>
          <p className="text-xs text-slate-400">
            Preparing your original 3XHUB verification template.
          </p>
        </div>
      </div>
    );
  }

  // Full-Screen PDF OCR & Editor Studio whenever an original verification PDF template is available
  if (viewMode === 'slip' && activeOriginalPdfBase64) {
    return (
      <FullScreenPdfStudio
        pdfBase64={activeOriginalPdfBase64}
        filename={officialFilename}
        title={`${meta.badge} · ${officialFilename}`}
        subtitle={
          effectiveSlip.recovered
            ? 'Recovered Official Slip (₦0 Extra Fee)'
            : 'Official 3X Hub PDF · Full-Screen OCR & Editor'
        }
        reference={effectiveSlip.reference}
        authSessionToken={authSessionToken}
        walletBalance={walletBalance}
        onWalletUpdated={onWalletUpdated}
        onOpenFundWallet={onOpenFundWallet}
        onClose={onClose}
        onDownloadOriginal={() =>
          void downloadVerifiedSlipPdf(
            { ...effectiveSlip, officialPdfBase64: activeOriginalPdfBase64 },
            authSessionToken
          )
        }
        onPrintOriginal={() => triggerDirectPrint('a4')}
        biodataSummary={biodataSummary}
        extraHeaderTabs={
          <button
            type="button"
            onClick={() => setViewMode('thermal')}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Receipt className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Thermal Receipt</span>
          </button>
        }
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/85 backdrop-blur-xs p-2 sm:p-5 overflow-y-auto">
      <div className="glass-card max-w-4xl w-full rounded-3xl p-4 sm:p-6 border border-cyan-400/35 relative my-2 sm:my-4 space-y-5">
        {/* Top Modal Controls — Sticky so Back / Close are always visible */}
        <div className="sticky top-0 z-20 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-3 rounded-t-3xl bg-[#0B1222]/95 backdrop-blur-md border-b border-white/10 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-bold text-xs cursor-pointer transition shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div
              className={`hidden sm:flex w-10 h-10 rounded-xl items-center justify-center shrink-0 border ${
                isNin
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-sky-500/15 border-sky-400/35 text-sky-300'
              }`}
            >
              {isNin ? <IdCard className="w-5 h-5" /> : <Landmark className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {effectiveSlip.recovered
                    ? 'Recovered Record (₦0 Extra Fee)'
                    : hasOfficialPdf
                      ? 'Official 3X Hub PDF Ready'
                      : 'Verified Record Ready'}
                </span>
                <span className="text-[11px] font-mono text-cyan-300 truncate">
                  #{effectiveSlip.reference}
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">{meta.badge}</h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close slip preview"
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 font-bold text-xs transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>

        {/* NIN Slip Format Switcher (only shown for fallback custom slips when official PDF is absent) */}
        {isNinSlipSwitchable && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-white/[0.04] border border-white/10 print:hidden">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Slip Format
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {NIN_SLIP_FORMAT_LIST.map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setSelectedSlipFormat(fmt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    selectedSlipFormat === fmt.id
                      ? 'bg-emerald-400 text-slate-950 shadow-xs'
                      : 'bg-[#070D1B] text-slate-300 hover:text-white border border-white/10'
                  }`}
                >
                  {fmt.label.replace(' Slip', '')}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* View Switcher: Official PDF Slip vs Thermal POS Receipt */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-white/[0.05] border border-white/10 print:hidden">
          <button
            type="button"
            onClick={() => setViewMode('slip')}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
              viewMode === 'slip'
                ? 'bg-sky-400 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>{hasOfficialPdf ? 'Official PDF Slip' : 'Verification Slip (PDF / A4)'}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('thermal')}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
              viewMode === 'thermal'
                ? 'bg-emerald-400 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>Thermal Print Receipt</span>
          </button>
        </div>

        {/* Thermal Paper Width Selector (when in Thermal Mode) */}
        {viewMode === 'thermal' && (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-white/[0.04] border border-white/10 text-xs print:hidden">
            <span className="text-slate-300 font-semibold">Thermal Roll Paper Width</span>
            <div className="inline-flex rounded-xl bg-[#070D1B] border border-white/10 p-0.5">
              <button
                type="button"
                onClick={() => setThermalWidth(58)}
                className={`px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                  thermalWidth === 58
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                58mm Receipt
              </button>
              <button
                type="button"
                onClick={() => setThermalWidth(80)}
                className={`px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                  thermalWidth === 80
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                80mm Standard
              </button>
            </div>
          </div>
        )}

        {/* Printable / Preview Target Root */}
        <div className="flex flex-col items-center gap-4">
          {viewMode === 'slip' ? (
            hasOfficialPdf && activePdfUrl ? (
              <div className="w-full space-y-3">
                {/* Cleanly Mapped Verifyplatform user_data Summary Strip */}
                {(slip.fullName || slip.nin || slip.bvn || slip.dateOfBirth || slip.gender || slip.phoneNumber || slip.address) && (
                  <div className="rounded-2xl bg-[#070D1B] border border-emerald-400/25 p-3.5 text-xs space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                      <span className="font-bold text-emerald-300 inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" />
                        <span>Verified Biodata</span>
                      </span>
                      <span className="font-mono font-bold text-sky-300">{primaryDisplayNumber}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {slip.fullName && (
                        <div className="col-span-2 sm:col-span-3">
                          <p className="text-[10px] uppercase font-bold text-slate-400">Full Name</p>
                          <p className="font-extrabold text-white text-sm uppercase">{slip.fullName}</p>
                        </div>
                      )}
                      {slip.nin && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">NIN</p>
                          <p className="font-mono font-bold text-slate-100">{slip.nin}</p>
                        </div>
                      )}
                      {slip.bvn && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">BVN</p>
                          <p className="font-mono font-bold text-slate-100">{slip.bvn}</p>
                        </div>
                      )}
                      {slip.dateOfBirth && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">Date of Birth</p>
                          <p className="font-semibold text-slate-100">{slip.dateOfBirth}</p>
                        </div>
                      )}
                      {slip.gender && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">Gender</p>
                          <p className="font-semibold text-slate-100 uppercase">{slip.gender}</p>
                        </div>
                      )}
                      {slip.phoneNumber && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">Phone Number</p>
                          <p className="font-semibold text-slate-100 tabular-nums">{slip.phoneNumber}</p>
                        </div>
                      )}
                      {slip.stateOfOrigin && (
                        <div>
                          <p className="text-[10px] uppercase font-bold text-slate-400">State of Origin</p>
                          <p className="font-semibold text-slate-100">{slip.stateOfOrigin}</p>
                        </div>
                      )}
                      {slip.address && (
                        <div className="col-span-2 sm:col-span-3">
                          <p className="text-[10px] uppercase font-bold text-slate-400">Address</p>
                          <p className="font-semibold text-slate-100">{slip.address}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Cleanly Mapped PDF Viewer + Mobile-Safe Direct Open / Download / Retry Bar */}
                <div className="w-full rounded-2xl overflow-hidden border border-emerald-400/35 bg-white shadow-2xl">
                  <div className="px-3.5 py-2.5 bg-[#070D1B] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-emerald-300 truncate">{officialFilename}</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={pdfActionBusy !== null}
                        onClick={async () => {
                          setPdfActionBusy('open');
                          setPdfActionError(null);
                          const ok = await openVerifiedSlipPdfInNewTab(effectiveSlip, authSessionToken);
                          setPdfActionBusy(null);
                          if (!ok) {
                            setPdfActionError('Unable to open PDF right now. Tap Regenerate / Retry PDF below.');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 font-bold cursor-pointer transition disabled:opacity-50"
                      >
                        {pdfActionBusy === 'open' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5" />
                        )}
                        <span>Open / View PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={pdfActionBusy !== null}
                        onClick={async () => {
                          setPdfActionBusy('download');
                          setPdfActionError(null);
                          const ok = await downloadVerifiedSlipPdf(effectiveSlip, authSessionToken);
                          setPdfActionBusy(null);
                          if (!ok) {
                            setPdfActionError('Unable to download PDF right now. Tap Regenerate / Retry PDF below.');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold cursor-pointer transition disabled:opacity-50"
                      >
                        {pdfActionBusy === 'download' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>Download PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={pdfActionBusy !== null}
                        onClick={async () => {
                          setPdfActionBusy('retry');
                          setPdfActionError(null);
                          const res = await recoverExactOfficialSlipPdfAction(
                            effectiveSlip,
                            'download',
                            authSessionToken,
                            true
                          );
                          setPdfActionBusy(null);
                          if (!res.ok) {
                            setPdfActionError(
                              res.error || '3XHUB could not recover the official PDF right now. Please try again.'
                            );
                          } else {
                            if (res.refetched?.officialPdfBase64) {
                              setResolvedOriginalBase64(res.refetched.officialPdfBase64);
                            }
                            if (res.refetched) {
                              onRecordUpdatedRef.current?.({
                                id: effectiveSlip.id,
                                reference: effectiveSlip.reference,
                                downloadURL: res.refetched.downloadURL,
                                pdfUrl: res.refetched.pdfUrl,
                                officialPdfBase64: res.refetched.officialPdfBase64,
                                photoDownloadURL: res.refetched.photoDownloadURL,
                                biodata: res.refetched.biodata,
                              });
                            }
                            setPdfRetryTick((n) => n + 1);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-slate-200 font-bold cursor-pointer transition disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${pdfActionBusy === 'retry' ? 'animate-spin' : ''}`} />
                        <span>Re-fetch Official PDF</span>
                      </button>
                    </div>
                  </div>
                  {pdfActionError && (
                    <div className="px-4 py-2.5 bg-rose-950/90 border-b border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-200">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                        {pdfActionError}
                      </span>
                    </div>
                  )}
                  <object
                    data={activePdfUrl}
                    type="application/pdf"
                    aria-label={officialFilename}
                    className="w-full h-[460px] sm:h-[580px] bg-white block"
                  >
                    <iframe
                      src={activePdfUrl}
                      title={officialFilename}
                      className="w-full h-[460px] sm:h-[580px] bg-white"
                    />
                  </object>
                </div>
              </div>
            ) : (
              /* Clean Printable 3X Hub Verification Slip Card (always renders current verified data + photo & working PDF download/open) */
              <div
                id="verified-slip-print-root"
                className="w-full rounded-2xl bg-white text-slate-900 overflow-hidden shadow-2xl border border-slate-200"
              >
                {/* Official Slip Header Banner */}
                <div
                  className={`px-5 py-4 text-white ${
                    isNin
                      ? 'bg-gradient-to-r from-[#005A34] via-[#006B3F] to-[#047857]'
                      : 'bg-gradient-to-r from-[#0B1633] via-[#0F234A] to-[#0369A1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/80">
                        3X Hub Digital Agency Desk
                      </p>
                      <h4 className="text-sm sm:text-base font-extrabold tracking-tight mt-0.5">
                        {stripVerifyPlatformText(meta.title)}
                      </h4>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-white/15 border border-white/30 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                      VERIFIED
                    </span>
                  </div>
                  <p className="text-[11px] text-white/85 mt-1">{stripVerifyPlatformText(meta.subtitle)}</p>
                </div>

                {/* Slip Body */}
                <div className="p-5 space-y-4">
                  {/* Identity Highlight Banner + Portrait Photo */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {normalizedPortraitSrc && (
                        <img
                          src={normalizedPortraitSrc}
                          alt="Verified Portrait"
                          className="w-16 h-20 rounded-lg object-cover object-top border-2 border-emerald-700/30 shadow-xs shrink-0"
                        />
                      )}
                      <div>
                        <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
                          Full Name / Entity
                        </p>
                        <p className="text-base sm:text-lg font-extrabold text-slate-900 uppercase">
                          {getSafeDisplayEntity(slip)}
                        </p>
                        {slip.trackingId && slip.trackingId !== primaryDisplayNumber && (
                          <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                            ID: {slip.trackingId}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
                        {meta.idFieldLabel}
                      </p>
                      <p
                        className={`text-base sm:text-lg font-mono font-extrabold tracking-wider ${
                          isNin ? 'text-[#006B3F]' : 'text-[#0F234A]'
                        }`}
                      >
                        {primaryDisplayNumber}
                      </p>
                    </div>
                  </div>

                  {/* Biodata Grid (only populated fields, never showing N/A or Not Provided) */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    {slip.matchScore && (
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <p className="text-[10px] font-bold uppercase text-emerald-700">Match Score</p>
                        <p className="font-extrabold text-emerald-900 mt-0.5">{slip.matchScore}</p>
                      </div>
                    )}
                    {slip.livenessStatus && (
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <p className="text-[10px] font-bold uppercase text-emerald-700">Liveness</p>
                        <p className="font-extrabold text-emerald-900 mt-0.5">{slip.livenessStatus}</p>
                      </div>
                    )}
                    {safeCompanyStatus && (
                      <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                        <p className="text-[10px] font-bold uppercase text-sky-700">CAC Status</p>
                        <p className="font-extrabold text-sky-900 mt-0.5">{safeCompanyStatus}</p>
                      </div>
                    )}
                    {slip.rcNumber && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">RC / Reg Number</p>
                        <p className="font-bold text-slate-900 mt-0.5 font-mono">{slip.rcNumber}</p>
                      </div>
                    )}
                    {slip.tinNumber && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">TIN Number</p>
                        <p className="font-bold text-slate-900 mt-0.5 font-mono">{slip.tinNumber}</p>
                      </div>
                    )}
                    {slip.bankName && (
                      <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                        <p className="text-[10px] font-bold uppercase text-sky-700">Bank</p>
                        <p className="font-extrabold text-sky-900 mt-0.5">{slip.bankName}</p>
                      </div>
                    )}
                    {slip.dateOfBirth && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Date of Birth</p>
                        <p className="font-bold text-slate-900 mt-0.5">{slip.dateOfBirth}</p>
                      </div>
                    )}
                    {slip.gender && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Gender</p>
                        <p className="font-bold text-slate-900 mt-0.5 uppercase">{slip.gender}</p>
                      </div>
                    )}
                    {slip.phoneNumber && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Phone Number</p>
                        <p className="font-bold text-slate-900 mt-0.5 tabular-nums">{slip.phoneNumber}</p>
                      </div>
                    )}
                    {slip.stateOfOrigin && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">State of Origin</p>
                        <p className="font-bold text-slate-900 mt-0.5">{slip.stateOfOrigin}</p>
                      </div>
                    )}
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Method</p>
                      <p className="font-bold text-slate-900 mt-0.5">{formatMethodLabel(slip)}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Service Fee</p>
                      <p className="font-bold text-slate-900 mt-0.5 tabular-nums">
                        ₦{slip.fee.toLocaleString()}.00
                      </p>
                    </div>
                    {slip.possibleBanks && slip.possibleBanks.length > 0 && (
                      <div className="col-span-2 sm:col-span-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">
                          Possible Matching Banks
                        </p>
                        <p className="font-bold text-slate-900 mt-0.5">
                          {slip.possibleBanks.join(' · ')}
                        </p>
                      </div>
                    )}
                    {slip.address && (
                      <div className="col-span-2 sm:col-span-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold uppercase text-slate-500">
                          Address
                        </p>
                        <p className="font-bold text-slate-900 mt-0.5">{slip.address}</p>
                      </div>
                    )}
                  </div>

                  {/* Footer Metadata */}
                  <div className="pt-3 border-t border-dashed border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      Processed By (Agent): {slip.agentName}
                    </span>
                    <span className="font-mono">
                      {slip.reference} · {slip.verifiedAt}
                    </span>
                  </div>
                </div>
              </div>
            )
          ) : (
            /* Official 3X Hub Branded Verification Receipt Preview (Verified Subject Name + Separate Agent Row) */
            (() => {
              const verificationReceipt = buildVerificationBrandedReceipt(
                effectiveSlip,
                accountUsername
              );
              return (
                <div
                  className={`w-full transition-all ${
                    thermalWidth === 58 ? 'max-w-[320px]' : 'max-w-[400px]'
                  }`}
                >
                  <BrandedReceiptCard
                    id="verified-slip-print-root"
                    receipt={verificationReceipt}
                    compact={thermalWidth === 58}
                    nonEditable
                  />
                </div>
              );
            })()
          )}
        </div>

        {/* Action Buttons Bar (hidden during print) */}
        {pdfActionError && !hasOfficialPdf && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200 print:hidden">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              {pdfActionError}
            </span>
            <button
              type="button"
              disabled={pdfActionBusy !== null}
              onClick={async () => {
                setPdfActionBusy('retry');
                setPdfActionError(null);
                const res = await recoverExactOfficialSlipPdfAction(
                  effectiveSlip,
                  'download',
                  authSessionToken,
                  true
                );
                setPdfActionBusy(null);
                if (!res.ok) {
                  setPdfActionError(res.error || 'Unable to recover official PDF slip. Please try again.');
                } else {
                  if (res.refetched?.officialPdfBase64) {
                    setResolvedOriginalBase64(res.refetched.officialPdfBase64);
                  }
                  if (res.refetched) {
                    onRecordUpdated?.({
                      id: effectiveSlip.id,
                      reference: effectiveSlip.reference,
                      downloadURL: res.refetched.downloadURL,
                      pdfUrl: res.refetched.pdfUrl,
                      officialPdfBase64: res.refetched.officialPdfBase64,
                      photoDownloadURL: res.refetched.photoDownloadURL,
                      biodata: res.refetched.biodata,
                    });
                  }
                  setPdfRetryTick((n) => n + 1);
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pdfActionBusy === 'retry' ? 'animate-spin' : ''}`} />
              <span>Recover Official PDF</span>
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 print:hidden">
          {viewMode === 'slip' ? (
            <>
              <button
                type="button"
                disabled={pdfActionBusy !== null}
                onClick={async () => {
                  setPdfActionBusy('download');
                  setPdfActionError(null);
                  const res = await recoverExactOfficialSlipPdfAction(
                    effectiveSlip,
                    'download',
                    authSessionToken
                  );
                  setPdfActionBusy(null);
                  if (!res.ok) {
                    setPdfActionError(
                      res.error || 'Original 3XHUB PDF slip could not be recovered. Tap Recover Official PDF to retry.'
                    );
                  } else if (res.refetched) {
                    if (res.refetched.officialPdfBase64) {
                      setResolvedOriginalBase64(res.refetched.officialPdfBase64);
                    }
                    onRecordUpdated?.({
                      id: effectiveSlip.id,
                      reference: effectiveSlip.reference,
                      downloadURL: res.refetched.downloadURL,
                      pdfUrl: res.refetched.pdfUrl,
                      officialPdfBase64: res.refetched.officialPdfBase64,
                      photoDownloadURL: res.refetched.photoDownloadURL,
                      biodata: res.refetched.biodata,
                    });
                  }
                }}
                className="glow-btn py-3 px-4 rounded-xl text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {pdfActionBusy === 'download' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>Download PDF Slip</span>
              </button>
              <button
                type="button"
                disabled={pdfActionBusy !== null}
                onClick={async () => {
                  setPdfActionBusy('open');
                  setPdfActionError(null);
                  const res = await recoverExactOfficialSlipPdfAction(
                    effectiveSlip,
                    'open',
                    authSessionToken
                  );
                  setPdfActionBusy(null);
                  if (!res.ok) {
                    setPdfActionError(
                      res.error || 'Unable to open the original PDF in a new tab. Tap Download PDF Slip instead.'
                    );
                  } else if (res.refetched) {
                    if (res.refetched.officialPdfBase64) {
                      setResolvedOriginalBase64(res.refetched.officialPdfBase64);
                    }
                    onRecordUpdated?.({
                      id: effectiveSlip.id,
                      reference: effectiveSlip.reference,
                      downloadURL: res.refetched.downloadURL,
                      pdfUrl: res.refetched.pdfUrl,
                      officialPdfBase64: res.refetched.officialPdfBase64,
                      photoDownloadURL: res.refetched.photoDownloadURL,
                      biodata: res.refetched.biodata,
                    });
                  }
                }}
                className="py-3 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-60"
              >
                {pdfActionBusy === 'open' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ExternalLink className="w-4 h-4" />
                )}
                <span>Open PDF (New Tab)</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDirectPrint('a4')}
                className="py-3 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Printer className="w-4 h-4" />
                <span>{hasOfficialPdf ? 'Print Official PDF' : 'Print A4 Slip'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  triggerDirectPrint(thermalWidth === 58 ? 'thermal-58' : 'thermal-80')
                }
                className="glow-btn py-3 px-4 rounded-xl text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer sm:col-span-2"
              >
                <Printer className="w-4 h-4" />
                <span>Direct Thermal Print ({thermalWidth}mm)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadThermalReceiptPdf(effectiveSlip, thermalWidth, accountUsername)
                }
                className="py-3 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Download className="w-4 h-4" />
                <span>Download {thermalWidth}mm PDF</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleCopyRef}
            className="py-3 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-cyan-300 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
          >
            {copiedRef ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span>Ref Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy Reference</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

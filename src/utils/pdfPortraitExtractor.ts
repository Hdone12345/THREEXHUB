import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { apiFetch } from '../services/apiClient';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface ExtractedPdfPortraitResult {
  photoDataUrl: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  fullName: string | null;
  nin: string | null;
}

// In-memory deduplication cache so each PDF URL/reference is scanned at most once per session
const extractionCache = new Map<string, Promise<ExtractedPdfPortraitResult>>();

/**
 * Normalizes a stored photo string (Firebase Storage URL, data URL, or raw base64)
 * into a safe `src` attribute usable by `<img>`.
 */
export function normalizeVerifiedPhotoSrc(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(trimmed)) return trimmed;
  if (/^data:/i.test(trimmed)) return null;
  const compact = trimmed.replace(/\s+/g, '');
  if (compact.length < 64) return null;
  if (compact.startsWith('/9j/')) return `data:image/jpeg;base64,${compact}`;
  if (compact.startsWith('iVBOR')) return `data:image/png;base64,${compact}`;
  if (compact.startsWith('UklGR')) return `data:image/webp;base64,${compact}`;
  if (compact.startsWith('R0lGOD')) return `data:image/gif;base64,${compact}`;
  if (/^[A-Za-z0-9+/=_-]+$/.test(compact)) {
    return `data:image/jpeg;base64,${compact}`;
  }
  return null;
}

/**
 * Checks all possible saved photo fields on a verification record (top-level, biodata,
 * user_data, data) and returns a normalized image src usable directly in `<img>`.
 */
export function extractVerifiedRecordPhotoSrc(record: unknown): string | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as Record<string, unknown>;
  const biodata = r.biodata && typeof r.biodata === 'object' ? (r.biodata as Record<string, unknown>) : null;
  const userData =
    r.user_data && typeof r.user_data === 'object' ? (r.user_data as Record<string, unknown>) : null;
  const nestedData = r.data && typeof r.data === 'object' ? (r.data as Record<string, unknown>) : null;

  const candidates: unknown[] = [
    r.photoUrl,
    r.photoDownloadURL,
    r.photo,
    r.image,
    r.base64Image,
    r.passport,
    biodata?.photoUrl,
    biodata?.photoDownloadURL,
    biodata?.photo,
    biodata?.image,
    biodata?.base64Image,
    biodata?.passport,
    userData?.photoUrl,
    userData?.photo,
    userData?.image,
    userData?.passport,
    userData?.base64Image,
    nestedData?.photoUrl,
    nestedData?.photo,
    nestedData?.image,
    nestedData?.passport,
    nestedData?.base64Image,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      const normalized = normalizeVerifiedPhotoSrc(candidate);
      if (normalized) return normalized;
    }
  }
  return null;
}

function decodeBase64ToBytes(rawBase64: string): Uint8Array | null {
  try {
    let cleaned = String(rawBase64 || '')
      .trim()
      .replace(/^data:application\/pdf;base64,/i, '')
      .replace(/\s+/g, '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    if (cleaned.length < 100) return null;
    const mod = cleaned.length % 4;
    if (mod === 2) cleaned += '==';
    else if (mod === 3) cleaned += '=';
    const binary = window.atob(cleaned);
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
 * Analyzes pixels in a cropped region to distinguish human passport portraits
 * from QR codes (strictly black & white), solid color blocks, and vector logos.
 */
function analyzePortraitCandidate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): { isLikelyPortrait: boolean; scoreBonus: number } {
  try {
    const sx = Math.max(0, Math.floor(x));
    const sy = Math.max(0, Math.floor(y));
    const sw = Math.max(1, Math.min(ctx.canvas.width - sx, Math.floor(w)));
    const sh = Math.max(1, Math.min(ctx.canvas.height - sy, Math.floor(h)));
    if (sw < 24 || sh < 28) return { isLikelyPortrait: false, scoreBonus: -100 };

    const imgData = ctx.getImageData(sx, sy, sw, sh).data;
    const totalPixels = sw * sh;
    const step = Math.max(1, Math.floor(totalPixels / 2500));

    let sampled = 0;
    let midtoneCount = 0;
    let colorCount = 0;
    let extremeBwCount = 0;
    let darkCount = 0;
    let brightCount = 0;
    let lumaSum = 0;
    let lumaSqSum = 0;

    for (let p = 0; p < totalPixels; p += step) {
      const idx = p * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      sampled += 1;
      lumaSum += luma;
      lumaSqSum += luma * luma;

      if (luma >= 38 && luma <= 218) midtoneCount += 1;
      if (chroma >= 18) colorCount += 1;
      if (chroma < 14 && (luma < 32 || luma > 224)) extremeBwCount += 1;
      if (luma < 90) darkCount += 1;
      if (luma > 180) brightCount += 1;
    }

    if (sampled < 20) return { isLikelyPortrait: false, scoreBonus: -100 };

    const midtoneRatio = midtoneCount / sampled;
    const colorRatio = colorCount / sampled;
    const extremeBwRatio = extremeBwCount / sampled;
    const meanLuma = lumaSum / sampled;
    const variance = Math.max(0, lumaSqSum / sampled - meanLuma * meanLuma);
    const stdDev = Math.sqrt(variance);

    // Reject nearly blank/solid boxes
    if (stdDev < 14) {
      return { isLikelyPortrait: false, scoreBonus: -100 };
    }

    // Reject pure high-contrast black-and-white QR codes / barcodes
    if (extremeBwRatio > 0.78 && colorRatio < 0.03 && midtoneRatio < 0.16) {
      return { isLikelyPortrait: false, scoreBonus: -120 };
    }

    // Reject mostly-white empty text/logo boxes
    if (brightCount / sampled > 0.92 && darkCount / sampled < 0.03) {
      return { isLikelyPortrait: false, scoreBonus: -80 };
    }

    // Human portraits (color OR grayscale/B&W NIMC photos) have rich midtones & natural contrast
    let bonus = 0;
    if (midtoneRatio >= 0.28) bonus += 40;
    else if (midtoneRatio >= 0.18) bonus += 20;

    if (colorRatio >= 0.12) bonus += 30;
    else if (colorRatio >= 0.04) bonus += 15;

    if (extremeBwRatio < 0.45) bonus += 20;
    if (stdDev >= 28 && stdDev <= 95) bonus += 15;

    return { isLikelyPortrait: true, scoreBonus: bonus };
  } catch {
    return { isLikelyPortrait: true, scoreBonus: 0 };
  }
}

function extractBiodataFromPdfTokens(tokens: string[]): Omit<ExtractedPdfPortraitResult, 'photoDataUrl'> {
  const result: Omit<ExtractedPdfPortraitResult, 'photoDataUrl'> = {
    dateOfBirth: null,
    gender: null,
    phoneNumber: null,
    fullName: null,
    nin: null,
  };
  if (!tokens.length) return result;

  const joined = tokens.join(' ');

  // 11-digit NIN (including spaced digits like "9 0 2 1 2 9 5 2 8 2 7")
  const spacedNinMatch = joined.match(/\b(?:\d\s*){11}\b/);
  if (spacedNinMatch) {
    const digits = spacedNinMatch[0].replace(/\D/g, '');
    if (digits.length === 11 && !digits.startsWith('0')) {
      result.nin = digits;
    }
  }

  // Nigerian phone number
  const phoneMatch = joined.match(/(?:\+?234|0)[789][01]\d{8}\b/);
  if (phoneMatch) {
    result.phoneNumber = phoneMatch[0];
  }

  // Date of Birth (prefer earliest year over issue date)
  const dateMatches = joined.match(
    /\b(?:\d{1,2}\s+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+\d{4}|\d{1,2}[/-](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[/-]\d{4}|\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})\b/gi
  );
  if (dateMatches && dateMatches.length > 0) {
    const validDobCandidates = dateMatches.filter((d) => {
      const y = Number((d.match(/\d{4}/) || ['9999'])[0]);
      return y >= 1920 && y <= new Date().getFullYear() - 1;
    });
    const pool = validDobCandidates.length > 0 ? validDobCandidates : dateMatches;
    const sorted = [...pool].sort((a, b) => {
      const ya = Number((a.match(/\d{4}/) || ['9999'])[0]);
      const yb = Number((b.match(/\d{4}/) || ['9999'])[0]);
      return ya - yb;
    });
    result.dateOfBirth = sorted[0].toUpperCase();
  }

  // Gender
  const genderTok = tokens.find((t) => /^(?:M|F|MALE|FEMALE)$/i.test(t));
  if (genderTok) {
    result.gender = genderTok.toUpperCase();
  }

  return result;
}

/**
 * Extracts the exact verified person's passport/portrait photo and key biodata
 * directly from an official NIN/BVN verification PDF in the browser using `pdfjs-dist`.
 * Handles JPEG, PNG, FlateDecode, Form XObjects, and inline images cleanly.
 */
export async function extractPortraitAndBiodataFromPdfBytes(
  bytes: Uint8Array
): Promise<ExtractedPdfPortraitResult> {
  const empty: ExtractedPdfPortraitResult = {
    photoDataUrl: null,
    dateOfBirth: null,
    gender: null,
    phoneNumber: null,
    fullName: null,
    nin: null,
  };

  if (typeof window === 'undefined' || !bytes || bytes.byteLength < 100) {
    return empty;
  }

  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: bytes.slice(0),
      verbosity: 0,
    });
    pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(1);

    // 1. Extract text tokens for missing DOB / gender / phone
    const tokens: string[] = [];
    try {
      const textContent = await page.getTextContent();
      for (const item of textContent.items) {
        if ('str' in item && typeof item.str === 'string') {
          const t = item.str.trim();
          if (t) tokens.push(t);
        }
      }
    } catch {
      // Non-fatal
    }
    const textBiodata = extractBiodataFromPdfTokens(tokens);

    // 2. Render page 1 onto an offscreen canvas at crisp scale
    const renderScale = 2.0;
    const viewport = page.getViewport({ scale: renderScale });
    const pageW = Math.max(1, Math.round(viewport.width));
    const pageH = Math.max(1, Math.round(viewport.height));

    const canvas = document.createElement('canvas');
    canvas.width = pageW;
    canvas.height = pageH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { ...empty, ...textBiodata };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, pageW, pageH);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    // 3. Locate all image draws using exact PDF operator transforms
    const opList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const rawBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];

    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        const popped = stack.pop();
        if (popped) ctm = popped;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = pdfjsLib.Util.transform(ctm, args as number[]);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([...ctm]);
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
          ctm = pdfjsLib.Util.transform(ctm, args[0] as number[]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        const popped = stack.pop();
        if (popped) ctm = popped;
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const full = pdfjsLib.Util.transform(viewport.transform, ctm);
        const pts = [
          [full[4], full[5]],
          [full[0] + full[4], full[1] + full[5]],
          [full[2] + full[4], full[3] + full[5]],
          [full[0] + full[2] + full[4], full[1] + full[3] + full[5]],
        ];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const minX = Math.max(0, Math.min(...xs));
        const minY = Math.max(0, Math.min(...ys));
        const maxX = Math.min(pageW, Math.max(...xs));
        const maxY = Math.min(pageH, Math.max(...ys));
        const width = maxX - minX;
        const height = maxY - minY;

        // Filter out tiny icons/badges and full-card/full-page templates
        if (width < 48 || height < 56) continue;
        const ratio = width / height;
        if (ratio < 0.45 || ratio > 1.25) continue;
        if (width > pageW * 0.55 || height > pageH * 0.55) continue;

        rawBoxes.push({ x: minX, y: minY, width, height });
      }
    }

    // 4. Score candidates by portrait proportions + pixel analysis (rejecting QR codes)
    let bestBox: { x: number; y: number; width: number; height: number; score: number } | null = null;
    for (const box of rawBoxes) {
      const ratio = box.width / box.height;
      let score = 0;

      // Vertical passport portrait aspect ratio (typically 0.65 - 0.92)
      if (ratio >= 0.58 && ratio <= 0.94) {
        score += 55;
      } else if (ratio > 0.94 && ratio <= 1.08) {
        score += 18; // Could be square passport crop or QR code -> pixel check resolves
      } else {
        score += 5;
      }

      // Reasonable area relative to page (typically 1% - 14% of page area)
      const areaFrac = (box.width * box.height) / (pageW * pageH);
      if (areaFrac >= 0.008 && areaFrac <= 0.16) {
        score += 20;
      }

      const pixelCheck = analyzePortraitCandidate(ctx, box.x, box.y, box.width, box.height);
      if (!pixelCheck.isLikelyPortrait) continue;
      score += pixelCheck.scoreBonus;

      if (!bestBox || score > bestBox.score) {
        bestBox = { ...box, score };
      }
    }

    let photoDataUrl: string | null = null;
    if (bestBox) {
      const outW = Math.min(360, Math.max(120, Math.round(bestBox.width)));
      const outH = Math.min(480, Math.max(140, Math.round((bestBox.height / bestBox.width) * outW)));
      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = outW;
      cropCanvas.height = outH;
      const cropCtx = cropCanvas.getContext('2d');
      if (cropCtx) {
        cropCtx.fillStyle = '#FFFFFF';
        cropCtx.fillRect(0, 0, outW, outH);
        // Trim 1px outer border to avoid card stroke artifacts
        const inset = Math.min(2, Math.floor(Math.min(bestBox.width, bestBox.height) * 0.015));
        cropCtx.drawImage(
          canvas,
          bestBox.x + inset,
          bestBox.y + inset,
          Math.max(1, bestBox.width - inset * 2),
          Math.max(1, bestBox.height - inset * 2),
          0,
          0,
          outW,
          outH
        );
        photoDataUrl = cropCanvas.toDataURL('image/jpeg', 0.88);
      }
      cropCanvas.width = 0;
      cropCanvas.height = 0;
    }

    canvas.width = 0;
    canvas.height = 0;

    return {
      photoDataUrl,
      ...textBiodata,
    };
  } catch {
    return empty;
  } finally {
    if (pdfDoc) {
      try {
        await (pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy?.();
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function extractPortraitFromPdfBase64(
  pdfBase64: string
): Promise<ExtractedPdfPortraitResult> {
  const bytes = decodeBase64ToBytes(pdfBase64);
  if (!bytes) {
    return {
      photoDataUrl: null,
      dateOfBirth: null,
      gender: null,
      phoneNumber: null,
      fullName: null,
      nin: null,
    };
  }
  return extractPortraitAndBiodataFromPdfBytes(bytes);
}

async function fetchPdfBytesWithFallback(
  downloadURL: string,
  authSessionToken?: string | null
): Promise<Uint8Array | null> {
  // 0. Same-origin authenticated backend PDF endpoint (e.g. /api/identity/records/:id/pdf)
  if (downloadURL.startsWith('/api/')) {
    try {
      const apiRes = await apiFetch(downloadURL, {
        method: 'GET',
        tokenOverride: authSessionToken ?? undefined,
      });
      if (apiRes.ok) {
        const contentType = (apiRes.headers.get('content-type') || '').toLowerCase();
        if (!contentType || contentType.includes('pdf')) {
          const buf = await apiRes.arrayBuffer();
          if (buf.byteLength >= 100 && buf.byteLength <= 25 * 1024 * 1024) {
            return new Uint8Array(buf);
          }
        }
      }
    } catch {
      // Non-fatal
    }
    return null;
  }

  // 1. Try direct fetch first (works immediately when bucket CORS is open)
  try {
    const res = await fetch(downloadURL, { mode: 'cors', credentials: 'omit' });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength >= 100 && buf.byteLength <= 25 * 1024 * 1024) {
        return new Uint8Array(buf);
      }
    }
  } catch {
    // Fall through to same-origin authenticated backend proxy
  }

  // 2. Fallback: Same-origin server proxy strictly allowlisted to Firebase Storage URLs (zero CORS issues)
  try {
    const proxyRes = await apiFetch(
      `/api/identity/records/pdf-proxy?url=${encodeURIComponent(downloadURL)}`,
      {
        method: 'GET',
        tokenOverride: authSessionToken ?? undefined,
      }
    );
    if (proxyRes.ok) {
      const buf = await proxyRes.arrayBuffer();
      if (buf.byteLength >= 100 && buf.byteLength <= 25 * 1024 * 1024) {
        return new Uint8Array(buf);
      }
    }
  } catch {
    // Non-fatal
  }

  return null;
}

export function extractPortraitFromPdfUrl(
  downloadURL: string,
  authSessionToken?: string | null
): Promise<ExtractedPdfPortraitResult> {
  const key = String(downloadURL || '').trim();
  if (!key) {
    return Promise.resolve({
      photoDataUrl: null,
      dateOfBirth: null,
      gender: null,
      phoneNumber: null,
      fullName: null,
      nin: null,
    });
  }
  const cached = extractionCache.get(key);
  if (cached) return cached;

  const task = (async (): Promise<ExtractedPdfPortraitResult> => {
    const bytes = await fetchPdfBytesWithFallback(key, authSessionToken);
    if (!bytes) {
      return {
        photoDataUrl: null,
        dateOfBirth: null,
        gender: null,
        phoneNumber: null,
        fullName: null,
        nin: null,
      };
    }
    return extractPortraitAndBiodataFromPdfBytes(bytes);
  })();

  extractionCache.set(key, task);
  return task;
}

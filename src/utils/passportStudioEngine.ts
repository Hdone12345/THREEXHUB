import { jsPDF } from 'jspdf';

export interface PassportRgbSample {
  r: number;
  g: number;
  b: number;
}

export interface PassportNormalizedBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PassportLightingCorrection {
  brightnessDelta: number;
  contrastDelta: number;
  saturationDelta: number;
  warmthDelta: number;
  shadowLift: number;
  highlightRecovery: number;
  sharpenAmount: number;
  skinSmoothAmount: number;
  whiteBalanceR: number;
  whiteBalanceG: number;
  whiteBalanceB: number;
}

export interface PassportStudioAiAnalysis {
  subjectBox: PassportNormalizedBox;
  faceBox: PassportNormalizedBox;
  backgroundColors: PassportRgbSample[];
  hairTone: PassportRgbSample;
  skinTone: PassportRgbSample;
  backgroundComplexity: 'solid' | 'gradient' | 'complex';
  recommendedTolerance: number;
  edgeSoftness: number;
  lightingCorrection: PassportLightingCorrection;
  passportChecks: {
    eyesClear: boolean;
    centered: boolean;
    evenLighting: boolean;
    recommendation: string;
  };
  qualitySummary: string;
}

export interface PassportBgPreset {
  id: string;
  name: string;
  hex: string;
}

/**
 * Exact 20 Background Color Presets for 3X Hub AI Passport Photo Studio
 */
export const PASSPORT_BG_PRESETS: PassportBgPreset[] = [
  { id: 'pure_white', name: 'Pure White', hex: '#FFFFFF' },
  { id: 'studio_white', name: 'Off-White / Studio White', hex: '#F8F9FA' },
  { id: 'light_gray', name: 'Light Gray', hex: '#E5E7EB' },
  { id: 'medium_gray', name: 'Medium Gray', hex: '#9CA3AF' },
  { id: 'charcoal', name: 'Charcoal / Dark Gray', hex: '#374151' },
  { id: 'pitch_black', name: 'Pitch Black', hex: '#000000' },
  { id: 'passport_red', name: 'Passport Red', hex: '#DC2626' },
  { id: 'crimson_red', name: 'Crimson Red', hex: '#991B1B' },
  { id: 'sky_blue', name: 'Sky Blue', hex: '#38BDF8' },
  { id: 'passport_blue', name: 'Standard Passport Blue', hex: '#2563EB' },
  { id: 'royal_blue', name: 'Royal Blue', hex: '#1D4ED8' },
  { id: 'navy_blue', name: 'Navy Blue', hex: '#1E3A8A' },
  { id: 'cyan_blue', name: 'Cyan / Light Blue', hex: '#06B6D4' },
  { id: 'teal', name: 'Teal', hex: '#0D9488' },
  { id: 'emerald_green', name: 'Emerald Green', hex: '#10B981' },
  { id: 'forest_green', name: 'Forest Green', hex: '#166534' },
  { id: 'cream_beige', name: 'Cream / Beige', hex: '#FEF3C7' },
  { id: 'warm_sand', name: 'Warm Sand', hex: '#E5D3B3' },
  { id: 'soft_pink', name: 'Soft Pink', hex: '#FBCFE8' },
  { id: 'soft_purple', name: 'Soft Purple', hex: '#C4B5FD' },
];

export type PassportAspectPresetId = 'nigeria_intl' | 'us_visa' | 'free';

export interface PassportAspectPreset {
  id: PassportAspectPresetId;
  label: string;
  shortLabel: string;
  dimensionsLabel: string;
  widthMm: number;
  heightMm: number;
  aspectRatio: number | null; // width / height, null for Free Crop
  outputWidthPx: number;
  outputHeightPx: number;
}

export const PASSPORT_ASPECT_PRESETS: PassportAspectPreset[] = [
  {
    id: 'nigeria_intl',
    label: 'Nigeria / International',
    shortLabel: '35×45 mm',
    dimensionsLabel: '35mm × 45mm (ICAO / NIN / Intl)',
    widthMm: 35,
    heightMm: 45,
    aspectRatio: 35 / 45,
    outputWidthPx: 700,
    outputHeightPx: 900,
  },
  {
    id: 'us_visa',
    label: 'US / Visa Standard',
    shortLabel: '2×2 inch',
    dimensionsLabel: '2 × 2 inch (51mm × 51mm)',
    widthMm: 50.8,
    heightMm: 50.8,
    aspectRatio: 1,
    outputWidthPx: 900,
    outputHeightPx: 900,
  },
  {
    id: 'free',
    label: 'Free Crop',
    shortLabel: 'Free',
    dimensionsLabel: 'Custom Ratio & Size',
    widthMm: 35,
    heightMm: 45,
    aspectRatio: null,
    outputWidthPx: 760,
    outputHeightPx: 960,
  },
];

export type PassportPrintSheetLayoutId = 'single_row' | '4x6_4' | '4x6_8' | 'a4_8' | 'a4_12';

export type PassportPaperSizeId = 'a4_landscape' | 'a4_portrait' | '4x6';

export interface PassportSingleRowOptions {
  photosInRow: number; // 1 to 7 photos in Row 1
  paperSize: PassportPaperSizeId;
  rows?: number; // default 1
  slotCanvases?: Array<HTMLCanvasElement | null>;
}

export interface PassportPrintSheetLayout {
  id: PassportPrintSheetLayoutId;
  label: string;
  paperLabel: string;
  copies: number;
  paperWidthMm: number;
  paperHeightMm: number;
  cols: number;
  rows: number;
}

export const PASSPORT_PRINT_SHEET_LAYOUTS: PassportPrintSheetLayout[] = [
  {
    id: '4x6_4',
    label: '4 Copies · 4×6 Photo',
    paperLabel: '4×6 inch (152×102mm)',
    copies: 4,
    paperWidthMm: 152.4,
    paperHeightMm: 101.6,
    cols: 2,
    rows: 2,
  },
  {
    id: '4x6_8',
    label: '8 Copies · 4×6 Photo',
    paperLabel: '4×6 inch (152×102mm)',
    copies: 8,
    paperWidthMm: 152.4,
    paperHeightMm: 101.6,
    cols: 4,
    rows: 2,
  },
  {
    id: 'a4_8',
    label: '8 Copies · A4 Sheet',
    paperLabel: 'A4 (210×297mm)',
    copies: 8,
    paperWidthMm: 210,
    paperHeightMm: 297,
    cols: 4,
    rows: 2,
  },
  {
    id: 'a4_12',
    label: '12 Copies · A4 Sheet',
    paperLabel: 'A4 (210×297mm)',
    copies: 12,
    paperWidthMm: 210,
    paperHeightMm: 297,
    cols: 4,
    rows: 3,
  },
];

export interface PassportCropTransform {
  zoom: number; // 1.0 to 3.5
  offsetX: number; // -1 to 1 (fraction of viewport width)
  offsetY: number; // -1 to 1 (fraction of viewport height)
  rotationDeg: number; // -45 to 45 (or 90-degree increments + fine tilt)
  flipX?: boolean;
  freeAspectRatio?: number; // used only when preset === 'free' (width / height)
}

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

function hexToRgb(hex: string): PassportRgbSample {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 255, g: 255, b: 255 };
}

/**
 * Perceptually weighted color distance (redmean metric, fast and much closer to human vision than Euclidean RGB).
 */
function colorDistance(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr +
      4 * dg * dg +
      (2 + (255 - rMean) / 256) * db * db
  );
}

/**
 * Renders the cropped, zoomed, panned, rotated portrait onto a crisp target canvas.
 */
export function renderCroppedPortraitCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  presetId: PassportAspectPresetId,
  transform: PassportCropTransform
): HTMLCanvasElement {
  const preset =
    PASSPORT_ASPECT_PRESETS.find((p) => p.id === presetId) || PASSPORT_ASPECT_PRESETS[0];

  let outW = preset.outputWidthPx;
  let outH = preset.outputHeightPx;
  if (presetId === 'free' && transform.freeAspectRatio && transform.freeAspectRatio > 0.35) {
    const ratio = Math.max(0.45, Math.min(2.2, transform.freeAspectRatio));
    if (ratio >= 1) {
      outW = 900;
      outH = Math.round(900 / ratio);
    } else {
      outH = 900;
      outW = Math.round(900 * ratio);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  if (!srcW || !srcH) return canvas;

  // Base scale: "cover" the passport frame cleanly
  const coverScale = Math.max(outW / srcW, outH / srcH);
  const drawW = srcW * coverScale * transform.zoom;
  const drawH = srcH * coverScale * transform.zoom;

  ctx.save();
  ctx.translate(outW / 2 + transform.offsetX * outW, outH / 2 + transform.offsetY * outH);
  if (transform.rotationDeg) {
    ctx.rotate((transform.rotationDeg * Math.PI) / 180);
  }
  if (transform.flipX) {
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  return canvas;
}

/**
 * Edge-aware, border-seeded foreground isolation & soft hair/edge matting.
 * Uses Gemini's subjectBox, faceBox, backgroundColors, hairTone, and skinTone when present,
 * plus automatic border sampling so subjects stay intact even when wearing light shirts.
 */
export function removePassportBackground(
  sourceCanvas: HTMLCanvasElement,
  options?: {
    analysis?: PassportStudioAiAnalysis | null;
    tolerance?: number; // 18..75
    feather?: number; // 1..6
  }
): HTMLCanvasElement {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.drawImage(sourceCanvas, 0, 0);

  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const analysis = options?.analysis || null;

  // 1. Build background palette from Gemini samples + top/side perimeter clusters
  const bgSamples: PassportRgbSample[] = [];
  if (analysis?.backgroundColors && analysis.backgroundColors.length > 0) {
    for (const s of analysis.backgroundColors) {
      bgSamples.push({ r: s.r, g: s.g, b: s.b });
    }
  }

  // Sample border strips (top edge + upper 65% of left & right edges, avoiding shoulders at bottom corners)
  const samplePoints: Array<[number, number]> = [];
  const stepX = Math.max(4, Math.floor(width / 24));
  const stepY = Math.max(4, Math.floor(height / 24));
  for (let x = 2; x < width - 2; x += stepX) {
    samplePoints.push([x, 2]);
    samplePoints.push([x, Math.min(height - 1, 8)]);
  }
  const sideMaxY = Math.floor(height * 0.68);
  for (let y = 2; y < sideMaxY; y += stepY) {
    samplePoints.push([2, y]);
    samplePoints.push([Math.min(width - 1, 8), y]);
    samplePoints.push([width - 3, y]);
    samplePoints.push([Math.max(0, width - 9), y]);
  }

  // Cluster sampled border pixels into representative background colors (dedup within distance 28)
  for (const [sx, sy] of samplePoints) {
    const idx = (sy * width + sx) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const isNearExisting = bgSamples.some(
      (c) => colorDistance(r, g, b, c.r, c.g, c.b) < 28
    );
    if (!isNearExisting && bgSamples.length < 18) {
      bgSamples.push({ r, g, b });
    }
  }

  const baseTolerance =
    typeof options?.tolerance === 'number'
      ? options.tolerance
      : analysis?.recommendedTolerance ?? 36;
  const featherStrength =
    typeof options?.feather === 'number'
      ? options.feather
      : analysis?.edgeSoftness ?? 3;

  // Scale tolerance into redmean distance units (~0..765)
  const hardThreshold = baseTolerance * 2.35;
  const softOuterThreshold = hardThreshold + (18 + featherStrength * 14);

  // Foreground protection boxes from Gemini (or centered portrait defaults)
  const face = analysis?.faceBox || { left: 0.28, top: 0.14, width: 0.44, height: 0.42 };
  const subject = analysis?.subjectBox || { left: 0.14, top: 0.08, width: 0.72, height: 0.92 };
  const faceCx = (face.left + face.width * 0.5) * width;
  const faceCy = (face.top + face.height * 0.5) * height;
  const faceRx = Math.max(width * 0.16, face.width * width * 0.54);
  const faceRy = Math.max(height * 0.18, face.height * height * 0.58);

  // Torso/shoulder core protection ellipse in lower half
  const torsoCx = (subject.left + subject.width * 0.5) * width;
  const torsoCy = height * 0.92;
  const torsoRx = Math.max(width * 0.28, subject.width * width * 0.46);
  const torsoRy = height * 0.34;

  const skin = analysis?.skinTone || null;
  const hair = analysis?.hairTone || null;

  const totalPixels = width * height;
  const minBgDist = new Float32Array(totalPixels);
  const protectedMask = new Uint8Array(totalPixels);

  for (let y = 0; y < height; y += 1) {
    const dyFace = (y - faceCy) / faceRy;
    const dyTorso = (y - torsoCy) / torsoRy;
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      let bestD = 9999;
      for (let s = 0; s < bgSamples.length; s += 1) {
        const c = bgSamples[s];
        const d = colorDistance(r, g, b, c.r, c.g, c.b);
        if (d < bestD) bestD = d;
      }
      minBgDist[p] = bestD;

      // Protect face oval interior & center torso core
      const dxFace = (x - faceCx) / faceRx;
      const faceEll = dxFace * dxFace + dyFace * dyFace;
      const dxTorso = (x - torsoCx) / torsoRx;
      const torsoEll = dxTorso * dxTorso + dyTorso * dyTorso;

      if (faceEll < 0.88) {
        protectedMask[p] = 2; // strictly protected face core
      } else if (torsoEll < 0.72 && y > faceCy + faceRy * 0.65) {
        // Protect core chest/collar unless pixel is strongly background-colored on the very outer margin
        const distSkin = skin ? colorDistance(r, g, b, skin.r, skin.g, skin.b) : 999;
        const distHair = hair ? colorDistance(r, g, b, hair.r, hair.g, hair.b) : 999;
        if (bestD > hardThreshold * 0.65 || distSkin < 80 || distHair < 70) {
          protectedMask[p] = 1;
        }
      }
    }
  }

  // 2. Border-seeded flood-fill (BFS) to find outer background connected to image boundaries
  const visited = new Uint8Array(totalPixels);
  const isBgFlood = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let qHead = 0;
  let qTail = 0;

  const trySeed = (x: number, y: number) => {
    const p = y * width + x;
    if (visited[p] || protectedMask[p] === 2) return;
    if (minBgDist[p] <= softOuterThreshold * 1.15) {
      visited[p] = 1;
      isBgFlood[p] = 1;
      queue[qTail++] = p;
    }
  };

  for (let x = 0; x < width; x += 1) {
    trySeed(x, 0);
    trySeed(x, 1);
  }
  for (let y = 0; y < Math.floor(height * 0.85); y += 1) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  const neighborOffsets = [-1, 1, -width, width];
  while (qHead < qTail) {
    const p = queue[qHead++];
    const px = p % width;
    const py = (p - px) / width;
    const idxP = p * 4;
    const pr = data[idxP];
    const pg = data[idxP + 1];
    const pb = data[idxP + 2];

    for (let k = 0; k < 4; k += 1) {
      if (k === 0 && px === 0) continue;
      if (k === 1 && px === width - 1) continue;
      if (k === 2 && py === 0) continue;
      if (k === 3 && py === height - 1) continue;

      const np = p + neighborOffsets[k];
      if (visited[np] || protectedMask[np] >= 1) continue;

      const nIdx = np * 4;
      const stepDist = colorDistance(pr, pg, pb, data[nIdx], data[nIdx + 1], data[nIdx + 2]);
      const bgDist = minBgDist[np];

      // Allow smooth flood across gradients while stopping cleanly at sharp subject/hair edges
      if (bgDist <= softOuterThreshold && stepDist <= hardThreshold * 0.9 + 24) {
        visited[np] = 1;
        isBgFlood[np] = 1;
        queue[qTail++] = np;
      }
    }
  }

  // 3. Compute initial soft alpha matte
  const alphaBuf = new Float32Array(totalPixels);
  for (let p = 0; p < totalPixels; p += 1) {
    if (protectedMask[p] === 2) {
      alphaBuf[p] = 1;
      continue;
    }
    if (isBgFlood[p]) {
      const d = minBgDist[p];
      if (d <= hardThreshold) {
        alphaBuf[p] = 0;
      } else if (d < softOuterThreshold) {
        const t = (d - hardThreshold) / Math.max(1, softOuterThreshold - hardThreshold);
        alphaBuf[p] = t * t * (3 - 2 * t); // smoothstep feathering
      } else {
        alphaBuf[p] = 1;
      }
    } else {
      alphaBuf[p] = 1;
    }
  }

  // 4. Multi-pass edge-only alpha feathering (smooth hair/shoulder edges without blurring solid interior)
  const passes = Math.max(1, Math.min(3, Math.ceil(featherStrength / 2)));
  let currentAlpha = alphaBuf;
  for (let pass = 0; pass < passes; pass += 1) {
    const nextAlpha = new Float32Array(currentAlpha);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const p = y * width + x;
        if (protectedMask[p] === 2) continue;
        const c = currentAlpha[p];
        const l = currentAlpha[p - 1];
        const r = currentAlpha[p + 1];
        const u = currentAlpha[p - width];
        const d = currentAlpha[p + width];
        // Only smooth near alpha boundary
        const minN = Math.min(c, l, r, u, d);
        const maxN = Math.max(c, l, r, u, d);
        if (maxN - minN > 0.02) {
          const ul = currentAlpha[p - width - 1];
          const ur = currentAlpha[p - width + 1];
          const dl = currentAlpha[p + width - 1];
          const dr = currentAlpha[p + width + 1];
          nextAlpha[p] =
            c * 0.36 + (l + r + u + d) * 0.11 + (ul + ur + dl + dr) * 0.05;
        }
      }
    }
    currentAlpha = nextAlpha;
  }

  // 5. Write final RGBA + gentle edge background spill suppression
  const avgBg = bgSamples[0] || { r: 235, g: 235, b: 235 };
  for (let p = 0; p < totalPixels; p += 1) {
    const idx = p * 4;
    const a = currentAlpha[p];
    if (a <= 0.02) {
      data[idx + 3] = 0;
    } else if (a < 0.96) {
      // Decontaminate subtle background halo along semi-transparent hair strands
      const spill = (1 - a) * 0.45;
      data[idx] = clampByte((data[idx] - avgBg.r * spill) / Math.max(0.5, 1 - spill));
      data[idx + 1] = clampByte((data[idx + 1] - avgBg.g * spill) / Math.max(0.5, 1 - spill));
      data[idx + 2] = clampByte((data[idx + 2] - avgBg.b * spill) / Math.max(0.5, 1 - spill));
      data[idx + 3] = clampByte(a * 255);
    } else {
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return out;
}

/**
 * Applies Gemini-guided Studio Clean Up & Enhancement:
 * - White balance & studio daylight neutralization
 * - Shadow lifting (removes harsh side/under-eye shadows)
 * - Highlight recovery & studio contrast S-curve
 * - Selective edge-preserving skin blemish smoothing inside faceBox
 * - Unsharp Mask facial detail sharpening
 */
export function applyStudioEnhance(
  sourceCanvas: HTMLCanvasElement,
  analysis?: PassportStudioAiAnalysis | null
): HTMLCanvasElement {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.drawImage(sourceCanvas, 0, 0);

  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const lc: PassportLightingCorrection = analysis?.lightingCorrection || {
    brightnessDelta: 0.06,
    contrastDelta: 0.1,
    saturationDelta: 0.04,
    warmthDelta: 0.01,
    shadowLift: 0.18,
    highlightRecovery: 0.1,
    sharpenAmount: 0.42,
    skinSmoothAmount: 0.22,
    whiteBalanceR: 1.0,
    whiteBalanceG: 1.0,
    whiteBalanceB: 1.0,
  };

  // Pass 1: White balance, shadow lift, highlight recovery, brightness, contrast, warmth & saturation
  const contrastFactor = 1 + lc.contrastDelta;
  const brightnessOffset = lc.brightnessDelta * 255;
  const satFactor = 1 + lc.saturationDelta;
  const warmR = 1 + lc.warmthDelta * 0.45;
  const warmB = 1 - lc.warmthDelta * 0.45;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    let r = data[i] * lc.whiteBalanceR * warmR;
    let g = data[i + 1] * lc.whiteBalanceG;
    let b = data[i + 2] * lc.whiteBalanceB * warmB;

    // Luminance in 0..1
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    // Smooth shadow lift (strongest in dark-mid shadows, zero on bright whites)
    if (lc.shadowLift > 0 && lum < 0.65) {
      const shadowWeight = Math.pow(1 - lum / 0.65, 1.8);
      const lift = 1 + lc.shadowLift * shadowWeight * 0.85;
      r *= lift;
      g *= lift;
      b *= lift;
    }

    // Highlight recovery (gently pull back clipped forehead/cheek glare)
    if (lc.highlightRecovery > 0 && lum > 0.72) {
      const hiWeight = (lum - 0.72) / 0.28;
      const pull = 1 - lc.highlightRecovery * hiWeight * 0.22;
      r *= pull;
      g *= pull;
      b *= pull;
    }

    // Brightness + studio contrast
    r = (r + brightnessOffset - 128) * contrastFactor + 128;
    g = (g + brightnessOffset - 128) * contrastFactor + 128;
    b = (b + brightnessOffset - 128) * contrastFactor + 128;

    // Subtle saturation balance
    const nextLum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = nextLum + (r - nextLum) * satFactor;
    g = nextLum + (g - nextLum) * satFactor;
    b = nextLum + (b - nextLum) * satFactor;

    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
  }

  // Pass 2: Selective edge-preserving skin smoothing inside faceBox (softens minor blemishes while keeping eyes/brows crisp)
  if (lc.skinSmoothAmount > 0.05) {
    const face = analysis?.faceBox || { left: 0.26, top: 0.14, width: 0.48, height: 0.46 };
    const skinRef = analysis?.skinTone || null;
    const x0 = Math.max(2, Math.floor(face.left * width));
    const y0 = Math.max(2, Math.floor(face.top * height));
    const x1 = Math.min(width - 3, Math.ceil((face.left + face.width) * width));
    const y1 = Math.min(height - 3, Math.ceil((face.top + face.height) * height));
    const snap = new Uint8ClampedArray(data);
    const blend = Math.min(0.45, lc.skinSmoothAmount);

    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const idx = (y * width + x) * 4;
        if (snap[idx + 3] < 220) continue;
        const cr = snap[idx];
        const cg = snap[idx + 1];
        const cb = snap[idx + 2];

        // Only smooth skin-like pixels (skips eyes, eyelashes, eyebrows, glasses, teeth)
        if (skinRef && colorDistance(cr, cg, cb, skinRef.r, skinRef.g, skinRef.b) > 135) {
          continue;
        }

        let sumR = cr;
        let sumG = cg;
        let sumB = cb;
        let wSum = 1;

        for (let dy = -2; dy <= 2; dy += 2) {
          for (let dx = -2; dx <= 2; dx += 2) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = ((y + dy) * width + (x + dx)) * 4;
            const nr = snap[nIdx];
            const ng = snap[nIdx + 1];
            const nb = snap[nIdx + 2];
            const diff = Math.abs(cr - nr) + Math.abs(cg - ng) + Math.abs(cb - nb);
            if (diff < 42) {
              const w = 1 - diff / 46;
              sumR += nr * w;
              sumG += ng * w;
              sumB += nb * w;
              wSum += w;
            }
          }
        }

        if (wSum > 1.2) {
          data[idx] = clampByte(cr * (1 - blend) + (sumR / wSum) * blend);
          data[idx + 1] = clampByte(cg * (1 - blend) + (sumG / wSum) * blend);
          data[idx + 2] = clampByte(cb * (1 - blend) + (sumB / wSum) * blend);
        }
      }
    }
  }

  // Pass 3: Unsharp Mask (USM) crisp facial detail sharpening
  if (lc.sharpenAmount > 0.05) {
    const snap = new Uint8ClampedArray(data);
    const amount = Math.min(0.85, lc.sharpenAmount);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const idx = (y * width + x) * 4;
        if (snap[idx + 3] < 200) continue;
        const up = idx - width * 4;
        const dn = idx + width * 4;
        const lf = idx - 4;
        const rt = idx + 4;
        for (let c = 0; c < 3; c += 1) {
          const center = snap[idx + c];
          const blur = (snap[up + c] + snap[dn + c] + snap[lf + c] + snap[rt + c]) * 0.25;
          const detail = center - blur;
          // Threshold small grain to avoid amplifying sensor noise
          if (Math.abs(detail) > 2.5) {
            data[idx + c] = clampByte(center + detail * amount);
          }
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return out;
}

/**
 * Composites a foreground portrait canvas (with optional transparent alpha cutout)
 * onto any solid background color with optional subtle studio soft-box lighting gradient.
 */
export function compositePassportWithBackground(
  foregroundCanvas: HTMLCanvasElement,
  bgHex: string,
  options?: { subtleStudioVignette?: boolean }
): HTMLCanvasElement {
  const width = foregroundCanvas.width;
  const height = foregroundCanvas.height;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  const rgb = hexToRgb(bgHex);
  ctx.fillStyle = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
  ctx.fillRect(0, 0, width, height);

  if (options?.subtleStudioVignette) {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.42,
      width * 0.1,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(255,255,255,0.06)');
    grad.addColorStop(1, 'rgba(0,0,0,0.08)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.drawImage(foregroundCanvas, 0, 0);
  return out;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg',
  quality = 0.96
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode passport image.'));
      },
      mimeType,
      quality
    );
  });
}

export async function downloadSinglePassport(
  passportCanvas: HTMLCanvasElement,
  format: 'png' | 'jpeg',
  labelPrefix = 'PASSPORT'
): Promise<void> {
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const blob = await canvasToBlob(passportCanvas, mime, 0.97);
  const url = URL.createObjectURL(blob);
  const cleanPrefix = labelPrefix.replace(/[^a-zA-Z0-9_-]+/g, '_').toUpperCase();
  const link = document.createElement('a');
  link.href = url;
  link.download = `3XHUB_${cleanPrefix}_${Date.now()}.${format === 'png' ? 'png' : 'jpg'}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generates a high-resolution 300-DPI printable multi-copy passport sheet canvas (4x6 or A4)
 * with clean white cut margins and subtle dashed cutting guides.
 * Supports both preset multi-row layouts AND single-row custom count (1, 2, 3, 4, 5, 6, or 7 photos in Row 1).
 */
export function buildPrintablePassportSheetCanvas(
  passportCanvas: HTMLCanvasElement,
  layoutId: PassportPrintSheetLayoutId,
  aspectPresetId: PassportAspectPresetId,
  singleRowOptions?: PassportSingleRowOptions
): { canvas: HTMLCanvasElement; layout: PassportPrintSheetLayout } {
  const preset =
    PASSPORT_ASPECT_PRESETS.find((p) => p.id === aspectPresetId) ||
    PASSPORT_ASPECT_PRESETS[0];

  let layout: PassportPrintSheetLayout;
  const isSingleRow = layoutId === 'single_row';

  if (isSingleRow) {
    const count = Math.max(1, Math.min(7, Math.round(singleRowOptions?.photosInRow ?? 4)));
    const rows = Math.max(1, Math.min(4, Math.round(singleRowOptions?.rows ?? 1)));
    const paperSize: PassportPaperSizeId = singleRowOptions?.paperSize ?? 'a4_landscape';
    const paperDims =
      paperSize === 'a4_portrait'
        ? { w: 210, h: 297, label: 'A4 Portrait (210×297mm)' }
        : paperSize === '4x6'
          ? { w: 152.4, h: 101.6, label: '4×6 Photo (152×102mm)' }
          : { w: 297, h: 210, label: 'A4 Landscape (297×210mm)' };

    layout = {
      id: 'single_row',
      label: `${count} in Row 1`,
      paperLabel: paperDims.label,
      copies: count * rows,
      paperWidthMm: paperDims.w,
      paperHeightMm: paperDims.h,
      cols: count,
      rows,
    };
  } else {
    layout =
      PASSPORT_PRINT_SHEET_LAYOUTS.find((l) => l.id === layoutId) ||
      PASSPORT_PRINT_SHEET_LAYOUTS[0];
  }

  const pxPerMm = 300 / 25.4; // 300 DPI print quality
  const sheetW = Math.round(layout.paperWidthMm * pxPerMm);
  const sheetH = Math.round(layout.paperHeightMm * pxPerMm);

  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas, layout };

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Target physical passport size in mm (clamp nicely so all copies fit cleanly on paper)
  const photoRatio = passportCanvas.width / Math.max(1, passportCanvas.height);
  let targetWmm = preset.widthMm;
  let targetHmm = preset.heightMm;
  if (aspectPresetId === 'free') {
    targetHmm = 45;
    targetWmm = Math.max(25, Math.min(55, targetHmm * photoRatio));
  }

  const marginMm = isSingleRow ? 6 : 4.5;
  const gapMm = isSingleRow ? 3.5 : 3.2;
  const maxCellWmm =
    (layout.paperWidthMm - marginMm * 2 - gapMm * Math.max(0, layout.cols - 1)) / layout.cols;
  const maxCellHmm =
    (layout.paperHeightMm - marginMm * 2 - gapMm * Math.max(0, layout.rows - 1)) / layout.rows;

  const fitScale = Math.min(1, maxCellWmm / targetWmm, maxCellHmm / targetHmm);
  const cellW = Math.round(targetWmm * fitScale * pxPerMm);
  const cellH = Math.round(targetHmm * fitScale * pxPerMm);
  const gapPx = Math.round(gapMm * pxPerMm);

  const totalGridW = layout.cols * cellW + Math.max(0, layout.cols - 1) * gapPx;
  const totalGridH = layout.rows * cellH + Math.max(0, layout.rows - 1) * gapPx;

  // For Single Row on A4, anchor neatly at the top-left margin so the user can slice off Row 1 cleanly without wasting the rest of the paper
  const isTopStrip = isSingleRow && layout.rows === 1 && singleRowOptions?.paperSize !== '4x6';
  const startX = isTopStrip
    ? Math.round(marginMm * pxPerMm)
    : Math.round((sheetW - totalGridW) / 2);
  const startY = isTopStrip
    ? Math.round(8 * pxPerMm)
    : Math.round((sheetH - totalGridH) / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const slotCanvases = singleRowOptions?.slotCanvases || [];
  let placed = 0;
  for (let row = 0; row < layout.rows; row += 1) {
    for (let col = 0; col < layout.cols; col += 1) {
      if (placed >= layout.copies) break;
      const x = startX + col * (cellW + gapPx);
      const y = startY + row * (cellH + gapPx);
      const slotPhoto = isSingleRow && slotCanvases[col] ? slotCanvases[col]! : passportCanvas;
      ctx.drawImage(slotPhoto, x, y, cellW, cellH);

      // Subtle light-gray dashed cutting border
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(x, y, cellW, cellH);
      ctx.restore();
      placed += 1;
    }
  }

  // Subtle horizontal cut guide below Row 1 strip on A4 so user can neatly trim just the top strip
  if (isTopStrip) {
    const cutLineY = startY + cellH + Math.round(4 * pxPerMm);
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(Math.round(4 * pxPerMm), cutLineY);
    ctx.lineTo(sheetW - Math.round(4 * pxPerMm), cutLineY);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle footer watermark on print margin
  ctx.fillStyle = '#94A3B8';
  ctx.font = 'bold 20px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    isSingleRow
      ? `3X HUB AI PASSPORT STUDIO · ROW 1 (${layout.cols} PHOTO${layout.cols > 1 ? 'S' : ''}) · ${preset.shortLabel} (${layout.paperLabel})`
      : `3X HUB AI PASSPORT STUDIO · ${layout.copies} COPIES · ${preset.shortLabel} (${layout.paperLabel})`,
    sheetW / 2,
    isTopStrip ? startY + cellH + Math.round(10 * pxPerMm) : sheetH - 18
  );

  return { canvas, layout };
}

export async function downloadPrintablePassportSheet(
  passportCanvas: HTMLCanvasElement,
  layoutId: PassportPrintSheetLayoutId,
  aspectPresetId: PassportAspectPresetId,
  format: 'pdf' | 'jpeg',
  singleRowOptions?: PassportSingleRowOptions
): Promise<void> {
  const { canvas, layout } = buildPrintablePassportSheetCanvas(
    passportCanvas,
    layoutId,
    aspectPresetId,
    singleRowOptions
  );

  const fileTag =
    layoutId === 'single_row'
      ? `ROW1_${layout.cols}PHOTOS`
      : layout.id.toUpperCase();

  if (format === 'jpeg') {
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.96);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `3XHUB_PASSPORT_SHEET_${fileTag}_${Date.now()}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return;
  }

  const orientation = layout.paperWidthMm > layout.paperHeightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [layout.paperWidthMm, layout.paperHeightMm],
  });
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
  doc.addImage(jpegDataUrl, 'JPEG', 0, 0, layout.paperWidthMm, layout.paperHeightMm);
  doc.save(`3XHUB_PASSPORT_SHEET_${fileTag}_${Date.now()}.pdf`);
}

import { GoogleGenAI } from '@google/genai';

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

export interface PassportEnhanceRequest {
  imageBase64: string;
  mimeType: string;
  mode: 'remove_bg' | 'enhance' | 'both';
  aspectPreset?: string;
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = 8 * 1024 * 1024; // ~6MB binary max

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedGeminiKey = apiKey;
  }
  return cachedGeminiClient;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampRgb(raw: unknown, fallback: PassportRgbSample): PassportRgbSample {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  return {
    r: Math.round(clamp(obj.r, 0, 255, fallback.r)),
    g: Math.round(clamp(obj.g, 0, 255, fallback.g)),
    b: Math.round(clamp(obj.b, 0, 255, fallback.b)),
  };
}

function clampBox(raw: unknown, fallback: PassportNormalizedBox): PassportNormalizedBox {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const left = clamp(obj.left, 0, 0.9, fallback.left);
  const top = clamp(obj.top, 0, 0.9, fallback.top);
  const width = clamp(obj.width, 0.1, 1 - left, fallback.width);
  const height = clamp(obj.height, 0.1, 1 - top, fallback.height);
  return { left, top, width, height };
}

function normalizeAnalysis(raw: unknown): PassportStudioAiAnalysis {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const bgRaw = Array.isArray(obj.backgroundColors) ? obj.backgroundColors : [];
  const bgColors = bgRaw
    .slice(0, 6)
    .map((sample) => clampRgb(sample, { r: 235, g: 238, b: 242 }));

  const lightingObj =
    obj.lightingCorrection && typeof obj.lightingCorrection === 'object'
      ? (obj.lightingCorrection as Record<string, unknown>)
      : {};
  const checksObj =
    obj.passportChecks && typeof obj.passportChecks === 'object'
      ? (obj.passportChecks as Record<string, unknown>)
      : {};

  const complexityRaw = String(obj.backgroundComplexity || '').toLowerCase();
  const backgroundComplexity: 'solid' | 'gradient' | 'complex' =
    complexityRaw === 'solid' || complexityRaw === 'gradient' || complexityRaw === 'complex'
      ? complexityRaw
      : 'gradient';

  return {
    subjectBox: clampBox(obj.subjectBox, { left: 0.14, top: 0.08, width: 0.72, height: 0.92 }),
    faceBox: clampBox(obj.faceBox, { left: 0.28, top: 0.14, width: 0.44, height: 0.44 }),
    backgroundColors: bgColors.length > 0 ? bgColors : [{ r: 235, g: 238, b: 242 }],
    hairTone: clampRgb(obj.hairTone, { r: 28, g: 24, b: 22 }),
    skinTone: clampRgb(obj.skinTone, { r: 155, g: 112, b: 86 }),
    backgroundComplexity,
    recommendedTolerance: Math.round(clamp(obj.recommendedTolerance, 18, 65, 34)),
    edgeSoftness: Math.round(clamp(obj.edgeSoftness, 1, 5, 3)),
    lightingCorrection: {
      brightnessDelta: Number(clamp(lightingObj.brightnessDelta, -0.22, 0.28, 0.06).toFixed(3)),
      contrastDelta: Number(clamp(lightingObj.contrastDelta, -0.12, 0.28, 0.1).toFixed(3)),
      saturationDelta: Number(clamp(lightingObj.saturationDelta, -0.18, 0.18, 0.04).toFixed(3)),
      warmthDelta: Number(clamp(lightingObj.warmthDelta, -0.12, 0.12, 0.01).toFixed(3)),
      shadowLift: Number(clamp(lightingObj.shadowLift, 0, 0.42, 0.16).toFixed(3)),
      highlightRecovery: Number(clamp(lightingObj.highlightRecovery, 0, 0.3, 0.1).toFixed(3)),
      sharpenAmount: Number(clamp(lightingObj.sharpenAmount, 0.15, 0.8, 0.42).toFixed(3)),
      skinSmoothAmount: Number(clamp(lightingObj.skinSmoothAmount, 0, 0.42, 0.22).toFixed(3)),
      whiteBalanceR: Number(clamp(lightingObj.whiteBalanceR, 0.88, 1.12, 1.0).toFixed(3)),
      whiteBalanceG: Number(clamp(lightingObj.whiteBalanceG, 0.88, 1.12, 1.0).toFixed(3)),
      whiteBalanceB: Number(clamp(lightingObj.whiteBalanceB, 0.88, 1.12, 1.0).toFixed(3)),
    },
    passportChecks: {
      eyesClear: checksObj.eyesClear !== false,
      centered: checksObj.centered !== false,
      evenLighting: checksObj.evenLighting !== false,
      recommendation:
        typeof checksObj.recommendation === 'string' && checksObj.recommendation.trim()
          ? checksObj.recommendation.trim().slice(0, 180)
          : 'Passport framing looks clean and ready for printing.',
    },
    qualitySummary:
      typeof obj.qualitySummary === 'string' && obj.qualitySummary.trim()
        ? obj.qualitySummary.trim().slice(0, 220)
        : 'Studio lighting balanced, facial clarity sharpened, and background profile calibrated.',
  };
}

export async function analyzeAndEnhancePassportWithGemini(
  req: PassportEnhanceRequest
): Promise<{
  ok: true;
  mode: 'remove_bg' | 'enhance' | 'both';
  engine: string;
  analysis: PassportStudioAiAnalysis;
}> {
  const cleanMime = String(req.mimeType || 'image/jpeg').trim().toLowerCase();
  const normalizedMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    throw new Error('UNSUPPORTED_IMAGE_MIME');
  }

  let cleanBase64 = String(req.imageBase64 || '').trim();
  if (cleanBase64.includes(',')) {
    cleanBase64 = cleanBase64.slice(cleanBase64.indexOf(',') + 1).trim();
  }
  cleanBase64 = cleanBase64.replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length < 100 || cleanBase64.length > MAX_BASE64_CHARS) {
    throw new Error('INVALID_IMAGE_PAYLOAD');
  }

  const ai = getServerGeminiClient();
  const modeLabel =
    req.mode === 'remove_bg'
      ? 'precision background segmentation & hair edge isolation'
      : req.mode === 'enhance'
        ? 'studio lighting, shadow removal, skin blemish cleanup, and facial detail sharpening'
        : 'full background isolation plus studio portrait enhancement';

  const prompt = [
    `Analyze this portrait photo for an official biometric passport photo studio (${modeLabel}).`,
    `Target format preset: ${req.aspectPreset || '35mm x 45mm'}.`,
    'Return precise JSON measurements:',
    '1. subjectBox: normalized 0..1 bounding box covering the entire person (head, hair/headscarf, neck, and shoulders/torso down to bottom).',
    '2. faceBox: normalized 0..1 bounding box tightly covering the face (forehead to chin, ear to ear).',
    '3. backgroundColors: 2 to 5 dominant RGB samples of the visible background around the top corners, left/right edges, and behind the shoulders (do NOT sample skin, hair, or clothing).',
    '4. hairTone & skinTone: average RGB values of the subject hair/headcovering and facial skin.',
    '5. backgroundComplexity: "solid", "gradient", or "complex", plus recommendedTolerance (18..65) and edgeSoftness (1..5) for clean hair/edge separation.',
    '6. lightingCorrection: precise studio adjustments to remove harsh side/under-eye shadows (shadowLift 0..0.42), neutralize color cast (whiteBalanceR/G/B 0.88..1.12), balance exposure (brightnessDelta -0.22..0.28, contrastDelta -0.12..0.28), smooth blemishes subtly (skinSmoothAmount 0..0.42), and sharpen eyes/facial features (sharpenAmount 0.15..0.80).',
    '7. passportChecks & qualitySummary: concise professional studio feedback.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'image',
        mime_type: normalizedMime as 'image/jpeg' | 'image/png' | 'image/webp',
        data: cleanBase64,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    system_instruction:
      'You are a precision biometric passport photography and color-grading engineer. Always return strictly valid JSON matching the requested schema with realistic measurements derived directly from the input photo.',
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          subjectBox: {
            type: 'object',
            properties: {
              top: { type: 'number' },
              left: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
            required: ['top', 'left', 'width', 'height'],
          },
          faceBox: {
            type: 'object',
            properties: {
              top: { type: 'number' },
              left: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
            required: ['top', 'left', 'width', 'height'],
          },
          backgroundColors: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                r: { type: 'integer' },
                g: { type: 'integer' },
                b: { type: 'integer' },
              },
              required: ['r', 'g', 'b'],
            },
          },
          hairTone: {
            type: 'object',
            properties: {
              r: { type: 'integer' },
              g: { type: 'integer' },
              b: { type: 'integer' },
            },
            required: ['r', 'g', 'b'],
          },
          skinTone: {
            type: 'object',
            properties: {
              r: { type: 'integer' },
              g: { type: 'integer' },
              b: { type: 'integer' },
            },
            required: ['r', 'g', 'b'],
          },
          backgroundComplexity: {
            type: 'string',
            enum: ['solid', 'gradient', 'complex'],
          },
          recommendedTolerance: { type: 'integer' },
          edgeSoftness: { type: 'integer' },
          lightingCorrection: {
            type: 'object',
            properties: {
              brightnessDelta: { type: 'number' },
              contrastDelta: { type: 'number' },
              saturationDelta: { type: 'number' },
              warmthDelta: { type: 'number' },
              shadowLift: { type: 'number' },
              highlightRecovery: { type: 'number' },
              sharpenAmount: { type: 'number' },
              skinSmoothAmount: { type: 'number' },
              whiteBalanceR: { type: 'number' },
              whiteBalanceG: { type: 'number' },
              whiteBalanceB: { type: 'number' },
            },
            required: [
              'brightnessDelta',
              'contrastDelta',
              'saturationDelta',
              'warmthDelta',
              'shadowLift',
              'highlightRecovery',
              'sharpenAmount',
              'skinSmoothAmount',
              'whiteBalanceR',
              'whiteBalanceG',
              'whiteBalanceB',
            ],
          },
          passportChecks: {
            type: 'object',
            properties: {
              eyesClear: { type: 'boolean' },
              centered: { type: 'boolean' },
              evenLighting: { type: 'boolean' },
              recommendation: { type: 'string' },
            },
            required: ['eyesClear', 'centered', 'evenLighting', 'recommendation'],
          },
          qualitySummary: { type: 'string' },
        },
        required: [
          'subjectBox',
          'faceBox',
          'backgroundColors',
          'hairTone',
          'skinTone',
          'backgroundComplexity',
          'recommendedTolerance',
          'edgeSoftness',
          'lightingCorrection',
          'passportChecks',
          'qualitySummary',
        ],
      },
    },
    store: false,
  });

  const rawText = (interaction.output_text || '').trim();
  if (!rawText) {
    throw new Error('GEMINI_EMPTY_RESPONSE');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('GEMINI_INVALID_JSON');
  }

  return {
    ok: true,
    mode: req.mode,
    engine: 'gemini-helium',
    analysis: normalizeAnalysis(parsed),
  };
}

import { getBigisubConfig, isValidVtuEndpointPath } from '../lib/vtuConfig.js';

export interface BigisubCallOptions {
  method?: 'GET' | 'POST';
  payload?: Record<string, unknown>;
  query?: Record<string, string>;
  timeoutMs?: number;
  reference?: string;
  idempotencyKey?: string;
  requirePin?: boolean;
  injectPin?: boolean;
  silentOnError?: boolean;
}

export interface BigisubCallResult {
  ok: boolean;
  configured: boolean;
  missingEnv?: boolean;
  httpStatus: number;
  json: Record<string, unknown>;
  path: string;
  requestUrl?: string;
  rawBody?: string;
  timedOut?: boolean;
  networkError?: boolean;
}

function logBigisubDiagnostic(level: 'error' | 'warn', details: Record<string, unknown>): void {
  const line = JSON.stringify(details);
  if (level === 'error' && process.env.VERCEL) {
    console.error(`[BIGISUB_VTU_ERROR] ${line}`);
  } else if (level === 'error') {
    console.warn(`[BIGISUB_VTU_ERROR] ${line}`);
  } else {
    console.warn(`[BIGISUB_VTU_WARN] ${line}`);
  }
}

export function sanitizeVtuTextForClient(raw: unknown, fallback = '3XHUB service is temporarily unavailable. Please try again later.'): string {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/[^\s]*bigisub[^\s]*/gi, '3XHUB')
    .replace(/https?:\/\/[^\s]*verifyplatform[^\s]*/gi, '3XHUB')
    .replace(/\b(?:api\.)?bigisub(?:\.ng|\.com)?\b/gi, '3XHUB')
    .replace(/\brif\s*africa\b/gi, '3XHUB')
    .replace(/\bverifyplatform(?:\.com)?\b/gi, '3XHUB')
    .replace(/\bupstream\s+vtu\s+api\b/gi, '3XHUB service')
    .replace(/\bpartner\s+vtu\s+api\b/gi, '3XHUB service')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 240) : fallback;
}

export function extractBigisubMessage(json: Record<string, unknown>, fallback: string): string {
  const nested =
    json.data && typeof json.data === 'object' && !Array.isArray(json.data)
      ? (json.data as Record<string, unknown>)
      : null;
  for (const key of ['message', 'error', 'detail', 'api_response', 'reason']) {
    const val = json[key] ?? nested?.[key];
    if (typeof val === 'string' && val.trim()) {
      return sanitizeVtuTextForClient(val, fallback);
    }
  }
  return sanitizeVtuTextForClient(fallback, '3XHUB service is temporarily unavailable. Please try again later.');
}

/**
 * Single shared Bigisub API v2 helper used by EVERY Bigisub call across the backend.
 *
 * Guarantees:
 * - Reads apiKey, txPin, and baseUrl from getBigisubConfig()
 * - Strictly sends Authorization: Token <apiKey> and Content-Type: application/json
 * - Enforces a 25-second timeout via AbortController
 * - Never logs tokens, PINs, or secrets
 * - Never depends on webhooks or reads VTU_WEBHOOK_SECRET
 */
export async function callBigisubApi(
  pathStr: string,
  options: BigisubCallOptions,
  isBlockedHost: (hostname: string) => boolean
): Promise<BigisubCallResult> {
  const cfg = getBigisubConfig();
  const requirePin = options.requirePin ?? false;

  if (!cfg.hasKey || (requirePin && !cfg.hasPin)) {
    logBigisubDiagnostic(options.silentOnError ? 'warn' : 'error', {
      reason: 'missing_env',
      hasKey: cfg.hasKey,
      hasPin: cfg.hasPin,
      path: pathStr,
      ...(options.reference ? { reference: options.reference } : {}),
    });
    return {
      ok: false,
      configured: false,
      missingEnv: true,
      httpStatus: 503,
      path: pathStr,
      json: {
        success: false,
        status: 'error',
        message: '3XHUB service is temporarily unavailable. Please try again later.',
      },
    };
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(cfg.baseUrl);
  } catch {
    return {
      ok: false,
      configured: false,
      httpStatus: 503,
      path: pathStr,
      json: { success: false, status: 'error', message: '3XHUB service configuration error.' },
    };
  }

  if (parsedBase.protocol !== 'https:' || isBlockedHost(parsedBase.hostname)) {
    return {
      ok: false,
      configured: false,
      httpStatus: 503,
      path: pathStr,
      json: { success: false, status: 'error', message: '3XHUB service endpoint is not available.' },
    };
  }

  if (!isValidVtuEndpointPath(pathStr)) {
    return {
      ok: false,
      configured: true,
      httpStatus: 400,
      path: pathStr,
      json: { success: false, status: 'error', message: 'Invalid 3XHUB service path.' },
    };
  }

  const basePath = parsedBase.pathname.replace(/\/+$/, '');
  const normalizedPath =
    basePath && pathStr.startsWith(`${basePath}/`) ? pathStr.slice(basePath.length) : pathStr;
  const fullUrl = new URL(`${parsedBase.origin}${basePath}${normalizedPath}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== '') fullUrl.searchParams.set(k, v);
    }
  }
  const requestUrl = fullUrl.toString();
  const method = options.method || 'POST';
  const timeoutMs = options.timeoutMs ?? 25000;

  let effectivePayload = options.payload ? { ...options.payload } : undefined;
  if (method === 'POST' && effectivePayload && options.injectPin && cfg.txPin) {
    effectivePayload = {
      ...effectivePayload,
      pin: cfg.txPin,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const executeFetch = async (tokenValue: string) => {
    const headers: Record<string, string> = {
      Authorization: `Token ${tokenValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': '3XHub-Server/1.0 (+https://3xhub.vercel.app)',
    };
    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    const res = await fetch(requestUrl, {
      method,
      headers,
      ...(method === 'POST' && effectivePayload ? { body: JSON.stringify(effectivePayload) } : {}),
      signal: controller.signal,
    });
    const rawText = await res.text().catch(() => '');
    return { res, rawText };
  };

  try {
    let { res, rawText } = await executeFetch(cfg.candidateKeys[0]);
    if (res.status === 401 && cfg.candidateKeys.length > 1) {
      for (let i = 1; i < cfg.candidateKeys.length; i += 1) {
        const retry = await executeFetch(cfg.candidateKeys[i]);
        res = retry.res;
        rawText = retry.rawText;
        if (res.ok || res.status !== 401) break;
      }
    }

    const rawSnippet = rawText.slice(0, 1200);
    let json: Record<string, unknown> = {};
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          json = parsed as Record<string, unknown>;
        } else if (Array.isArray(parsed)) {
          json = { data: parsed };
        } else {
          json = { message: String(parsed) };
        }
      } catch {
        const snippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
        if (snippet) json = { message: snippet };
      }
    }

    if (!res.ok) {
      const msg = extractBigisubMessage(json, `HTTP ${res.status}`);
      if (res.status === 401) {
        logBigisubDiagnostic(options.silentOnError ? 'warn' : 'error', {
          httpStatus: 401,
          reason: 'bad_vtu_api_key',
          path: normalizedPath,
          ...(options.reference ? { reference: options.reference } : {}),
          message: msg,
        });
      } else {
        logBigisubDiagnostic(options.silentOnError ? 'warn' : 'error', {
          httpStatus: res.status,
          path: normalizedPath,
          ...(options.reference ? { reference: options.reference } : {}),
          message: msg,
        });
      }
    }

    return {
      ok: res.ok,
      configured: true,
      httpStatus: res.status,
      json,
      path: normalizedPath,
      requestUrl,
      rawBody: rawSnippet,
    };
  } catch (err) {
    const errMessage = err instanceof Error ? err.message : String(err);
    const timedOut = err instanceof Error && err.name === 'AbortError';
    const httpStatus = timedOut ? 504 : 502;
    logBigisubDiagnostic(options.silentOnError ? 'warn' : 'error', {
      httpStatus,
      path: normalizedPath,
      ...(options.reference ? { reference: options.reference } : {}),
      message: errMessage.slice(0, 240),
    });
    return {
      ok: false,
      configured: true,
      httpStatus,
      path: normalizedPath,
      json: {
        success: false,
        status: 'error',
        message: timedOut
          ? '3XHUB service request timed out. Please check your transaction history.'
          : '3XHUB service is temporarily unavailable. Please try again later.',
      },
      requestUrl,
      rawBody: errMessage,
      timedOut,
      networkError: !timedOut,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Format a timestamp as YYYY-MM-DD in Africa/Lagos (WAT, UTC+1) for Bigisub transaction queries.
 */
export function formatAfricaLagosDate(timestampMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    // Africa/Lagos is UTC+1 year-round (no DST)
    const wat = new Date(timestampMs + 60 * 60 * 1000);
    return wat.toISOString().slice(0, 10);
  }
}

/**
 * Parse a Bigisub timestamp string (Africa/Lagos, no offset) into epoch milliseconds.
 */
export function parseAfricaLagosTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  // If timezone offset or trailing Z is already present, parse directly
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  // Normalize "YYYY-MM-DD HH:mm:ss" -> "YYYY-MM-DDTHH:mm:ss+01:00" (Africa/Lagos)
  const isoCandidate = `${trimmed.replace(' ', 'T')}+01:00`;
  const parsed = Date.parse(isoCandidate);
  if (Number.isFinite(parsed)) return parsed;
  const fallback = Date.parse(trimmed);
  return Number.isFinite(fallback) ? fallback : null;
}

export type HubErrorServiceType =
  | 'vtu'
  | 'data'
  | 'nin'
  | 'bvn'
  | 'verification'
  | 'bvn_retrieval'
  | 'ipe'
  | 'validation'
  | 'personalisation'
  | 'lookup'
  | 'manual'
  | 'general';

export type HubErrorKind =
  | 'refunded'
  | 'network'
  | 'verification_busy'
  | 'not_found'
  | 'validation';

export interface HubErrorPayload {
  title: string;
  message: string;
  kind: HubErrorKind;
  refundedAmount?: number;
  onRetry?: () => void;
}

const VERIFICATION_SERVICES = new Set<HubErrorServiceType>([
  'nin',
  'bvn',
  'verification',
  'bvn_retrieval',
  'ipe',
  'validation',
  'personalisation',
  'lookup',
]);

const RAW_TECHNICAL_PATTERN =
  /http\s*\d{3}|status\s*\d{3}|access\s*denied|forbidden|unauthorized|bigisub|verifyplatform|lumiid|partner\s*vtu|vtu\s*api|api\s*response|api_key|api\s*key|upstream|provider|cloudflare|non-json|econn|enotfound|etimedout|timed?\s*out|abort|network\s*error|failed\s*to\s*fetch|internal\s*server|bad\s*gateway|service\s*unavailable|not\s*configured|secrets|rate\s*limit|invalid\s*endpoint|html/i;

const RECORD_NOT_FOUND_PATTERN =
  /record\s*not\s*found|does\s*not\s*exist|no\s*(matching\s*)?record|not\s*found|no\s*record/i;

const INSUFFICIENT_BALANCE_PATTERN = /insufficient\s*(wallet\s*)?balance|fund\s*your\s*wallet/i;

const PIN_ERROR_PATTERN = /\bpin\b|transaction\s*pin/i;

const USER_INPUT_VALIDATION_PATTERN =
  /please\s*(enter|select|provide|acknowledge|confirm|fill|upload)|must\s*be\s*\d+\s*digits|required|invalid\s*(phone|nin|bvn|email|amount|meter|smartcard|account)/i;

function extractRawText(rawError: unknown): string {
  if (typeof rawError === 'string') return rawError.trim();
  if (rawError instanceof Error) return rawError.message.trim();
  if (rawError && typeof rawError === 'object') {
    const rec = rawError as Record<string, unknown>;
    const candidate = rec.error || rec.message || rec.detail || rec.reason;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return '';
}

/**
 * Centralized 3X Hub error sanitizer.
 * NEVER exposes raw HTTP codes, "Access Denied", or third-party provider names
 * ("Bigisub", "Verifyplatform", "LumiID", "Partner VTU API") to users.
 */
export function get3XHubErrorMessage(
  rawError: unknown,
  serviceType: HubErrorServiceType = 'general',
  refundedAmount?: number
): HubErrorPayload {
  const rawText = extractRawText(rawError);
  const safeRefund =
    typeof refundedAmount === 'number' && Number.isFinite(refundedAmount) && refundedAmount > 0
      ? Math.round(refundedAmount)
      : undefined;

  // 1. Record Not Found (for verifications, retrievals, lookups)
  if (RECORD_NOT_FOUND_PATTERN.test(rawText)) {
    return {
      title: 'No Record Found',
      message:
        "We couldn't find a matching record for the details entered. Please double-check the number and try again.",
      kind: 'not_found',
      ...(safeRefund ? { refundedAmount: safeRefund } : {}),
    };
  }

  // 2. Network / API Error WITH Automatic Wallet Refund
  if (safeRefund) {
    return {
      title: 'Service Temporarily Unavailable',
      message: `The service network is currently down. Don't worry — ₦${safeRefund.toLocaleString()} has been automatically refunded to your 3X Hub wallet. Please try again in a few minutes.`,
      kind: 'refunded',
      refundedAmount: safeRefund,
    };
  }

  // 3. Keep clean, user-actionable local messages (wallet balance, PIN, missing form inputs)
  //    ONLY if they do not leak any raw technical or third-party provider terms.
  if (rawText && !RAW_TECHNICAL_PATTERN.test(rawText)) {
    if (INSUFFICIENT_BALANCE_PATTERN.test(rawText)) {
      return {
        title: 'Insufficient Wallet Balance',
        message: rawText,
        kind: 'validation',
      };
    }
    if (PIN_ERROR_PATTERN.test(rawText)) {
      return {
        title: 'Transaction PIN Required',
        message: rawText,
        kind: 'validation',
      };
    }
    if (USER_INPUT_VALIDATION_PATTERN.test(rawText)) {
      return {
        title: 'Check Your Details',
        message: rawText,
        kind: 'validation',
      };
    }
  }

  // 4. Verification / Lookup Server Busy (NIN, BVN, BVN Retrieval, IPE, Validation, Personalisation, Lookups)
  if (VERIFICATION_SERVICES.has(serviceType)) {
    return {
      title: 'Verification Network Busy',
      message:
        'The verification server is currently experiencing high traffic or downtime. You have not been charged. Please try again shortly.',
      kind: 'verification_busy',
    };
  }

  // 5. Standard Network / Connection Error (No Charge)
  return {
    title: 'Network Temporarily Unavailable',
    message:
      "We couldn't complete your request due to a temporary network issue. Please check your connection and try again shortly.",
    kind: 'network',
  };
}

/**
 * Convenience helper returning a clean single-string 3X Hub error message for inline banners or API payloads.
 */
export function sanitize3XHubErrorText(
  rawError: unknown,
  serviceType: HubErrorServiceType = 'general',
  refundedAmount?: number
): string {
  return get3XHubErrorMessage(rawError, serviceType, refundedAmount).message;
}

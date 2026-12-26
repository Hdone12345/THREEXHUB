export const VERIFYPLATFORM_BASE_URL = 'https://verifyplatform.com/api/verification';

export type AuthenticNinSlipType =
  | 'basic_slip'
  | 'regular_slip'
  | 'standard_slip'
  | 'premium_slip'
  | 'vnin_slip';

export type NinLookupMethod = 'nin' | 'phone';

export interface VerifyPlatformNinSlipConfig {
  id: AuthenticNinSlipType;
  label: string;
  shortLabel: string;
  defaultFee: number;
  description: string;
  /** Verifyplatform endpoint filename when searching by 11-digit NIN */
  ninEndpoint: string;
  /** Verifyplatform endpoint filename when searching by 11-digit Phone Number (payload still uses `{ nin: cleaned11DigitPhone }`) */
  phoneEndpoint: string;
  /** Optional server-side environment variable overrides */
  ninEndpointEnvKey: string;
  phoneEndpointEnvKey: string;
}

/**
 * Official Verifyplatform 5-slip catalog & configurable endpoints.
 * Note: Verifyplatform expects `{ api_key, nin }` for BOTH NIN and Phone endpoints.
 */
export const VERIFYPLATFORM_NIN_SLIPS: readonly VerifyPlatformNinSlipConfig[] = [
  {
    id: 'basic_slip',
    label: 'Basic slip',
    shortLabel: 'Basic',
    defaultFee: 140,
    description: 'Verified NIN Details summary slip directly from 3X Hub',
    ninEndpoint: 'nin_basic_slip.php',
    phoneEndpoint: 'nin_by_phone_regular.php',
    ninEndpointEnvKey: 'VERIFYPLATFORM_NIN_BASIC_ENDPOINT',
    phoneEndpointEnvKey: 'VERIFYPLATFORM_PHONE_BASIC_ENDPOINT',
  },
  {
    id: 'regular_slip',
    label: 'Regular slip',
    shortLabel: 'Regular',
    defaultFee: 140,
    description: 'Official NINS tabular National Identification Number Slip',
    ninEndpoint: 'nin_regular_slip.php',
    phoneEndpoint: 'nin_by_phone_regular.php',
    ninEndpointEnvKey: 'VERIFYPLATFORM_NIN_REGULAR_ENDPOINT',
    phoneEndpointEnvKey: 'VERIFYPLATFORM_PHONE_REGULAR_ENDPOINT',
  },
  {
    id: 'standard_slip',
    label: 'Standard slip',
    shortLabel: 'Standard',
    defaultFee: 150,
    description: 'Standard Improved NIN Slip with QR barcode and portrait',
    ninEndpoint: 'nin_standard_slip.php',
    phoneEndpoint: 'nin_by_phone_standard.php',
    ninEndpointEnvKey: 'VERIFYPLATFORM_NIN_STANDARD_ENDPOINT',
    phoneEndpointEnvKey: 'VERIFYPLATFORM_PHONE_STANDARD_ENDPOINT',
  },
  {
    id: 'premium_slip',
    label: 'Premium slip',
    shortLabel: 'Premium',
    defaultFee: 140,
    description: 'Official Digital Green Premium NIN Slip ready for Plastic ID',
    ninEndpoint: 'nin_by_nin.php',
    phoneEndpoint: 'nin_by_phone_premium.php',
    ninEndpointEnvKey: 'VERIFYPLATFORM_NIN_PREMIUM_ENDPOINT',
    phoneEndpointEnvKey: 'VERIFYPLATFORM_PHONE_PREMIUM_ENDPOINT',
  },
  {
    id: 'vnin_slip',
    label: 'VNIN slip',
    shortLabel: 'VNIN',
    defaultFee: 140,
    description: 'NIMC Verification-as-a-Service Virtual NIN Slip with QR token',
    ninEndpoint: 'vnin_slip.php',
    phoneEndpoint: 'nin_by_phone_premium.php',
    ninEndpointEnvKey: 'VERIFYPLATFORM_NIN_VNIN_ENDPOINT',
    phoneEndpointEnvKey: 'VERIFYPLATFORM_PHONE_VNIN_ENDPOINT',
  },
] as const;

export const VERIFYPLATFORM_NIN_SLIP_MAP: Record<
  AuthenticNinSlipType,
  VerifyPlatformNinSlipConfig
> = VERIFYPLATFORM_NIN_SLIPS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AuthenticNinSlipType, VerifyPlatformNinSlipConfig>
);

/**
 * Normalizes any slip type string (including legacy 'information_slip') to one of the 5 authentic Verifyplatform slip types.
 */
export function normalizeNinSlipType(raw: unknown): AuthenticNinSlipType {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (cleaned === 'basic_slip' || cleaned === 'basic' || cleaned === 'information_slip') {
    return 'basic_slip';
  }
  if (cleaned === 'regular_slip' || cleaned === 'regular') {
    return 'regular_slip';
  }
  if (cleaned === 'standard_slip' || cleaned === 'standard') {
    return 'standard_slip';
  }
  if (cleaned === 'vnin_slip' || cleaned === 'vnin') {
    return 'vnin_slip';
  }
  return 'premium_slip';
}

/**
 * Resolves the Verifyplatform PHP endpoint filename for a given slip type and lookup method.
 * Supports optional server-side environment overrides while strictly validating `*.php` filenames.
 */
export function resolveVerifyPlatformNinEndpoint(
  slipType: AuthenticNinSlipType,
  method: NinLookupMethod,
  env?: Record<string, string | undefined>
): string {
  const config = VERIFYPLATFORM_NIN_SLIP_MAP[slipType] || VERIFYPLATFORM_NIN_SLIP_MAP.premium_slip;
  const envKey = method === 'phone' ? config.phoneEndpointEnvKey : config.ninEndpointEnvKey;
  const fallback = method === 'phone' ? config.phoneEndpoint : config.ninEndpoint;
  const override = env?.[envKey]?.trim();
  if (override && /^[a-z0-9_]+\.php$/i.test(override)) {
    return override;
  }
  return fallback;
}

/**
 * Normalizes Nigerian phone numbers into standard 11-digit local format (`0XXXXXXXXXX`).
 * Strips spaces, dashes, brackets, and converts `+234`, `234`, or `2340` prefixes automatically.
 */
export function normalizeNigerianPhone(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('2340') && digits.length === 14) {
    return digits.slice(3);
  }
  if (digits.startsWith('234') && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  if (digits.length === 10 && /^[789]/.test(digits)) {
    return `0${digits}`;
  }
  return digits;
}

export function isValidNigerianPhone(normalizedPhone: string): boolean {
  return /^0\d{10}$/.test(normalizedPhone);
}

/**
 * Strips spaces/dashes/non-digits from an 11-digit NIN number.
 */
export function normalizeNinNumber(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '');
}

export function isValidNinNumber(normalizedNin: string): boolean {
  return /^\d{11}$/.test(normalizedNin);
}

// ============================================================================
// Verifyplatform BVN Verification (BVN Number ONLY · 2 Official Slip Types)
// ============================================================================

export type AuthenticBvnSlipType = 'full_details' | 'premium';

export interface VerifyPlatformBvnSlipConfig {
  id: AuthenticBvnSlipType;
  label: string;
  shortLabel: string;
  firestoreType: 'BVN_FULL_DETAILS' | 'BVN_PREMIUM';
  pricingId: 'vp-bvn-full-details' | 'vp-bvn-premium';
  defaultFee: number;
  description: string;
  endpoint: string;
  endpointEnvKey: string;
}

export const VERIFYPLATFORM_BVN_SLIPS: readonly VerifyPlatformBvnSlipConfig[] = [
  {
    id: 'full_details',
    label: 'Full details slip',
    shortLabel: 'Full details',
    firestoreType: 'BVN_FULL_DETAILS',
    pricingId: 'vp-bvn-full-details',
    defaultFee: 140,
    description: 'Official BVN verification report with full personal & enrollment bank details',
    endpoint: 'bvn_full_details_slip.php',
    endpointEnvKey: 'VERIFYPLATFORM_BVN_FULL_DETAILS_ENDPOINT',
  },
  {
    id: 'premium',
    label: 'Premium slip',
    shortLabel: 'Premium',
    firestoreType: 'BVN_PREMIUM',
    pricingId: 'vp-bvn-premium',
    defaultFee: 140,
    description: 'Official Bank Verification Number Digital Premium Card Slip from 3X Hub',
    endpoint: 'bvn_premium_slip.php',
    endpointEnvKey: 'VERIFYPLATFORM_BVN_PREMIUM_ENDPOINT',
  },
] as const;

export const VERIFYPLATFORM_BVN_SLIP_MAP: Record<
  AuthenticBvnSlipType,
  VerifyPlatformBvnSlipConfig
> = VERIFYPLATFORM_BVN_SLIPS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AuthenticBvnSlipType, VerifyPlatformBvnSlipConfig>
);

export function normalizeBvnSlipType(raw: unknown): AuthenticBvnSlipType {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (
    cleaned === 'full_details' ||
    cleaned === 'full_details_slip' ||
    cleaned === 'standard' ||
    cleaned === 'bvn_full_details' ||
    cleaned.includes('full detail') ||
    cleaned.includes('full_detail')
  ) {
    return 'full_details';
  }
  return 'premium';
}

export function resolveVerifyPlatformBvnEndpoint(
  slipType: AuthenticBvnSlipType,
  env?: Record<string, string | undefined>
): string {
  const config = VERIFYPLATFORM_BVN_SLIP_MAP[slipType] || VERIFYPLATFORM_BVN_SLIP_MAP.premium;
  const override = env?.[config.endpointEnvKey]?.trim();
  if (override && /^[a-z0-9_]+\.php$/i.test(override)) {
    return override;
  }
  return config.endpoint;
}

export function normalizeBvnNumber(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '');
}

export function isValidBvnNumber(normalizedBvn: string): boolean {
  return /^\d{11}$/.test(normalizedBvn);
}

// ============================================================================
// Verifyplatform BVN Retrieval (Phone + First Name + Last Name -> 11-Digit BVN)
// ============================================================================

export const VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG = {
  submitEndpoint: 'bvn_retrieval.php',
  statusEndpoint: 'bvn_retrieval_status.php',
  submitEndpointEnvKey: 'VERIFYPLATFORM_BVN_RETRIEVAL_ENDPOINT',
  statusEndpointEnvKey: 'VERIFYPLATFORM_BVN_RETRIEVAL_STATUS_ENDPOINT',
  pricingId: 'prc-3',
  defaultFee: 1000,
} as const;

export function resolveVerifyPlatformBvnRetrievalEndpoint(
  kind: 'submit' | 'status',
  env?: Record<string, string | undefined>
): string {
  const envKey =
    kind === 'status'
      ? VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.statusEndpointEnvKey
      : VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.submitEndpointEnvKey;
  const fallback =
    kind === 'status'
      ? VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.statusEndpoint
      : VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.submitEndpoint;
  const override = env?.[envKey]?.trim();
  if (override && /^[a-z0-9_]+\.php$/i.test(override)) {
    return override;
  }
  return fallback;
}

/**
 * Safely extracts an 11-digit retrieved BVN from any Verifyplatform response payload shape.
 */
export function extractRetrievedBvnFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const candidates: Record<string, unknown>[] = [root];
  for (const key of ['data', 'result', 'response', 'bvn_data', 'record']) {
    const nested = root[key];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      candidates.push(nested as Record<string, unknown>);
      const deeper = (nested as Record<string, unknown>).data;
      if (deeper && typeof deeper === 'object' && !Array.isArray(deeper)) {
        candidates.push(deeper as Record<string, unknown>);
      }
    }
  }

  const bvnKeys = ['bvn', 'retrieved_bvn', 'retrievedBvn', 'bvn_number', 'bvnNumber'];
  for (const obj of candidates) {
    for (const key of bvnKeys) {
      const val = obj[key];
      if (typeof val === 'string' || typeof val === 'number') {
        const cleaned = String(val).replace(/\D/g, '');
        if (/^\d{11}$/.test(cleaned)) {
          return cleaned;
        }
      }
    }
  }
  return null;
}



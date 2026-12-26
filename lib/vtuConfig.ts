/**
 * Centralized Bigisub VTU API Configuration (Single Shared Helper)
 *
 * Server-side environment variables:
 *   - VTU_API_KEY (or BIGISUB_API_KEY)
 *   - VTU_PIN (or BIGISUB_TX_PIN)
 *   - VTU_BASE_URL (defaults to https://api.bigisub.ng)
 *
 * Webhook secret (VTU_WEBHOOK_SECRET) is strictly isolated inside server/vtuWebhook.ts.
 */

export interface VtuEndpointConfig {
  balance: string;
  airtime: string;
  dataPlans: string;
  dataPurchase: string;
  cableVerify: string;
  cablePurchase: string;
  rechargePin: string;
  electricityVerify: string;
  electricityPurchase: string;
  educationPurchase: string;
  ispVerify: string;
  ispPurchase: string;
  bettingVerify: string;
  bettingPurchase: string;
  bulkSmsSend: string;
  bulkSmsStatus: string;
  marketingCatalog: string;
  marketingOrder: string;
  txStatus: string;
  financialTransactions: string;
}

export const DEFAULT_VTU_ENDPOINTS: Readonly<VtuEndpointConfig> = {
  balance: '/api/v2/financial/wallet/balance/',
  airtime: '/api/v2/vtu/airtime/purchase/',
  dataPlans: '/api/v2/vtu/data/plans/',
  dataPurchase: '/api/v2/vtu/data/purchase/',
  cableVerify: '/api/v2/bills/cable/verify/',
  cablePurchase: '/api/v2/bills/cable/purchase/',
  rechargePin: '/api/v2/vtu/rechargepin/purchase/',
  electricityVerify: '/api/v2/bills/electricity/verify/',
  electricityPurchase: '/api/v2/bills/electricity/pay/',
  educationPurchase: '/api/v2/bills/education/purchase/',
  ispVerify: '/api/v2/bills/isp/verify/',
  ispPurchase: '/api/v2/bills/isp/purchase/',
  bettingVerify: '/api/v2/bills/betting/verify/',
  bettingPurchase: '/api/v2/bills/betting/fund/',
  bulkSmsSend: '/api/v2/messaging/bulksms/send/',
  bulkSmsStatus: '/api/v2/messaging/bulksms/status/',
  marketingCatalog: '/api/marketing/services',
  marketingOrder: '/api/marketing/order',
  txStatus: '/api/v2/transactions/status/',
  financialTransactions: '/api/v2/financial/transactions/',
};

// Automatically upgrade stale persisted v1 default paths to official Bigisub API v2 paths
const LEGACY_TO_V2_ENDPOINT_MAP: Record<string, string> = {
  '/api/user': DEFAULT_VTU_ENDPOINTS.balance,
  '/api/topup': DEFAULT_VTU_ENDPOINTS.airtime,
  '/api/data/plans': DEFAULT_VTU_ENDPOINTS.dataPlans,
  '/api/data': DEFAULT_VTU_ENDPOINTS.dataPurchase,
  '/api/cable/verify': DEFAULT_VTU_ENDPOINTS.cableVerify,
  '/api/cable': DEFAULT_VTU_ENDPOINTS.cablePurchase,
  '/api/rechargepin': DEFAULT_VTU_ENDPOINTS.rechargePin,
  '/api/electricity/verify': DEFAULT_VTU_ENDPOINTS.electricityVerify,
  '/api/electricity': DEFAULT_VTU_ENDPOINTS.electricityPurchase,
  '/api/education': DEFAULT_VTU_ENDPOINTS.educationPurchase,
  '/api/transactions/status': DEFAULT_VTU_ENDPOINTS.txStatus,
};

export function isValidVtuEndpointPath(pathValue: string): boolean {
  return /^\/[a-zA-Z0-9/_\-.]{1,160}$/.test(pathValue) && !pathValue.includes('..');
}

export function resolveVtuEndpoints(overrides?: Partial<VtuEndpointConfig>): VtuEndpointConfig {
  const keys = Object.keys(DEFAULT_VTU_ENDPOINTS) as Array<keyof VtuEndpointConfig>;
  const resolved = { ...DEFAULT_VTU_ENDPOINTS };

  if (overrides) {
    for (const key of keys) {
      const candidate = overrides[key]?.trim();
      if (candidate && isValidVtuEndpointPath(candidate)) {
        resolved[key] = LEGACY_TO_V2_ENDPOINT_MAP[candidate] || candidate;
      }
    }
  }

  return resolved;
}

export const DEFAULT_VTU_BASE_URL = 'https://api.bigisub.ng';

function cleanEnvValue(raw: string | undefined): string {
  return (raw || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function normalizeTokenValue(raw: string | undefined): string {
  const cleaned = cleanEnvValue(raw)
    .replace(/^(?:Token|Bearer)\s+/i, '')
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
  if (!cleaned || /^MY_[A-Z0-9_]+$/i.test(cleaned) || /^YOUR_[A-Z0-9_]+$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export interface BigisubSharedConfig {
  apiKey: string;
  candidateKeys: string[];
  txPin: string;
  baseUrl: string;
  hasKey: boolean;
  hasPin: boolean;
}

export function getCandidateVtuApiTokens(): string[] {
  const rawCandidates = [
    process.env.VTU_API_KEY,
    process.env.BIGISUB_API_KEY,
    process.env.VTU_API_TOKEN,
  ];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const candidate of rawCandidates) {
    const normalized = normalizeTokenValue(candidate);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      tokens.push(normalized);
    }
  }
  return tokens;
}

export function getVtuApiToken(): string {
  return getCandidateVtuApiTokens()[0] || '';
}

export function getVtuBaseUrl(): string {
  const cleaned = cleanEnvValue(process.env.VTU_BASE_URL) || DEFAULT_VTU_BASE_URL;
  return cleaned
    .replace(/\/+$/, '')
    .replace(/\/api\/v2(?:\/.*)?$/i, '')
    .replace(/\/+$/, '');
}

export function getVtuAccountPin(): string {
  return cleanEnvValue(process.env.VTU_PIN) || cleanEnvValue(process.env.BIGISUB_TX_PIN);
}

export function getBigisubConfig(): BigisubSharedConfig {
  const candidateKeys = getCandidateVtuApiTokens();
  const apiKey = candidateKeys[0] || '';
  const txPin = getVtuAccountPin();
  const baseUrl = getVtuBaseUrl() || DEFAULT_VTU_BASE_URL;
  return {
    apiKey,
    candidateKeys,
    txPin,
    baseUrl,
    hasKey: Boolean(apiKey),
    hasPin: Boolean(txPin),
  };
}

import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  DEFAULT_VTU_BASE_URL,
  DEFAULT_VTU_ENDPOINTS,
  getBigisubConfig,
  getCandidateVtuApiTokens,
  getVtuAccountPin,
  getVtuApiToken,
  getVtuBaseUrl,
  resolveVtuEndpoints,
  type VtuEndpointConfig,
} from '../lib/vtuConfig.js';
import {
  callBigisubApi,
  extractBigisubMessage,
  formatAfricaLagosDate,
  parseAfricaLagosTimestamp,
  sanitizeVtuTextForClient,
} from './bigisubClient.js';
import {
  BIGISUB_NETWORK_ID,
  DATA_PLAN_BY_ID,
  mapPlanBadgeToProviderPlanType,
  type DataNetworkId,
} from '../lib/dataPlansCatalog.js';
import { isValidNigerianPhone, normalizeNigerianPhone } from '../lib/verifyplatformConfig.js';
import { get3XHubErrorMessage } from '../lib/hubErrors.js';

export {
  DEFAULT_VTU_ENDPOINTS,
  callBigisubApi,
  getBigisubConfig,
  getCandidateVtuApiTokens,
  getVtuApiToken,
  getVtuBaseUrl,
  type VtuEndpointConfig,
};

export type VtuServiceType =
  | 'airtime'
  | 'data'
  | 'cable'
  | 'recharge_pin'
  | 'electricity'
  | 'education'
  | 'isp'
  | 'betting'
  | 'bulk_sms'
  | 'marketing';

export type VtuOrderStatus = 'pending' | 'success' | 'failed';
export type VtuMarkupType = 'fixed' | 'percent';

export interface VtuServiceMarginRule {
  serviceType: VtuServiceType;
  label: string;
  markupType: VtuMarkupType;
  userMarkup: number;
  agentMarkup: number;
  enabled: boolean;
}

export interface VtuPlanMarginOverride {
  planKey: string;
  label: string;
  markupType: VtuMarkupType;
  userMarkup: number;
  agentMarkup: number;
}

export interface VtuRechargeVoucherItem {
  pin: string;
  serial: string;
  loadCode: string;
  network: string;
  amount: number;
}

export interface VtuEducationPinItem {
  pin: string;
  serial: string;
  exam: string;
}

export interface VtuOrderRecord {
  id: string;
  reference: string;
  providerTransactionId?: string;
  providerReference?: string;
  userId: string;
  userEmail: string;
  userName: string;
  userTier: 'agent' | 'user';
  serviceType: VtuServiceType;
  serviceLabel: string;
  providerName: string;
  target: string; // phone, smartcard, meter, account id, betting id, sender id, social link
  planLabel: string;
  quantity: number;
  providerCost: number;
  amountCharged: number;
  profit: number;
  status: VtuOrderStatus;
  refunded: boolean;
  message: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
  lastRequeryAtMs?: number;
  meta?: {
    customerName?: string;
    customerAddress?: string;
    meterType?: 'prepaid' | 'postpaid';
    meterToken?: string;
    units?: string;
    subscriptionType?: 'renew' | 'change';
    vouchers?: VtuRechargeVoucherItem[];
    educationPins?: VtuEducationPinItem[];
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

export interface VtuPersistedConfig {
  lowBalanceThreshold: number;
  smsUnitCost: number;
  serviceMargins: Record<VtuServiceType, VtuServiceMarginRule>;
  planOverrides: VtuPlanMarginOverride[];
  endpoints: Partial<VtuEndpointConfig>;
}

export interface VtuDataPlanCatalogItem {
  id: string;
  network: 'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE';
  planType: 'SME' | 'CORPORATE GIFTING' | 'GIFTING' | 'DIRECT';
  badgeType?: 'SME' | 'GIFTING' | 'CGIFTING' | 'DATATRANSFER';
  sizeLabel?: string;
  name: string;
  validity: string;
  providerCost: number;
}

export interface VtuCablePlanCatalogItem {
  id: string;
  provider: 'DSTV' | 'GOTV' | 'STARTIMES' | 'SHOWMAX';
  name: string;
  providerCost: number;
}

export interface VtuIspPlanCatalogItem {
  id: string;
  provider: 'SMILE' | 'SPECTRANET';
  name: string;
  validity: string;
  providerCost: number;
}

export interface VtuEducationCatalogItem {
  id: string;
  exam: 'WAEC' | 'NECO' | 'NABTEB' | 'NBAIS';
  name: string;
  providerCost: number;
}

export interface VtuMarketingServiceItem {
  id: string;
  platform: string;
  category: string;
  name: string;
  ratePer1000: number; // provider cost per 1000 units in NGN
  minQty: number;
  maxQty: number;
  description?: string;
}

export interface VtuHostUser {
  id: string;
  name: string;
  email: string;
  walletBalance: number;
  transactions: Array<{
    id: string;
    reference: string;
    type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
    description: string;
    amount: number;
    status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
    timestamp: string;
  }>;
}

export interface VtuRouteDeps {
  requireVerifiedPortalAuth: (req: Request, res: Response, next: NextFunction) => void | Promise<void>;
  requireAdminAuth: (req: Request, res: Response, next: NextFunction) => void | Promise<void>;
  verifyUserTransactionPin: (req: Request, res: Response, user: VtuHostUser) => boolean;
  checkRateLimit: (key: string) => boolean;
  isBlockedHost: (hostname: string) => boolean;
  getUserByEmail: (email: string) => VtuHostUser | undefined;
  getUserTier: (email: string) => 'agent' | 'user';
  syncAgentFromUser: (user: VtuHostUser) => void;
  savePortalState: () => void;
  formatNowTimestamp: () => string;
  debitWalletAtomic: (params: {
    user: VtuHostUser;
    amountNgn: number;
    reference: string;
    serviceId: string;
    description: string;
    status?: 'PAID' | 'COMPLETED';
  }) => Promise<{
    ok: boolean;
    error?: string;
    walletBalance: number;
    transaction: VtuHostUser['transactions'][number] | null;
  }>;
  creditWalletAtomic: (params: {
    user: VtuHostUser;
    amountNgn: number;
    reference: string;
    serviceId: string;
    description: string;
    txKind: 'WALLET_REFUND';
    status?: 'REFUNDED' | 'PAID';
  }) => Promise<{
    ok: boolean;
    error?: string;
    walletBalance: number;
    transaction: VtuHostUser['transactions'][number] | null;
  }>;
}

export const ALL_38_BETTING_PROVIDERS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'bet9ja', name: 'Bet9ja' },
  { id: 'sportybet', name: 'SportyBet' },
  { id: '1xbet', name: '1xBet' },
  { id: 'betking', name: 'BetKing' },
  { id: 'betway', name: 'BetWay' },
  { id: 'msport', name: 'MSport' },
  { id: 'nairabet', name: 'NairaBet' },
  { id: 'merrybet', name: 'MerryBet' },
  { id: 'bangbet', name: 'BangBet' },
  { id: 'betpawa', name: 'BetPawa' },
  { id: 'paripesa', name: 'PariPesa' },
  { id: 'melbet', name: 'MelBet' },
  { id: '22bet', name: '22Bet' },
  { id: 'accessbet', name: 'AccessBet' },
  { id: 'betwinner', name: 'BetWinner' },
  { id: 'linebet', name: 'LineBet' },
  { id: 'helabet', name: 'HelaBet' },
  { id: 'livescorebet', name: 'LiveScore Bet' },
  { id: 'easywin', name: 'EasyWin' },
  { id: 'cloudbet', name: 'CloudBet' },
  { id: 'supabets', name: 'Supabets' },
  { id: 'wazobet', name: 'WazoBet' },
  { id: 'yangasport', name: 'YangaSport' },
  { id: 'mozzartbet', name: 'MozzartBet' },
  { id: 'starbet', name: 'StarBet' },
  { id: 'surebet247', name: 'SureBet247' },
  { id: 'betbonanza', name: 'BetBonanza' },
  { id: 'betbaba', name: 'BetBaba' },
  { id: 'hallabet', name: 'HallaBet' },
  { id: 'frapapa', name: 'Frapapa' },
  { id: 'zealotbet', name: 'ZealotBet' },
  { id: 'lionsbet', name: 'LionsBet' },
  { id: 'nairamillion', name: 'NairaMillion' },
  { id: 'premierbet', name: 'PremierBet' },
  { id: 'winnersgoldenbet', name: 'Winners Golden Bet' },
  { id: 'afribet', name: 'AfriBet' },
  { id: 'koretbet', name: 'KoretBet' },
  { id: 'konfambet', name: 'KonfamBet' },
];

export const NIGERIAN_DISCOS: ReadonlyArray<{ id: string; code: string; name: string }> = [
  { id: 'ikeja-electric', code: 'IKEDC', name: 'Ikeja Electric (IKEDC)' },
  { id: 'eko-electric', code: 'EKEDC', name: 'Eko Electric (EKEDC)' },
  { id: 'abuja-electric', code: 'AEDC', name: 'Abuja Electric (AEDC)' },
  { id: 'ibadan-electric', code: 'IBEDC', name: 'Ibadan Electric (IBEDC)' },
  { id: 'enugu-electric', code: 'EEDC', name: 'Enugu Electric (EEDC)' },
  { id: 'portharcourt-electric', code: 'PHED', name: 'Port Harcourt Electric (PHED)' },
  { id: 'kano-electric', code: 'KEDCO', name: 'Kano Electric (KEDCO)' },
  { id: 'kaduna-electric', code: 'KAEDCO', name: 'Kaduna Electric (KAEDCO)' },
  { id: 'jos-electric', code: 'JEDC', name: 'Jos Electric (JEDC)' },
  { id: 'benin-electric', code: 'BEDC', name: 'Benin Electric (BEDC)' },
  { id: 'yola-electric', code: 'YEDC', name: 'Yola Electric (YEDC)' },
];

export const DEFAULT_DATA_PLANS: VtuDataPlanCatalogItem[] = [
  // MTN
  { id: 'mtn-sme-500mb', network: 'MTN', planType: 'SME', name: 'MTN 500MB SME', validity: '30 Days', providerCost: 130 },
  { id: 'mtn-sme-1gb', network: 'MTN', planType: 'SME', name: 'MTN 1GB SME', validity: '30 Days', providerCost: 255 },
  { id: 'mtn-sme-2gb', network: 'MTN', planType: 'SME', name: 'MTN 2GB SME', validity: '30 Days', providerCost: 510 },
  { id: 'mtn-sme-5gb', network: 'MTN', planType: 'SME', name: 'MTN 5GB SME', validity: '30 Days', providerCost: 1275 },
  { id: 'mtn-cg-1gb', network: 'MTN', planType: 'CORPORATE GIFTING', name: 'MTN 1GB Corporate', validity: '30 Days', providerCost: 270 },
  { id: 'mtn-cg-3gb', network: 'MTN', planType: 'CORPORATE GIFTING', name: 'MTN 3GB Corporate', validity: '30 Days', providerCost: 810 },
  { id: 'mtn-cg-10gb', network: 'MTN', planType: 'CORPORATE GIFTING', name: 'MTN 10GB Corporate', validity: '30 Days', providerCost: 2650 },
  { id: 'mtn-gift-1.5gb', network: 'MTN', planType: 'GIFTING', name: 'MTN 1.5GB Monthly Gifting', validity: '30 Days', providerCost: 980 },
  { id: 'mtn-direct-4.5gb', network: 'MTN', planType: 'DIRECT', name: 'MTN 4.5GB Direct Monthly', validity: '30 Days', providerCost: 1950 },
  // AIRTEL
  { id: 'airtel-cg-500mb', network: 'AIRTEL', planType: 'CORPORATE GIFTING', name: 'Airtel 500MB Corporate', validity: '30 Days', providerCost: 145 },
  { id: 'airtel-cg-1gb', network: 'AIRTEL', planType: 'CORPORATE GIFTING', name: 'Airtel 1GB Corporate', validity: '30 Days', providerCost: 280 },
  { id: 'airtel-cg-2gb', network: 'AIRTEL', planType: 'CORPORATE GIFTING', name: 'Airtel 2GB Corporate', validity: '30 Days', providerCost: 560 },
  { id: 'airtel-cg-5gb', network: 'AIRTEL', planType: 'CORPORATE GIFTING', name: 'Airtel 5GB Corporate', validity: '30 Days', providerCost: 1400 },
  { id: 'airtel-sme-1gb', network: 'AIRTEL', planType: 'SME', name: 'Airtel 1GB SME', validity: '30 Days', providerCost: 275 },
  { id: 'airtel-gift-3gb', network: 'AIRTEL', planType: 'GIFTING', name: 'Airtel 3GB Gifting', validity: '30 Days', providerCost: 1450 },
  { id: 'airtel-direct-10gb', network: 'AIRTEL', planType: 'DIRECT', name: 'Airtel 10GB Direct', validity: '30 Days', providerCost: 2900 },
  // GLO
  { id: 'glo-cg-500mb', network: 'GLO', planType: 'CORPORATE GIFTING', name: 'Glo 500MB Corporate', validity: '30 Days', providerCost: 135 },
  { id: 'glo-cg-1gb', network: 'GLO', planType: 'CORPORATE GIFTING', name: 'Glo 1GB Corporate', validity: '30 Days', providerCost: 260 },
  { id: 'glo-cg-2gb', network: 'GLO', planType: 'CORPORATE GIFTING', name: 'Glo 2GB Corporate', validity: '30 Days', providerCost: 520 },
  { id: 'glo-cg-5gb', network: 'GLO', planType: 'CORPORATE GIFTING', name: 'Glo 5GB Corporate', validity: '30 Days', providerCost: 1300 },
  { id: 'glo-sme-1gb', network: 'GLO', planType: 'SME', name: 'Glo 1GB SME', validity: '30 Days', providerCost: 250 },
  { id: 'glo-gift-3.9gb', network: 'GLO', planType: 'GIFTING', name: 'Glo 3.9GB Gifting', validity: '30 Days', providerCost: 980 },
  { id: 'glo-direct-7.5gb', network: 'GLO', planType: 'DIRECT', name: 'Glo 7.5GB Direct', validity: '30 Days', providerCost: 1950 },
  // 9MOBILE
  { id: '9mobile-cg-500mb', network: '9MOBILE', planType: 'CORPORATE GIFTING', name: '9Mobile 500MB Corporate', validity: '30 Days', providerCost: 120 },
  { id: '9mobile-cg-1gb', network: '9MOBILE', planType: 'CORPORATE GIFTING', name: '9Mobile 1GB Corporate', validity: '30 Days', providerCost: 210 },
  { id: '9mobile-cg-2gb', network: '9MOBILE', planType: 'CORPORATE GIFTING', name: '9Mobile 2GB Corporate', validity: '30 Days', providerCost: 420 },
  { id: '9mobile-sme-1gb', network: '9MOBILE', planType: 'SME', name: '9Mobile 1GB SME', validity: '30 Days', providerCost: 200 },
  { id: '9mobile-gift-1.5gb', network: '9MOBILE', planType: 'GIFTING', name: '9Mobile 1.5GB Gifting', validity: '30 Days', providerCost: 950 },
  { id: '9mobile-direct-4.5gb', network: '9MOBILE', planType: 'DIRECT', name: '9Mobile 4.5GB Direct', validity: '30 Days', providerCost: 1900 },
];

export const DEFAULT_CABLE_PLANS: VtuCablePlanCatalogItem[] = [
  { id: 'dstv-padi', provider: 'DSTV', name: 'DStv Padi', providerCost: 3600 },
  { id: 'dstv-yanga', provider: 'DSTV', name: 'DStv Yanga', providerCost: 5100 },
  { id: 'dstv-confam', provider: 'DSTV', name: 'DStv Confam', providerCost: 9300 },
  { id: 'dstv-compact', provider: 'DSTV', name: 'DStv Compact', providerCost: 15700 },
  { id: 'dstv-compact-plus', provider: 'DSTV', name: 'DStv Compact Plus', providerCost: 25000 },
  { id: 'dstv-premium', provider: 'DSTV', name: 'DStv Premium', providerCost: 37000 },
  { id: 'gotv-smallie', provider: 'GOTV', name: 'GOtv Smallie (Monthly)', providerCost: 1575 },
  { id: 'gotv-jinja', provider: 'GOTV', name: 'GOtv Jinja', providerCost: 3300 },
  { id: 'gotv-jolli', provider: 'GOTV', name: 'GOtv Jolli', providerCost: 4850 },
  { id: 'gotv-max', provider: 'GOTV', name: 'GOtv Max', providerCost: 7200 },
  { id: 'gotv-supa', provider: 'GOTV', name: 'GOtv Supa', providerCost: 9600 },
  { id: 'gotv-supa-plus', provider: 'GOTV', name: 'GOtv Supa Plus', providerCost: 15700 },
  { id: 'startimes-nova', provider: 'STARTIMES', name: 'Startimes Nova (Monthly)', providerCost: 1700 },
  { id: 'startimes-basic', provider: 'STARTIMES', name: 'Startimes Basic (Monthly)', providerCost: 3300 },
  { id: 'startimes-smart', provider: 'STARTIMES', name: 'Startimes Smart (Monthly)', providerCost: 4200 },
  { id: 'startimes-classic', provider: 'STARTIMES', name: 'Startimes Classic (Monthly)', providerCost: 5000 },
  { id: 'startimes-super', provider: 'STARTIMES', name: 'Startimes Super (Monthly)', providerCost: 8200 },
  { id: 'showmax-mobile', provider: 'SHOWMAX', name: 'Showmax Entertainment Mobile', providerCost: 1600 },
  { id: 'showmax-all', provider: 'SHOWMAX', name: 'Showmax Entertainment All Devices', providerCost: 3500 },
  { id: 'showmax-pl-mobile', provider: 'SHOWMAX', name: 'Showmax Premier League Mobile', providerCost: 3200 },
];

export const DEFAULT_ISP_PLANS: VtuIspPlanCatalogItem[] = [
  { id: 'smile-1.5gb', provider: 'SMILE', name: 'Smile 1.5GB Bigga', validity: '30 Days', providerCost: 1000 },
  { id: 'smile-3gb', provider: 'SMILE', name: 'Smile 3GB Bigga', validity: '30 Days', providerCost: 1500 },
  { id: 'smile-5gb', provider: 'SMILE', name: 'Smile 5GB Bigga', validity: '30 Days', providerCost: 2000 },
  { id: 'smile-10gb', provider: 'SMILE', name: 'Smile 10GB Bigga', validity: '30 Days', providerCost: 3500 },
  { id: 'smile-20gb', provider: 'SMILE', name: 'Smile 20GB Bigga', validity: '30 Days', providerCost: 6000 },
  { id: 'smile-unlimited-lite', provider: 'SMILE', name: 'Smile UnlimitedLite', validity: '30 Days', providerCost: 15000 },
  { id: 'spectranet-5gb', provider: 'SPECTRANET', name: 'Spectranet 5GB Monthly', validity: '30 Days', providerCost: 2500 },
  { id: 'spectranet-10gb', provider: 'SPECTRANET', name: 'Spectranet 10GB Monthly', validity: '30 Days', providerCost: 4500 },
  { id: 'spectranet-25gb', provider: 'SPECTRANET', name: 'Spectranet 25GB Unified', validity: '30 Days', providerCost: 8000 },
  { id: 'spectranet-50gb', provider: 'SPECTRANET', name: 'Spectranet 50GB Unified', validity: '30 Days', providerCost: 13000 },
  { id: 'spectranet-unlimited', provider: 'SPECTRANET', name: 'Spectranet Unlimited Gold', validity: '30 Days', providerCost: 20000 },
];

export const DEFAULT_EDUCATION_ITEMS: VtuEducationCatalogItem[] = [
  { id: 'waec-result', exam: 'WAEC', name: 'WAEC Result Checker', providerCost: 5100 },
  { id: 'neco-result', exam: 'NECO', name: 'NECO Result Checker', providerCost: 2350 },
  { id: 'nabteb-result', exam: 'NABTEB', name: 'NABTEB Result Checker', providerCost: 850 },
  { id: 'nbais-result', exam: 'NBAIS', name: 'NBAIS Result Checker', providerCost: 1100 },
];

export const DEFAULT_MARKETING_SERVICES: VtuMarketingServiceItem[] = [
  {
    id: 'ig-followers-hq',
    platform: 'Instagram',
    category: 'Instagram Followers',
    name: 'Instagram Real/HQ Followers (Non-Drop 30d Refill)',
    ratePer1000: 2200,
    minQty: 100,
    maxQty: 100000,
    description: 'High retention global followers with automatic refill.',
  },
  {
    id: 'ig-likes-fast',
    platform: 'Instagram',
    category: 'Instagram Likes',
    name: 'Instagram Instant Post & Reel Likes',
    ratePer1000: 750,
    minQty: 50,
    maxQty: 50000,
  },
  {
    id: 'ig-reel-views',
    platform: 'Instagram',
    category: 'Instagram Views',
    name: 'Instagram Reels High-Speed Views',
    ratePer1000: 420,
    minQty: 100,
    maxQty: 500000,
  },
  {
    id: 'tt-followers-hq',
    platform: 'TikTok',
    category: 'TikTok Followers',
    name: 'TikTok Active Followers (30d Refill)',
    ratePer1000: 2800,
    minQty: 100,
    maxQty: 100000,
  },
  {
    id: 'tt-views-instant',
    platform: 'TikTok',
    category: 'TikTok Views',
    name: 'TikTok Instant Video Views',
    ratePer1000: 280,
    minQty: 500,
    maxQty: 1000000,
  },
  {
    id: 'tt-likes-hq',
    platform: 'TikTok',
    category: 'TikTok Likes',
    name: 'TikTok Video Likes (Fast Start)',
    ratePer1000: 950,
    minQty: 100,
    maxQty: 100000,
  },
  {
    id: 'yt-views-hr',
    platform: 'YouTube',
    category: 'YouTube Views',
    name: 'YouTube High-Retention Views (Monetizable)',
    ratePer1000: 3200,
    minQty: 200,
    maxQty: 200000,
  },
  {
    id: 'yt-subs-real',
    platform: 'YouTube',
    category: 'YouTube Subscribers',
    name: 'YouTube Channel Subscribers (Non-Drop)',
    ratePer1000: 14500,
    minQty: 50,
    maxQty: 10000,
  },
  {
    id: 'fb-page-followers',
    platform: 'Facebook',
    category: 'Facebook Page Followers',
    name: 'Facebook Page Likes + Followers (30d Refill)',
    ratePer1000: 2600,
    minQty: 100,
    maxQty: 100000,
  },
  {
    id: 'x-followers-hq',
    platform: 'X (Twitter)',
    category: 'X Followers',
    name: 'X (Twitter) HQ Followers',
    ratePer1000: 4500,
    minQty: 100,
    maxQty: 50000,
  },
  {
    id: 'tg-channel-members',
    platform: 'Telegram',
    category: 'Telegram Members',
    name: 'Telegram Channel / Group Members (Non-Drop)',
    ratePer1000: 2100,
    minQty: 100,
    maxQty: 100000,
  },
  {
    id: 'audiomack-plays',
    platform: 'Audiomack',
    category: 'Audiomack Streams',
    name: 'Audiomack Track Streams (Nigeria / Global)',
    ratePer1000: 1800,
    minQty: 500,
    maxQty: 500000,
  },
];

export const RECHARGE_PIN_LOAD_CODES: Record<string, string> = {
  MTN: '*311*PIN#',
  GLO: '*311*PIN#',
  AIRTEL: '*311*PIN#',
  '9MOBILE': '*311*PIN#',
};

export function createDefaultVtuConfig(): VtuPersistedConfig {
  return {
    lowBalanceThreshold: 20000,
    smsUnitCost: 4.5,
    serviceMargins: {
      airtime: {
        serviceType: 'airtime',
        label: 'Airtime Top-Up',
        markupType: 'percent',
        userMarkup: 0,
        agentMarkup: -1.5, // small agent discount or custom markup
        enabled: true,
      },
      data: {
        serviceType: 'data',
        label: 'Data Bundles',
        markupType: 'fixed',
        userMarkup: 25,
        agentMarkup: 10,
        enabled: true,
      },
      cable: {
        serviceType: 'cable',
        label: 'Cable TV Subscriptions',
        markupType: 'fixed',
        userMarkup: 100,
        agentMarkup: 50,
        enabled: true,
      },
      recharge_pin: {
        serviceType: 'recharge_pin',
        label: 'Recharge PINs (Vouchers)',
        markupType: 'percent',
        userMarkup: 1,
        agentMarkup: 0,
        enabled: true,
      },
      electricity: {
        serviceType: 'electricity',
        label: 'Electricity Bill Payment',
        markupType: 'fixed',
        userMarkup: 100,
        agentMarkup: 50,
        enabled: true,
      },
      education: {
        serviceType: 'education',
        label: 'Education Result Checker PINs',
        markupType: 'fixed',
        userMarkup: 150,
        agentMarkup: 80,
        enabled: true,
      },
      isp: {
        serviceType: 'isp',
        label: 'ISP Top-Ups (Smile / Spectranet)',
        markupType: 'fixed',
        userMarkup: 100,
        agentMarkup: 50,
        enabled: true,
      },
      betting: {
        serviceType: 'betting',
        label: 'Betting Wallet Funding',
        markupType: 'fixed',
        userMarkup: 50,
        agentMarkup: 30,
        enabled: true,
      },
      bulk_sms: {
        serviceType: 'bulk_sms',
        label: 'Bulk SMS',
        markupType: 'percent',
        userMarkup: 20,
        agentMarkup: 10,
        enabled: true,
      },
      marketing: {
        serviceType: 'marketing',
        label: 'Marketing Hub (Social Growth)',
        markupType: 'percent',
        userMarkup: 25,
        agentMarkup: 15,
        enabled: true,
      },
    },
    planOverrides: [],
    endpoints: {},
  };
}

export interface VtuSettlementBridge {
  invalidateCatalogCaches: () => void;
  upsertCatalogueChanges?: (rawChanges: unknown[]) => Promise<{ updatedCount: number }>;
  settleByProviderOrClientReference: (params: {
    reference: string;
    status: VtuOrderStatus;
    message?: string;
    lateToken?: string;
  }) => Promise<{ handled: boolean; refunded: boolean }>;
}

let activeSettlementBridge: VtuSettlementBridge | null = null;

export function getVtuSettlementBridge(): VtuSettlementBridge | null {
  return activeSettlementBridge;
}

// Persisted module state (hydrated & saved via server.ts savePortalState/loadPortalState)
export const vtuOrders: VtuOrderRecord[] = [];
export let vtuConfig: VtuPersistedConfig = createDefaultVtuConfig();

export function hydrateVtuState(
  loadedOrders?: VtuOrderRecord[],
  loadedConfig?: Partial<VtuPersistedConfig>
): void {
  if (Array.isArray(loadedOrders)) {
    vtuOrders.length = 0;
    vtuOrders.push(...loadedOrders.slice(0, 2000));
  }
  if (loadedConfig && typeof loadedConfig === 'object') {
    const defaults = createDefaultVtuConfig();
    vtuConfig = {
      lowBalanceThreshold:
        typeof loadedConfig.lowBalanceThreshold === 'number' && loadedConfig.lowBalanceThreshold >= 0
          ? loadedConfig.lowBalanceThreshold
          : defaults.lowBalanceThreshold,
      smsUnitCost:
        typeof loadedConfig.smsUnitCost === 'number' && loadedConfig.smsUnitCost > 0
          ? loadedConfig.smsUnitCost
          : defaults.smsUnitCost,
      serviceMargins: {
        ...defaults.serviceMargins,
        ...(loadedConfig.serviceMargins || {}),
      },
      planOverrides: Array.isArray(loadedConfig.planOverrides) ? loadedConfig.planOverrides : [],
      endpoints:
        loadedConfig.endpoints && typeof loadedConfig.endpoints === 'object'
          ? { ...loadedConfig.endpoints }
          : {},
    };
  }
}

export function getVtuPersistedSnapshot(): {
  vtuOrders: VtuOrderRecord[];
  vtuConfig: VtuPersistedConfig;
} {
  return {
    vtuOrders: vtuOrders.slice(0, 2000),
    vtuConfig,
  };
}

// Live catalog cache (10-minute TTL, invalidated instantly by /api/vtu/webhook catalogue events)
interface CachedCatalog<T> {
  fetchedAt: number;
  source: 'live_api' | 'fallback';
  items: T[];
}

const CATALOG_TTL_MS = 10 * 60 * 1000;
let dataPlansCache: CachedCatalog<VtuDataPlanCatalogItem> | null = null;
let marketingCatalogCache: CachedCatalog<VtuMarketingServiceItem> | null = null;
let lastProviderBalanceSnapshot: {
  fetchedAt: number;
  balance: number | null;
  currency: string;
  rawStatus: string;
} | null = null;

let firestoreDataPriceOverridesCache: {
  fetchedAt: number;
  overrides: Record<string, number>;
} | null = null;

async function getServerDataPlanPriceOverrides(): Promise<Record<string, number>> {
  if (
    firestoreDataPriceOverridesCache &&
    Date.now() - firestoreDataPriceOverridesCache.fetchedAt < 45_000
  ) {
    return firestoreDataPriceOverridesCache.overrides;
  }
  try {
    const mod = await import('../src/services/dataPlansStore.js');
    const overrides = await mod.loadDataPlanPriceOverrides();
    firestoreDataPriceOverridesCache = { fetchedAt: Date.now(), overrides };
    return overrides;
  } catch {
    return firestoreDataPriceOverridesCache?.overrides || {};
  }
}

export function invalidateVtuCatalogCaches(): void {
  dataPlansCache = null;
  marketingCatalogCache = null;
  firestoreDataPriceOverridesCache = null;
}

export function getEffectiveVtuEndpoints(): VtuEndpointConfig {
  return resolveVtuEndpoints(vtuConfig.endpoints);
}

export function calculateVtuSellingPrice(
  serviceType: VtuServiceType,
  providerCost: number,
  tier: 'agent' | 'user',
  planKey?: string
): { providerCost: number; sellingPrice: number; profit: number; enabled: boolean } {
  const rule = vtuConfig.serviceMargins[serviceType] || createDefaultVtuConfig().serviceMargins[serviceType];
  const override = planKey
    ? vtuConfig.planOverrides.find((o) => o.planKey.toLowerCase() === planKey.toLowerCase())
    : undefined;

  const markupType = override ? override.markupType : rule.markupType;
  const markupVal = override
    ? tier === 'agent'
      ? override.agentMarkup
      : override.userMarkup
    : tier === 'agent'
      ? rule.agentMarkup
      : rule.userMarkup;

  let rawSelling = providerCost;
  if (markupType === 'percent') {
    rawSelling = providerCost + (providerCost * markupVal) / 100;
  } else {
    rawSelling = providerCost + markupVal;
  }

  // Never sell below 1 Naira
  const sellingPrice = Math.max(1, Math.round(rawSelling));
  const profit = Math.round((sellingPrice - providerCost) * 100) / 100;
  return {
    providerCost: Math.round(providerCost * 100) / 100,
    sellingPrice,
    profit,
    enabled: rule.enabled,
  };
}

function sanitizePayloadForLog(payload?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!payload) return undefined;
  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(payload)) {
    const lower = key.toLowerCase();
    if (
      lower.includes('pin') ||
      lower.includes('secret') ||
      lower.includes('token') ||
      lower.includes('key') ||
      lower.includes('password') ||
      lower.includes('authorization')
    ) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

const PURCHASE_ENDPOINT_KEYS = new Set<keyof VtuEndpointConfig>([
  'airtime',
  'dataPurchase',
  'cablePurchase',
  'rechargePin',
  'electricityPurchase',
  'educationPurchase',
  'ispPurchase',
  'bettingPurchase',
  'bulkSmsSend',
  'marketingOrder',
]);

export async function callPartnerVtuApi(
  endpointKey: keyof VtuEndpointConfig,
  options: {
    method?: 'GET' | 'POST';
    payload?: Record<string, unknown>;
    query?: Record<string, string>;
    timeoutMs?: number;
    reference?: string;
    idempotencyKey?: string;
    silentOnError?: boolean;
  },
  isBlockedHost: (hostname: string) => boolean
): Promise<{
  ok: boolean;
  configured: boolean;
  missingEnv?: boolean;
  httpStatus: number;
  json: Record<string, unknown>;
  path?: string;
  requestUrl?: string;
  rawBody?: string;
  timedOut?: boolean;
  networkError?: boolean;
}> {
  const endpoints = getEffectiveVtuEndpoints();
  const pathStr = endpoints[endpointKey];
  const isPurchase = PURCHASE_ENDPOINT_KEYS.has(endpointKey);

  return callBigisubApi(
    pathStr,
    {
      method: options.method || 'POST',
      payload: options.payload,
      query: options.query,
      timeoutMs: options.timeoutMs ?? 25000,
      reference: options.reference || options.idempotencyKey,
      idempotencyKey: options.idempotencyKey,
      requirePin: isPurchase,
      injectPin: isPurchase,
      silentOnError: options.silentOnError,
    },
    isBlockedHost
  );
}

function normalizeProviderOrderStatus(json: Record<string, unknown>, httpOk: boolean): VtuOrderStatus {
  if (!httpOk) return 'failed';
  if (json.success === false || json.status === false) return 'failed';

  const nestedData =
    json.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : null;
  const rawStatus = String(
    json.status ?? nestedData?.status ?? json.Status ?? nestedData?.Status ?? ''
  )
    .trim()
    .toLowerCase();

  if (['failed', 'fail', 'error', 'reversed', 'refunded', 'cancelled', 'canceled', 'rejected'].includes(rawStatus)) {
    return 'failed';
  }
  if (['pending', 'processing', 'queued', 'initiated', 'in_progress'].includes(rawStatus)) {
    return 'pending';
  }
  if (['success', 'successful', 'completed', 'delivered', 'ok', 'true', 'approved'].includes(rawStatus) || json.success === true) {
    return 'success';
  }
  return httpOk ? 'success' : 'failed';
}

function extractFirstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  const nested = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  for (const k of keys) {
    const v = obj[k] ?? nested?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

function extractNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  const nested = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  const userObj = obj.user && typeof obj.user === 'object' ? (obj.user as Record<string, unknown>) : null;
  for (const k of keys) {
    const raw = obj[k] ?? nested?.[k] ?? userObj?.[k];
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string') {
      const cleaned = Number(raw.replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(cleaned)) return cleaned;
    }
  }
  return null;
}

function formatBigisubSizeLabel(
  rec: Record<string, unknown>,
  costNgn: number
): string {
  const explicitUnit = String(
    rec.size_unit ?? rec.unit ?? rec.data_unit ?? rec.volume_unit ?? ''
  )
    .trim()
    .toUpperCase();
  const rawSize = String(
    rec.size ?? rec.data_size ?? rec.plan_size ?? rec.plan_volume ?? rec.plan ?? ''
  ).trim();

  if (!rawSize) return '';
  if (/(?:MB|GB|TB)\b/i.test(rawSize)) {
    return rawSize.replace(/\s+/g, '').toUpperCase();
  }
  if (explicitUnit === 'MB' || explicitUnit === 'GB' || explicitUnit === 'TB') {
    return `${rawSize}${explicitUnit}`;
  }

  // Bigisub v2.2 returns bare numeric sizes (e.g. "20", "500", "1", "1.5", "10")
  const num = Number(rawSize);
  if (Number.isFinite(num) && num > 0) {
    // Check plan_volume if present (e.g. "1536MB")
    const volStr = String(rec.plan_volume ?? '').trim().toUpperCase();
    if (/^\d+(?:\.\d+)?\s*MB$/.test(volStr)) {
      const mbVal = parseFloat(volStr);
      if (mbVal >= 1000) {
        const gbVal = Math.round((mbVal / 1024) * 100) / 100;
        return `${gbVal}GB`;
      }
      return `${Math.round(mbVal)}MB`;
    }
    // Heuristic aligned with Nigerian telecom bundle tiers:
    // Decimal values (0.5, 1.5, 2.5, 3.2) are GB; >= 100 (110, 200, 500, 750) are MB unless cost >= ₦25,000;
    // Small integers 15..99 with low cost (< ₦280) are MB (20MB, 40MB, 45MB, 75MB)
    if (!Number.isInteger(num)) {
      return `${num}GB`;
    }
    if (num >= 100) {
      return costNgn >= 25000 ? `${num}GB` : `${num}MB`;
    }
    if (num >= 15 && costNgn < 280) {
      return `${num}MB`;
    }
    return `${num}GB`;
  }
  return rawSize.toUpperCase();
}

function normalizeSizeToMb(sizeText: string): number | null {
  const m = sizeText.trim().toUpperCase().match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)?/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = m[2] || '';
  if (unit === 'TB') return val * 1024 * 1024;
  if (unit === 'GB') return val * 1024;
  if (unit === 'MB') return val;
  return val;
}

function parseLiveDataPlans(json: Record<string, unknown>): VtuDataPlanCatalogItem[] {
  const collected: Array<{ rec: Record<string, unknown>; fallbackNet?: string }> = [];

  const pushArray = (arr: unknown[], fallbackNet?: string) => {
    for (const item of arr) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        collected.push({ rec: item as Record<string, unknown>, fallbackNet });
      }
    }
  };

  if (Array.isArray(json.plans)) pushArray(json.plans);
  else if (Array.isArray(json.data_plans)) pushArray(json.data_plans);
  else if (Array.isArray(json.results)) pushArray(json.results);
  else if (Array.isArray(json.data)) pushArray(json.data);
  else if (json.data && typeof json.data === 'object') {
    const dataObj = json.data as Record<string, unknown>;
    if (Array.isArray(dataObj.plans)) pushArray(dataObj.plans);
    else if (Array.isArray(dataObj.data_plans)) pushArray(dataObj.data_plans);
    else {
      for (const [k, v] of Object.entries(dataObj)) {
        if (Array.isArray(v)) pushArray(v, k);
      }
    }
  } else {
    for (const [k, v] of Object.entries(json)) {
      if (Array.isArray(v)) pushArray(v, k);
    }
  }

  const parsed: VtuDataPlanCatalogItem[] = [];
  for (const { rec, fallbackNet } of collected) {
    if (rec.plan_disabled === true || rec.disabled === true || rec.active === false) {
      continue;
    }
    const rawNet = String(
      rec.network_name || rec.plan_network || rec.network || rec.network_id || fallbackNet || ''
    )
      .trim()
      .toUpperCase();
    // Bigisub API v2.2 network IDs: 1 = MTN, 2 = GLO, 3 = AIRTEL, 4 = 9MOBILE
    const network: VtuDataPlanCatalogItem['network'] =
      rawNet === '3' || rawNet.includes('AIRTEL')
        ? 'AIRTEL'
        : rawNet === '2' || rawNet.includes('GLO')
          ? 'GLO'
          : rawNet === '4' || rawNet.includes('9MOBILE') || rawNet.includes('ETISALAT')
            ? '9MOBILE'
            : 'MTN';
    const rawType = String(
      rec.plantype || rec.plan_type || rec.type || rec.category || 'SME'
    ).toUpperCase();
    const planType: VtuDataPlanCatalogItem['planType'] =
      rawType.includes('CORPORATE') || rawType.includes('CG')
        ? 'CORPORATE GIFTING'
        : rawType.includes('DIRECT') || rawType.includes('TRANSFER')
          ? 'DIRECT'
          : rawType.includes('GIFT')
            ? 'GIFTING'
            : 'SME';
    const badgeType: VtuDataPlanCatalogItem['badgeType'] =
      planType === 'CORPORATE GIFTING'
        ? 'CGIFTING'
        : planType === 'DIRECT'
          ? 'DATATRANSFER'
          : planType === 'GIFTING'
            ? 'GIFTING'
            : 'SME';
    const cost = Number(rec.amount ?? rec.plan_amount ?? rec.price ?? rec.cost ?? 0);
    const id = String(rec.id ?? rec.dataplan_id ?? rec.plan_id ?? rec.variation_code ?? '').trim();
    const sizeLabel = formatBigisubSizeLabel(rec, cost);
    const name = String(
      rec.name ??
        rec.plan_name ??
        (sizeLabel ? `${network} ${sizeLabel} ${badgeType}` : `${network} ${badgeType}`)
    ).trim();
    const validity = String(rec.validity ?? rec.month_validate ?? rec.duration ?? '30 Days').trim();
    if (id && Number.isFinite(cost) && cost > 0) {
      parsed.push({ id, network, planType, badgeType, sizeLabel: sizeLabel || name, name, validity, providerCost: cost });
    }
  }
  return parsed;
}

function resolveLiveBigisubPlan(
  liveItems: VtuDataPlanCatalogItem[],
  network: DataNetworkId,
  curatedPlan: {
    size: string;
    price: number;
    validity: string;
    type: 'SME' | 'GIFTING' | 'CGIFTING' | 'DATATRANSFER';
  }
): VtuDataPlanCatalogItem | null {
  const netItems = liveItems.filter((item) => item.network === network && /^\d+$/.test(item.id));
  if (netItems.length === 0) return null;

  const targetMb = normalizeSizeToMb(curatedPlan.size);
  const targetNumMatch = curatedPlan.size.match(/(\d+(?:\.\d+)?)/);
  const targetNum = targetNumMatch ? targetNumMatch[1] : '';
  const targetProviderType = mapPlanBadgeToProviderPlanType(curatedPlan.type);
  const targetValNorm = curatedPlan.validity.toLowerCase().replace(/[^a-z0-9]/g, '');
  const wantsWhatsapp = targetValNorm.includes('whatsapp');

  let best: { item: VtuDataPlanCatalogItem; score: number } | null = null;
  for (const item of netItems) {
    let score = 0;
    const itemSizeStr = item.sizeLabel || item.name;
    const itemMb = normalizeSizeToMb(itemSizeStr);
    const itemNumMatch = itemSizeStr.match(/(\d+(?:\.\d+)?)/);
    const itemNum = itemNumMatch ? itemNumMatch[1] : '';

    if (targetMb !== null && itemMb !== null) {
      const ratio = Math.min(targetMb, itemMb) / Math.max(targetMb, itemMb);
      if (ratio >= 0.96) score += 60;
      else if (ratio >= 0.85) score += 25;
      else continue; // size mismatch — skip
    } else if (targetNum && itemNum === targetNum) {
      score += 45;
    } else {
      continue;
    }

    if (item.planType === targetProviderType || item.badgeType === curatedPlan.type) {
      score += 30;
    }

    const priceDiff = Math.abs(item.providerCost - curatedPlan.price);
    if (priceDiff === 0) score += 40;
    else if (priceDiff <= 10) score += 28;
    else if (priceDiff <= 35) score += 15;
    else if (priceDiff <= 100) score += 5;

    const itemValNorm = item.validity.toLowerCase().replace(/[^a-z0-9]/g, '');
    const itemHasWhatsapp = itemValNorm.includes('whatsapp') || itemValNorm.includes('whats');
    if (wantsWhatsapp === itemHasWhatsapp) {
      score += 18;
    } else {
      score -= 15;
    }
    if (targetValNorm && itemValNorm && (itemValNorm.includes(targetValNorm) || targetValNorm.includes(itemValNorm))) {
      score += 12;
    }

    if (!best || score > best.score) {
      best = { item, score };
    }
  }

  return best && best.score >= 60 ? best.item : null;
}

function parseLiveMarketingServices(json: Record<string, unknown>): VtuMarketingServiceItem[] {
  const rawList = Array.isArray(json)
    ? json
    : Array.isArray(json.services)
      ? json.services
      : Array.isArray(json.data)
        ? json.data
        : [];

  const parsed: VtuMarketingServiceItem[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.service ?? rec.id ?? rec.service_id ?? '').trim();
    const name = String(rec.name ?? rec.title ?? '').trim();
    const category = String(rec.category ?? rec.group ?? 'Social Growth').trim();
    const rate = Number(rec.rate ?? rec.price_per_1000 ?? rec.price ?? 0);
    const minQty = Math.max(1, Number(rec.min ?? rec.min_qty ?? 10) || 10);
    const maxQty = Math.max(minQty, Number(rec.max ?? rec.max_qty ?? 100000) || 100000);
    if (id && name && Number.isFinite(rate) && rate > 0) {
      const catLower = category.toLowerCase();
      const platform = catLower.includes('instagram')
        ? 'Instagram'
        : catLower.includes('tiktok')
          ? 'TikTok'
          : catLower.includes('youtube')
            ? 'YouTube'
            : catLower.includes('facebook')
              ? 'Facebook'
              : catLower.includes('twitter') || catLower.includes(' x ')
                ? 'X (Twitter)'
                : catLower.includes('telegram')
                  ? 'Telegram'
                  : catLower.includes('spotify')
                    ? 'Spotify'
                    : catLower.includes('audiomack')
                      ? 'Audiomack'
                      : category.split(/\s+/)[0] || 'Social';
      parsed.push({
        id,
        platform,
        category,
        name,
        ratePer1000: rate,
        minQty,
        maxQty,
        description: typeof rec.description === 'string' ? rec.description : undefined,
      });
    }
  }
  return parsed;
}

export function registerVtuRoutes(app: Express, deps: VtuRouteDeps): void {
  const refundOrderIdempotent = async (
    order: VtuOrderRecord,
    reason: string
  ): Promise<VtuHostUser['transactions'][number] | null> => {
    if (order.refunded || refundedOrderRefs.has(order.reference)) return null;
    refundedOrderRefs.add(order.reference);
    order.refunded = true;
    order.status = 'failed';
    order.updatedAt = deps.formatNowTimestamp();
    order.message = reason;

    const user = deps.getUserByEmail(order.userEmail);
    if (!user) {
      deps.savePortalState();
      return null;
    }

    const origTx = user.transactions.find((t) => t.reference === order.reference);
    if (origTx) origTx.status = 'FAILED';

    const refundRef = `${order.reference}-RF`;
    const alreadyCredited = user.transactions.find((t) => t.reference === refundRef);
    if (alreadyCredited) {
      deps.syncAgentFromUser(user);
      deps.savePortalState();
      return alreadyCredited;
    }

    const refundRes = await deps.creditWalletAtomic({
      user,
      amountNgn: order.amountCharged,
      reference: refundRef,
      serviceId: `vtu_${order.serviceType}`,
      description: `Auto-Refund: ${order.serviceLabel} (${order.target})`,
      txKind: 'WALLET_REFUND',
      status: 'REFUNDED',
    });

    deps.syncAgentFromUser(user);
    deps.savePortalState();
    return refundRes.transaction;
  };

  const refundedOrderRefs = new Set<string>();

  async function settleOrderInFirestoreSafe(
    reference: string,
    status: VtuOrderStatus,
    message: string,
    providerReference?: string
  ): Promise<{
    found: boolean;
    transitioned: boolean;
    previousStatus?: string;
    userId?: string;
    amount?: number;
    reference: string;
  }> {
    try {
      const { settleVtuOrderInFirestore } = await import('../src/services/serverCloudRecords.js');
      return await settleVtuOrderInFirestore({
        reference,
        providerReference,
        status,
        message,
      });
    } catch (err) {
      console.warn('[VTU] Firestore settle warning:', err instanceof Error ? err.message : err);
      return { found: false, transitioned: false, reference };
    }
  }

  async function refundColdStartOrderOnce(
    canonicalRef: string,
    userId: string,
    amountNgn: number,
    sourceLabel: string
  ): Promise<boolean> {
    if (!userId || !Number.isFinite(amountNgn) || amountNgn <= 0) return false;
    if (refundedOrderRefs.has(canonicalRef)) return false;
    refundedOrderRefs.add(canonicalRef);
    try {
      const { atomicCreditCloudWallet } = await import('../src/services/cloudWallet.js');
      const res = await atomicCreditCloudWallet({
        userId,
        amountNgn,
        reference: `${canonicalRef}-RF`,
        serviceId: 'vtu_data_refund',
        description: `Auto-Refund (${sourceLabel}): ${canonicalRef}`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      return res.ok;
    } catch (err) {
      console.warn('[VTU] Cold-start refund warning:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  // Expose settlement bridge for optional webhook handler (without vtuService importing vtuWebhook)
  activeSettlementBridge = {
    invalidateCatalogCaches: () => invalidateVtuCatalogCaches(),
    upsertCatalogueChanges: async (rawChanges: unknown[]) => {
      const parsedChanges = parseLiveDataPlans({ data: rawChanges });
      if (parsedChanges.length === 0) {
        invalidateVtuCatalogCaches();
        return { updatedCount: 0 };
      }
      if (dataPlansCache && dataPlansCache.items.length > 0) {
        const byId = new Map<string, VtuDataPlanCatalogItem>();
        for (const item of dataPlansCache.items) {
          byId.set(item.id, item);
        }
        for (const changed of parsedChanges) {
          byId.set(changed.id, changed);
        }
        dataPlansCache = {
          fetchedAt: Date.now(),
          source: 'live_api',
          items: Array.from(byId.values()),
        };
      } else {
        dataPlansCache = null;
      }
      firestoreDataPriceOverridesCache = null;
      return { updatedCount: parsedChanges.length };
    },
    settleByProviderOrClientReference: async (params) => {
      const lookup = params.reference.trim();
      if (!lookup) return { handled: false, refunded: false };

      const order = vtuOrders.find(
        (o) =>
          o.providerTransactionId === lookup ||
          o.providerReference === lookup ||
          o.reference === lookup
      );
      const canonicalRef = order?.reference || lookup;
      const nextStatus: VtuOrderStatus = params.status;
      const msg = sanitizeVtuTextForClient(
        params.message,
        `3XHUB order settled: ${nextStatus.toUpperCase()}`
      );

      const fsRes = await settleOrderInFirestoreSafe(
        canonicalRef,
        nextStatus,
        msg,
        order?.providerTransactionId || order?.providerReference || lookup
      );

      if (nextStatus === 'failed') {
        if (order) {
          const rtx = await refundOrderIdempotent(order, msg);
          return { handled: true, refunded: Boolean(rtx) };
        }
        if (
          fsRes.transitioned &&
          fsRes.userId &&
          typeof fsRes.amount === 'number' &&
          fsRes.amount > 0
        ) {
          const refunded = await refundColdStartOrderOnce(
            fsRes.reference || canonicalRef,
            fsRes.userId,
            fsRes.amount,
            'Webhook'
          );
          return { handled: true, refunded };
        }
        return { handled: fsRes.found, refunded: false };
      }

      if (order) {
        order.status = nextStatus;
        order.updatedAt = deps.formatNowTimestamp();
        order.message = msg;
        if (params.lateToken && order.serviceType === 'electricity') {
          order.meta = { ...order.meta, meterToken: params.lateToken };
        }
        if (nextStatus === 'success') {
          const owner = deps.getUserByEmail(order.userEmail);
          if (owner) {
            const origTx = owner.transactions.find((t) => t.reference === order.reference);
            if (origTx && origTx.status === 'PAID') origTx.status = 'COMPLETED';
            deps.syncAgentFromUser(owner);
          }
        }
        deps.savePortalState();
        return { handled: true, refunded: false };
      }

      return { handled: fsRes.found, refunded: false };
    },
  };

  /**
   * Reconcile a single pending VTU order directly against Bigisub (NO webhook required).
   * - Enforces >= 30s cooldown between requeries of the same order.
   * - If providerTransactionId exists: POST /api/v2/anubis/transactions/{id}/requery/
   * - If missing: searches GET /api/v2/financial/transactions/?unique_element=<phone>&date_from=<YYYY-MM-DD>&limit=20
   *   matching on phone, amount, and Africa/Lagos timestamp; never retries the purchase.
   */
  async function reconcileOrder(
    order: VtuOrderRecord,
    options?: { force?: boolean }
  ): Promise<{
    updated: boolean;
    refunded: boolean;
    skipped?: string;
    order: VtuOrderRecord;
  }> {
    if (order.status !== 'pending') {
      return { updated: false, refunded: false, skipped: 'terminal_status', order };
    }

    const nowMs = Date.now();
    if (!options?.force && order.lastRequeryAtMs && nowMs - order.lastRequeryAtMs < 30_000) {
      return { updated: false, refunded: false, skipped: 'cooldown_30s', order };
    }

    const cfg = getBigisubConfig();
    if (!cfg.hasKey) {
      return { updated: false, refunded: false, skipped: 'missing_env', order };
    }

    order.lastRequeryAtMs = nowMs;

    const applyReconciledStatus = async (
      status: VtuOrderStatus,
      message: string,
      lateJson?: Record<string, unknown>
    ): Promise<{ updated: boolean; refunded: boolean; order: VtuOrderRecord }> => {
      if (status === 'pending') {
        order.updatedAt = deps.formatNowTimestamp();
        if (message) order.message = message;
        deps.savePortalState();
        return { updated: false, refunded: false, order };
      }

      if (status === 'failed') {
        const refundTx = await refundOrderIdempotent(order, message);
        await settleOrderInFirestoreSafe(
          order.reference,
          'failed',
          message,
          order.providerTransactionId || order.providerReference
        );
        return { updated: true, refunded: Boolean(refundTx), order };
      }

      // status === 'success'
      order.status = 'success';
      order.updatedAt = deps.formatNowTimestamp();
      order.message = message || `${order.serviceLabel} completed successfully.`;
      if (lateJson) {
        const lateToken = extractFirstString(lateJson, ['token', 'Token', 'purchased_code', 'meter_token']);
        if (lateToken && order.serviceType === 'electricity') {
          order.meta = { ...order.meta, meterToken: lateToken };
        }
      }
      const owner = deps.getUserByEmail(order.userEmail);
      if (owner) {
        const origTx = owner.transactions.find((t) => t.reference === order.reference);
        if (origTx && origTx.status === 'PAID') origTx.status = 'COMPLETED';
        deps.syncAgentFromUser(owner);
      }
      deps.savePortalState();
      await settleOrderInFirestoreSafe(
        order.reference,
        'success',
        order.message,
        order.providerTransactionId || order.providerReference
      );
      return { updated: true, refunded: false, order };
    };

    // Case A: We have Bigisub's transaction_id -> POST /api/v2/anubis/transactions/{transaction_id}/requery/
    const txId = (order.providerTransactionId || '').trim();
    if (txId) {
      const requeryPath = `/api/v2/anubis/transactions/${encodeURIComponent(txId)}/requery/`;
      const res = await callBigisubApi(
        requeryPath,
        {
          method: 'POST',
          payload: {},
          timeoutMs: 25000,
          reference: order.reference,
          silentOnError: true,
        },
        deps.isBlockedHost
      );

      if (res.httpStatus === 429) {
        return { updated: false, refunded: false, skipped: 'rate_limited_429', order };
      }
      if (!res.ok) {
        return { updated: false, refunded: false, skipped: `http_${res.httpStatus}`, order };
      }

      const nested =
        res.json.data && typeof res.json.data === 'object' && !Array.isArray(res.json.data)
          ? (res.json.data as Record<string, unknown>)
          : null;
      const rawNewStatus = String(
        nested?.new_status ?? res.json.new_status ?? nested?.status ?? res.json.status ?? ''
      )
        .trim()
        .toLowerCase();

      const msg = extractBigisubMessage(
        res.json,
        rawNewStatus === 'successful'
          ? `${order.serviceLabel} completed successfully.`
          : rawNewStatus === 'failed'
            ? '3XHUB transaction could not be completed — wallet refunded.'
            : 'Processing, check history.'
      );

      if (['successful', 'success', 'completed', 'delivered'].includes(rawNewStatus)) {
        return applyReconciledStatus('success', msg, res.json);
      }
      if (['failed', 'fail', 'error', 'reversed', 'refunded', 'cancelled', 'canceled'].includes(rawNewStatus)) {
        return applyReconciledStatus('failed', msg, res.json);
      }
      return applyReconciledStatus('pending', 'Processing, check history.', res.json);
    }

    // Case B: Missing transaction_id or older (>7 days) order recovery.
    // NEVER retry the purchase — search GET /api/v2/financial/transactions/ (with date_from & date_to)
    // and fall back to GET /api/v2/transactions/status/.
    const dateFrom = formatAfricaLagosDate(order.createdAtMs - 24 * 60 * 60 * 1000);
    const dateTo = formatAfricaLagosDate(order.createdAtMs + 24 * 60 * 60 * 1000);
    const searchRes = await callBigisubApi(
      getEffectiveVtuEndpoints().financialTransactions,
      {
        method: 'GET',
        query: {
          unique_element: order.target,
          date_from: dateFrom,
          date_to: dateTo,
          limit: '30',
        },
        timeoutMs: 25000,
        reference: order.reference,
        silentOnError: true,
      },
      deps.isBlockedHost
    );

    if (searchRes.httpStatus === 429) {
      return { updated: false, refunded: false, skipped: 'rate_limited_429', order };
    }

    if (searchRes.ok) {
      const nestedData = searchRes.json.data;
      const rawList: unknown[] = Array.isArray(nestedData)
        ? nestedData
        : Array.isArray((nestedData as Record<string, unknown> | undefined)?.results)
          ? ((nestedData as Record<string, unknown>).results as unknown[])
          : Array.isArray((nestedData as Record<string, unknown> | undefined)?.transactions)
            ? ((nestedData as Record<string, unknown>).transactions as unknown[])
            : Array.isArray(searchRes.json.results)
              ? (searchRes.json.results as unknown[])
              : Array.isArray(searchRes.json.transactions)
                ? (searchRes.json.transactions as unknown[])
                : [];

      const targetNormalized = order.target.replace(/\s+/g, '').toLowerCase();
      let matchedTx: Record<string, unknown> | null = null;
      let bestTimeDiff = Number.POSITIVE_INFINITY;

      for (const item of rawList) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        const recTarget = String(
          rec.unique_element ?? rec.phone_number ?? rec.phone ?? rec.mobile_number ?? rec.recipient ?? ''
        )
          .replace(/\s+/g, '')
          .toLowerCase();
        if (recTarget && recTarget !== targetNormalized) continue;

        const recAmt = extractNumber(rec, ['amount', 'plan_amount', 'total_amount', 'paid_amount']);
        const amtMatches =
          recAmt !== null &&
          (Math.abs(recAmt - order.providerCost) <= 2 || Math.abs(recAmt - order.amountCharged) <= 2);
        if (!amtMatches) continue;

        const recTs = parseAfricaLagosTimestamp(
          rec.created_at ?? rec.createdAt ?? rec.timestamp ?? rec.date ?? rec.transaction_date
        );
        const timeDiff = recTs !== null ? Math.abs(recTs - order.createdAtMs) : 0;
        if (timeDiff <= 15 * 60 * 1000 && timeDiff < bestTimeDiff) {
          bestTimeDiff = timeDiff;
          matchedTx = rec;
        }
      }

      if (matchedTx) {
        const adoptedId = String(
          matchedTx.tranx_id ?? matchedTx.transaction_id ?? matchedTx.id ?? ''
        ).trim();
        const adoptedRef = String(
          matchedTx.reference ?? matchedTx.tranx_ref ?? adoptedId
        ).trim();
        if (adoptedId) {
          order.providerTransactionId = adoptedId;
          order.providerReference = adoptedRef || adoptedId;
        }
        const matchedStatus = String(matchedTx.status ?? '').trim().toLowerCase();
        if (['successful', 'success', 'completed', 'delivered'].includes(matchedStatus)) {
          return applyReconciledStatus(
            'success',
            extractBigisubMessage(matchedTx, `${order.serviceLabel} completed successfully.`),
            matchedTx
          );
        }
        if (['failed', 'fail', 'error', 'reversed', 'refunded'].includes(matchedStatus)) {
          return applyReconciledStatus(
            'failed',
            extractBigisubMessage(matchedTx, '3XHUB transaction could not be completed — wallet refunded.'),
            matchedTx
          );
        }
        deps.savePortalState();
        return { updated: Boolean(adoptedId), refunded: false, order };
      }
    }

    // Fallback: Query GET /api/v2/transactions/status/ by reference for older or non-phone orders
    const statusRes = await callPartnerVtuApi(
      'txStatus',
      {
        method: 'GET',
        query: {
          reference: order.providerReference || order.reference,
        },
        timeoutMs: 25000,
        reference: order.reference,
        silentOnError: true,
      },
      deps.isBlockedHost
    );
    if (statusRes.ok) {
      const normalized = normalizeProviderOrderStatus(statusRes.json, true);
      if (normalized === 'success') {
        return applyReconciledStatus(
          'success',
          extractBigisubMessage(statusRes.json, `${order.serviceLabel} completed successfully.`),
          statusRes.json
        );
      }
      if (normalized === 'failed') {
        return applyReconciledStatus(
          'failed',
          extractBigisubMessage(statusRes.json, '3XHUB transaction could not be completed — wallet refunded.'),
          statusRes.json
        );
      }
    }

    // If still not found after 10 minutes, mark failed and refund once
    if (nowMs - order.createdAtMs >= 10 * 60 * 1000) {
      return applyReconciledStatus(
        'failed',
        '3XHUB could not confirm delivery after 10 minutes — wallet refunded.'
      );
    }

    return { updated: false, refunded: false, skipped: 'still_processing', order };
  }

  async function getCachedDataPlans(
    forceRefresh = false,
    networkFilter?: DataNetworkId
  ): Promise<CachedCatalog<VtuDataPlanCatalogItem>> {
    const now = Date.now();
    if (!forceRefresh && !networkFilter && dataPlansCache && now - dataPlansCache.fetchedAt < CATALOG_TTL_MS) {
      return dataPlansCache;
    }
    const cfg = getBigisubConfig();
    if (cfg.hasKey && cfg.baseUrl) {
      const queryParams: Record<string, string> | undefined = networkFilter
        ? { network: String(BIGISUB_NETWORK_ID[networkFilter]) }
        : undefined;
      const res = await callPartnerVtuApi(
        'dataPlans',
        { method: 'GET', query: queryParams, timeoutMs: 25000, silentOnError: true },
        deps.isBlockedHost
      );
      if (res.ok) {
        const liveItems = parseLiveDataPlans(res.json);
        if (liveItems.length > 0) {
          if (!networkFilter) {
            dataPlansCache = { fetchedAt: now, source: 'live_api', items: liveItems };
            return dataPlansCache;
          }
          return {
            fetchedAt: now,
            source: 'live_api',
            items: liveItems.filter((p) => p.network === networkFilter),
          };
        }
      }
    }
    if (networkFilter) {
      return {
        fetchedAt: now,
        source: 'fallback',
        items: DEFAULT_DATA_PLANS.filter((p) => p.network === networkFilter),
      };
    }
    dataPlansCache = { fetchedAt: now, source: 'fallback', items: DEFAULT_DATA_PLANS };
    return dataPlansCache;
  }

  async function getCachedMarketingServices(forceRefresh = false): Promise<CachedCatalog<VtuMarketingServiceItem>> {
    const now = Date.now();
    if (!forceRefresh && marketingCatalogCache && now - marketingCatalogCache.fetchedAt < CATALOG_TTL_MS) {
      return marketingCatalogCache;
    }
    // Only probe remote marketing catalog if a custom non-Bigisub marketing endpoint was configured
    const hasCustomMarketingEndpoint = Boolean(vtuConfig.endpoints?.marketingCatalog);
    if (hasCustomMarketingEndpoint && getVtuApiToken() && getVtuBaseUrl()) {
      const res = await callPartnerVtuApi(
        'marketingCatalog',
        { method: 'GET', timeoutMs: 10000, silentOnError: true },
        deps.isBlockedHost
      );
      if (res.ok) {
        const liveItems = parseLiveMarketingServices(res.json);
        if (liveItems.length > 0) {
          marketingCatalogCache = { fetchedAt: now, source: 'live_api', items: liveItems };
          return marketingCatalogCache;
        }
      }
    }
    marketingCatalogCache = { fetchedAt: now, source: 'fallback', items: DEFAULT_MARKETING_SERVICES };
    return marketingCatalogCache;
  }

  // 1. VTU Status endpoint (never reads VTU_WEBHOOK_SECRET)
  app.get('/api/vtu/status', (_req, res) => {
    const cfg = getBigisubConfig();
    res.json({
      configured: Boolean(cfg.hasKey && cfg.baseUrl),
      pinConfigured: cfg.hasPin,
      authScheme: 'Token',
      totalModules: 12,
      bettingProvidersCount: ALL_38_BETTING_PROVIDERS.length,
      endpoints: getEffectiveVtuEndpoints(),
    });
  });

  // 2. Dynamic VTU Catalog (priced live for the authenticated user's tier: Agent vs Normal User)
  app.get('/api/vtu/catalog', requireSoftOrVerifiedAuth(deps), async (req, res) => {
    try {
      const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
      const tier: 'agent' | 'user' = authUser ? deps.getUserTier(authUser.email) : 'user';
      const forceRefresh = req.query.refresh === '1';

      const [dataCatalog, marketingCatalog] = await Promise.all([
        getCachedDataPlans(forceRefresh),
        getCachedMarketingServices(forceRefresh),
      ]);

      const pricedDataPlans = dataCatalog.items.map((plan) => {
        const calc = calculateVtuSellingPrice('data', plan.providerCost, tier, `data:${plan.id}`);
        return { ...plan, sellingPrice: calc.sellingPrice };
      });

      const pricedCablePlans = DEFAULT_CABLE_PLANS.map((plan) => {
        const calc = calculateVtuSellingPrice('cable', plan.providerCost, tier, `cable:${plan.id}`);
        return { ...plan, sellingPrice: calc.sellingPrice };
      });

      const pricedIspPlans = DEFAULT_ISP_PLANS.map((plan) => {
        const calc = calculateVtuSellingPrice('isp', plan.providerCost, tier, `isp:${plan.id}`);
        return { ...plan, sellingPrice: calc.sellingPrice };
      });

      const pricedEducation = DEFAULT_EDUCATION_ITEMS.map((item) => {
        const calc = calculateVtuSellingPrice('education', item.providerCost, tier, `education:${item.id}`);
        return { ...item, sellingPrice: calc.sellingPrice };
      });

      const pricedMarketing = marketingCatalog.items.map((svc) => {
        const calc = calculateVtuSellingPrice('marketing', svc.ratePer1000, tier, `marketing:${svc.id}`);
        return { ...svc, sellingRatePer1000: calc.sellingPrice };
      });

      const smsUnitPricing = calculateVtuSellingPrice('bulk_sms', vtuConfig.smsUnitCost, tier);

      res.json({
        configured: Boolean(getVtuApiToken() && getVtuBaseUrl()),
        tier,
        dataPlansSource: dataCatalog.source,
        marketingSource: marketingCatalog.source,
        networks: ['MTN', 'GLO', 'AIRTEL', '9MOBILE'],
        dataPlans: pricedDataPlans,
        cableProviders: ['DSTV', 'GOTV', 'STARTIMES', 'SHOWMAX'],
        cablePlans: pricedCablePlans,
        rechargeDenominations: [100, 200, 500, 1000, 1500, 2000],
        discos: NIGERIAN_DISCOS,
        educationItems: pricedEducation,
        ispProviders: ['SMILE', 'SPECTRANET'],
        ispPlans: pricedIspPlans,
        bettingProviders: ALL_38_BETTING_PROVIDERS,
        smsUnitPrice: Math.max(1, Math.round(smsUnitPricing.sellingPrice * 10) / 10),
        marketingServices: pricedMarketing,
        serviceMargins: Object.fromEntries(
          Object.entries(vtuConfig.serviceMargins).map(([k, rule]) => [
            k,
            {
              enabled: rule.enabled,
              markupType: rule.markupType,
              appliedMarkup: tier === 'agent' ? rule.agentMarkup : rule.userMarkup,
            },
          ])
        ),
      });
    } catch (err) {
      console.error('VTU catalog error:', err);
      res.status(500).json({ error: 'Unable to load VTU service catalog right now.' });
    }
  });

  // 3. Pre-Payment Customer / Smartcard / Meter / ISP / Betting Verification
  app.post('/api/vtu/verify', deps.requireVerifiedPortalAuth, async (req, res) => {
    try {
      const clientIp = req.ip || 'unknown';
      if (!deps.checkRateLimit(`vtu-verify:${clientIp}`)) {
        res.status(429).json({ error: 'Too many verification checks. Please wait briefly and try again.' });
        return;
      }

      const verifyType = String(req.body?.type || '').trim().toLowerCase();
      const provider = String(req.body?.provider || '').trim();
      const customerId = String(req.body?.customerId || req.body?.number || '').trim();
      const meterType = String(req.body?.meterType || 'prepaid').trim().toLowerCase();

      if (!provider || customerId.length < 4 || customerId.length > 40) {
        res.status(400).json({ error: 'Provider and valid customer/meter/smartcard number are required.' });
        return;
      }

      let endpointKey: keyof VtuEndpointConfig;
      let payload: Record<string, unknown>;

      if (verifyType === 'cable') {
        endpointKey = 'cableVerify';
        payload = {
          cablename: provider.toUpperCase(),
          provider: provider.toUpperCase(),
          smart_card_number: customerId,
          iuc: customerId,
        };
      } else if (verifyType === 'electricity') {
        endpointKey = 'electricityVerify';
        payload = {
          disco_name: provider,
          disco: provider,
          meter_number: customerId,
          meter_type: meterType === 'postpaid' ? 'postpaid' : 'prepaid',
        };
      } else if (verifyType === 'isp') {
        endpointKey = 'ispVerify';
        payload = {
          provider: provider.toUpperCase(),
          account_id: customerId,
          customer_id: customerId,
        };
      } else if (verifyType === 'betting') {
        endpointKey = 'bettingVerify';
        payload = {
          provider: provider.toLowerCase(),
          betting_provider: provider.toLowerCase(),
          customer_id: customerId,
          user_id: customerId,
        };
      } else {
        res.status(400).json({ error: 'Unsupported verification type. Use cable, electricity, isp, or betting.' });
        return;
      }

      const vpRes = await callPartnerVtuApi(endpointKey, { method: 'POST', payload, timeoutMs: 18000 }, deps.isBlockedHost);
      if (!vpRes.configured) {
        console.error('[3X Hub VTU Verify] VTU API token/base URL not configured.');
        const branded = get3XHubErrorMessage('service unavailable', 'vtu');
        res.status(503).json({
          verified: false,
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
        });
        return;
      }

      const status = normalizeProviderOrderStatus(vpRes.json, vpRes.ok);
      if (status === 'failed') {
        const rawErr =
          extractFirstString(vpRes.json, ['message', 'error', 'detail']) ||
          `HTTP ${vpRes.httpStatus}`;
        console.warn(`[3X Hub VTU Verify Failed] type=${verifyType} provider=${provider} raw=${rawErr}`);
        const branded = get3XHubErrorMessage(rawErr, 'vtu');
        res.status(400).json({
          verified: false,
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
        });
        return;
      }

      const customerName =
        extractFirstString(vpRes.json, [
          'customer_name',
          'Customer_Name',
          'name',
          'account_name',
          'full_name',
          'customerName',
        ]) || 'Verified Customer';
      const customerAddress = extractFirstString(vpRes.json, ['address', 'Address', 'customer_address']);
      const currentPackage = extractFirstString(vpRes.json, ['current_bouquet', 'Current_Bouquet', 'package', 'plan']);
      const dueDate = extractFirstString(vpRes.json, ['due_date', 'Due_Date', 'renewal_date']);
      const arrears = extractNumber(vpRes.json, ['arrears', 'outstanding', 'min_purchase_amount']);

      res.json({
        verified: true,
        type: verifyType,
        provider,
        customerId,
        customerName,
        customerAddress,
        currentPackage,
        dueDate,
        arrears,
      });
    } catch (err) {
      console.error('VTU verify error:', err);
      res.status(500).json({ verified: false, error: 'Unable to verify customer details right now.' });
    }
  });

  // 4. Unified Atomic Wallet-Billed Order Execution across ALL 10 VTU Transactional Services
  app.post('/api/vtu/order', deps.requireVerifiedPortalAuth, async (req, res) => {
    try {
      const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Please sign in to place VTU & Digital Services orders.' });
        return;
      }

      const clientIp = req.ip || 'unknown';
      if (!deps.checkRateLimit(`vtu-order:${clientIp}`)) {
        res.status(429).json({ error: 'Too many VTU orders submitted. Please wait briefly and try again.' });
        return;
      }

      const serviceType = String(req.body?.serviceType || '').trim().toLowerCase() as VtuServiceType;
      const validTypes: VtuServiceType[] = [
        'airtime',
        'data',
        'cable',
        'recharge_pin',
        'electricity',
        'education',
        'isp',
        'betting',
        'bulk_sms',
        'marketing',
      ];
      if (!validTypes.includes(serviceType)) {
        res.status(400).json({ error: 'Unsupported VTU service type.' });
        return;
      }

      const tier = deps.getUserTier(authUser.email);
      const serviceRule = vtuConfig.serviceMargins[serviceType];
      if (serviceRule && !serviceRule.enabled) {
        res.status(503).json({ error: `${serviceRule.label} is temporarily paused by Admin.` });
        return;
      }

      const requestedRefRaw = String(req.body?.reference || req.body?.idempotencyKey || '').trim();
      const requestedRef =
        requestedRefRaw && /^[a-zA-Z0-9_\-:.]{6,80}$/.test(requestedRefRaw) ? requestedRefRaw : '';
      const reference =
        requestedRef || `3X-VTU-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      // Idempotency guard: if an order with the same reference already exists, return it and NEVER send twice
      if (requestedRef) {
        const existingOrder = vtuOrders.find(
          (o) =>
            o.reference === requestedRef &&
            o.userEmail.toLowerCase() === authUser.email.toLowerCase()
        );
        if (existingOrder) {
          res.json({
            ok: existingOrder.status !== 'failed',
            idempotent: true,
            order: existingOrder,
            walletBalance: authUser.walletBalance,
            message: existingOrder.message,
          });
          return;
        }
      }

      let endpointKey: keyof VtuEndpointConfig;
      let providerPayload: Record<string, unknown> = {};
      let providerCost = 0;
      let planKey: string | undefined;
      let serviceLabel = serviceRule?.label || 'VTU Service';
      let providerName = '';
      let target = '';
      let planLabel = '';
      let quantity = 1;
      const orderMeta: NonNullable<VtuOrderRecord['meta']> = {};

      let directCatalogSellingPrice: number | null = null;
      let dataPlanCloudMeta: {
        network: string;
        planId: string;
        planSize: string;
        planType: string;
        validity: string;
        phoneNumber: string;
      } | null = null;

      // Validate & compute authoritative server-side cost per module
      if (serviceType === 'airtime') {
        const network = String(req.body?.network || '').trim().toUpperCase() as DataNetworkId;
        const phone = normalizeNigerianPhone(req.body?.phoneNumber);
        const amount = Math.round(Number(req.body?.amount));
        if (!['MTN', 'GLO', 'AIRTEL', '9MOBILE'].includes(network)) {
          res.status(400).json({ error: 'Select a valid network (MTN, GLO, AIRTEL, 9MOBILE).' });
          return;
        }
        if (!isValidNigerianPhone(phone)) {
          res.status(400).json({ error: 'Enter a valid 11-digit Nigerian phone number (e.g. 08031234567).' });
          return;
        }
        if (!Number.isFinite(amount) || amount < 25 || amount > 50000) {
          res.status(400).json({ error: 'Airtime amount must be between ₦25 and ₦50,000.' });
          return;
        }
        endpointKey = 'airtime';
        providerName = network;
        target = phone;
        planLabel = `${network} ₦${amount.toLocaleString()} Airtime`;
        providerCost = amount;
        providerPayload = {
          network: BIGISUB_NETWORK_ID[network],
          phone_number: phone,
          amount: String(amount),
          airtime_type: 'vtu',
        };
      } else if (serviceType === 'data') {
        const network = String(req.body?.network || '').trim().toUpperCase() as DataNetworkId;
        const phone = normalizeNigerianPhone(req.body?.phoneNumber);
        const planId = String(req.body?.planId || '').trim();
        if (!['MTN', 'GLO', 'AIRTEL', '9MOBILE'].includes(network)) {
          res.status(400).json({ error: 'Select a valid mobile network.' });
          return;
        }
        if (!isValidNigerianPhone(phone)) {
          res.status(400).json({ error: 'Enter a valid 11-digit Nigerian phone number (e.g. 08031234567).' });
          return;
        }

        const curatedPlan = DATA_PLAN_BY_ID.get(planId);
        const firestoreOverrides = await getServerDataPlanPriceOverrides();

        if (curatedPlan && curatedPlan.network === network) {
          const overrideVal = firestoreOverrides[curatedPlan.id];
          const authoritativePrice =
            typeof overrideVal === 'number' && Number.isFinite(overrideVal) && overrideVal >= 1
              ? Math.round(overrideVal)
              : curatedPlan.price;

          // Resolve exact numeric Bigisub plan ID from live /api/v2/vtu/data/plans/ catalogue
          let resolvedProviderPlanId: number | null =
            curatedPlan.providerPlanId && /^\d+$/.test(curatedPlan.providerPlanId)
              ? Number(curatedPlan.providerPlanId)
              : null;
          try {
            const shouldForceRefresh = !dataPlansCache || dataPlansCache.source !== 'live_api';
            const liveCatalog = await getCachedDataPlans(shouldForceRefresh);
            if (liveCatalog.source === 'live_api' && liveCatalog.items.length > 0) {
              const liveMatch = resolveLiveBigisubPlan(liveCatalog.items, network, curatedPlan);
              if (liveMatch && /^\d+$/.test(liveMatch.id)) {
                resolvedProviderPlanId = Number(liveMatch.id);
              }
            }
          } catch {
            // Handled below if numeric plan ID could not be resolved
          }

          if (resolvedProviderPlanId === null) {
            const callerIsAdminLocal = Boolean((req as Request & { isPortalAdmin?: boolean }).isPortalAdmin);
            const planErrLine = JSON.stringify({
              stage: 'plan_resolution',
              network,
              curatedPlanId: curatedPlan.id,
              curatedSize: curatedPlan.size,
              curatedType: curatedPlan.type,
              curatedPrice: curatedPlan.price,
              rawResponse: 'Could not map curated data plan to a live numeric Bigisub plan ID.',
            });
            if (process.env.VERCEL) {
              console.error(`[BIGISUB_VTU_ERROR] ${planErrLine}`);
            } else {
              console.warn(`[BIGISUB_VTU_WARN] ${planErrLine}`);
            }
            const branded = get3XHubErrorMessage('service unavailable', 'data', 0);
            res.status(503).json({
              ok: false,
              errorTitle: branded.title,
              errorKind: branded.kind,
              error: branded.message,
              ...(callerIsAdminLocal
                ? {
                    adminDebug: {
                      httpStatus: 503,
                      endpoint: getEffectiveVtuEndpoints().dataPlans,
                      rawMessage: `Unable to match ${network} ${curatedPlan.size} (${curatedPlan.type}) to a live Bigisub numeric plan ID.`,
                    },
                  }
                : {}),
            });
            return;
          }

          endpointKey = 'dataPurchase';
          providerName = network;
          target = phone;
          planKey = `data:${curatedPlan.id}`;
          planLabel = `${network} ${curatedPlan.size} (${curatedPlan.type} · ${curatedPlan.validity})`;
          providerCost = authoritativePrice;
          directCatalogSellingPrice = authoritativePrice;
          dataPlanCloudMeta = {
            network,
            planId: String(resolvedProviderPlanId),
            planSize: curatedPlan.size,
            planType: curatedPlan.type,
            validity: curatedPlan.validity,
            phoneNumber: phone,
          };
          providerPayload = {
            network: BIGISUB_NETWORK_ID[network],
            plan: resolvedProviderPlanId,
            phone_number: phone,
            ported_number: false,
          };
        } else {
          const catalog = await getCachedDataPlans(
            !dataPlansCache || dataPlansCache.source !== 'live_api',
            network
          );
          const matchedPlan = catalog.items.find((p) => p.id === planId && p.network === network);
          if (!matchedPlan || !/^\d+$/.test(matchedPlan.id)) {
            res.status(400).json({
              error: 'Selected data plan was not found for this network. Refresh plans and try again.',
            });
            return;
          }
          const numericPlanId = Number(matchedPlan.id);
          const overrideVal = firestoreOverrides[matchedPlan.id];
          endpointKey = 'dataPurchase';
          providerName = network;
          target = phone;
          planKey = `data:${matchedPlan.id}`;
          planLabel = `${network} ${matchedPlan.sizeLabel || matchedPlan.name} (${matchedPlan.badgeType || matchedPlan.planType} · ${matchedPlan.validity})`;
          providerCost = matchedPlan.providerCost;
          if (typeof overrideVal === 'number' && Number.isFinite(overrideVal) && overrideVal >= 1) {
            directCatalogSellingPrice = Math.round(overrideVal);
          }
          dataPlanCloudMeta = {
            network,
            planId: String(numericPlanId),
            planSize: (matchedPlan.sizeLabel || matchedPlan.name).slice(0, 32),
            planType:
              matchedPlan.badgeType ||
              (matchedPlan.planType.toUpperCase().includes('GIFT') ? 'GIFTING' : 'SME'),
            validity: matchedPlan.validity || '30 days',
            phoneNumber: phone,
          };
          providerPayload = {
            network: BIGISUB_NETWORK_ID[network],
            plan: numericPlanId,
            phone_number: phone,
            ported_number: false,
          };
        }
      } else if (serviceType === 'cable') {
        const provider = String(req.body?.provider || '').trim().toUpperCase();
        const smartcard = String(req.body?.smartcardNumber || '').replace(/\s+/g, '').trim();
        const planId = String(req.body?.planId || '').trim();
        const subType = String(req.body?.subscriptionType || 'renew').toLowerCase() === 'change' ? 'change' : 'renew';
        const customerName = String(req.body?.customerName || '').trim().slice(0, 100);
        const matchedPlan = DEFAULT_CABLE_PLANS.find((p) => p.id === planId && p.provider === provider);
        if (!matchedPlan) {
          res.status(400).json({ error: 'Select a valid Cable TV provider and bouquet.' });
          return;
        }
        if (!/^[a-zA-Z0-9]{6,20}$/.test(smartcard)) {
          res.status(400).json({ error: 'Enter a valid Smartcard / IUC number.' });
          return;
        }
        endpointKey = 'cablePurchase';
        providerName = provider;
        target = smartcard;
        planKey = `cable:${matchedPlan.id}`;
        planLabel = `${matchedPlan.name} (${subType === 'change' ? 'Change Bouquet' : 'Renewal'})`;
        providerCost = matchedPlan.providerCost;
        orderMeta.customerName = customerName || undefined;
        orderMeta.subscriptionType = subType;
        providerPayload = {
          cable: provider.toLowerCase(),
          cablename: provider,
          provider,
          package: matchedPlan.id,
          cableplan: matchedPlan.id,
          smartcard_number: smartcard,
          smart_card_number: smartcard,
          iuc: smartcard,
          subscription_type: subType,
          reference,
        };
      } else if (serviceType === 'recharge_pin') {
        const network = String(req.body?.network || '').trim().toUpperCase();
        const denomination = Math.round(Number(req.body?.denomination));
        const qty = Math.round(Number(req.body?.quantity));
        const cardName = String(req.body?.cardName || '3X HUB').trim().slice(0, 32);
        if (!['MTN', 'GLO', 'AIRTEL', '9MOBILE'].includes(network)) {
          res.status(400).json({ error: 'Select a valid mobile network for recharge PINs.' });
          return;
        }
        if (![100, 200, 500, 1000, 1500, 2000].includes(denomination)) {
          res.status(400).json({ error: 'Select a valid voucher denomination (₦100 – ₦2,000).' });
          return;
        }
        if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
          res.status(400).json({ error: 'Quantity must be between 1 and 50 vouchers per order.' });
          return;
        }
        endpointKey = 'rechargePin';
        providerName = network;
        target = `${qty}× ₦${denomination} ${network} Vouchers`;
        planLabel = `${network} ₦${denomination} Recharge PIN × ${qty}`;
        quantity = qty;
        providerCost = denomination * qty;
        providerPayload = {
          network,
          network_amount: denomination,
          amount: denomination,
          quantity: qty,
          name_on_card: cardName || '3X HUB',
          reference,
        };
      } else if (serviceType === 'electricity') {
        const discoId = String(req.body?.disco || '').trim().toLowerCase();
        const meterNumber = String(req.body?.meterNumber || '').replace(/\s+/g, '').trim();
        const meterType = String(req.body?.meterType || 'prepaid').toLowerCase() === 'postpaid' ? 'postpaid' : 'prepaid';
        const amount = Math.round(Number(req.body?.amount));
        const phone = String(req.body?.phoneNumber || '').replace(/[\s-]/g, '').trim();
        const customerName = String(req.body?.customerName || '').trim().slice(0, 120);
        const customerAddress = String(req.body?.customerAddress || '').trim().slice(0, 180);

        const discoObj = NIGERIAN_DISCOS.find((d) => d.id === discoId || d.code.toLowerCase() === discoId);
        if (!discoObj) {
          res.status(400).json({ error: 'Select a valid Nigerian electricity distribution company (DisCo).' });
          return;
        }
        if (!/^[a-zA-Z0-9]{6,24}$/.test(meterNumber)) {
          res.status(400).json({ error: 'Enter a valid meter number.' });
          return;
        }
        if (!Number.isFinite(amount) || amount < 500 || amount > 200000) {
          res.status(400).json({ error: 'Electricity bill amount must be between ₦500 and ₦200,000.' });
          return;
        }
        endpointKey = 'electricityPurchase';
        providerName = discoObj.name;
        target = meterNumber;
        planLabel = `${discoObj.code} ${meterType.toUpperCase()} · ₦${amount.toLocaleString()}`;
        providerCost = amount;
        orderMeta.meterType = meterType;
        orderMeta.customerName = customerName || undefined;
        orderMeta.customerAddress = customerAddress || undefined;
        providerPayload = {
          disco: discoObj.id,
          disco_name: discoObj.id,
          meter_number: meterNumber,
          meter_type: meterType,
          MeterType: meterType,
          amount: String(amount),
          phone: phone || undefined,
          reference,
        };
      } else if (serviceType === 'education') {
        const itemId = String(req.body?.planId || req.body?.exam || '').trim().toLowerCase();
        const qty = Math.round(Number(req.body?.quantity || 1));
        const matchedExam = DEFAULT_EDUCATION_ITEMS.find(
          (e) => e.id === itemId || e.exam.toLowerCase() === itemId
        );
        if (!matchedExam) {
          res
            .status(400)
            .json({ error: 'Select a valid exam PIN (WAEC, NECO, NABTEB, or NBAIS).' });
          return;
        }
        if (!Number.isFinite(qty) || qty < 1 || qty > 20) {
          res.status(400).json({ error: 'Quantity must be between 1 and 20 result checker PINs.' });
          return;
        }
        endpointKey = 'educationPurchase';
        providerName = matchedExam.exam;
        target = `${matchedExam.exam} × ${qty}`;
        planKey = `education:${matchedExam.id}`;
        planLabel = `${matchedExam.name} × ${qty}`;
        quantity = qty;
        providerCost = matchedExam.providerCost * qty;
        const unitPricing = calculateVtuSellingPrice('education', matchedExam.providerCost, tier, planKey);
        directCatalogSellingPrice = unitPricing.sellingPrice * qty;
        providerPayload = {
          exam_name: matchedExam.exam,
          exam_type: matchedExam.exam,
          exam: matchedExam.exam,
          quantity: qty,
          reference,
        };
      } else if (serviceType === 'isp') {
        const provider = String(req.body?.provider || '').trim().toUpperCase();
        const accountId = String(req.body?.accountId || '').trim();
        const planId = String(req.body?.planId || '').trim();
        const customerName = String(req.body?.customerName || '').trim().slice(0, 100);
        const matchedPlan = DEFAULT_ISP_PLANS.find((p) => p.id === planId && p.provider === provider);
        if (!matchedPlan) {
          res.status(400).json({ error: 'Select a valid ISP provider (Smile or Spectranet) and plan.' });
          return;
        }
        if (accountId.length < 4 || accountId.length > 40) {
          res.status(400).json({ error: 'Enter a valid Smile / Spectranet Account or Customer ID.' });
          return;
        }
        endpointKey = 'ispPurchase';
        providerName = provider;
        target = accountId;
        planKey = `isp:${matchedPlan.id}`;
        planLabel = `${matchedPlan.name} (${matchedPlan.validity})`;
        providerCost = matchedPlan.providerCost;
        orderMeta.customerName = customerName || undefined;
        providerPayload = {
          provider,
          account_id: accountId,
          customer_id: accountId,
          plan_id: matchedPlan.id,
          amount: matchedPlan.providerCost,
          reference,
        };
      } else if (serviceType === 'betting') {
        const providerId = String(req.body?.provider || '').trim().toLowerCase();
        const customerId = String(req.body?.customerId || '').trim();
        const amount = Math.round(Number(req.body?.amount));
        const customerName = String(req.body?.customerName || '').trim().slice(0, 100);
        const matchedBet = ALL_38_BETTING_PROVIDERS.find(
          (b) => b.id === providerId || b.name.toLowerCase() === providerId
        );
        if (!matchedBet) {
          res.status(400).json({ error: 'Select a valid betting provider.' });
          return;
        }
        if (customerId.length < 3 || customerId.length > 40) {
          res.status(400).json({ error: 'Enter a valid betting Customer / User ID.' });
          return;
        }
        if (!Number.isFinite(amount) || amount < 100 || amount > 500000) {
          res.status(400).json({ error: 'Betting funding amount must be between ₦100 and ₦500,000.' });
          return;
        }
        endpointKey = 'bettingPurchase';
        providerName = matchedBet.name;
        target = customerId;
        planLabel = `${matchedBet.name} Wallet Funding · ₦${amount.toLocaleString()}`;
        providerCost = amount;
        orderMeta.customerName = customerName || undefined;
        providerPayload = {
          provider: matchedBet.id,
          betting_provider: matchedBet.id,
          customer_id: customerId,
          user_id: customerId,
          amount,
          reference,
        };
      } else if (serviceType === 'bulk_sms') {
        const senderId = String(req.body?.senderId || '').trim().replace(/[^a-zA-Z0-9\s\-_]/g, '').slice(0, 11);
        const message = String(req.body?.message || '').trim().slice(0, 918);
        const rawRecipients = Array.isArray(req.body?.recipients)
          ? (req.body.recipients as unknown[]).map((r) => String(r))
          : String(req.body?.recipients || '').split(/[\n,;]+/);

        const recipients = Array.from(
          new Set(
            rawRecipients
              .map((r) => r.replace(/[^\d+]/g, '').trim())
              .filter((r) => /^(0|\+?234)[789][01]\d{8}$/.test(r))
          )
        );

        if (senderId.length < 3) {
          res.status(400).json({ error: 'Sender ID must be 3 to 11 alphanumeric characters.' });
          return;
        }
        if (message.length < 2) {
          res.status(400).json({ error: 'Enter an SMS message to send.' });
          return;
        }
        if (recipients.length === 0 || recipients.length > 2000) {
          res.status(400).json({ error: 'Provide between 1 and 2,000 valid Nigerian recipient numbers.' });
          return;
        }
        const pages = message.length <= 160 ? 1 : Math.ceil(message.length / 153);
        const totalUnits = recipients.length * pages;

        endpointKey = 'bulkSmsSend';
        providerName = 'Bulk SMS Gateway';
        target = `${senderId} → ${recipients.length} recipient${recipients.length > 1 ? 's' : ''}`;
        planLabel = `${pages} page${pages > 1 ? 's' : ''} × ${recipients.length} recipients (${totalUnits} units)`;
        quantity = totalUnits;
        providerCost = Math.round(totalUnits * vtuConfig.smsUnitCost * 100) / 100;
        orderMeta.senderId = senderId;
        orderMeta.recipientCount = recipients.length;
        orderMeta.smsPages = pages;
        providerPayload = {
          sender: senderId,
          sender_id: senderId,
          recipients: recipients.join(','),
          numbers: recipients,
          message,
          reference,
        };
      } else {
        // marketing (Social Growth Orders)
        const serviceId = String(req.body?.serviceId || '').trim();
        const link = String(req.body?.link || '').trim().slice(0, 300);
        const qty = Math.round(Number(req.body?.quantity));
        const catalog = await getCachedMarketingServices(false);
        const svc = catalog.items.find((s) => s.id === serviceId);
        if (!svc) {
          res.status(400).json({ error: 'Selected Marketing Hub service was not found.' });
          return;
        }
        if (link.length < 3) {
          res.status(400).json({ error: 'Enter a valid target link or @username.' });
          return;
        }
        if (!Number.isFinite(qty) || qty < svc.minQty || qty > svc.maxQty) {
          res.status(400).json({
            error: `Quantity for ${svc.name} must be between ${svc.minQty.toLocaleString()} and ${svc.maxQty.toLocaleString()}.`,
          });
          return;
        }
        endpointKey = 'marketingOrder';
        providerName = svc.platform;
        target = link;
        planKey = `marketing:${svc.id}`;
        planLabel = `${svc.name} (${qty.toLocaleString()} units)`;
        quantity = qty;
        providerCost = Math.round(((svc.ratePer1000 * qty) / 1000) * 100) / 100;
        orderMeta.socialPlatform = svc.platform;
        orderMeta.socialServiceId = svc.id;
        orderMeta.socialLink = link;
        providerPayload = {
          service: svc.id,
          service_id: svc.id,
          link,
          quantity: qty,
          reference,
        };
      }

      // Compute final server-authoritative selling price with Admin margin rules (or exact catalog/Firestore override for Buy Data / Exam PINs)
      const pricing =
        directCatalogSellingPrice !== null
          ? {
              providerCost: providerCost > 0 ? providerCost : directCatalogSellingPrice,
              sellingPrice: directCatalogSellingPrice,
              profit:
                providerCost > 0
                  ? Math.round((directCatalogSellingPrice - providerCost) * 100) / 100
                  : 0,
              enabled: serviceRule ? serviceRule.enabled : true,
            }
          : calculateVtuSellingPrice(serviceType, providerCost, tier, planKey);
      const amountToCharge = pricing.sellingPrice;

      if (!deps.verifyUserTransactionPin(req, res, authUser)) {
        return;
      }

      const callerIsAdmin = Boolean((req as Request & { isPortalAdmin?: boolean }).isPortalAdmin);

      const bigisubCfg = getBigisubConfig();
      if (!bigisubCfg.hasKey || !bigisubCfg.hasPin || !bigisubCfg.baseUrl) {
        const missingLog = JSON.stringify({
          reason: 'missing_env',
          hasKey: bigisubCfg.hasKey,
          hasPin: bigisubCfg.hasPin,
          reference,
          path: getEffectiveVtuEndpoints()[endpointKey],
        });
        if (process.env.VERCEL) {
          console.error(`[BIGISUB_VTU_ERROR] ${missingLog}`);
        } else {
          console.warn(`[BIGISUB_VTU_ERROR] ${missingLog}`);
        }
        const branded = get3XHubErrorMessage('service unavailable', serviceType === 'data' ? 'data' : 'vtu');
        res.status(503).json({
          ok: false,
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
          ...(callerIsAdmin
            ? {
                adminDebug: {
                  httpStatus: 503,
                  endpoint: getEffectiveVtuEndpoints()[endpointKey],
                  rawMessage: `Missing server env: hasKey=${bigisubCfg.hasKey}, hasPin=${bigisubCfg.hasPin}`,
                },
              }
            : {}),
        });
        return;
      }

      // Step 1: Atomically verify & deduct wallet balance in Cloud Firestore BEFORE calling Bigisub API
      const nowStamp = deps.formatNowTimestamp();
      const debitRes = await deps.debitWalletAtomic({
        user: authUser,
        amountNgn: amountToCharge,
        reference,
        serviceId: `vtu_${serviceType}`,
        description: `${serviceLabel}: ${planLabel} (${target})`,
        status: 'PAID',
      });
      if (!debitRes.ok || !debitRes.transaction) {
        res.status(402).json({
          error:
            debitRes.error ||
            `Insufficient wallet balance (Required: ₦${amountToCharge.toLocaleString()}). Please fund your wallet via Paystack.`,
          walletBalance: debitRes.walletBalance,
        });
        return;
      }
      const debitTx = debitRes.transaction;

      const orderRecord: VtuOrderRecord = {
        id: `vtu_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        reference,
        userId: authUser.id,
        userEmail: authUser.email,
        userName: authUser.name,
        userTier: tier,
        serviceType,
        serviceLabel,
        providerName,
        target,
        planLabel,
        quantity,
        providerCost: pricing.providerCost,
        amountCharged: amountToCharge,
        profit: pricing.profit,
        status: 'pending',
        refunded: false,
        message: 'Processing, check history',
        createdAt: nowStamp,
        createdAtMs: Date.now(),
        updatedAt: nowStamp,
        meta: orderMeta,
      };
      vtuOrders.unshift(orderRecord);
      deps.syncAgentFromUser(authUser);
      deps.savePortalState();

      // Step 2: Execute Bigisub VTU API request with Authorization: Token ${apiKey} (25s timeout)
      const apiResult = await callPartnerVtuApi(
        endpointKey,
        {
          method: 'POST',
          payload: providerPayload,
          timeoutMs: 25000,
          reference,
          idempotencyKey: reference,
        },
        deps.isBlockedHost
      );

      // Step 3: Immediately save Bigisub's data.transaction_id and data.reference on the order
      const nestedResponseData =
        apiResult.json.data && typeof apiResult.json.data === 'object' && !Array.isArray(apiResult.json.data)
          ? (apiResult.json.data as Record<string, unknown>)
          : null;
      const bigisubTxId = extractFirstString(apiResult.json, ['transaction_id', 'tranx_id', 'id', 'order_id']);
      const bigisubRef = extractFirstString(apiResult.json, ['reference', 'ident', 'transaction_id', 'order_id', 'job_id']);
      if (bigisubTxId) orderRecord.providerTransactionId = bigisubTxId;
      if (bigisubRef) orderRecord.providerReference = bigisubRef;

      // Step 4: Decide strictly by HTTP status & data.status
      const rawDataStatus = String(
        nestedResponseData?.status ?? apiResult.json.status ?? ''
      )
        .trim()
        .toLowerCase();
      const rawProviderMsg = extractBigisubMessage(
        apiResult.json,
        apiResult.timedOut ? 'Request timed out.' : `HTTP ${apiResult.httpStatus}`
      );

      const isUncertainPending =
        apiResult.timedOut ||
        apiResult.networkError ||
        apiResult.httpStatus >= 500 ||
        ['processing', 'pending', 'queued', 'initiated', 'in_progress'].includes(rawDataStatus);

      const isDefiniteFailure =
        apiResult.httpStatus === 401 ||
        apiResult.httpStatus === 400 ||
        apiResult.httpStatus === 402 ||
        (apiResult.httpStatus >= 400 && apiResult.httpStatus < 500) ||
        ['failed', 'fail', 'error', 'reversed', 'refunded', 'cancelled', 'canceled', 'rejected'].includes(rawDataStatus) ||
        (!isUncertainPending && (apiResult.json.success === false || apiResult.json.status === false));

      if (isDefiniteFailure) {
        const branded = get3XHubErrorMessage(
          apiResult.httpStatus === 401 ? 'service unavailable' : rawProviderMsg,
          serviceType === 'data' ? 'data' : 'vtu',
          amountToCharge
        );

        const refundTx = await refundOrderIdempotent(orderRecord, branded.message);
        res.status(apiResult.httpStatus === 400 ? 400 : 502).json({
          ok: false,
          refunded: true,
          refundedAmount: amountToCharge,
          errorTitle: branded.title,
          errorKind: branded.kind,
          order: orderRecord,
          walletBalance: authUser.walletBalance,
          transactions: refundTx ? [refundTx, debitTx] : [debitTx],
          error: branded.message,
          ...(callerIsAdmin
            ? {
                adminDebug: {
                  httpStatus: apiResult.httpStatus,
                  reason: apiResult.httpStatus === 401 ? 'bad_vtu_api_key' : undefined,
                  endpoint: apiResult.path || getEffectiveVtuEndpoints()[endpointKey],
                  rawMessage: rawProviderMsg,
                },
              }
            : {}),
        });
        return;
      }

      const resolvedStatus: VtuOrderStatus = isUncertainPending ? 'pending' : 'success';
      orderRecord.providerReference = orderRecord.providerReference || orderRecord.providerTransactionId || reference;
      orderRecord.status = resolvedStatus;
      orderRecord.updatedAt = deps.formatNowTimestamp();
      orderRecord.message =
        resolvedStatus === 'pending'
          ? 'Processing, check history'
          : sanitizeVtuTextForClient(
              extractFirstString(apiResult.json, ['message', 'api_response', 'detail']),
              `${serviceLabel} completed successfully.`
            );

      if (resolvedStatus === 'success') {
        debitTx.status = 'COMPLETED';
      }

      // Parse Electricity Prepaid Token & Units
      if (serviceType === 'electricity') {
        const token = extractFirstString(apiResult.json, ['token', 'Token', 'purchased_code', 'meter_token', 'pin']);
        const units = extractFirstString(apiResult.json, ['units', 'Units', 'mainTokenUnits']);
        if (token) orderRecord.meta = { ...orderRecord.meta, meterToken: token };
        if (units) orderRecord.meta = { ...orderRecord.meta, units };
      }

      // Parse Recharge PIN Vouchers
      if (serviceType === 'recharge_pin') {
        const rawPins =
          (Array.isArray(apiResult.json.data_pin) && apiResult.json.data_pin) ||
          (Array.isArray(apiResult.json.pins) && apiResult.json.pins) ||
          (Array.isArray(apiResult.json.vouchers) && apiResult.json.vouchers) ||
          (Array.isArray(apiResult.json.data) && apiResult.json.data) ||
          [];
        const vouchers: VtuRechargeVoucherItem[] = [];
        for (const item of rawPins) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            const pin = String(rec.pin || rec.fields_pin || rec.code || '').trim();
            const serial = String(rec.serial || rec.serial_number || rec.sn || '').trim();
            const loadCode =
              String(rec.load_code || '').trim() || RECHARGE_PIN_LOAD_CODES[providerName] || '*311*PIN#';
            if (pin) {
              vouchers.push({
                pin,
                serial: serial || `SN-${reference.slice(-6)}-${vouchers.length + 1}`,
                loadCode,
                network: providerName,
                amount: Math.round(providerCost / Math.max(1, quantity)),
              });
            }
          }
        }
        const singlePin = extractFirstString(apiResult.json, ['pin', 'voucher_pin']);
        if (vouchers.length === 0 && singlePin) {
          vouchers.push({
            pin: singlePin,
            serial: extractFirstString(apiResult.json, ['serial', 'serial_number']) || `SN-${reference.slice(-8)}`,
            loadCode: RECHARGE_PIN_LOAD_CODES[providerName] || '*311*PIN#',
            network: providerName,
            amount: Math.round(providerCost / Math.max(1, quantity)),
          });
        }
        if (vouchers.length > 0) {
          orderRecord.meta = { ...orderRecord.meta, vouchers };
        }
      }

      // Parse Education Result Checker PINs (supports top-level and nested Bigisub API v2 response shapes)
      if (serviceType === 'education') {
        const nestedData =
          apiResult.json.data && typeof apiResult.json.data === 'object' && !Array.isArray(apiResult.json.data)
            ? (apiResult.json.data as Record<string, unknown>)
            : null;
        const rawPins =
          (Array.isArray(apiResult.json.pins) && apiResult.json.pins) ||
          (Array.isArray(apiResult.json.cards) && apiResult.json.cards) ||
          (Array.isArray(apiResult.json.epins) && apiResult.json.epins) ||
          (Array.isArray(apiResult.json.tokens) && apiResult.json.tokens) ||
          (nestedData && Array.isArray(nestedData.pins) && nestedData.pins) ||
          (nestedData && Array.isArray(nestedData.cards) && nestedData.cards) ||
          (nestedData && Array.isArray(nestedData.epins) && nestedData.epins) ||
          (nestedData && Array.isArray(nestedData.tokens) && nestedData.tokens) ||
          (Array.isArray(apiResult.json.data) && apiResult.json.data) ||
          [];
        const eduPins: VtuEducationPinItem[] = [];
        for (const item of rawPins) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            const pin = String(
              rec.pin || rec.Pin || rec.token || rec.Token || rec.code || rec.epin || ''
            ).trim();
            const serial = String(
              rec.serial ||
                rec.serial_number ||
                rec.SerialNumber ||
                rec.serial_no ||
                rec.sn ||
                ''
            ).trim();
            if (pin) {
              eduPins.push({ pin, serial: serial || `SER-${eduPins.length + 1}`, exam: providerName });
            }
          } else if (typeof item === 'string' && item.trim()) {
            eduPins.push({ pin: item.trim(), serial: `SER-${eduPins.length + 1}`, exam: providerName });
          }
        }
        const singleEduPin =
          extractFirstString(apiResult.json, ['pin', 'Pin', 'token', 'Token', 'purchased_code', 'epin']) ||
          (nestedData
            ? extractFirstString(nestedData, ['pin', 'Pin', 'token', 'Token', 'purchased_code', 'epin'])
            : '');
        if (eduPins.length === 0 && singleEduPin) {
          const singleSerial =
            extractFirstString(apiResult.json, ['serial', 'serial_number', 'SerialNumber', 'serial_no']) ||
            (nestedData
              ? extractFirstString(nestedData, ['serial', 'serial_number', 'SerialNumber', 'serial_no'])
              : '');
          eduPins.push({
            pin: singleEduPin,
            serial: singleSerial || `SER-${reference.slice(-6)}`,
            exam: providerName,
          });
        }
        if (eduPins.length > 0) {
          orderRecord.meta = { ...orderRecord.meta, educationPins: eduPins };
        }
      }

      if (serviceType === 'bulk_sms') {
        orderRecord.meta = {
          ...orderRecord.meta,
          smsJobId: orderRecord.providerReference || reference,
          deliveryReport: resolvedStatus === 'success' ? 'Dispatched to SMS carrier' : 'Queued for carrier delivery',
        };
      }

      if (serviceType === 'marketing') {
        orderRecord.meta = {
          ...orderRecord.meta,
          socialOrderId: orderRecord.providerReference || reference,
        };
      }

      deps.syncAgentFromUser(authUser);
      deps.savePortalState();

      // Server-First Atomic Save: Persist Data/VTU order to Firestore BEFORE sending HTTP response
      let cloudSaved = false;
      try {
        const headerCloudUid = String(req.headers['x-cloud-uid'] || '').trim();
        const cloudUid =
          headerCloudUid.length >= 3 && headerCloudUid.length <= 128 && /^[a-zA-Z0-9_.@\-]+$/.test(headerCloudUid)
            ? headerCloudUid
            : authUser.email || authUser.id;
        const { persistVtuOrderServerFirst } = await import('../src/services/serverCloudRecords.js');
        const persisted = await persistVtuOrderServerFirst({
          userId: cloudUid,
          serviceType,
          serviceLabel,
          network: dataPlanCloudMeta?.network || providerName,
          planId: dataPlanCloudMeta?.planId,
          planSize: dataPlanCloudMeta?.planSize,
          planType: dataPlanCloudMeta?.planType,
          validity: dataPlanCloudMeta?.validity,
          phoneNumber: dataPlanCloudMeta?.phoneNumber || target,
          target,
          amount: orderRecord.amountCharged,
          status: resolvedStatus === 'success' ? 'success' : 'pending',
          reference,
          providerReference: orderRecord.providerReference,
          message: orderRecord.message,
        });
        cloudSaved = persisted.dataOrderSaved || persisted.ok;
      } catch (cloudErr) {
        console.warn('[VTU Order] Server-first Firestore save warning:', cloudErr instanceof Error ? cloudErr.message : cloudErr);
      }

      res.json({
        ok: true,
        cloudSaved,
        order: orderRecord,
        walletBalance: authUser.walletBalance,
        transaction: debitTx,
        message: orderRecord.message,
      });
    } catch (err) {
      console.error('VTU order error:', err);
      res.status(500).json({ error: 'Unable to process VTU order right now.' });
    }
  });

  // 5. User VTU Orders History (auto-reconciles pending orders via Bigisub without relying on webhooks)
  app.get('/api/vtu/orders', deps.requireVerifiedPortalAuth, async (req, res) => {
    const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const typeFilter = String(req.query.serviceType || '').trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 60));

    const userOrders = vtuOrders
      .filter((o) => {
        if (o.userEmail.toLowerCase() !== authUser.email.toLowerCase()) return false;
        if (typeFilter && o.serviceType !== typeFilter) return false;
        return true;
      })
      .slice(0, limit);

    // Reconcile up to 5 pending orders on history open (respects 30s per-order cooldown)
    const pendingToCheck = userOrders.filter((o) => o.status === 'pending').slice(0, 5);
    for (const pendingOrder of pendingToCheck) {
      try {
        await reconcileOrder(pendingOrder);
      } catch {
        // Never fail history load if upstream requery fails
      }
    }

    res.json({
      orders: userOrders,
      total: userOrders.length,
      walletBalance: authUser.walletBalance,
    });
  });

  // 5b. Single Order Detail (auto-reconciles if pending)
  app.get('/api/vtu/orders/:reference', deps.requireVerifiedPortalAuth, async (req, res) => {
    const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const ref = String(req.params.reference || '').trim();
    const order = vtuOrders.find((o) => o.reference === ref);
    if (!order || order.userEmail.toLowerCase() !== authUser.email.toLowerCase()) {
      res.status(404).json({ error: 'VTU order not found.' });
      return;
    }
    if (order.status === 'pending') {
      try {
        await reconcileOrder(order);
      } catch {
        // Non-fatal
      }
    }
    res.json({ ok: true, order, walletBalance: authUser.walletBalance });
  });

  // 5c. Bulk SMS Per-Job Delivery Status
  app.get('/api/vtu/sms-status/:jobId', deps.requireVerifiedPortalAuth, async (req, res) => {
    try {
      const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Sign in required.' });
        return;
      }
      const jobId = String(req.params.jobId || '').trim().slice(0, 96);
      if (!jobId) {
        res.status(400).json({ error: 'Enter a valid SMS Job ID.' });
        return;
      }
      const smsOrder = vtuOrders.find(
        (o) =>
          o.userEmail.toLowerCase() === authUser.email.toLowerCase() &&
          o.serviceType === 'bulk_sms' &&
          (o.reference === jobId || o.providerReference === jobId || o.meta?.smsJobId === jobId)
      );
      const statusRes = await callPartnerVtuApi(
        'bulkSmsStatus',
        {
          method: 'GET',
          query: { job_id: smsOrder?.meta?.smsJobId || jobId, reference: jobId },
          timeoutMs: 25000,
          reference: jobId,
          silentOnError: true,
        },
        deps.isBlockedHost
      );
      if (!statusRes.ok) {
        res.status(502).json({
          ok: false,
          error: sanitizeVtuTextForClient(
            extractBigisubMessage(statusRes.json, '3XHUB SMS status check is temporarily unavailable.'),
            '3XHUB SMS status check is temporarily unavailable.'
          ),
        });
        return;
      }
      const deliveryReport = sanitizeVtuTextForClient(
        extractFirstString(statusRes.json, ['delivery_report', 'status', 'message']),
        'Delivered'
      );
      if (smsOrder) {
        smsOrder.meta = { ...smsOrder.meta, deliveryReport };
        deps.savePortalState();
      }
      res.json({
        ok: true,
        jobId,
        status: normalizeProviderOrderStatus(statusRes.json, true),
        deliveryReport,
        order: smsOrder || null,
      });
    } catch (err) {
      console.error('Bulk SMS status error:', err);
      res.status(500).json({ error: '3XHUB SMS status check failed. Please try again.' });
    }
  });

  // 6. Transaction Status & Reconciliation (User-owned, webhook-free via reconcileOrder)
  app.post('/api/vtu/orders/:reference/reconcile', deps.requireVerifiedPortalAuth, async (req, res) => {
    try {
      const authUser = (req as Request & { authUser?: VtuHostUser | null }).authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Sign in required.' });
        return;
      }

      const ref = String(req.params.reference || '').trim();
      const order = vtuOrders.find((o) => o.reference === ref);
      if (!order || order.userEmail.toLowerCase() !== authUser.email.toLowerCase()) {
        res.status(404).json({ error: 'VTU order not found.' });
        return;
      }

      if (!getBigisubConfig().hasKey) {
        const branded = get3XHubErrorMessage('service unavailable', 'vtu');
        res.status(503).json({
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
          order,
        });
        return;
      }

      const result = await reconcileOrder(order);
      const refundTx = result.refunded
        ? authUser.transactions.find((t) => t.reference === `${order.reference}-RF`) || null
        : null;

      res.json({
        ok: true,
        order: result.order,
        updated: result.updated,
        skipped: result.skipped,
        refunded: result.refunded,
        walletBalance: authUser.walletBalance,
        ...(refundTx ? { transaction: refundTx } : {}),
      });
    } catch (err) {
      console.error('VTU reconcile error:', err);
      res.status(500).json({ error: 'Unable to reconcile transaction status right now.' });
    }
  });

  // 7. Vercel Cron Reconciliation Route (/api/vtu/reconcile — every 5 minutes, NO user login required)
  // Protected by Authorization: Bearer ${process.env.CRON_SECRET} (auth skipped ONLY if CRON_SECRET is unset in dev)
  const handleCronReconcile = async (req: Request, res: Response) => {
    try {
      const cronSecret = (process.env.CRON_SECRET || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
      const isProd =
        Boolean(process.env.VERCEL || process.env.RENDER) || process.env.NODE_ENV === 'production';

      if (cronSecret) {
        const authHeader = (req.get('authorization') || '').trim();
        const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const providedBuf = Buffer.from(provided, 'utf8');
        const expectedBuf = Buffer.from(cronSecret, 'utf8');
        if (
          providedBuf.length !== expectedBuf.length ||
          !crypto.timingSafeEqual(providedBuf, expectedBuf)
        ) {
          res.status(401).json({ ok: false, error: 'Unauthorized cron request.' });
          return;
        }
      } else if (isProd) {
        res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured in production.' });
        return;
      }

      const nowMs = Date.now();
      const oneMinuteAgo = nowMs - 60_000;

      let checked = 0;
      let updated = 0;
      let refunded = 0;
      let skipped = 0;
      const seenRefs = new Set<string>();

      // 7a. Reconcile in-memory pending orders older than 1 minute
      const pendingMemOrders = vtuOrders.filter(
        (o) => o.status === 'pending' && o.createdAtMs <= oneMinuteAgo
      );
      for (const order of pendingMemOrders) {
        seenRefs.add(order.reference);
        checked += 1;
        const r = await reconcileOrder(order);
        if (r.updated) updated += 1;
        if (r.refunded) refunded += 1;
        if (r.skipped) skipped += 1;
      }

      // 7b. Also reconcile cold-start pending orders stored in Cloud Firestore (older than 1 minute)
      try {
        const { listPendingVtuOrdersFromFirestore } = await import('../src/services/serverCloudRecords.js');
        const fsPending = await listPendingVtuOrdersFromFirestore(40);
        for (const fsOrder of fsPending) {
          if (seenRefs.has(fsOrder.reference) || fsOrder.createdAtMs > oneMinuteAgo) continue;
          seenRefs.add(fsOrder.reference);
          checked += 1;

          const synthetic: VtuOrderRecord = {
            id: `fs_${fsOrder.reference}`,
            reference: fsOrder.reference,
            providerTransactionId:
              fsOrder.providerReference && fsOrder.providerReference !== fsOrder.reference
                ? fsOrder.providerReference
                : undefined,
            providerReference: fsOrder.providerReference || undefined,
            userId: fsOrder.userId,
            userEmail: fsOrder.userId,
            userName: fsOrder.userId,
            userTier: 'user',
            serviceType: 'data',
            serviceLabel: 'Buy Data',
            providerName: fsOrder.network,
            target: fsOrder.phoneNumber,
            planLabel: `${fsOrder.network} Data`,
            quantity: 1,
            providerCost: fsOrder.amount,
            amountCharged: fsOrder.amount,
            profit: 0,
            status: 'pending',
            refunded: false,
            message: 'Processing, check history',
            createdAt: new Date(fsOrder.createdAtMs).toISOString(),
            createdAtMs: fsOrder.createdAtMs,
            updatedAt: new Date(fsOrder.createdAtMs).toISOString(),
          };

          const r = await reconcileOrder(synthetic);
          if (r.updated) {
            updated += 1;
            if (synthetic.status === 'failed' && !r.refunded && fsOrder.userId && fsOrder.amount > 0) {
              const coldRefunded = await refundColdStartOrderOnce(
                fsOrder.reference,
                fsOrder.userId,
                fsOrder.amount,
                'Reconcile'
              );
              if (coldRefunded) refunded += 1;
            } else if (r.refunded) {
              refunded += 1;
            }
          }
          if (r.skipped) skipped += 1;
        }
      } catch (fsCronErr) {
        console.warn('[VTU_CRON_RECONCILE] Firestore scan skipped:', fsCronErr instanceof Error ? fsCronErr.message : fsCronErr);
      }

      res.status(200).json({ ok: true, checked, updated, refunded, skipped });
    } catch (err) {
      console.error('[VTU_CRON_RECONCILE_ERROR]', err instanceof Error ? err.message : err);
      res.status(500).json({ ok: false, error: 'Reconciliation run failed.' });
    }
  };

  app.get('/api/vtu/reconcile', handleCronReconcile);
  app.post('/api/vtu/reconcile', handleCronReconcile);

  // 8. Admin: Live VTU Provider Wallet Balance Sync & Low-Balance Alert (never reads VTU_WEBHOOK_SECRET)
  app.get('/api/vtu/admin/balance', deps.requireAdminAuth, async (req, res) => {
    try {
      const cfg = getBigisubConfig();
      const configured = Boolean(cfg.hasKey && cfg.baseUrl);
      let liveBalance: number | null = null;
      let providerStatus = configured ? 'Connected' : 'Not Configured';
      let errorDetail: string | undefined;

      if (!cfg.hasKey) {
        const missingBalLog = JSON.stringify({
          reason: 'missing_env',
          hasKey: cfg.hasKey,
          hasPin: cfg.hasPin,
          path: getEffectiveVtuEndpoints().balance,
        });
        if (process.env.VERCEL) {
          console.error(`[BIGISUB_VTU_ERROR] ${missingBalLog}`);
        } else {
          console.warn(`[BIGISUB_VTU_ERROR] ${missingBalLog}`);
        }
      }

      if (configured) {
        const balRes = await callPartnerVtuApi(
          'balance',
          { method: 'GET', timeoutMs: 25000, silentOnError: true },
          deps.isBlockedHost
        );
        if (balRes.ok) {
          liveBalance = extractNumber(balRes.json, [
            'wallet_balance',
            'balance',
            'Account_Balance',
            'account_balance',
            'wallet',
          ]);
          providerStatus = liveBalance !== null ? 'Online' : 'Online (Balance field not mapped)';
          lastProviderBalanceSnapshot = {
            fetchedAt: Date.now(),
            balance: liveBalance,
            currency: 'NGN',
            rawStatus: providerStatus,
          };
        } else {
          providerStatus = 'Unavailable';
          errorDetail = sanitizeVtuTextForClient(
            extractFirstString(balRes.json, ['message', 'error']),
            `3XHUB balance sync returned HTTP ${balRes.httpStatus}`
          );
        }
      }

      const completedOrders = vtuOrders.filter((o) => o.status === 'success');
      const pendingOrders = vtuOrders.filter((o) => o.status === 'pending');
      const totalVolume = completedOrders.reduce((acc, o) => acc + o.amountCharged, 0);
      const totalProfit = completedOrders.reduce((acc, o) => acc + o.profit, 0);
      const lowBalanceAlert =
        liveBalance !== null && liveBalance < vtuConfig.lowBalanceThreshold;

      const forwardedHost = (req.get('x-forwarded-host') || req.get('host') || '').trim();
      const configuredAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const hostBase =
        configuredAppUrl && /^https?:\/\//i.test(configuredAppUrl)
          ? configuredAppUrl
          : forwardedHost
            ? `${req.get('x-forwarded-proto') || req.protocol || 'https'}://${forwardedHost}`
            : 'https://3xhub.vercel.app';

      const webhookSecretConfigured = Boolean(
        (process.env.VTU_WEBHOOK_SECRET || '')
          .trim()
          .replace(/^['"]+|['"]+$/g, '')
          .trim()
      );

      res.json({
        configured,
        webhookSecretConfigured,
        webhookUrl: `${hostBase}/api/vtu/webhook`,
        providerStatus,
        balance: liveBalance,
        lastSyncedAt: lastProviderBalanceSnapshot?.fetchedAt || null,
        lowBalanceThreshold: vtuConfig.lowBalanceThreshold,
        lowBalanceAlert,
        errorDetail,
        metrics: {
          totalOrders: vtuOrders.length,
          completedCount: completedOrders.length,
          pendingCount: pendingOrders.length,
          totalVolume: Math.round(totalVolume),
          totalProfit: Math.round(totalProfit),
        },
      });
    } catch (err) {
      console.error('Admin VTU balance error:', err);
      res.status(500).json({ error: 'Unable to fetch VTU provider balance right now.' });
    }
  });

  // 9. Admin: Get & Save VTU Pricing / Profit Margins & Endpoint Overrides
  app.get('/api/vtu/admin/pricing', deps.requireAdminAuth, (_req, res) => {
    res.json({
      config: vtuConfig,
      effectiveEndpoints: getEffectiveVtuEndpoints(),
    });
  });

  app.post('/api/vtu/admin/pricing', deps.requireAdminAuth, (req, res) => {
    const adminRole = (req as Request & { adminRole?: string }).adminRole;
    if (adminRole && adminRole !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can update VTU profit margins and endpoints.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<VtuPersistedConfig>;

    if (typeof body.lowBalanceThreshold === 'number' && Number.isFinite(body.lowBalanceThreshold) && body.lowBalanceThreshold >= 0) {
      vtuConfig.lowBalanceThreshold = Math.round(body.lowBalanceThreshold);
    }

    if (typeof body.smsUnitCost === 'number' && Number.isFinite(body.smsUnitCost) && body.smsUnitCost >= 0.5 && body.smsUnitCost <= 500) {
      vtuConfig.smsUnitCost = Math.round(body.smsUnitCost * 100) / 100;
    }

    if (body.serviceMargins && typeof body.serviceMargins === 'object') {
      for (const key of Object.keys(vtuConfig.serviceMargins) as VtuServiceType[]) {
        const incoming = body.serviceMargins[key];
        if (!incoming) continue;
        const markupType: VtuMarkupType = incoming.markupType === 'percent' ? 'percent' : 'fixed';
        const userMarkup = Number(incoming.userMarkup);
        const agentMarkup = Number(incoming.agentMarkup);
        if (Number.isFinite(userMarkup) && userMarkup >= -50 && userMarkup <= 100000) {
          vtuConfig.serviceMargins[key].userMarkup = userMarkup;
        }
        if (Number.isFinite(agentMarkup) && agentMarkup >= -50 && agentMarkup <= 100000) {
          vtuConfig.serviceMargins[key].agentMarkup = agentMarkup;
        }
        vtuConfig.serviceMargins[key].markupType = markupType;
        if (typeof incoming.enabled === 'boolean') {
          vtuConfig.serviceMargins[key].enabled = incoming.enabled;
        }
      }
    }

    if (Array.isArray(body.planOverrides)) {
      vtuConfig.planOverrides = body.planOverrides
        .filter(
          (o): o is VtuPlanMarginOverride =>
            Boolean(o && typeof o.planKey === 'string' && o.planKey.trim())
        )
        .slice(0, 200)
        .map((o) => ({
          planKey: o.planKey.trim().slice(0, 80),
          label: String(o.label || o.planKey).trim().slice(0, 100),
          markupType: o.markupType === 'percent' ? 'percent' : 'fixed',
          userMarkup: Number.isFinite(Number(o.userMarkup)) ? Number(o.userMarkup) : 0,
          agentMarkup: Number.isFinite(Number(o.agentMarkup)) ? Number(o.agentMarkup) : 0,
        }));
    }

    if (body.endpoints && typeof body.endpoints === 'object') {
      const nextEndpoints: Partial<VtuEndpointConfig> = { ...vtuConfig.endpoints };
      for (const [k, v] of Object.entries(body.endpoints)) {
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if (!trimmed) {
            delete nextEndpoints[k as keyof VtuEndpointConfig];
          } else if (/^\/[a-zA-Z0-9/_\-.]{1,120}$/.test(trimmed) && !trimmed.includes('..')) {
            nextEndpoints[k as keyof VtuEndpointConfig] = trimmed;
          }
        }
      }
      vtuConfig.endpoints = nextEndpoints;
      invalidateVtuCatalogCaches();
    }

    deps.savePortalState();
    res.json({
      ok: true,
      config: vtuConfig,
      effectiveEndpoints: getEffectiveVtuEndpoints(),
    });
  });

  // 10. Admin: View & Reconcile All VTU Orders
  app.get('/api/vtu/admin/orders', deps.requireAdminAuth, (req, res) => {
    const statusFilter = String(req.query.status || '').trim().toLowerCase();
    const serviceFilter = String(req.query.serviceType || '').trim().toLowerCase();
    const list = vtuOrders
      .filter((o) => {
        if (statusFilter && o.status !== statusFilter) return false;
        if (serviceFilter && o.serviceType !== serviceFilter) return false;
        return true;
      })
      .slice(0, 150);
    res.json({ orders: list, total: vtuOrders.length });
  });

  app.post('/api/vtu/admin/orders/:reference/reconcile', deps.requireAdminAuth, async (req, res) => {
    const ref = String(req.params.reference || '').trim();
    const order = vtuOrders.find((o) => o.reference === ref);
    if (!order) {
      res.status(404).json({ error: 'VTU order not found.' });
      return;
    }

    if (!getBigisubConfig().hasKey) {
      res.status(503).json({ error: '3XHUB VTU service is temporarily unavailable.' });
      return;
    }

    const result = await reconcileOrder(order, { force: true });
    res.json({
      ok: true,
      order: result.order,
      updated: result.updated,
      skipped: result.skipped,
      refunded: result.refunded,
    });
  });
}

function requireSoftOrVerifiedAuth(deps: VtuRouteDeps) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      next();
      return;
    }
    void deps.requireVerifiedPortalAuth(req, res, next);
  };
}

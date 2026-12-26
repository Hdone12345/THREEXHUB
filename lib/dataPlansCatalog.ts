export type DataNetworkId = 'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE';
export type DataPlanTypeBadge = 'GIFTING' | 'SME' | 'CGIFTING' | 'DATATRANSFER';

export interface DataPlanCatalogEntry {
  id: string;
  network: DataNetworkId;
  size: string;
  price: number;
  validity: string;
  type: DataPlanTypeBadge;
  /** Optional provider-side Bigisub plan code override */
  providerPlanId?: string;
}

export const DATA_NETWORKS: readonly DataNetworkId[] = ['MTN', 'GLO', 'AIRTEL', '9MOBILE'] as const;

export const DATA_PLAN_FILTER_TYPES: readonly ('ALL' | DataPlanTypeBadge)[] = [
  'ALL',
  'SME',
  'GIFTING',
  'CGIFTING',
  'DATATRANSFER',
] as const;

export const BIGISUB_NETWORK_ID: Record<DataNetworkId, number> = {
  MTN: 1,
  GLO: 2,
  AIRTEL: 3,
  '9MOBILE': 4,
};

type CompactPlanTuple = readonly [
  size: string,
  price: number,
  validity: string,
  type: DataPlanTypeBadge,
];

function buildNetworkPlans(
  network: DataNetworkId,
  tuples: readonly CompactPlanTuple[]
): DataPlanCatalogEntry[] {
  const netSlug = network.toLowerCase();
  return tuples.map(([size, price, validity, type], idx) => {
    const sizeSlug = size.toLowerCase().replace(/[^a-z0-9.]+/g, '');
    const typeSlug = type.toLowerCase();
    return {
      id: `${netSlug}_${typeSlug}_${sizeSlug}_${price}_${idx + 1}`,
      network,
      size,
      price,
      validity,
      type,
    };
  });
}

const MTN_TUPLES: readonly CompactPlanTuple[] = [
  ['20MB', 25, '1 day', 'GIFTING'],
  ['20MB', 25, '1 day [WHATSAPP]', 'GIFTING'],
  ['500MB', 355, '7days weekly', 'DATATRANSFER'],
  ['500MB', 375, '7-20days', 'SME'],
  ['1GB', 425, '7days', 'DATATRANSFER'],
  ['1GB', 452, '7days weekly SME', 'SME'],
  ['1GB', 470, '2days', 'CGIFTING'],
  ['1GB', 472, '7days', 'SME'],
  ['1GB', 480, '7days weekly', 'DATATRANSFER'],
  ['500MB', 489, '7days weekly', 'GIFTING'],
  ['1GB', 493, '1 day', 'GIFTING'],
  ['500MB', 495, '30 Days SME', 'DATATRANSFER'],
  ['1.2GB', 499, '30 days [ALL SOCIAL]', 'GIFTING'],
  ['1GB', 527, '7days weekly', 'SME'],
  ['1GB', 547, '7days weekly', 'SME'],
  ['1GB', 550, '7 days', 'CGIFTING'],
  ['1GB', 640, '7 days', 'CGIFTING'],
  ['1GB', 640, '30 Days', 'SME'],
  ['1.5GB', 640, '2days', 'GIFTING'],
  ['1GB', 650, '30 Days SME', 'DATATRANSFER'],
  ['1GB', 670, '30 Days', 'SME'],
  ['1.5GB', 700, '2 days', 'GIFTING'],
  ['4GB', 995, '2 days', 'GIFTING'],
  ['4GB', 1195, '2days', 'GIFTING'],
  ['2GB', 1200, '30 Days', 'SME'],
  ['5GB', 1215, '2days', 'GIFTING'],
  ['2GB', 1220, '30Days (SME)', 'DATATRANSFER'],
  ['2GB', 1240, '30 Days', 'SME'],
  ['4GB', 1315, '2days', 'GIFTING'],
  ['5GB', 1340, '2days', 'GIFTING'],
  ['3.5GB', 1499, '7days', 'GIFTING'],
  ['6.5GB', 1520, '2days', 'GIFTING'],
  ['2GB', 1535, '30 days', 'GIFTING'],
  ['6.5GB', 1670, '2days', 'GIFTING'],
  ['3GB', 1830, '30 Days', 'SME'],
  ['8GB', 1830, '2days', 'GIFTING'],
  ['3GB', 1860, '30Days (SME)', 'DATATRANSFER'],
  ['3GB', 1880, '30 Days', 'SME'],
  ['2.7GB', 1985, '30 Days', 'GIFTING'],
  ['8GB', 2015, '2days', 'GIFTING'],
  ['3.5GB', 2487, '30 Days', 'GIFTING'],
  ['5GB', 2560, '30 days', 'CGIFTING'],
  ['5GB', 2630, '30 days', 'CGIFTING'],
  ['5GB', 2700, '30Days (SME)', 'DATATRANSFER'],
  ['5GB', 2800, '30 Days', 'SME'],
  ['5GB', 2820, '30 Days', 'SME'],
  ['11GB', 3488, '7days weekly', 'GIFTING'],
  ['7GB', 3500, '30 Days', 'GIFTING'],
  ['10GB', 3650, '30 days', 'CGIFTING'],
  ['10GB', 3850, '30 days', 'CGIFTING'],
  ['15GB', 3990, '7 days', 'GIFTING'],
  ['12.5GB', 4450, '14 days', 'GIFTING'],
  ['10GB', 4700, '30 days', 'CGIFTING'],
  ['15GB', 5225, '30 days', 'CGIFTING'],
  ['10GB', 5366, '30 Days', 'GIFTING'],
  ['12.5GB', 5460, '30 Days', 'GIFTING'],
  ['15GB', 5775, '30 days', 'CGIFTING'],
  ['18GB', 5975, '14 days', 'GIFTING'],
  ['16.5GB', 6460, '30 Days', 'GIFTING'],
  ['20GB', 7000, '30 days', 'CGIFTING'],
  ['20GB', 7455, '30 Days', 'GIFTING'],
  ['20GB', 7650, '30 days', 'CGIFTING'],
  ['28GB', 7940, '14 days', 'GIFTING'],
  ['25GB', 8950, '30 Days', 'GIFTING'],
  ['40GB', 9920, '14 days', 'GIFTING'],
  ['36GB', 10940, '30 Days', 'GIFTING'],
  ['65GB', 15915, '30 Days', 'GIFTING'],
  ['75GB', 17885, '30 Days', 'GIFTING'],
  ['165GB', 34785, '30 Days', 'GIFTING'],
  ['150GB', 39500, '2 MONTH', 'GIFTING'],
  ['250GB', 54760, '30 Days', 'GIFTING'],
  ['480GB', 89500, '3 MONTH', 'GIFTING'],
];

const GLO_TUPLES: readonly CompactPlanTuple[] = [
  ['45MB', 49, '1day', 'SME'],
  ['40MB', 50, '1 day', 'DATATRANSFER'],
  ['200MB', 95, '14 days', 'CGIFTING'],
  ['125MB', 98, '100MB day 15MB nite', 'SME'],
  ['200MB', 105, '14 days', 'CGIFTING'],
  ['750MB', 120, '1 night 12am to 5am', 'SME'],
  ['275MB', 198, '2 days', 'SME'],
  ['260MB', 198, '350MB incl 110MB xtr', 'GIFTING'],
  ['875MB', 210, '2days {sat & sun}', 'SME'],
  ['500MB', 223, '30 days', 'CGIFTING'],
  ['1GB', 245, '1 days', 'SME'],
  ['1GB', 270, '1 days', 'SME'],
  ['1GB', 299, '1day all social media', 'DATATRANSFER'],
  ['1GB', 300, 'social plan', 'DATATRANSFER'],
  ['1.5GB', 350, '1 day', 'SME'],
  ['1GB', 375, '7 days', 'CGIFTING'],
  ['1.5GB', 385, '1 day', 'SME'],
  ['1GB', 385, '3 days', 'CGIFTING'],
  ['1GB', 400, '3 days', 'CGIFTING'],
  ['1GB', 415, '7 days', 'CGIFTING'],
  ['1.024GB', 435, '30 Days CG', 'CGIFTING'],
  ['1.5GB', 499, 'social plan', 'DATATRANSFER'],
  ['3GB', 695, '1day', 'SME'],
  ['3.75GB', 745, '1 day', 'SME'],
  ['2GB', 890, '30 Days CG', 'CGIFTING'],
  ['2.6GB', 990, '30day (1.9gb day - 2gb 9t)', 'GIFTING'],
  ['2.6GB', 995, '30D 1.9day+2night', 'DATATRANSFER'],
  ['3GB', 1155, '3 days', 'CGIFTING'],
  ['3GB', 1200, '7 days', 'CGIFTING'],
  ['3.7GB', 1230, '1.7gbDay+2g9t 7days', 'GIFTING'],
  ['6GB', 1293, '1day', 'SME'],
  ['3.072GB', 1335, '30 Days CG', 'CGIFTING'],
  ['5GB', 1490, '30D 2day+3night', 'DATATRANSFER'],
  ['5GB', 1925, '3 days', 'CGIFTING'],
  ['6.25GB', 1940, '30days 3.15gbday + 3', 'GIFTING'],
  ['6.25GB', 1990, '30D 3.15day+3night', 'DATATRANSFER'],
  ['5GB', 1999, '7 days', 'CGIFTING'],
  ['5.12GB', 2225, '30 Days CG', 'CGIFTING'],
  ['9.8GB', 2370, '7 Days', 'SME'],
  ['7.25GB', 2398, '30days 3.5gbday + 4g', 'GIFTING'],
  ['10GB', 2890, '30days 6.8gday + 4gbn', 'GIFTING'],
  ['12.5GB', 3845, '30 days', 'GIFTING'],
  ['12.5GB', 3985, '30Days', 'DATATRANSFER'],
  ['10.8GB', 4450, '30 Days CG', 'CGIFTING'],
  ['16.5GB', 4770, '30 Days', 'GIFTING'],
  ['18GB', 4960, '30D 16.5day+1.5nit', 'DATATRANSFER'],
  ['28GB', 7650, '30 Days', 'GIFTING'],
  ['28GB', 7950, '30D 26day+2night', 'DATATRANSFER'],
  ['38GB', 9590, '30Days', 'GIFTING'],
  ['40GB', 9900, '30Days', 'DATATRANSFER'],
  ['64GB', 14590, '30Days', 'GIFTING'],
  ['107GB', 19670, '30Days', 'GIFTING'],
];

const AIRTEL_TUPLES: readonly CompactPlanTuple[] = [
  ['75MB', 75, '1 day (loan safe)', 'GIFTING'],
  ['200MB', 101, '2 days', 'GIFTING'],
  ['200MB', 103, '2 days (loan safe)', 'GIFTING'],
  ['110MB', 109, '1 day (loan safe)', 'GIFTING'],
  ['200MB', 113, '2 days', 'GIFTING'],
  ['300MB', 129, '7 days', 'CGIFTING'],
  ['500MB', 215, '7 days', 'CGIFTING'],
  ['300MB', 299, '1 day (loan safe)', 'GIFTING'],
  ['1GB', 306, '3 days social bundle (loan safe)', 'GIFTING'],
  ['500MB', 362, '1 day (loan safe)', 'GIFTING'],
  ['1GB', 440, '7 days', 'CGIFTING'],
  ['1.5GB', 475, '1 days', 'SME'],
  ['1GB', 509, '1 day (loan safe)', 'GIFTING'],
  ['1.5GB', 510, '1 days', 'GIFTING'],
  ['500MB', 516, '7 days (loan safe)', 'GIFTING'],
  ['1.5GB', 525, '1 days', 'SME'],
  ['2GB', 617, '2 days (loan safe)', 'GIFTING'],
  ['2GB', 678, '2 days (loan safe)', 'GIFTING'],
  ['2GB', 774, '2 days (loan safe)', 'GIFTING'],
  ['1GB', 801, '7days weekly', 'GIFTING'],
  ['1GB', 813, '7 days (loan safe)', 'GIFTING'],
  ['2GB', 880, '30 days', 'CGIFTING'],
  ['4GB', 1025, '2 days (loan safe)', 'GIFTING'],
  ['1.5GB', 1035, '7 days (loan safe)', 'GIFTING'],
  ['4GB', 1128, '2 days (loan safe)', 'GIFTING'],
  ['3GB', 1320, '30 days', 'CGIFTING'],
  ['2GB', 1514, '30Days (loan safe)', 'GIFTING'],
  ['3.5GB', 1519, 'Weekly [with extra 3.5]', 'GIFTING'],
  ['6GB', 1528, '2 days', 'GIFTING'],
  ['3.5GB', 1541, '7 days (loan safe)', 'GIFTING'],
  ['4GB', 1545, '7days weekly (loan safe)', 'GIFTING'],
  ['3GB', 2008, '30Days', 'GIFTING'],
  ['6GB', 2025, '7 days (loan safe)', 'GIFTING'],
  ['3GB', 2037, '30 days (loan safe)', 'GIFTING'],
  ['5GB', 2200, '30 days', 'CGIFTING'],
  ['4GB', 2538, '30 Days', 'GIFTING'],
  ['4GB', 2563, '30 days (loan safe)', 'GIFTING'],
  ['10GB', 3089, '7days weekly (loan safe)', 'GIFTING'],
  ['8GB', 3089, '30 days (loan safe)', 'GIFTING'],
  ['10GB', 3450, '30 days', 'SME'],
  ['10GB', 4056, '30 Days (loan safe)', 'GIFTING'],
  ['10GB', 4400, '30 days', 'CGIFTING'],
  ['13GB', 5525, '30 days', 'SME'],
  ['18GB', 6063, '30Days (loan safe)', 'GIFTING'],
  ['15GB', 6600, '30 days', 'CGIFTING'],
  ['25GB', 8101, '30 Days (loan safe)', 'GIFTING'],
  ['20GB', 8800, '30 days', 'CGIFTING'],
  ['35GB', 10119, '30Days (loan safe)', 'GIFTING'],
  ['35GB', 11645, '30 days', 'SME'],
  ['60GB', 14970, '30 Days', 'SME'],
  ['60GB', 15132, '30 Days Gifting (loan safe)', 'GIFTING'],
  ['100GB', 19900, '30 Days mifi plan (loan safe)', 'GIFTING'],
  ['160GB', 29890, '30Days (loan safe)', 'GIFTING'],
  ['210GB', 40351, '30Days (loan safe)', 'GIFTING'],
  ['300GB', 50336, '90 days (loan safe)', 'GIFTING'],
  ['350GB', 60118, '3 month [120 days] (loan safe)', 'GIFTING'],
  ['680GB', 101308, '1 year (loan safe)', 'GIFTING'],
];

const NINE_MOBILE_TUPLES: readonly CompactPlanTuple[] = [
  ['40MB', 49, '1 day', 'DATATRANSFER'],
  ['83MB', 99, '1 day', 'DATATRANSFER'],
  ['150MB', 148, '+100MB Data** 1 day', 'DATATRANSFER'],
  ['250MB', 197, '7days weekly', 'DATATRANSFER'],
  ['650MB', 494, '3 days', 'DATATRANSFER'],
  ['2GB', 990, '30 Days', 'DATATRANSFER'],
  ['2.3GB', 1190, '30 Days', 'DATATRANSFER'],
  ['4.5GB', 1985, '30Days', 'DATATRANSFER'],
  ['5.2GB', 2477, '30 Days', 'DATATRANSFER'],
  ['6.2GB', 2972, '30 Days', 'DATATRANSFER'],
  ['8.4GB', 3964, '30 Days', 'DATATRANSFER'],
  ['11.4GB', 4964, '30 Days', 'DATATRANSFER'],
];

export const DATA_PLANS_BY_NETWORK: Record<DataNetworkId, readonly DataPlanCatalogEntry[]> = {
  MTN: buildNetworkPlans('MTN', MTN_TUPLES),
  GLO: buildNetworkPlans('GLO', GLO_TUPLES),
  AIRTEL: buildNetworkPlans('AIRTEL', AIRTEL_TUPLES),
  '9MOBILE': buildNetworkPlans('9MOBILE', NINE_MOBILE_TUPLES),
};

export const ALL_DATA_PLANS: readonly DataPlanCatalogEntry[] = [
  ...DATA_PLANS_BY_NETWORK.MTN,
  ...DATA_PLANS_BY_NETWORK.GLO,
  ...DATA_PLANS_BY_NETWORK.AIRTEL,
  ...DATA_PLANS_BY_NETWORK['9MOBILE'],
];

export const DATA_PLAN_BY_ID: ReadonlyMap<string, DataPlanCatalogEntry> = new Map(
  ALL_DATA_PLANS.map((plan) => [plan.id, plan])
);

export function applyDataPlanPriceOverrides(
  plans: readonly DataPlanCatalogEntry[],
  priceOverrides?: Record<string, number> | null
): DataPlanCatalogEntry[] {
  if (!priceOverrides || typeof priceOverrides !== 'object') {
    return plans.map((p) => ({ ...p }));
  }
  return plans.map((plan) => {
    const rawOverride = priceOverrides[plan.id];
    const effectivePrice =
      typeof rawOverride === 'number' && Number.isFinite(rawOverride) && rawOverride >= 1
        ? Math.round(rawOverride)
        : plan.price;
    return { ...plan, price: effectivePrice };
  });
}

export function mapPlanBadgeToProviderPlanType(type: DataPlanTypeBadge): string {
  switch (type) {
    case 'CGIFTING':
      return 'CORPORATE GIFTING';
    case 'DATATRANSFER':
      return 'DATA TRANSFER';
    case 'GIFTING':
      return 'GIFTING';
    case 'SME':
    default:
      return 'SME';
  }
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  Timestamp,
} from 'firebase/firestore';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Download,
  Lock,
  RefreshCw,
  Search,
  Settings,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { db } from '../firebase';
import { apiFetch } from '../services/apiClient';
import type { ManualReviewRequestRecord } from '../services/adminControlService';
import { ALL_DATA_PLANS } from '../../lib/dataPlansCatalog';

export interface ProfitLedgerRow {
  id: string;
  reference: string;
  source: 'vtu' | 'identity' | 'async_job' | 'manual_queue' | 'firestore';
  category: 'VTU & Bills' | 'NIN & Identity' | 'BVN Services' | 'CAC & Agency';
  serviceName: string;
  userName: string;
  userEmail: string;
  revenue: number;
  outflow: number;
  profit: number;
  status: 'completed' | 'pending' | 'refunded';
  createdAtMs: number;
}

interface PricingCostItem {
  id: string;
  category: string;
  serviceName: string;
  userPrice: number;
  agentPrice: number;
  apiCost: number;
  status: string;
}

type PeriodFilter = 'today' | 'week' | 'month' | 'year' | 'all';

interface SuperAdminProfitPanelProps {
  isSuperAdmin: boolean;
  firebaseAuthSignedIn: boolean;
  reviewRequests: ManualReviewRequestRecord[];
  onOpenPricingSettings: () => void;
  onNotify: (msg: string) => void;
}

const PERIOD_OPTIONS: Array<{ id: PeriodFilter; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'year', label: 'This Year' },
  { id: 'all', label: 'All Time' },
];

const CATEGORIES = [
  'All',
  'VTU & Bills',
  'NIN & Identity',
  'BVN Services',
  'CAC & Agency',
] as const;

function toTimestampMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toDate().getTime();
  if (
    value &&
    typeof value === 'object' &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    return ((value as { seconds: number }).seconds || 0) * 1000;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function getPeriodStartMs(period: PeriodFilter, nowDate: Date): number {
  if (period === 'all') return 0;
  const start = new Date(nowDate);
  if (period === 'today') {
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  if (period === 'week') {
    const day = start.getDay(); // 0=Sun..6=Sat
    const diffToMonday = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diffToMonday);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  if (period === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  // year
  start.setMonth(0, 1);
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}

function formatNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = Math.abs(safe).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return `${safe < 0 ? '-' : ''}₦${formatted}`;
}

function resolveCostFromCatalog(
  serviceHint: string,
  revenue: number,
  pricingCatalog: PricingCostItem[]
): number {
  const hint = serviceHint.toLowerCase();
  const findById = (id: string) => pricingCatalog.find((p) => p.id === id);

  let matched: PricingCostItem | undefined;
  if (hint.includes('bvn_full') || hint.includes('full details')) matched = findById('vp-bvn-full-details');
  else if (hint.includes('bvn_premium') || (hint.includes('bvn') && hint.includes('premium'))) matched = findById('vp-bvn-premium');
  else if (hint.includes('central_risk') || hint.includes('central risk')) matched = findById('prc-3b');
  else if (hint.includes('bvn_retriev') || hint.includes('bvn retrieval')) matched = findById('prc-3');
  else if (hint.includes('bvn_mod') || (hint.includes('bvn') && hint.includes('modif'))) matched = findById('prc-5');
  else if (hint.includes('bvn_onboard') || hint.includes('bvn licence')) matched = findById('prc-10');
  else if (hint.includes('ipe_mod')) matched = findById('vp-ipe-mod');
  else if (hint.includes('ipe')) matched = findById('vp-ipe');
  else if (hint.includes('validation')) matched = findById('vp-validation');
  else if (hint.includes('personaliz') || hint.includes('personalis')) matched = findById('vp-personalization');
  else if (hint.includes('demo')) matched = findById('vp-nin-demo');
  else if (hint.includes('nin_mod') || (hint.includes('nin') && hint.includes('modif'))) matched = findById('prc-4');
  else if (hint.includes('nin_standard') || (hint.includes('nin') && hint.includes('standard'))) matched = findById('vp-nin-standard');
  else if (hint.includes('nin') || hint.includes('vnin')) matched = findById('prc-1');
  else if (hint.includes('bvn')) matched = findById('vp-bvn-full-details');
  else if (hint.includes('cac_premium')) matched = findById('vp-cac-premium');
  else if (hint.includes('cac_advance')) matched = findById('vp-cac-advance');
  else if (hint.includes('cac_basic')) matched = findById('vp-cac-basic');
  else if (hint.includes('cac')) matched = findById('prc-9');
  else if (hint.includes('scuml')) matched = findById('vp-scuml');
  else if (hint.includes('tin') || hint.includes('tcc')) matched = findById('vp-tin');
  else if (hint.includes('driver')) matched = findById('vp-drivers-license');
  else if (hint.includes('passport')) matched = findById('vp-passport');
  else if (hint.includes('voter') || hint.includes('pvc')) matched = findById('vp-voters-card');
  else if (hint.includes('plate')) matched = findById('vp-plate-number');
  else if (hint.includes('chassis') || hint.includes('vin')) matched = findById('vp-vin-chassis');
  else if (hint.includes('meter')) matched = findById('vp-meter-address');
  else if (hint.includes('bank') || hint.includes('nuban')) matched = findById('vp-bank-account');

  if (matched) {
    return Math.min(revenue, Math.max(0, Number(matched.apiCost) || 0));
  }
  return Math.round(Math.max(0, revenue) * 0.65 * 100) / 100;
}

function summarizeRows(rows: ProfitLedgerRow[]) {
  let revenue = 0;
  let outflow = 0;
  let profit = 0;
  let refundedTotal = 0;
  let completedCount = 0;
  let pendingCount = 0;
  let refundedCount = 0;

  for (const r of rows) {
    if (r.status === 'refunded') {
      refundedCount += 1;
      refundedTotal += r.outflow;
    } else if (r.status === 'completed') {
      completedCount += 1;
      revenue += r.revenue;
      outflow += r.outflow;
      profit += r.profit;
    } else {
      pendingCount += 1;
      // Pending paid orders still have inflow/outflow estimate tracked separately or included cleanly
      revenue += r.revenue;
      outflow += r.outflow;
      profit += r.profit;
    }
  }

  const marginPct = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0;
  return {
    revenue: Math.round(revenue * 100) / 100,
    outflow: Math.round(outflow * 100) / 100,
    profit: Math.round(profit * 100) / 100,
    refundedTotal: Math.round(refundedTotal * 100) / 100,
    completedCount,
    pendingCount,
    refundedCount,
    totalOrders: rows.length,
    marginPct,
  };
}

export default function SuperAdminProfitPanel({
  isSuperAdmin,
  firebaseAuthSignedIn,
  reviewRequests,
  onOpenPricingSettings,
  onNotify,
}: SuperAdminProfitPanelProps) {
  const [period, setPeriod] = useState<PeriodFilter>('today');
  const [categoryFilter, setCategoryFilter] = useState<(typeof CATEGORIES)[number]>('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverEntries, setServerEntries] = useState<ProfitLedgerRow[]>([]);
  const [firestoreEntries, setFirestoreEntries] = useState<ProfitLedgerRow[]>([]);
  const [pricingCatalog, setPricingCatalog] = useState<PricingCostItem[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0);

  const loadAnalytics = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setErrorMsg(null);

    let loadedPricing: PricingCostItem[] = [];
    try {
      const res = await apiFetch('/api/admin/profit-analytics', { method: 'GET' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        entries?: ProfitLedgerRow[];
        pricingCatalog?: PricingCostItem[];
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'Only Super Admin can access Profit & Outflow Analytics.');
        setLoading(false);
        return;
      }
      setServerEntries(Array.isArray(data.entries) ? data.entries : []);
      loadedPricing = Array.isArray(data.pricingCatalog) ? data.pricingCatalog : [];
      setPricingCatalog(loadedPricing);
    } catch {
      setErrorMsg('Failed to fetch profit analytics from server.');
    }

    // Merge real-time Firestore records (Super Admin authorized) so historical records after server restarts are always included
    if (firebaseAuthSignedIn) {
      const mergedFs: ProfitLedgerRow[] = [];
      const planCostMap = new Map<string, number>();
      for (const plan of ALL_DATA_PLANS) {
        // Catalog baseline wholesale price estimate (around 92% of default price when live order isn't in memory)
        planCostMap.set(plan.id, Math.round(plan.price * 0.92));
      }

      try {
        const [dataOrdersSnap, bvnRetSnap, verificationsSnap, activitySnap] = await Promise.all([
          getDocs(query(collection(db, 'data_orders'), limit(200))).catch(() => null),
          getDocs(query(collection(db, 'bvn_retrievals'), limit(200))).catch(() => null),
          getDocs(query(collection(db, 'verifications'), limit(200))).catch(() => null),
          getDocs(query(collection(db, 'activity_logs'), limit(200))).catch(() => null),
        ]);

        if (dataOrdersSnap) {
          for (const d of dataOrdersSnap.docs) {
            const raw = d.data();
            const amount = Math.max(0, Number(raw.amount) || 0);
            const statusRaw = String(raw.status || 'success').toLowerCase();
            const isFailed = statusRaw === 'failed';
            const planId = String(raw.planId || '');
            const estimatedCost = planCostMap.has(planId)
              ? Math.min(amount, planCostMap.get(planId)!)
              : Math.round(amount * 0.92 * 100) / 100;
            mergedFs.push({
              id: `fs_data_${d.id}`,
              reference: String(raw.reference || d.id),
              source: 'firestore',
              category: 'VTU & Bills',
              serviceName: `Data · ${String(raw.network || '')} ${String(raw.planSize || '')}`.trim(),
              userName: String(raw.userId || 'User'),
              userEmail: '',
              revenue: isFailed ? 0 : amount,
              outflow: isFailed ? amount : estimatedCost,
              profit: isFailed ? 0 : Math.round((amount - estimatedCost) * 100) / 100,
              status: isFailed ? 'refunded' : statusRaw === 'pending' ? 'pending' : 'completed',
              createdAtMs: toTimestampMs(raw.createdAt) || Date.now(),
            });
          }
        }

        if (bvnRetSnap) {
          for (const d of bvnRetSnap.docs) {
            const raw = d.data();
            const amount = Math.max(0, Number(raw.amount) || 0);
            const statusRaw = String(raw.status || 'pending').toLowerCase();
            const isFailed = statusRaw === 'failed';
            const cost = resolveCostFromCatalog('bvn_retrieval', amount, loadedPricing);
            mergedFs.push({
              id: `fs_bvnret_${d.id}`,
              reference: String(raw.reference || d.id),
              source: 'firestore',
              category: 'BVN Services',
              serviceName: 'BVN Retrieval',
              userName: `${String(raw.firstName || '')} ${String(raw.lastName || '')}`.trim() || 'User',
              userEmail: '',
              revenue: isFailed ? 0 : amount,
              outflow: isFailed ? amount : cost,
              profit: isFailed ? 0 : Math.round((amount - cost) * 100) / 100,
              status: isFailed ? 'refunded' : statusRaw === 'completed' ? 'completed' : 'pending',
              createdAtMs: toTimestampMs(raw.createdAt) || Date.now(),
            });
          }
        }

        if (verificationsSnap) {
          for (const d of verificationsSnap.docs) {
            const raw = d.data();
            const typeStr = String(raw.type || raw.slipType || 'NIN');
            const isBvn = typeStr.toUpperCase().includes('BVN');
            const defaultPrice =
              typeStr === 'NIN_STANDARD'
                ? loadedPricing.find((p) => p.id === 'vp-nin-standard')?.userPrice || 150
                : isBvn
                  ? loadedPricing.find((p) => p.id === 'vp-bvn-full-details')?.userPrice || 140
                  : loadedPricing.find((p) => p.id === 'prc-1')?.userPrice || 140;
            const cost = resolveCostFromCatalog(typeStr, defaultPrice, loadedPricing);
            mergedFs.push({
              id: `fs_ver_${d.id}`,
              reference: String(raw.reference || d.id),
              source: 'firestore',
              category: isBvn ? 'BVN Services' : 'NIN & Identity',
              serviceName: String(raw.label || typeStr),
              userName: String(raw.fullName || raw.userId || 'User'),
              userEmail: '',
              revenue: defaultPrice,
              outflow: cost,
              profit: Math.round((defaultPrice - cost) * 100) / 100,
              status: 'completed',
              createdAtMs: toTimestampMs(raw.createdAt) || Date.now(),
            });
          }
        }

        if (activitySnap) {
          for (const d of activitySnap.docs) {
            const raw = d.data();
            const amount = Math.max(0, Number(raw.amount) || 0);
            if (amount <= 0) continue;
            const svcType = String(raw.serviceType || '').toLowerCase();
            // Skip wallet funding entries since deposits aren't service revenue/profit
            if (svcType.includes('fund') || svcType.includes('deposit') || svcType.includes('paystack')) {
              continue;
            }
            const statusRaw = String(raw.status || 'success').toLowerCase();
            const isFailed = statusRaw === 'failed';
            const title = String(raw.title || svcType || 'Service');
            const cost = resolveCostFromCatalog(`${svcType} ${title}`, amount, loadedPricing);
            const category: ProfitLedgerRow['category'] =
              svcType.includes('data') ||
              svcType.includes('airtime') ||
              svcType.includes('vtu') ||
              svcType.includes('bill') ||
              svcType.includes('cable') ||
              svcType.includes('electric') ||
              svcType.includes('exam')
                ? 'VTU & Bills'
                : svcType.includes('bvn')
                  ? 'BVN Services'
                  : svcType.includes('cac') || svcType.includes('tin') || svcType.includes('attest')
                    ? 'CAC & Agency'
                    : 'NIN & Identity';
            mergedFs.push({
              id: `fs_act_${d.id}`,
              reference: String(raw.reference || d.id),
              source: 'firestore',
              category,
              serviceName: title,
              userName: String(raw.userId || 'User'),
              userEmail: '',
              revenue: isFailed ? 0 : amount,
              outflow: isFailed ? amount : cost,
              profit: isFailed ? 0 : Math.round((amount - cost) * 100) / 100,
              status: isFailed ? 'refunded' : statusRaw === 'pending' ? 'pending' : 'completed',
              createdAtMs: toTimestampMs(raw.createdAt) || Date.now(),
            });
          }
        }
      } catch (err) {
        console.warn('[SuperAdminProfit] Firestore supplement warning:', err);
      }

      setFirestoreEntries(mergedFs);
    }

    setLastSyncedAt(Date.now());
    setLoading(false);
  }, [isSuperAdmin, firebaseAuthSignedIn]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  // Deduplicate & combine server entries + live Firestore reviewRequests + Firestore collections
  const allEntries = useMemo<ProfitLedgerRow[]>(() => {
    const byRef = new Map<string, ProfitLedgerRow>();

    // Priority 1: Server entries (have exact VTU providerCost & verified records)
    for (const item of serverEntries) {
      const key = item.reference.trim().toUpperCase() || item.id;
      byRef.set(key, item);
    }

    // Priority 2: Live manual review_requests from Firestore
    for (const req of reviewRequests) {
      const key = (req.reference || req.requestId).trim().toUpperCase();
      if (byRef.has(key)) continue;
      const fee = Math.max(0, Number(req.fee) || 0);
      const isRejected = req.status === 'Rejected' || req.paymentStatus === 'REFUNDED';
      const cost = resolveCostFromCatalog(
        `${req.serviceId} ${req.category} ${req.serviceTitle}`,
        fee,
        pricingCatalog
      );
      const hint = `${req.serviceId} ${req.category} ${req.serviceTitle}`.toLowerCase();
      const category: ProfitLedgerRow['category'] =
        hint.includes('cac') ||
        hint.includes('tin') ||
        hint.includes('scuml') ||
        hint.includes('attest') ||
        hint.includes('newspaper')
          ? 'CAC & Agency'
          : hint.includes('bvn')
            ? 'BVN Services'
            : 'NIN & Identity';

      byRef.set(key, {
        id: `rev_${req.requestId}`,
        reference: req.reference || req.requestId,
        source: 'firestore',
        category,
        serviceName: req.serviceTitle || req.serviceId || 'Manual Service',
        userName: req.userName || '3XHUB User',
        userEmail: req.userEmail || '',
        revenue: isRejected ? 0 : fee,
        outflow: isRejected ? fee : cost,
        profit: isRejected ? 0 : Math.round((fee - cost) * 100) / 100,
        status: isRejected
          ? 'refunded'
          : req.status === 'Completed / Released'
            ? 'completed'
            : 'pending',
        createdAtMs: req.createdAtMs || Date.now(),
      });
    }

    // Priority 3: Remaining Firestore historical records
    for (const item of firestoreEntries) {
      const key = item.reference.trim().toUpperCase() || item.id;
      if (!byRef.has(key)) {
        byRef.set(key, item);
      }
    }

    return Array.from(byRef.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [serverEntries, reviewRequests, firestoreEntries, pricingCatalog]);

  // Compute all 4 timeframe snapshots simultaneously for the comparison strip
  const periodSnapshots = useMemo(() => {
    const now = new Date();
    const todayStart = getPeriodStartMs('today', now);
    const weekStart = getPeriodStartMs('week', now);
    const monthStart = getPeriodStartMs('month', now);
    const yearStart = getPeriodStartMs('year', now);

    return {
      today: summarizeRows(allEntries.filter((e) => e.createdAtMs >= todayStart)),
      week: summarizeRows(allEntries.filter((e) => e.createdAtMs >= weekStart)),
      month: summarizeRows(allEntries.filter((e) => e.createdAtMs >= monthStart)),
      year: summarizeRows(allEntries.filter((e) => e.createdAtMs >= yearStart)),
      all: summarizeRows(allEntries),
    };
  }, [allEntries]);

  const periodFilteredEntries = useMemo(() => {
    const startMs = getPeriodStartMs(period, new Date());
    return allEntries.filter((e) => e.createdAtMs >= startMs);
  }, [allEntries, period]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodFilteredEntries.filter((e) => {
      if (categoryFilter !== 'All' && e.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        e.reference.toLowerCase().includes(q) ||
        e.serviceName.toLowerCase().includes(q) ||
        e.userName.toLowerCase().includes(q) ||
        e.userEmail.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q)
      );
    });
  }, [periodFilteredEntries, categoryFilter, search]);

  const activeSummary = useMemo(() => summarizeRows(visibleEntries), [visibleEntries]);

  // Service category breakdown for the selected period
  const categoryBreakdown = useMemo(() => {
    const cats: Array<ProfitLedgerRow['category']> = [
      'VTU & Bills',
      'NIN & Identity',
      'BVN Services',
      'CAC & Agency',
    ];
    return cats.map((cat) => {
      const subset = periodFilteredEntries.filter((e) => e.category === cat);
      return {
        category: cat,
        ...summarizeRows(subset),
      };
    });
  }, [periodFilteredEntries]);

  // Trend chart buckets for the selected period
  const chartBuckets = useMemo(() => {
    const now = new Date();
    interface Bucket {
      key: string;
      label: string;
      revenue: number;
      outflow: number;
      profit: number;
    }
    const buckets: Bucket[] = [];

    if (period === 'today') {
      const blocks = [
        { label: '00–04', start: 0, end: 4 },
        { label: '04–08', start: 4, end: 8 },
        { label: '08–12', start: 8, end: 12 },
        { label: '12–16', start: 12, end: 16 },
        { label: '16–20', start: 16, end: 20 },
        { label: '20–24', start: 20, end: 24 },
      ];
      for (const b of blocks) {
        buckets.push({ key: b.label, label: b.label, revenue: 0, outflow: 0, profit: 0 });
      }
      for (const e of visibleEntries) {
        if (e.status === 'refunded') continue;
        const hr = new Date(e.createdAtMs).getHours();
        const idx = Math.min(5, Math.floor(hr / 4));
        buckets[idx].revenue += e.revenue;
        buckets[idx].outflow += e.outflow;
        buckets[idx].profit += e.profit;
      }
    } else if (period === 'week') {
      const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      for (const l of labels) {
        buckets.push({ key: l, label: l, revenue: 0, outflow: 0, profit: 0 });
      }
      for (const e of visibleEntries) {
        if (e.status === 'refunded') continue;
        const d = new Date(e.createdAtMs).getDay();
        const idx = d === 0 ? 6 : d - 1;
        buckets[idx].revenue += e.revenue;
        buckets[idx].outflow += e.outflow;
        buckets[idx].profit += e.profit;
      }
    } else if (period === 'month') {
      const weeks = ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4', 'Wk 5'];
      for (const w of weeks) {
        buckets.push({ key: w, label: w, revenue: 0, outflow: 0, profit: 0 });
      }
      for (const e of visibleEntries) {
        if (e.status === 'refunded') continue;
        const dayOfMonth = new Date(e.createdAtMs).getDate();
        const idx = Math.min(4, Math.floor((dayOfMonth - 1) / 7));
        buckets[idx].revenue += e.revenue;
        buckets[idx].outflow += e.outflow;
        buckets[idx].profit += e.profit;
      }
    } else {
      // year or all -> 12 months
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (const m of months) {
        buckets.push({ key: m, label: m, revenue: 0, outflow: 0, profit: 0 });
      }
      const targetYear = now.getFullYear();
      for (const e of visibleEntries) {
        if (e.status === 'refunded') continue;
        const dt = new Date(e.createdAtMs);
        if (period === 'year' && dt.getFullYear() !== targetYear) continue;
        const idx = dt.getMonth();
        buckets[idx].revenue += e.revenue;
        buckets[idx].outflow += e.outflow;
        buckets[idx].profit += e.profit;
      }
    }

    const maxVal = Math.max(
      1,
      ...buckets.map((b) => Math.max(b.revenue, b.outflow, b.profit))
    );
    return { buckets, maxVal };
  }, [visibleEntries, period]);

  const handleExportCsv = () => {
    if (visibleEntries.length === 0) {
      onNotify('No records to export for this period.');
      return;
    }
    const headers = [
      'Date',
      'Reference',
      'Category',
      'Service',
      'User',
      'Status',
      'Revenue (NGN)',
      'Outflow / Cost (NGN)',
      'Net Profit (NGN)',
    ];
    const rows = visibleEntries.map((r) => [
      new Date(r.createdAtMs).toISOString(),
      r.reference,
      r.category,
      r.serviceName.replace(/"/g, '""'),
      (r.userName || r.userEmail || 'User').replace(/"/g, '""'),
      r.status,
      r.revenue.toFixed(2),
      r.outflow.toFixed(2),
      r.profit.toFixed(2),
    ]);
    const csv = [
      headers.join(','),
      ...rows.map((cols) => cols.map((c) => `"${c}"`).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `3XHUB_Profit_Report_${period}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onNotify(`Exported ${visibleEntries.length} rows (${period.toUpperCase()}) to CSV.`);
  };

  // Hard client-side visibility gate: strictly Super Admin only
  if (!isSuperAdmin) {
    return null;
  }

  const activePeriodMeta = PERIOD_OPTIONS.find((p) => p.id === period) || PERIOD_OPTIONS[0];
  const avgProfitPerOrder =
    activeSummary.completedCount + activeSummary.pendingCount > 0
      ? activeSummary.profit / (activeSummary.completedCount + activeSummary.pendingCount)
      : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-white">
                Super Admin Profit &amp; Outflow Analytics
              </h1>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                <Lock className="w-3.5 h-3.5" />
                Super Admin Only
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Real-time breakdown of Revenue, Provider Outflow / Cost, and Net Profit across Today, This Week, This Month, and This Year.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onOpenPricingSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 text-amber-300" />
            <span>Edit Costs &amp; Prices</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download CSV</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* 4-Period Executive Quick Comparison Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {(
          [
            { id: 'today', title: 'Today', snap: periodSnapshots.today },
            { id: 'week', title: 'This Week', snap: periodSnapshots.week },
            { id: 'month', title: 'This Month', snap: periodSnapshots.month },
            { id: 'year', title: 'This Year', snap: periodSnapshots.year },
          ] as const
        ).map((card) => {
          const isSelected = period === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setPeriod(card.id)}
              className={`p-4 rounded-2xl border text-left transition cursor-pointer ${
                isSelected
                  ? 'bg-[#102038] border-emerald-400/50'
                  : 'bg-[#0D1629] border-white/10 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-200">{card.title}</span>
                <span className="font-mono tabular-nums text-[11px]">
                  {card.snap.totalOrders} orders
                </span>
              </div>
              <p className="mt-2 text-2xl font-extrabold text-emerald-300 font-mono tabular-nums">
                {formatNaira(card.snap.profit)}
              </p>
              <p className="text-[11px] text-slate-400">Net Profit</p>
              <div className="mt-3 pt-2.5 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono tabular-nums">
                <span className="text-rose-300">Out: {formatNaira(card.snap.outflow)}</span>
                <span className="text-sky-300">In: {formatNaira(card.snap.revenue)}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Period Filter Bar + Category Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0D1629] border border-white/10">
        <div className="flex flex-wrap items-center gap-1.5">
          <Calendar className="w-4 h-4 text-sky-400 mr-1 shrink-0" />
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPeriod(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                period === opt.id
                  ? 'bg-sky-400 text-slate-950'
                  : 'bg-white/[0.05] text-slate-300 hover:bg-white/10'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-400/40'
                  : 'bg-white/[0.04] text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Primary KPI Row for Selected Period */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-[#0D1629] border border-emerald-400/25">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Net Profit ({activePeriodMeta.label})</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-emerald-300 font-mono tabular-nums">
            {formatNaira(activeSummary.profit)}
          </p>
          <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            Margin: {activeSummary.marginPct}% · Avg {formatNaira(avgProfitPerOrder)}/order
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[#0D1629] border border-rose-400/25">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Outflow</span>
            <ArrowUpRight className="w-4 h-4 text-rose-400" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-rose-300 font-mono tabular-nums">
            {formatNaira(activeSummary.outflow)}
          </p>
          <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            Provider Cost · Refunds: {formatNaira(activeSummary.refundedTotal)}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[#0D1629] border border-sky-400/25">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Inflow</span>
            <ArrowDownRight className="w-4 h-4 text-sky-400" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-sky-300 font-mono tabular-nums">
            {formatNaira(activeSummary.revenue)}
          </p>
          <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            Gross Sales across {categoryFilter === 'All' ? 'all services' : categoryFilter}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Transactions Summary</span>
            <Wallet className="w-4 h-4 text-amber-300" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-mono tabular-nums">
            {activeSummary.totalOrders.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            {activeSummary.completedCount} done · {activeSummary.pendingCount} pending · {activeSummary.refundedCount} refunded
          </p>
        </div>
      </div>

      {/* Visual Cashflow Bar Chart + Category Breakdown */}
      <div className="grid lg:grid-cols-12 gap-4">
        {/* Bar Chart */}
        <div className="lg:col-span-7 p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">
                Inflow vs Outflow vs Profit ({activePeriodMeta.label})
              </h2>
              <p className="text-xs text-slate-400">
                Hover bars to inspect exact NGN totals per interval
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Revenue
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-400" /> Outflow
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" /> Profit
              </span>
            </div>
          </div>

          <div className="h-52 flex items-end gap-2 pt-4 pb-1 border-b border-white/10 overflow-x-auto">
            {chartBuckets.buckets.map((b) => {
              const revH = Math.max(b.revenue > 0 ? 6 : 2, Math.round((b.revenue / chartBuckets.maxVal) * 100));
              const outH = Math.max(b.outflow > 0 ? 6 : 2, Math.round((b.outflow / chartBuckets.maxVal) * 100));
              const profH = Math.max(b.profit > 0 ? 6 : 2, Math.round((b.profit / chartBuckets.maxVal) * 100));
              const tooltip = `${b.label} — Revenue: ${formatNaira(b.revenue)} | Outflow: ${formatNaira(b.outflow)} | Profit: ${formatNaira(b.profit)}`;
              return (
                <div
                  key={b.key}
                  title={tooltip}
                  className="flex-1 min-w-[34px] h-full flex flex-col justify-end items-center gap-1.5 group"
                >
                  <div className="w-full h-40 flex items-end justify-center gap-1">
                    <div
                      style={{ height: `${revH}%` }}
                      className="w-2.5 rounded-t bg-sky-400/85 group-hover:bg-sky-300 transition-all"
                    />
                    <div
                      style={{ height: `${outH}%` }}
                      className="w-2.5 rounded-t bg-rose-400/85 group-hover:bg-rose-300 transition-all"
                    />
                    <div
                      style={{ height: `${profH}%` }}
                      className="w-2.5 rounded-t bg-emerald-400/90 group-hover:bg-emerald-300 transition-all"
                    />
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">
                    {b.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Category Breakdown */}
        <div className="lg:col-span-5 p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-white">Profit by Service Category</h2>
            <p className="text-xs text-slate-400">
              {activePeriodMeta.label} breakdown
            </p>
          </div>
          <div className="divide-y divide-white/[0.08]">
            {categoryBreakdown.map((cat) => (
              <div key={cat.category} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">{cat.category}</p>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                    {cat.totalOrders} orders · In {formatNaira(cat.revenue)} · Out {formatNaira(cat.outflow)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-extrabold text-emerald-300 font-mono tabular-nums">
                    {formatNaira(cat.profit)}
                  </p>
                  <p className="text-[10px] text-slate-400 font-mono tabular-nums">
                    {cat.marginPct}% margin
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Detailed Ledger Table */}
      <div className="rounded-2xl bg-[#0D1629] border border-white/10 overflow-hidden">
        <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">
              Transaction Profit &amp; Outflow Ledger
            </h2>
            <p className="text-xs text-slate-400">
              Showing {visibleEntries.length.toLocaleString()} record(s) for {activePeriodMeta.label}
              {lastSyncedAt
                ? ` · Synced ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : ''}
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ref, service, user..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
            />
          </div>
        </div>

        {loading && visibleEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Loading Super Admin profit analytics...
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-200">
              No transactions recorded for {activePeriodMeta.label} yet.
            </p>
            <p className="text-xs text-slate-400">
              As soon as users purchase Data, Airtime, NIN/BVN slips, or Agency services, inflow, outflow, and net profit appear here automatically.
            </p>
            {period !== 'all' && (
              <button
                type="button"
                onClick={() => setPeriod('all')}
                className="mt-2 px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-bold text-sky-200 cursor-pointer"
              >
                View All Time History
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#070D1B] text-slate-400 border-b border-white/10">
                  <th className="py-3 px-4 font-semibold">Date &amp; Ref</th>
                  <th className="py-3 px-4 font-semibold">Service</th>
                  <th className="py-3 px-4 font-semibold">User</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Inflow</th>
                  <th className="py-3 px-4 font-semibold text-right">Outflow</th>
                  <th className="py-3 px-4 font-semibold text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {visibleEntries.slice(0, 120).map((row) => (
                  <tr key={row.id} className="hover:bg-white/[0.03] transition">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono font-semibold text-sky-300">{row.reference}</p>
                      <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {new Date(row.createdAtMs).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-[240px]">
                      <p className="font-semibold text-white truncate">{row.serviceName}</p>
                      <p className="text-[11px] text-slate-400">{row.category}</p>
                    </td>
                    <td className="py-3 px-4 max-w-[180px]">
                      <p className="text-slate-200 truncate">{row.userName}</p>
                      {row.userEmail && (
                        <p className="text-[11px] text-slate-400 truncate">{row.userEmail}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-[11px] font-bold ${
                          row.status === 'completed'
                            ? 'text-emerald-300'
                            : row.status === 'refunded'
                              ? 'text-rose-300'
                              : 'text-amber-300'
                        }`}
                      >
                        {row.status === 'completed'
                          ? 'Completed'
                          : row.status === 'refunded'
                            ? 'Refunded'
                            : 'Pending'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-sky-200 whitespace-nowrap">
                      {formatNaira(row.revenue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-300 whitespace-nowrap">
                      {formatNaira(row.outflow)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-300 whitespace-nowrap">
                      {formatNaira(row.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

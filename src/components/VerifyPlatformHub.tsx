import React, { useCallback, useEffect, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCheck2,
  IdCard,
  Landmark,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import type { WalletTransaction } from './PaystackWalletModal';
import {
  buildBrandedPdfFilename,
  downloadOfficialPdfBlob,
  printOfficialPdfBlob,
} from './VerifiedSlipModal';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';

function extractNameFromJobData(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    const direct =
      rec.fullName ||
      rec.full_name ||
      rec.fullname ||
      rec.name ||
      rec.companyName ||
      rec.company_name ||
      rec.accountName ||
      rec.account_name;
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const parts = [rec.surname || rec.lastName || rec.last_name, rec.firstname || rec.firstName || rec.first_name, rec.middlename || rec.middleName || rec.middle_name]
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim());
    if (parts.length > 0) return parts.join(' ');
    if (rec.data && typeof rec.data === 'object') {
      return extractNameFromJobData(rec.data, fallback);
    }
  }
  return fallback;
}
import FullScreenPdfStudio from './FullScreenPdfStudio';

export type VerifyHubMode = 'lookups' | 'async';
export type VerifyLookupGroup = 'tin' | 'cac' | 'id' | 'vehicle' | 'bank' | 'meter';
export type VerifyAsyncJobType =
  | 'ipe'
  | 'ipe_modification'
  | 'validation'
  | 'personalization'
  | 'bvn_retrieval';

interface LookupFieldDef {
  name: string;
  label: string;
  placeholder: string;
  type?: 'text' | 'date' | 'select';
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
}

interface LookupServiceDef {
  code: string;
  label: string;
  group: VerifyLookupGroup;
  defaultFee: number;
  fields: LookupFieldDef[];
}

interface AsyncJobItem {
  id: string;
  reference: string;
  providerTransactionId: string;
  providerTicketId?: string | null;
  jobType: VerifyAsyncJobType;
  serviceLabel: string;
  targetSummary: string;
  fee: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  statusMessage: string;
  submittedAt: string;
  updatedAt: string;
  resultData?: Record<string, unknown> | null;
  hasPdf?: boolean;
  officialPdfBase64?: string | null;
}

export interface VerifyHubResultPayload {
  serviceLabel: string;
  status: 'success' | 'pending' | 'error';
  reference?: string;
  message: string;
  verifiedAt?: string;
  entries?: Array<{ key: string; value: string }>;
  officialPdfBase64?: string | null;
  pdfFilename?: string;
}

interface VerifyPlatformHubProps {
  initialMode?: VerifyHubMode;
  initialGroup?: VerifyLookupGroup;
  initialServiceCode?: string;
  initialAsyncType?: VerifyAsyncJobType;
  authSessionToken: string | null;
  onWalletUpdated: (walletBalance: number, transactions?: WalletTransaction[]) => void;
  onRequestPinAction: (
    title: string,
    fee: number,
    executor: (pin: string) => Promise<{ ok: boolean; error?: string }>
  ) => void;
  onServiceResult?: (result: VerifyHubResultPayload) => void;
  onTransactionSuccess?: (payload: TransactionSuccessPayload) => void;
  onTransactionError?: (
    rawError: unknown,
    serviceType: HubErrorServiceType,
    refundedAmount?: number,
    onRetry?: () => void,
    adminDebug?: AdminErrorDebugInfo | null
  ) => void;
  onRecordHistory?: (entry: {
    reference: string;
    serviceId: string;
    serviceLabel: string;
    inputSummary: string;
    description: string;
    fee: number;
    newBalance?: number;
  }) => void;
}

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT - Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
];

const NIGERIAN_BANKS_3DIGIT = [
  { value: '044', label: 'Access Bank (044)' },
  { value: '063', label: 'Access Bank Diamond (063)' },
  { value: '050', label: 'Ecobank Nigeria (050)' },
  { value: '070', label: 'Fidelity Bank (070)' },
  { value: '011', label: 'First Bank of Nigeria (011)' },
  { value: '214', label: 'FCMB (214)' },
  { value: '058', label: 'GTBank (058)' },
  { value: '301', label: 'Jaiz Bank (301)' },
  { value: '082', label: 'Keystone Bank (082)' },
  { value: '50211', label: 'Kuda Bank (50211)' },
  { value: '50515', label: 'Moniepoint MFB (50515)' },
  { value: '999992', label: 'OPay (999992)' },
  { value: '999991', label: 'PalmPay (999991)' },
  { value: '076', label: 'Polaris Bank (076)' },
  { value: '101', label: 'Providus Bank (101)' },
  { value: '221', label: 'Stanbic IBTC (221)' },
  { value: '232', label: 'Sterling Bank (232)' },
  { value: '100', label: 'Suntrust Bank (100)' },
  { value: '302', label: 'TAJBank (302)' },
  { value: '102', label: 'Titan Trust Bank (102)' },
  { value: '032', label: 'Union Bank (032)' },
  { value: '033', label: 'UBA (033)' },
  { value: '215', label: 'Unity Bank (215)' },
  { value: '035', label: 'Wema Bank (035)' },
  { value: '057', label: 'Zenith Bank (057)' },
];

const NIBSS_BANKS_6DIGIT = [
  { value: '000014', label: 'Access Bank (000014)' },
  { value: '000010', label: 'Ecobank Nigeria (000010)' },
  { value: '000007', label: 'Fidelity Bank (000007)' },
  { value: '000016', label: 'First Bank of Nigeria (000016)' },
  { value: '000003', label: 'FCMB (000003)' },
  { value: '000013', label: 'GTBank (000013)' },
  { value: '000006', label: 'Jaiz Bank (000006)' },
  { value: '000002', label: 'Keystone Bank (000002)' },
  { value: '090267', label: 'Kuda Bank (090267)' },
  { value: '090405', label: 'Moniepoint MFB (090405)' },
  { value: '100004', label: 'OPay (100004)' },
  { value: '100033', label: 'PalmPay (100033)' },
  { value: '000008', label: 'Polaris Bank (000008)' },
  { value: '000023', label: 'Providus Bank (000023)' },
  { value: '000012', label: 'Stanbic IBTC (000012)' },
  { value: '000001', label: 'Sterling Bank (000001)' },
  { value: '000018', label: 'Union Bank (000018)' },
  { value: '000004', label: 'UBA (000004)' },
  { value: '000011', label: 'Unity Bank (000011)' },
  { value: '000017', label: 'Wema Bank (000017)' },
  { value: '000015', label: 'Zenith Bank (000015)' },
];

const ELECTRICITY_DISCOS = [
  'AEDC', 'ABA', 'BEDC', 'EKEDC', 'EEDC', 'IBEDC',
  'IKEDC', 'JED', 'KAEDCO', 'KEDCO', 'PHED', 'YEDC',
].map((d) => ({ value: d, label: d }));

const COMPANY_TYPES = [
  { value: 'RC', label: 'RC (Limited Company)' },
  { value: 'BN', label: 'BN (Business Name)' },
  { value: 'IT', label: 'IT (Incorporated Trustees)' },
  { value: 'LP', label: 'LP (Limited Partnership)' },
  { value: 'LLP', label: 'LLP (Limited Liability Partnership)' },
];

const LOOKUP_SERVICES: LookupServiceDef[] = [
  // TIN & Tax
  {
    code: 'tin',
    label: 'TIN Verification',
    group: 'tin',
    defaultFee: 500,
    fields: [{ name: 'number', label: 'TIN Number', placeholder: 'e.g. 12345678-0001', required: true }],
  },
  {
    code: 'tin_by_nin',
    label: 'Get TIN with NIN',
    group: 'tin',
    defaultFee: 500,
    fields: [{ name: 'number', label: '11-Digit NIN', placeholder: '12345678901', required: true }],
  },
  {
    code: 'tin_by_phone',
    label: 'Get TIN with Phone',
    group: 'tin',
    defaultFee: 500,
    fields: [{ name: 'number', label: '11-Digit Phone Number', placeholder: '08012345678', required: true }],
  },
  {
    code: 'tin_by_cac',
    label: 'Get TIN with RC Number',
    group: 'tin',
    defaultFee: 500,
    fields: [{ name: 'number', label: 'RC / BN Number (Digits)', placeholder: 'e.g. 1234567', required: true }],
  },
  {
    code: 'tcc',
    label: 'Tax Clearance Certificate (TCC)',
    group: 'tin',
    defaultFee: 500,
    fields: [
      { name: 'tcc_number', label: 'TCC Number (8–20 digits)', placeholder: 'e.g. 1234567890', required: true },
      { name: 'tin_or_firs_id', label: 'TIN or FIRS ID', placeholder: 'e.g. 12345678-0001', required: true },
    ],
  },
  {
    code: 'business_tax',
    label: 'Business Tax Number',
    group: 'tin',
    defaultFee: 700,
    fields: [{ name: 'tax_number', label: 'Business Tax Number (10–15 digits)', placeholder: '123456789012', required: true }],
  },
  // CAC & KYB
  {
    code: 'cac_basic',
    label: 'CAC Search (Basic)',
    group: 'cac',
    defaultFee: 400,
    fields: [
      { name: 'rc_number', label: 'RC / BN Number (Digits)', placeholder: 'e.g. 1234567', required: true },
      { name: 'company_type', label: 'Company Type', placeholder: 'Select type', type: 'select', options: COMPANY_TYPES, required: true },
    ],
  },
  {
    code: 'cac_advance',
    label: 'CAC Search with Directors',
    group: 'cac',
    defaultFee: 600,
    fields: [
      { name: 'rc_number', label: 'RC / BN Number (Digits)', placeholder: 'e.g. 1234567', required: true },
      { name: 'company_type', label: 'Company Type', placeholder: 'Select type', type: 'select', options: COMPANY_TYPES, required: true },
    ],
  },
  {
    code: 'cac_premium',
    label: 'CAC Search (Premium)',
    group: 'cac',
    defaultFee: 2000,
    fields: [
      { name: 'rc_number', label: 'RC / BN Number (Digits)', placeholder: 'e.g. 1234567', required: true },
      { name: 'company_type', label: 'Company Type', placeholder: 'Select type', type: 'select', options: COMPANY_TYPES, required: true },
    ],
  },
  {
    code: 'scuml',
    label: 'SCUML Check',
    group: 'cac',
    defaultFee: 680,
    fields: [{ name: 'company_number', label: 'Company / SCUML Number', placeholder: 'e.g. SC123456789', required: true }],
  },
  // ID Documents
  {
    code: 'drivers_license',
    label: "Driver's Licence",
    group: 'id',
    defaultFee: 730,
    fields: [
      { name: 'number', label: 'Licence Number', placeholder: 'e.g. ABC12345AA11', required: true },
      { name: 'first_name', label: 'First Name', placeholder: 'As on licence', required: true },
      { name: 'last_name', label: 'Last Name', placeholder: 'As on licence', required: true },
    ],
  },
  {
    code: 'passport',
    label: 'International Passport',
    group: 'id',
    defaultFee: 500,
    fields: [
      { name: 'number', label: 'Passport Number', placeholder: 'e.g. A12345678', required: true },
      { name: 'nin', label: '11-Digit NIN', placeholder: '12345678901', required: true },
      { name: 'dob', label: 'Date of Birth', placeholder: 'YYYY-MM-DD', type: 'date', required: true },
    ],
  },
  {
    code: 'voters_card',
    label: "Voter's Card (PVC)",
    group: 'id',
    defaultFee: 1000,
    fields: [
      { name: 'number', label: 'VIN Number', placeholder: 'e.g. 90F5B1E5D5295522847', required: true },
      { name: 'first_name', label: 'First Name', placeholder: 'As on PVC', required: true },
      { name: 'last_name', label: 'Last Name', placeholder: 'As on PVC', required: true },
      { name: 'dob', label: 'Date of Birth', placeholder: 'YYYY-MM-DD', type: 'date', required: true },
      {
        name: 'state',
        label: 'State',
        placeholder: 'Select state',
        type: 'select',
        options: NIGERIAN_STATES.map((s) => ({ value: s, label: s })),
        required: true,
      },
      { name: 'lga', label: 'LGA', placeholder: 'Local Government Area', required: true },
    ],
  },
  // Vehicle
  {
    code: 'plate_number',
    label: 'Plate Number Check',
    group: 'vehicle',
    defaultFee: 350,
    fields: [{ name: 'vehicle_number', label: 'Plate Number', placeholder: 'e.g. ABC123DE', required: true }],
  },
  {
    code: 'plate_advance',
    label: 'Plate Number (Advanced)',
    group: 'vehicle',
    defaultFee: 400,
    fields: [{ name: 'vehicle_number', label: 'Plate Number', placeholder: 'e.g. ABC123DE', required: true }],
  },
  {
    code: 'vin_chassis',
    label: 'Chassis (VIN) Check',
    group: 'vehicle',
    defaultFee: 400,
    fields: [{ name: 'vin', label: 'Vehicle Chassis / VIN', placeholder: '17-character VIN', required: true }],
  },
  // Bank Account
  {
    code: 'bank_account',
    label: 'Bank Account Name',
    group: 'bank',
    defaultFee: 150,
    fields: [
      { name: 'number', label: '10-Digit Account Number', placeholder: '0123456789', required: true },
      { name: 'bank_code', label: 'Bank', placeholder: 'Select bank', type: 'select', options: NIGERIAN_BANKS_3DIGIT, required: true },
    ],
  },
  {
    code: 'bank_account_match',
    label: 'Bank Account Name Match',
    group: 'bank',
    defaultFee: 250,
    fields: [
      { name: 'number', label: '10-Digit Account Number', placeholder: '0123456789', required: true },
      { name: 'bank_code', label: 'Bank', placeholder: 'Select bank', type: 'select', options: NIGERIAN_BANKS_3DIGIT, required: true },
      { name: 'customer_name', label: 'Expected Full Name', placeholder: 'e.g. HARUNA ISHAQ', required: true },
    ],
  },
  {
    code: 'bvn_bank_verify',
    label: 'BVN + Bank Account Match',
    group: 'bank',
    defaultFee: 200,
    fields: [
      { name: 'bvn', label: '11-Digit BVN (starts with 22)', placeholder: '22123456789', required: true },
      { name: 'bankCode', label: 'Bank (NIBSS Code)', placeholder: 'Select bank', type: 'select', options: NIBSS_BANKS_6DIGIT, required: true },
      { name: 'bankAccount', label: '10-Digit Account Number', placeholder: '0123456789', required: true },
    ],
  },
  // Electricity Meter
  {
    code: 'meter_address',
    label: 'Address by Meter Number',
    group: 'meter',
    defaultFee: 600,
    fields: [
      { name: 'meter_number', label: 'Meter / Account Number', placeholder: '6–20 digits', required: true },
      { name: 'electricity_company', label: 'Electricity DisCo', placeholder: 'Select DisCo', type: 'select', options: ELECTRICITY_DISCOS, required: true },
    ],
  },
];

const GROUP_TABS: Array<{ id: VerifyLookupGroup; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'tin', label: 'TIN & Tax (6)', icon: BadgeCheck },
  { id: 'cac', label: 'CAC & KYB (4)', icon: Building2 },
  { id: 'id', label: 'ID Docs (3)', icon: IdCard },
  { id: 'vehicle', label: 'Vehicle (3)', icon: Car },
  { id: 'bank', label: 'Bank (3)', icon: Landmark },
  { id: 'meter', label: 'Meter (1)', icon: Zap },
];

const ASYNC_SERVICES: Array<{
  code: VerifyAsyncJobType;
  label: string;
  defaultFee: number;
  description: string;
}> = [
  {
    code: 'ipe',
    label: 'IPE Clearance',
    defaultFee: 800,
    description: 'Submit NIMC Tracking ID for IPE clearance. Poll status free to get your new NIN & tracking ID.',
  },
  {
    code: 'ipe_modification',
    label: 'IPE Modification Clearance',
    defaultFee: 1200,
    description: 'Clear IPE on a NIN modification using your modification tracking ID.',
  },
  {
    code: 'validation',
    label: 'NIN Validation',
    defaultFee: 1000,
    description: 'Submit NIN + error type (No Record Found, Photo Error, Record Update) for NIMC validation.',
  },
  {
    code: 'personalization',
    label: 'NIN Personalisation',
    defaultFee: 300,
    description: 'Submit 15-character NIMC enrollment tracking ID to retrieve NIN, details, and official PDF slip.',
  },
  {
    code: 'bvn_retrieval',
    label: 'BVN Retrieval (Phone + Name)',
    defaultFee: 1000,
    description: 'Find the BVN linked to a phone number + first & last name (manual, most within 24h).',
  },
];

function downloadPdfBase64(base64: string, fileName: string): void {
  downloadOfficialPdfBlob(base64, fileName);
}

function flattenDisplayEntries(obj: unknown, prefix = ''): Array<{ key: string; value: string }> {
  if (!obj || typeof obj !== 'object') return [];
  const entries: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (
      k === 'pdf_base64' ||
      k === 'api_key' ||
      k === 'slip_pdf' ||
      (!prefix && (k === 'status' || k === 'success' || k === 'response_code')) ||
      v === null ||
      v === undefined ||
      v === ''
    ) {
      continue;
    }
    const label = prefix
      ? `${prefix} › ${k.replace(/_/g, ' ')}`
      : k.replace(/_/g, ' ');
    if (Array.isArray(v)) {
      if (v.length === 0) continue;
      if (typeof v[0] === 'object') {
        v.slice(0, 6).forEach((item, idx) => {
          entries.push(...flattenDisplayEntries(item, `${label} #${idx + 1}`));
        });
      } else {
        entries.push({ key: label, value: v.map((x) => String(x)).join(', ') });
      }
    } else if (typeof v === 'object') {
      entries.push(...flattenDisplayEntries(v, label));
    } else {
      entries.push({ key: label, value: String(v) });
    }
  }
  return entries.slice(0, 60);
}

export default function VerifyPlatformHub({
  initialMode = 'lookups',
  initialGroup = 'tin',
  initialServiceCode,
  initialAsyncType = 'ipe',
  authSessionToken,
  onWalletUpdated,
  onRequestPinAction,
  onServiceResult,
  onTransactionSuccess,
  onTransactionError,
  onRecordHistory,
}: VerifyPlatformHubProps) {
  const [mode, setMode] = useState<VerifyHubMode>(initialMode);
  const [activeGroup, setActiveGroup] = useState<VerifyLookupGroup>(initialGroup);
  const [selectedServiceCode, setSelectedServiceCode] = useState<string>(
    initialServiceCode || LOOKUP_SERVICES.find((s) => s.group === initialGroup)?.code || 'tin'
  );
  const [fields, setFields] = useState<Record<string, string>>({});
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [configured, setConfigured] = useState<boolean | null>(null);

  const [lookupResult, setLookupResult] = useState<{
    found: boolean;
    serviceLabel: string;
    reference: string;
    message: string;
    data: unknown;
    verifiedAt: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Async state
  const [asyncType, setAsyncType] = useState<VerifyAsyncJobType>(initialAsyncType);
  const [asyncTrackingId, setAsyncTrackingId] = useState('');
  const [asyncNin, setAsyncNin] = useState('');
  const [asyncErrorType, setAsyncErrorType] = useState('No Record Found');
  const [asyncPhone, setAsyncPhone] = useState('');
  const [asyncFirstName, setAsyncFirstName] = useState('');
  const [asyncLastName, setAsyncLastName] = useState('');
  const [jobs, setJobs] = useState<AsyncJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [checkingJobId, setCheckingJobId] = useState<string | null>(null);
  const [manualStatusTxId, setManualStatusTxId] = useState('');
  const [asyncFeedback, setAsyncFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [activePdfPreview, setActivePdfPreview] = useState<{
    pdfBase64: string;
    filename: string;
    title: string;
    reference?: string;
    entries?: Array<{ label: string; value: string }>;
  } | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setActiveGroup(initialGroup);
    if (initialServiceCode) {
      setSelectedServiceCode(initialServiceCode);
    } else {
      const firstInGroup = LOOKUP_SERVICES.find((s) => s.group === initialGroup);
      if (firstInGroup) setSelectedServiceCode(firstInGroup.code);
    }
    setFields({});
    setLookupResult(null);
    setErrorMsg(null);
  }, [initialGroup, initialServiceCode]);

  useEffect(() => {
    setAsyncType(initialAsyncType);
  }, [initialAsyncType]);

  const loadServicesAndJobs = useCallback(async () => {
    setLoadingJobs(true);
    try {
      const [svcRes, jobsRes] = await Promise.all([
        apiFetch('/api/verifyplatform/services', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
        apiFetch('/api/verifyplatform/async-jobs', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
      ]);

      if (svcRes && svcRes.ok) {
        const data = (await svcRes.json().catch(() => ({}))) as {
          configured?: boolean;
          lookups?: Array<{ code: string; fee: number }>;
          asyncServices?: Array<{ code: string; fee: number }>;
        };
        setConfigured(Boolean(data.configured));
        const priceMap: Record<string, number> = {};
        for (const l of data.lookups || []) priceMap[l.code] = l.fee;
        for (const a of data.asyncServices || []) priceMap[a.code] = a.fee;
        setLivePrices(priceMap);
      }

      if (jobsRes && jobsRes.ok) {
        const data = (await jobsRes.json().catch(() => ({}))) as { jobs?: AsyncJobItem[] };
        if (Array.isArray(data.jobs)) setJobs(data.jobs);
      }
    } finally {
      setLoadingJobs(false);
    }
  }, [authSessionToken]);

  useEffect(() => {
    void loadServicesAndJobs();
  }, [loadServicesAndJobs]);

  const groupServices = LOOKUP_SERVICES.filter((s) => s.group === activeGroup);
  const currentService =
    LOOKUP_SERVICES.find((s) => s.code === selectedServiceCode) || groupServices[0] || LOOKUP_SERVICES[0];
  const currentLookupFee = livePrices[currentService.code] ?? currentService.defaultFee;

  const currentAsyncMeta =
    ASYNC_SERVICES.find((s) => s.code === asyncType) || ASYNC_SERVICES[0];
  const currentAsyncFee = livePrices[currentAsyncMeta.code] ?? currentAsyncMeta.defaultFee;

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLookupResult(null);

    for (const f of currentService.fields) {
      if (f.required && !(fields[f.name] || '').trim()) {
        setErrorMsg(`Please fill in ${f.label}.`);
        return;
      }
    }

    onRequestPinAction(
      currentService.label,
      currentLookupFee,
      async (pin: string) => {
        try {
          const res = await apiFetch('/api/verifyplatform/lookup', {
            method: 'POST',
            tokenOverride: authSessionToken ?? undefined,
            body: JSON.stringify({
              service: currentService.code,
              fields,
              transactionPin: pin,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (typeof data.walletBalance === 'number') {
            const txs = Array.isArray(data.transactions)
              ? data.transactions
              : data.transaction
                ? [data.transaction]
                : undefined;
            onWalletUpdated(data.walletBalance, txs);
          }
          if (
            data.code === 'INVALID_PIN' ||
            data.code === 'PIN_NOT_SET' ||
            (res.status === 403 && /pin/i.test(String(data.error || '')))
          ) {
            return { ok: false, error: String(data.error || 'Incorrect 4-digit Transaction PIN.') };
          }
          if (!res.ok) {
            const refundedAmt = data.refunded
              ? typeof data.refundedAmount === 'number'
                ? data.refundedAmount
                : currentLookupFee
              : 0;
            const branded = get3XHubErrorMessage(
              data.error || `HTTP ${res.status}`,
              'lookup',
              refundedAmt
            );
            setErrorMsg(branded.message);
            onServiceResult?.({
              serviceLabel: currentService.label,
              status: 'error',
              message: branded.message,
            });
            onTransactionError?.(
              data.error || `HTTP ${res.status}`,
              'lookup',
              refundedAmt,
              undefined,
              data.adminDebug || null
            );
            return { ok: true };
          }
          const nextLookup = {
            found: Boolean(data.found),
            serviceLabel: data.serviceLabel || currentService.label,
            reference: data.reference || '',
            message: data.message || 'Verification completed.',
            data: data.data ?? null,
            verifiedAt: data.verifiedAt || '',
          };
          setLookupResult(nextLookup);
          const firstFieldSummary =
            Object.values(fields).find((v) => typeof v === 'string' && v.trim())?.trim() ||
            nextLookup.reference;
          onRecordHistory?.({
            reference: nextLookup.reference || `LKP-${Date.now()}`,
            serviceId: currentService.code,
            serviceLabel: nextLookup.serviceLabel,
            inputSummary: firstFieldSummary,
            description: `${nextLookup.serviceLabel} (${firstFieldSummary})`,
            fee: currentLookupFee,
            newBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
          });
          onServiceResult?.({
            serviceLabel: nextLookup.serviceLabel,
            status: nextLookup.found ? 'success' : 'pending',
            reference: nextLookup.reference,
            message: nextLookup.message,
            verifiedAt: nextLookup.verifiedAt,
            entries: flattenDisplayEntries(nextLookup.data),
          });
          onTransactionSuccess?.({
            title: 'Transaction Successful!',
            message: `Your ${nextLookup.serviceLabel} verification was completed successfully on 3XHUB.`,
            reference: nextLookup.reference,
            amount: currentLookupFee,
            serviceId: currentService.code,
            serviceName: nextLookup.serviceLabel,
            statusLabel: nextLookup.found ? 'Verified' : 'Completed',
            dateLabel: nextLookup.verifiedAt || new Date().toLocaleString(),
            details: [
              { label: 'Service', value: nextLookup.serviceLabel },
              ...(firstFieldSummary ? [{ label: 'Query Input', value: firstFieldSummary }] : []),
              ...flattenDisplayEntries(nextLookup.data)
                .slice(0, 3)
                .map((entry) => ({ label: entry.key, value: entry.value })),
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'New Request',
            onPrimaryAction: () => {
              // Closing the modal immediately reveals the verified result card on screen
            },
            onSecondaryAction: () => {
              setFields({});
              setLookupResult(null);
              setErrorMsg(null);
            },
          });
          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, 'lookup');
          setErrorMsg(branded.message);
          onServiceResult?.({
            serviceLabel: currentService.label,
            status: 'error',
            message: branded.message,
          });
          onTransactionError?.(err, 'lookup', 0);
          return { ok: true };
        }
      }
    );
  };

  const handleAsyncSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAsyncFeedback(null);

    let payload: Record<string, string> = { jobType: asyncType };
    if (asyncType === 'bvn_retrieval') {
      if (!/^\+?\d{10,15}$/.test(asyncPhone.replace(/\s+/g, ''))) {
        setAsyncFeedback({ tone: 'error', text: 'Enter a valid 11-digit phone number.' });
        return;
      }
      if (asyncFirstName.trim().length < 2 || asyncLastName.trim().length < 2) {
        setAsyncFeedback({ tone: 'error', text: 'First name and last name are required.' });
        return;
      }
      payload = {
        jobType: asyncType,
        phone: asyncPhone.trim(),
        firstName: asyncFirstName.trim(),
        lastName: asyncLastName.trim(),
      };
    } else if (asyncType === 'validation') {
      const cleanNin = asyncNin.replace(/\D/g, '');
      if (!/^\d{11}$/.test(cleanNin)) {
        setAsyncFeedback({ tone: 'error', text: 'Enter a valid 11-digit NIN.' });
        return;
      }
      payload = { jobType: asyncType, nin: cleanNin, errorType: asyncErrorType };
    } else {
      const cleanTrk = asyncTrackingId.trim().toUpperCase();
      if (cleanTrk.length < 6) {
        setAsyncFeedback({ tone: 'error', text: 'Enter a valid NIMC Tracking ID.' });
        return;
      }
      payload = { jobType: asyncType, trackingId: cleanTrk };
    }

    const asyncServiceKind: HubErrorServiceType =
      asyncType === 'ipe' || asyncType === 'ipe_modification'
        ? 'ipe'
        : asyncType === 'validation'
          ? 'validation'
          : asyncType === 'personalization'
            ? 'personalisation'
            : 'bvn_retrieval';

    onRequestPinAction(
      currentAsyncMeta.label,
      currentAsyncFee,
      async (pin: string) => {
        try {
          const res = await apiFetch('/api/verifyplatform/async-submit', {
            method: 'POST',
            tokenOverride: authSessionToken ?? undefined,
            body: JSON.stringify({ ...payload, transactionPin: pin }),
          });
          const data = await res.json().catch(() => ({}));
          if (typeof data.walletBalance === 'number') {
            const txs = Array.isArray(data.transactions)
              ? data.transactions
              : data.transaction
                ? [data.transaction]
                : undefined;
            onWalletUpdated(data.walletBalance, txs);
          }
          if (
            data.code === 'INVALID_PIN' ||
            data.code === 'PIN_NOT_SET' ||
            (res.status === 403 && /pin/i.test(String(data.error || '')))
          ) {
            return { ok: false, error: String(data.error || 'Incorrect 4-digit Transaction PIN.') };
          }
          if (!res.ok) {
            const refundedAmt = data.refunded
              ? typeof data.refundedAmount === 'number'
                ? data.refundedAmount
                : currentAsyncFee
              : 0;
            const branded = get3XHubErrorMessage(
              data.error || `HTTP ${res.status}`,
              asyncServiceKind,
              refundedAmt
            );
            setAsyncFeedback({ tone: 'error', text: branded.message });
            onServiceResult?.({
              serviceLabel: currentAsyncMeta.label,
              status: 'error',
              message: branded.message,
            });
            onTransactionError?.(
              data.error || `HTTP ${res.status}`,
              asyncServiceKind,
              refundedAmt,
              undefined,
              data.adminDebug || null
            );
            return { ok: true };
          }
          const createdJob = data.job as AsyncJobItem | undefined;
          if (createdJob) {
            setJobs((prev) => [createdJob, ...prev]);
          }
          setAsyncTrackingId('');
          setAsyncNin('');
          setAsyncPhone('');
          setAsyncFirstName('');
          setAsyncLastName('');
          const msgText =
            data.message || `${currentAsyncMeta.label} submitted successfully. Poll status free below.`;
          setAsyncFeedback({
            tone: 'success',
            text: msgText,
          });
          const asyncRef = createdJob?.reference || data.reference || `VP-${Date.now()}`;
          const asyncTargetSummary =
            createdJob?.targetSummary ||
            payload.trackingId ||
            payload.nin ||
            payload.phone ||
            asyncRef;
          onRecordHistory?.({
            reference: asyncRef,
            serviceId: asyncType,
            serviceLabel: currentAsyncMeta.label,
            inputSummary: asyncTargetSummary,
            description: `${currentAsyncMeta.label} (${asyncTargetSummary})`,
            fee: currentAsyncFee,
            newBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
          });
          const pdfName = createdJob
            ? buildBrandedPdfFilename(
                extractNameFromJobData(
                  createdJob.resultData,
                  createdJob.targetSummary || createdJob.reference
                ),
                createdJob.serviceLabel || currentAsyncMeta.label
              )
            : undefined;
          onServiceResult?.({
            serviceLabel: currentAsyncMeta.label,
            status: createdJob?.status === 'completed' ? 'success' : 'pending',
            reference: asyncRef,
            message: msgText,
            verifiedAt: createdJob?.submittedAt,
            entries: [
              ...(createdJob?.providerTransactionId
                ? [{ key: 'Transaction ID', value: createdJob.providerTransactionId }]
                : []),
              ...(createdJob?.providerTicketId
                ? [{ key: 'Ticket ID', value: createdJob.providerTicketId }]
                : []),
              ...(createdJob?.targetSummary
                ? [{ key: 'Target', value: createdJob.targetSummary }]
                : []),
              ...flattenDisplayEntries(createdJob?.resultData),
            ],
            officialPdfBase64: createdJob?.officialPdfBase64 || null,
            pdfFilename: pdfName,
          });
          onTransactionSuccess?.({
            title:
              createdJob?.status === 'completed'
                ? 'Transaction Successful!'
                : 'Order Submitted Successfully!',
            message: `Your ${currentAsyncMeta.label} request was submitted successfully on 3XHUB.`,
            reference: asyncRef,
            amount: currentAsyncFee,
            serviceId: asyncType,
            serviceName: currentAsyncMeta.label,
            statusLabel: createdJob?.status === 'completed' ? 'Completed' : 'Submitted',
            dateLabel: createdJob?.submittedAt || new Date().toLocaleString(),
            isManualOrder: createdJob?.status !== 'completed',
            pdfBase64: createdJob?.officialPdfBase64 || null,
            pdfFilename: pdfName,
            details: [
              { label: 'Service', value: currentAsyncMeta.label },
              ...(asyncTargetSummary ? [{ label: 'Target', value: asyncTargetSummary }] : []),
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'New Request',
            onPrimaryAction: createdJob?.officialPdfBase64
              ? () => {
                  setActivePdfPreview({
                    pdfBase64: createdJob.officialPdfBase64!,
                    filename: pdfName || `3XHub_Document_${asyncRef}.pdf`,
                    title: createdJob.serviceLabel || currentAsyncMeta.label,
                    reference: asyncRef,
                  });
                }
              : undefined,
            onSecondaryAction: () => {
              setAsyncFeedback(null);
            },
          });
          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, asyncServiceKind);
          setAsyncFeedback({ tone: 'error', text: branded.message });
          onServiceResult?.({
            serviceLabel: currentAsyncMeta.label,
            status: 'error',
            message: branded.message,
          });
          onTransactionError?.(err, asyncServiceKind, 0);
          return { ok: true };
        }
      }
    );
  };

  const handleCheckStatus = async (params: {
    jobId?: string;
    jobType: VerifyAsyncJobType;
    transactionId?: string;
    ticketId?: string | null;
  }) => {
    const busyKey = params.jobId || 'manual';
    setCheckingJobId(busyKey);
    setAsyncFeedback(null);
    try {
      const res = await apiFetch('/api/verifyplatform/async-status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify(params),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const statusSvcKind: HubErrorServiceType =
          params.jobType === 'ipe' || params.jobType === 'ipe_modification'
            ? 'ipe'
            : params.jobType === 'validation'
              ? 'validation'
              : params.jobType === 'personalization'
                ? 'personalisation'
                : 'bvn_retrieval';
        const branded = get3XHubErrorMessage(
          data.error || `HTTP ${res.status}`,
          statusSvcKind
        );
        setAsyncFeedback({ tone: 'error', text: branded.message });
        onServiceResult?.({
          serviceLabel: `${currentAsyncMeta.label} Status`,
          status: 'error',
          message: branded.message,
        });
        onTransactionError?.(data.error || `HTTP ${res.status}`, statusSvcKind, 0, () => {
          void handleCheckStatus(params);
        });
        return;
      }
      const updatedJob = data.job as AsyncJobItem | undefined;
      if (updatedJob) {
        setJobs((prev) =>
          prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
        );
      }
      const statusText = String(data.status || 'checked').toUpperCase();
      const msgText = `Status: ${statusText} — ${data.message || 'Updated successfully.'}`;
      setAsyncFeedback({
        tone: 'success',
        text: msgText,
      });
      const pdfStr = (data.officialPdfBase64 || data.pdf_base64 || updatedJob?.officialPdfBase64 || null) as
        | string
        | null;
      onServiceResult?.({
        serviceLabel: updatedJob?.serviceLabel || `${currentAsyncMeta.label} Status`,
        status:
          data.status === 'completed'
            ? 'success'
            : data.status === 'failed'
              ? 'error'
              : 'pending',
        reference: updatedJob?.reference || params.transactionId,
        message: msgText,
        verifiedAt: updatedJob?.updatedAt,
        entries: flattenDisplayEntries(data.data),
        officialPdfBase64: pdfStr,
        pdfFilename: buildBrandedPdfFilename(
          extractNameFromJobData(
            data.data || updatedJob?.resultData,
            updatedJob?.targetSummary || params.transactionId || 'SLIP'
          ),
          updatedJob?.serviceLabel || currentAsyncMeta.label
        ),
      });
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'manual');
      setAsyncFeedback({ tone: 'error', text: branded.message });
      onTransactionError?.(err, 'manual', 0, () => {
        void handleCheckStatus(params);
      });
    } finally {
      setCheckingJobId(null);
    }
  };

  const resultEntries = lookupResult ? flattenDisplayEntries(lookupResult.data) : [];

  return (
    <div className="space-y-4">
      {/* Top Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-white/[0.05] border border-white/10 p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('lookups');
              setErrorMsg(null);
            }}
            className={`px-3.5 py-2 rounded-lg font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
              mode === 'lookups'
                ? 'bg-sky-400 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Instant Lookups (20)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('async');
              setAsyncFeedback(null);
            }}
            className={`px-3.5 py-2 rounded-lg font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
              mode === 'async'
                ? 'bg-emerald-400 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>IPE, Validation, Personalisation &amp; Status</span>
          </button>
        </div>

        {configured === false && (
          <span className="text-[11px] font-semibold text-amber-300 bg-amber-500/10 border border-amber-400/30 px-2.5 py-1 rounded-lg">
            3X Hub Verification Service is temporarily unavailable
          </span>
        )}
      </div>

      {mode === 'lookups' ? (
        <div className="space-y-4">
          {/* Category Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {GROUP_TABS.map((g) => {
              const Icon = g.icon;
              const active = activeGroup === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setActiveGroup(g.id);
                    const first = LOOKUP_SERVICES.find((s) => s.group === g.id);
                    if (first) setSelectedServiceCode(first.code);
                    setFields({});
                    setLookupResult(null);
                    setErrorMsg(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                      : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{g.label}</span>
                </button>
              );
            })}
          </div>

          {/* Service Selector within Group */}
          <div className="flex flex-wrap gap-2">
            {groupServices.map((svc) => {
              const active = currentService.code === svc.code;
              const fee = livePrices[svc.code] ?? svc.defaultFee;
              return (
                <button
                  key={svc.code}
                  type="button"
                  onClick={() => {
                    setSelectedServiceCode(svc.code);
                    setFields({});
                    setLookupResult(null);
                    setErrorMsg(null);
                  }}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer inline-flex items-center gap-2 ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-[#081022]/80 border-white/10 text-slate-300 hover:border-white/25'
                  }`}
                >
                  <span>{svc.label}</span>
                  <span className="font-mono font-bold text-sky-300">₦{fee.toLocaleString()}</span>
                </button>
              );
            })}
          </div>

          {/* Dynamic Input Form */}
          <form
            onSubmit={handleLookupSubmit}
            className="p-4 rounded-2xl bg-[#070E1E]/85 border border-white/10 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h4 className="text-sm font-bold text-white">{currentService.label}</h4>
                <p className="text-[11px] text-slate-400">
                  Instant verification · Automatic wallet refund if service is unavailable
                </p>
              </div>
              <span className="px-3 py-1 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300 font-mono font-bold text-xs shrink-0">
                ₦{currentLookupFee.toLocaleString()}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {currentService.fields.map((f) => (
                <div key={f.name} className={currentService.fields.length === 1 ? 'sm:col-span-2' : ''}>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {f.label}
                  </label>
                  {f.type === 'select' ? (
                    <select
                      value={fields[f.name] || ''}
                      onChange={(e) => setFields((prev) => ({ ...prev, [f.name]: e.target.value }))}
                      required={f.required}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0D172E] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                    >
                      <option value="">{f.placeholder}</option>
                      {(f.options || []).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={f.type || 'text'}
                      value={fields[f.name] || ''}
                      onChange={(e) => setFields((prev) => ({ ...prev, [f.name]: e.target.value }))}
                      placeholder={f.placeholder}
                      required={f.required}
                      className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                    />
                  )}
                </div>
              ))}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-400/40 text-red-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              className="glow-btn w-full py-3 rounded-xl text-black font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                Run {currentService.label} (₦{currentLookupFee.toLocaleString()})
              </span>
            </button>
          </form>

          {/* Lookup Result Panel */}
          {lookupResult && (
            <div className="p-4 rounded-2xl bg-emerald-950/30 border border-emerald-400/35 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-bold text-white">{lookupResult.serviceLabel}</span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                      lookupResult.found
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {lookupResult.found ? 'Record Found' : 'No Record Found'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(
                      JSON.stringify(lookupResult.data ?? lookupResult.message, null, 2)
                    );
                    setCopiedRef(true);
                    window.setTimeout(() => setCopiedRef(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-slate-200 font-semibold cursor-pointer"
                >
                  {copiedRef ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedRef ? 'Copied' : 'Copy Data'}</span>
                </button>
              </div>

              <p className="text-xs text-slate-300">
                {lookupResult.message} · Ref: <span className="font-mono text-sky-300">{lookupResult.reference}</span>
              </p>

              {resultEntries.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {resultEntries.map((item, idx) => (
                    <div
                      key={`${item.key}-${idx}`}
                      className="px-3 py-2 rounded-xl bg-black/30 border border-white/10"
                    >
                      <p className="text-[10px] uppercase tracking-wider text-slate-400">
                        {item.key}
                      </p>
                      <p className="text-xs font-semibold text-white break-words mt-0.5">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Async Service Selector */}
          <div className="flex flex-wrap gap-2">
            {ASYNC_SERVICES.map((svc) => {
              const active = asyncType === svc.code;
              const fee = livePrices[svc.code] ?? svc.defaultFee;
              return (
                <button
                  key={svc.code}
                  type="button"
                  onClick={() => {
                    setAsyncType(svc.code);
                    setAsyncFeedback(null);
                  }}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer inline-flex items-center gap-2 ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-[#081022]/80 border-white/10 text-slate-300 hover:border-white/25'
                  }`}
                >
                  <span>{svc.label}</span>
                  <span className="font-mono font-bold text-sky-300">₦{fee.toLocaleString()}</span>
                </button>
              );
            })}
          </div>

          {/* Async Submit Form */}
          <form
            onSubmit={handleAsyncSubmit}
            className="p-4 rounded-2xl bg-[#070E1E]/85 border border-white/10 space-y-3.5"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h4 className="text-sm font-bold text-white">{currentAsyncMeta.label}</h4>
                <p className="text-[11px] text-slate-400 mt-0.5">{currentAsyncMeta.description}</p>
              </div>
              <span className="px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-mono font-bold text-xs shrink-0">
                ₦{currentAsyncFee.toLocaleString()}
              </span>
            </div>

            {asyncType === 'bvn_retrieval' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={asyncPhone}
                    onChange={(e) => setAsyncPhone(e.target.value)}
                    placeholder="08012345678"
                    required
                    className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">First Name</label>
                  <input
                    type="text"
                    value={asyncFirstName}
                    onChange={(e) => setAsyncFirstName(e.target.value)}
                    placeholder="Registered first name"
                    required
                    className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Last Name</label>
                  <input
                    type="text"
                    value={asyncLastName}
                    onChange={(e) => setAsyncLastName(e.target.value)}
                    placeholder="Registered surname"
                    required
                    className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                  />
                </div>
              </div>
            ) : asyncType === 'validation' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">11-Digit NIN</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={11}
                    value={asyncNin}
                    onChange={(e) => setAsyncNin(e.target.value.replace(/\D/g, '').slice(0, 11))}
                    placeholder="12345678901"
                    required
                    className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Error / Issue Type</label>
                  <select
                    value={asyncErrorType}
                    onChange={(e) => setAsyncErrorType(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#0D172E] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                  >
                    <option value="No Record Found">No Record Found</option>
                    <option value="Photograph Error">Photograph Error</option>
                    <option value="Update Record">Update Record / Bank Sync</option>
                    <option value="Name Mismatch">Name / Date of Birth Mismatch</option>
                    <option value="Suspended NIN">Suspended NIN</option>
                  </select>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  {asyncType === 'ipe_modification'
                    ? 'Modification Tracking ID'
                    : 'NIMC Tracking ID'}
                </label>
                <input
                  type="text"
                  value={asyncTrackingId}
                  onChange={(e) => setAsyncTrackingId(e.target.value.toUpperCase())}
                  placeholder="e.g. 0A1B2C3D4E5F6G7"
                  required
                  className="w-full px-3 py-2.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                />
              </div>
            )}

            {asyncFeedback && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  asyncFeedback.tone === 'success'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : 'bg-red-500/15 border-red-400/40 text-red-200'
                }`}
              >
                {asyncFeedback.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                )}
                <span>{asyncFeedback.text}</span>
              </div>
            )}

            <button
              type="submit"
              className="glow-btn w-full py-3 rounded-xl text-black font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                Submit {currentAsyncMeta.label} (₦{currentAsyncFee.toLocaleString()})
              </span>
            </button>
          </form>

          {/* Manual Free Status Check Bar */}
          <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-sky-300">
                Quick Status Check ({currentAsyncMeta.label}) — FREE (₦0)
              </p>
              <button
                type="button"
                onClick={() => void loadServicesAndJobs()}
                className="text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingJobs ? 'animate-spin' : ''}`} />
                <span>Refresh List</span>
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={manualStatusTxId}
                onChange={(e) => setManualStatusTxId(e.target.value)}
                placeholder="Enter Transaction ID or Ticket ID..."
                className="flex-1 px-3 py-2 rounded-xl bg-white/[0.06] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
              />
              <button
                type="button"
                disabled={!manualStatusTxId.trim() || checkingJobId === 'manual'}
                onClick={() =>
                  void handleCheckStatus({
                    jobType: asyncType,
                    transactionId: manualStatusTxId.trim(),
                    ticketId: manualStatusTxId.trim(),
                  })
                }
                className="px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {checkingJobId === 'manual' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Check Status (Free)</span>
              </button>
            </div>
          </div>

          {/* Tracked Requests List */}
          <div className="space-y-2">
            <h5 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span>Your Tracked 3X Hub Requests ({jobs.length})</span>
            </h5>

            {jobs.length === 0 ? (
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 text-xs text-slate-400 text-center">
                No IPE, Validation, Personalisation, or BVN Retrieval requests submitted yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {jobs.map((job) => {
                  const jobResultEntries = job.resultData ? flattenDisplayEntries(job.resultData) : [];
                  return (
                    <div
                      key={job.id}
                      className="p-3.5 rounded-2xl bg-[#070E1E]/85 border border-white/10 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-white">{job.serviceLabel}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                job.status === 'completed'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : job.status === 'failed'
                                    ? 'bg-red-500/20 text-red-300'
                                    : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {job.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {job.targetSummary} · TX: <span className="font-mono text-sky-300">{job.providerTransactionId}</span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {job.officialPdfBase64 && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setActivePdfPreview({
                                    pdfBase64: job.officialPdfBase64!,
                                    filename: buildBrandedPdfFilename(
                                      extractNameFromJobData(
                                        job.resultData,
                                        job.targetSummary || job.reference
                                      ),
                                      job.serviceLabel
                                    ),
                                    title: job.serviceLabel,
                                    reference: job.reference,
                                    entries: jobResultEntries.map((en) => ({
                                      label: en.key,
                                      value: en.value,
                                    })),
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Full Screen · OCR &amp; Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadPdfBase64(
                                    job.officialPdfBase64!,
                                    buildBrandedPdfFilename(
                                      extractNameFromJobData(
                                        job.resultData,
                                        job.targetSummary || job.reference
                                      ),
                                      job.serviceLabel
                                    )
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Official PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => printOfficialPdfBlob(job.officialPdfBase64!)}
                                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Print</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={checkingJobId === job.id}
                            onClick={() =>
                              void handleCheckStatus({
                                jobId: job.id,
                                jobType: job.jobType,
                                transactionId: job.providerTransactionId,
                                ticketId: job.providerTicketId,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {checkingJobId === job.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            <span>Check Status (Free)</span>
                          </button>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-300">{job.statusMessage}</p>

                      {jobResultEntries.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-white/10">
                          {jobResultEntries.slice(0, 8).map((entry, idx) => (
                            <div key={`${entry.key}-${idx}`} className="text-[11px]">
                              <span className="text-slate-400 uppercase">{entry.key}: </span>
                              <span className="font-semibold text-white">{entry.value}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activePdfPreview && (
        <FullScreenPdfStudio
          pdfBase64={activePdfPreview.pdfBase64}
          filename={activePdfPreview.filename}
          title={activePdfPreview.title}
          subtitle="Official 3X Hub PDF · Full-Screen OCR & Editor"
          reference={activePdfPreview.reference}
          authSessionToken={authSessionToken}
          onWalletUpdated={(newBalance, tx) =>
            onWalletUpdated(newBalance, tx ? [tx] : undefined)
          }
          biodataSummary={activePdfPreview.entries}
          onClose={() => setActivePdfPreview(null)}
          onDownloadOriginal={() =>
            downloadOfficialPdfBlob(activePdfPreview.pdfBase64, activePdfPreview.filename)
          }
          onPrintOriginal={() => printOfficialPdfBlob(activePdfPreview.pdfBase64)}
        />
      )}
    </div>
  );
}

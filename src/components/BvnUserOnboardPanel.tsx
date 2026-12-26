import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  CloudUpload,
  FileCheck2,
  FileImage,
  FileText,
  IdCard,
  Landmark,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Shield,
  Trash2,
  User,
  Wallet,
} from 'lucide-react';
import {
  isImageAttachment,
  uploadUserSubmissionFileToStorage,
  type ReviewRequestAttachment,
} from '../services/adminControlService';

export type BvnOnboardUploadedFile = ReviewRequestAttachment;

export interface BvnOnboardFormState {
  agentLocation: string;
  agentBvn: string;
  businessName: string;
  accountNumber: string;
  bankName: string;
  accountName: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  nin: string;
  email: string;
  alternativeEmail: string;
  phone: string;
  alternativePhone: string;
  address: string;
  state: string;
  lga: string;
  geoPoliticalZone: string;
  additionalNotes: string;
  passportPhoto: BvnOnboardUploadedFile | null;
  validIdDocument: BvnOnboardUploadedFile | null;
  utilityBill: BvnOnboardUploadedFile | null;
  cacDocument: BvnOnboardUploadedFile | null;
  additionalDocuments: BvnOnboardUploadedFile[];
}

export const INITIAL_BVN_ONBOARD_FORM: BvnOnboardFormState = {
  agentLocation: '',
  agentBvn: '',
  businessName: '',
  accountNumber: '',
  bankName: '',
  accountName: '',
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  nin: '',
  email: '',
  alternativeEmail: '',
  phone: '',
  alternativePhone: '',
  address: '',
  state: '',
  lga: '',
  geoPoliticalZone: '',
  additionalNotes: '',
  passportPhoto: null,
  validIdDocument: null,
  utilityBill: null,
  cacDocument: null,
  additionalDocuments: [],
};

export const BVN_ONBOARD_FEE = 15000;

export function collectBvnOnboardAttachments(
  form: BvnOnboardFormState
): BvnOnboardUploadedFile[] {
  const list: BvnOnboardUploadedFile[] = [];
  if (form.passportPhoto?.downloadURL) list.push(form.passportPhoto);
  if (form.validIdDocument?.downloadURL) list.push(form.validIdDocument);
  if (form.utilityBill?.downloadURL) list.push(form.utilityBill);
  if (form.cacDocument?.downloadURL) list.push(form.cacDocument);
  for (const extra of form.additionalDocuments || []) {
    if (extra?.downloadURL && list.length < 10) {
      list.push(extra);
    }
  }
  return list.slice(0, 10);
}

const NIGERIAN_STATES_TO_ZONE: Record<string, string> = {
  Abia: 'South-East',
  Adamawa: 'North-East',
  'Akwa Ibom': 'South-South',
  Anambra: 'South-East',
  Bauchi: 'North-East',
  Bayelsa: 'South-South',
  Benue: 'North-Central',
  Borno: 'North-East',
  'Cross River': 'South-South',
  Delta: 'South-South',
  Ebonyi: 'South-East',
  Edo: 'South-South',
  Ekiti: 'South-West',
  Enugu: 'South-East',
  'FCT Abuja': 'North-Central',
  Gombe: 'North-East',
  Imo: 'South-East',
  Jigawa: 'North-West',
  Kaduna: 'North-West',
  Kano: 'North-West',
  Katsina: 'North-West',
  Kebbi: 'North-West',
  Kogi: 'North-Central',
  Kwara: 'North-Central',
  Lagos: 'South-West',
  Nasarawa: 'North-Central',
  Niger: 'North-Central',
  Ogun: 'South-West',
  Ondo: 'South-West',
  Osun: 'South-West',
  Oyo: 'South-West',
  Plateau: 'North-Central',
  Rivers: 'South-South',
  Sokoto: 'North-West',
  Taraba: 'North-East',
  Yobe: 'North-East',
  Zamfara: 'North-West',
};

const GEO_POLITICAL_ZONES = [
  'North-Central',
  'North-East',
  'North-West',
  'South-East',
  'South-South',
  'South-West',
];

const NIGERIAN_STATES = Object.keys(NIGERIAN_STATES_TO_ZONE);

interface BvnUserOnboardPanelProps {
  form: BvnOnboardFormState;
  onChange: (patch: Partial<BvnOnboardFormState>) => void;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

const inputCls =
  'w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20';

const labelCls = 'block text-xs font-semibold text-slate-200 mb-1.5';

function formatBytes(sizeBytes: number): string {
  if (!sizeBytes || sizeBytes <= 0) return 'Cloud file';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

type SingleDocSlotKey = 'passportPhoto' | 'validIdDocument' | 'utilityBill' | 'cacDocument';

interface SingleUploadSlotConfig {
  key: SingleDocSlotKey;
  label: string;
  hint: string;
  accept: string;
  allowPdf: boolean;
}

const DOCUMENT_SLOTS: SingleUploadSlotConfig[] = [
  {
    key: 'passportPhoto',
    label: 'Passport Photograph',
    hint: 'Clear agent passport photo (JPG, PNG, WEBP)',
    accept: 'image/jpeg,image/png,image/webp',
    allowPdf: false,
  },
  {
    key: 'validIdDocument',
    label: 'Valid ID / NIN Slip',
    hint: 'NIN Slip, National ID, Voter Card, or Passport (JPG, PNG, PDF)',
    accept: 'image/jpeg,image/png,image/webp,application/pdf',
    allowPdf: true,
  },
  {
    key: 'utilityBill',
    label: 'Utility Bill / Bank Proof',
    hint: 'NEPA/Water bill or Bank Statement (JPG, PNG, PDF)',
    accept: 'image/jpeg,image/png,image/webp,application/pdf',
    allowPdf: true,
  },
  {
    key: 'cacDocument',
    label: 'CAC / Business Document (Optional)',
    hint: 'CAC Certificate or Business registration (JPG, PNG, PDF)',
    accept: 'image/jpeg,image/png,image/webp,application/pdf',
    allowPdf: true,
  },
];

export default function BvnUserOnboardPanel({
  form,
  onChange,
  walletBalance,
  submitting,
  onSubmit,
  onOpenTopUp,
}: BvnUserOnboardPanelProps) {
  const insufficientBalance = walletBalance < BVN_ONBOARD_FEE;
  const [slotProgress, setSlotProgress] = useState<Record<string, number>>({});
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [uploadingExtra, setUploadingExtra] = useState(false);
  const [extraProgress, setExtraProgress] = useState(0);
  const [extraError, setExtraError] = useState<string | null>(null);
  const extraInputRef = useRef<HTMLInputElement | null>(null);

  const activeUploadCount =
    Object.values(slotProgress).filter((v) => v > 0 && v < 100).length + (uploadingExtra ? 1 : 0);
  const totalUploadedFiles = collectBvnOnboardAttachments(form).length;
  const remainingExtraSlots = Math.max(0, 10 - totalUploadedFiles);

  const handleStateChange = (newState: string) => {
    const inferredZone = NIGERIAN_STATES_TO_ZONE[newState] || form.geoPoliticalZone;
    onChange({ state: newState, geoPoliticalZone: inferredZone });
  };

  const handleSingleSlotUpload = async (
    slot: SingleUploadSlotConfig,
    file: File | undefined
  ) => {
    if (!file) return;
    setSlotErrors((prev) => ({ ...prev, [slot.key]: '' }));
    setSlotProgress((prev) => ({ ...prev, [slot.key]: 12 }));
    try {
      const uploaded = await uploadUserSubmissionFileToStorage({
        file,
        serviceId: 'bvn_onboard',
        label: slot.label,
        allowPdf: slot.allowPdf,
        onProgress: (pct) => setSlotProgress((prev) => ({ ...prev, [slot.key]: Math.max(12, pct) })),
      });
      onChange({ [slot.key]: uploaded } as Partial<BvnOnboardFormState>);
      setSlotProgress((prev) => ({ ...prev, [slot.key]: 0 }));
    } catch (err) {
      setSlotProgress((prev) => ({ ...prev, [slot.key]: 0 }));
      setSlotErrors((prev) => ({
        ...prev,
        [slot.key]: err instanceof Error ? err.message : 'Upload failed. Please retry.',
      }));
    }
  };

  const handleExtraFilesUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (remainingExtraSlots <= 0) {
      setExtraError('Maximum of 10 uploaded files reached for this application.');
      return;
    }
    setExtraError(null);
    setUploadingExtra(true);
    setExtraProgress(10);

    const selected = Array.from(files).slice(0, remainingExtraSlots);
    const newlyUploaded: BvnOnboardUploadedFile[] = [];
    const errors: string[] = [];

    for (let i = 0; i < selected.length; i += 1) {
      const file = selected[i];
      try {
        const uploaded = await uploadUserSubmissionFileToStorage({
          file,
          serviceId: 'bvn_onboard',
          label: `Supporting File ${form.additionalDocuments.length + newlyUploaded.length + 1}`,
          allowPdf: true,
          onProgress: (pct) => {
            const overall = Math.round(((i + pct / 100) / selected.length) * 100);
            setExtraProgress(Math.max(10, overall));
          },
        });
        newlyUploaded.push(uploaded);
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'Upload failed'}`);
      }
    }

    if (newlyUploaded.length > 0) {
      onChange({
        additionalDocuments: [...form.additionalDocuments, ...newlyUploaded],
      });
    }
    if (errors.length > 0) {
      setExtraError(errors.join(' · '));
    }
    setUploadingExtra(false);
    setExtraProgress(0);
  };

  const removeExtraFile = (idx: number) => {
    onChange({
      additionalDocuments: form.additionalDocuments.filter((_, i) => i !== idx),
    });
  };

  return (
    <div className="space-y-5">
      {/* Header Banner — BVN Licence (Agent Onboarding Licence) */}
      <div className="rounded-2xl bg-gradient-to-r from-orange-500/12 via-blue-500/10 to-sky-500/10 border border-orange-400/30 px-4 py-3.5 flex items-start gap-3.5">
        <div className="relative w-11 h-11 rounded-xl bg-white/[0.08] border border-orange-400/35 flex items-center justify-center shrink-0">
          <Shield className="w-6 h-6 text-orange-400" />
          <span className="absolute -bottom-1 -right-1 px-1.5 py-0.5 rounded bg-slate-950 border border-orange-400/50 text-[8px] font-black text-white tracking-wider">
            BVN
          </span>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-extrabold text-white">BVN Licence</span>
            <span className="px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-400/35 text-[10px] font-bold text-orange-200">
              Agent Onboarding Licence
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-300 leading-relaxed">
            Complete your agent onboarding details and upload all supporting documents below. Every
            detail and uploaded file goes directly to Admin for review, comment, and licence release.
            Service fee: <strong className="font-extrabold text-white">₦15,000.00</strong>.
          </p>
        </div>
      </div>

      {/* Section 1: Agent Details */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <User className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Agent Details
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="onboard-agent-location" className={labelCls}>
              Agent Location <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-agent-location"
              type="text"
              value={form.agentLocation}
              onChange={(e) => onChange({ agentLocation: e.target.value })}
              placeholder="e.g. Kano / Lagos"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-agent-bvn" className={labelCls}>
              Agent BVN <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-agent-bvn"
              type="text"
              inputMode="numeric"
              maxLength={11}
              value={form.agentBvn}
              onChange={(e) =>
                onChange({ agentBvn: e.target.value.replace(/\D/g, '').slice(0, 11) })
              }
              placeholder="11 digits"
              className={inputCls}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="onboard-business-name" className={labelCls}>
              Business / Agency Name (Optional)
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="onboard-business-name"
                type="text"
                value={form.businessName}
                onChange={(e) => onChange({ businessName: e.target.value })}
                placeholder="e.g. Arewa Digital Point / Business Centre"
                className={`${inputCls} pl-10`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Bank Details */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <Landmark className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Bank Details
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="onboard-account-number" className={labelCls}>
              Account Number <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-account-number"
              type="text"
              inputMode="numeric"
              maxLength={10}
              value={form.accountNumber}
              onChange={(e) =>
                onChange({ accountNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })
              }
              placeholder="10 digits"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-bank-name" className={labelCls}>
              Bank Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-bank-name"
              type="text"
              value={form.bankName}
              onChange={(e) => onChange({ bankName: e.target.value })}
              placeholder="e.g. GTBank / OPay / Access Bank"
              className={inputCls}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="onboard-account-name" className={labelCls}>
              Account Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-account-name"
              type="text"
              value={form.accountName}
              onChange={(e) => onChange({ accountName: e.target.value })}
              placeholder="Full account holder name"
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Section 3: Personal Details */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <IdCard className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Personal Details
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="onboard-first-name" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-first-name"
              type="text"
              value={form.firstName}
              onChange={(e) => onChange({ firstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-last-name" className={labelCls}>
              Last Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-last-name"
              type="text"
              value={form.lastName}
              onChange={(e) => onChange({ lastName: e.target.value })}
              placeholder="Last name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-dob" className={labelCls}>
              Date of Birth <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-dob"
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => onChange({ dateOfBirth: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-nin" className={labelCls}>
              NIN <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-nin"
              type="text"
              inputMode="numeric"
              maxLength={11}
              value={form.nin}
              onChange={(e) => onChange({ nin: e.target.value.replace(/\D/g, '').slice(0, 11) })}
              placeholder="11 digits"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-email" className={labelCls}>
              Email <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-email"
              type="email"
              value={form.email}
              onChange={(e) => onChange({ email: e.target.value })}
              placeholder="user@example.com"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-alt-email" className={labelCls}>
              Alternative Email
            </label>
            <input
              id="onboard-alt-email"
              type="email"
              value={form.alternativeEmail}
              onChange={(e) => onChange({ alternativeEmail: e.target.value })}
              placeholder="Optional"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-phone" className={labelCls}>
              Phone <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-phone"
              type="text"
              inputMode="numeric"
              maxLength={15}
              value={form.phone}
              onChange={(e) =>
                onChange({ phone: e.target.value.replace(/[^\d+]/g, '').slice(0, 15) })
              }
              placeholder="08012345678"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-alt-phone" className={labelCls}>
              Alternative Phone
            </label>
            <input
              id="onboard-alt-phone"
              type="text"
              inputMode="numeric"
              maxLength={15}
              value={form.alternativePhone}
              onChange={(e) =>
                onChange({
                  alternativePhone: e.target.value.replace(/[^\d+]/g, '').slice(0, 15),
                })
              }
              placeholder="Optional"
              className={inputCls}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="onboard-address" className={labelCls}>
              Address <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-address"
              type="text"
              value={form.address}
              onChange={(e) => onChange({ address: e.target.value })}
              placeholder="Full residential or office address"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="onboard-state" className={labelCls}>
              State <span className="text-rose-400">*</span>
            </label>
            <select
              id="onboard-state"
              value={form.state}
              onChange={(e) => handleStateChange(e.target.value)}
              className={`${inputCls} cursor-pointer`}
            >
              <option value="">Select State</option>
              {NIGERIAN_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="onboard-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="onboard-lga"
              type="text"
              value={form.lga}
              onChange={(e) => onChange({ lga: e.target.value })}
              placeholder="Enter Local Government Area"
              className={inputCls}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="onboard-zone" className={labelCls}>
              Geo-Political Zone <span className="text-rose-400">*</span>
            </label>
            <select
              id="onboard-zone"
              value={form.geoPoliticalZone}
              onChange={(e) => onChange({ geoPoliticalZone: e.target.value })}
              className={`${inputCls} cursor-pointer`}
            >
              <option value="">Select Geo-Political Zone</option>
              {GEO_POLITICAL_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="onboard-notes" className={labelCls}>
              Additional Notes for Admin (Optional)
            </label>
            <textarea
              id="onboard-notes"
              rows={2}
              value={form.additionalNotes}
              onChange={(e) => onChange({ additionalNotes: e.target.value.slice(0, 240) })}
              placeholder="Any extra instructions or clarifications for Admin review..."
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Section 4: Upload Supporting Documents (Saved to Firebase Storage for Admin Review & Download) */}
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 border border-amber-400/25 border-l-4 border-l-amber-400 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Paperclip className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-amber-200">
              Supporting Documents &amp; Photos
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-white/[0.08] text-[10px] font-bold text-slate-200">
            {totalUploadedFiles} / 10 uploaded
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {DOCUMENT_SLOTS.map((slot) => {
            const uploaded = form[slot.key];
            const progress = slotProgress[slot.key] || 0;
            const isUploading = progress > 0 && progress < 100;
            const errMsg = slotErrors[slot.key];
            const isImg = uploaded
              ? isImageAttachment(uploaded.fileName || uploaded.downloadURL || '', uploaded.mimeType)
              : false;

            return (
              <div
                key={slot.key}
                className="rounded-xl bg-[#070D1B] border border-white/12 p-3 space-y-2.5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-white">{slot.label}</p>
                    {uploaded && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        Saved
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5">{slot.hint}</p>
                </div>

                {isUploading && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-sky-300">
                      <span className="inline-flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Uploading to cloud...
                      </span>
                      <span>{progress}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-sky-400 transition-all duration-150"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {uploaded ? (
                  <div className="rounded-lg bg-white/[0.04] border border-emerald-400/25 p-2 flex items-center gap-2.5">
                    {isImg ? (
                      <img
                        src={uploaded.downloadURL}
                        alt={uploaded.fileName}
                        className="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0 bg-slate-950"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5 text-rose-300" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold text-slate-100 truncate">
                        {uploaded.fileName}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {formatBytes(uploaded.sizeBytes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChange({ [slot.key]: null } as Partial<BvnOnboardFormState>)}
                      title="Remove file"
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 transition cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <label className="flex-1 py-2 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-dashed border-white/20 text-slate-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition">
                      <CloudUpload className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                      <span>Upload File</span>
                      <input
                        type="file"
                        accept={slot.accept}
                        disabled={isUploading}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleSingleSlotUpload(slot, f);
                        }}
                      />
                    </label>
                    <label
                      title="Take photo with camera"
                      className="py-2 px-2.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden xs:inline">Camera</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={isUploading}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleSingleSlotUpload(slot, f);
                        }}
                      />
                    </label>
                  </div>
                )}

                {errMsg && (
                  <p className="text-[11px] font-semibold text-rose-300">{errMsg}</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Multi-File Additional Supporting Documents */}
        <div className="rounded-xl bg-[#070D1B] border border-white/12 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5 text-emerald-300" />
                Other Supporting Files (Multiple PDFs or Photos)
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Attach any extra documents Admin should inspect and download (up to 10 files total).
              </p>
            </div>
            <button
              type="button"
              disabled={uploadingExtra || remainingExtraSlots <= 0}
              onClick={() => extraInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-[11px] font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              {uploadingExtra ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {uploadingExtra ? `Uploading ${extraProgress}%...` : 'Add Files'}
            </button>
            <input
              ref={extraInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => {
                void handleExtraFilesUpload(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {uploadingExtra && (
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-sky-400 transition-all duration-150"
                style={{ width: `${Math.max(10, extraProgress)}%` }}
              />
            </div>
          )}

          {extraError && <p className="text-[11px] font-semibold text-rose-300">{extraError}</p>}

          {form.additionalDocuments.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {form.additionalDocuments.map((docItem, idx) => {
                const isImg = isImageAttachment(
                  docItem.fileName || docItem.downloadURL || '',
                  docItem.mimeType
                );
                return (
                  <div
                    key={`${docItem.fileName}_${idx}`}
                    className="rounded-lg bg-white/[0.04] border border-white/10 p-2 flex items-center gap-2.5"
                  >
                    {isImg ? (
                      <img
                        src={docItem.downloadURL}
                        alt={docItem.fileName}
                        className="w-9 h-9 rounded-md object-cover border border-white/10 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-md bg-white/[0.06] flex items-center justify-center shrink-0">
                        <FileImage className="w-4 h-4 text-amber-300" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold text-slate-100 truncate">
                        {docItem.fileName}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {formatBytes(docItem.sizeBytes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeExtraFile(idx)}
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer shrink-0"
                      title="Remove file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Service Fee Summary */}
      <div className="flex items-center justify-between rounded-xl bg-white/[0.04] border border-white/12 px-4 py-3.5">
        <span className="text-sm font-bold text-slate-200">Service Fee</span>
        <span className="text-base sm:text-lg font-extrabold text-sky-400">₦15,000.00</span>
      </div>

      {/* Insufficient Balance Notice */}
      {insufficientBalance && (
        <div className="flex items-center gap-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            Insufficient balance. Required: ₦15,000.00 (Wallet: ₦{walletBalance.toLocaleString()})
          </span>
        </div>
      )}

      {/* Actions */}
      <div className="space-y-2.5">
        <button
          type="button"
          disabled={submitting || activeUploadCount > 0 || insufficientBalance}
          onClick={onSubmit}
          className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 disabled:opacity-55 disabled:cursor-not-allowed text-white font-extrabold text-sm shadow-lg shadow-blue-600/30 active:scale-[0.99] transition cursor-pointer"
        >
          {activeUploadCount > 0 ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Uploading Files ({activeUploadCount})...</span>
            </>
          ) : submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Submitting BVN Licence Request...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>
                Submit BVN Licence Request (₦15,000)
                {totalUploadedFiles > 0 ? ` · ${totalUploadedFiles} File${totalUploadedFiles === 1 ? '' : 's'}` : ''}
              </span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenTopUp}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 font-semibold text-xs transition cursor-pointer"
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})</span>
        </button>
      </div>
    </div>
  );
}

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  CloudUpload,
  FileText,
  History,
  Home,
  IdCard,
  Info,
  Loader2,
  MapPin,
  PenLine,
  Phone,
  Send,
  Trash2,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react';
import type { WalletTransaction } from './PaystackWalletModal';

export type NinModTab = 'dob_5yr' | 'dob_10yr' | 'name' | 'gender' | 'phone' | 'address';
export type NinModAffidavitOption = 'with_affidavit' | 'without_affidavit';
export type NinModAddressDocType = 'utility_bill' | 'residential_document' | 'court_order';

export interface NinModAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface NinModFormState {
  tab: NinModTab;
  affidavitOption: NinModAffidavitOption;
  nin: string;
  // DOB fields
  dobFirstName: string;
  dobSurname: string;
  dobMiddleName: string;
  oldDateOfBirth: string;
  newDateOfBirth: string;
  // Name fields
  oldFirstName: string;
  oldSurname: string;
  oldMiddleName: string;
  newFirstName: string;
  newSurname: string;
  newMiddleName: string;
  // Gender field
  correctGender: '' | 'Male' | 'Female';
  // Phone fields
  oldPhoneNumber: string;
  newPhoneNumber: string;
  // Address fields
  oldAddress: string;
  newAddress: string;
  addressState: string;
  addressLga: string;
  addressDocType: NinModAddressDocType;
  // Document & image attachments
  fullShoulderPhoto: NinModAttachment | null;
  affidavitImage: NinModAttachment | null;
  addressDocument: NinModAttachment | null;
}

export const NIN_MOD_PRICING = {
  with_affidavit: 6000,
  without_affidavit: 6000,
  name: 6000,
  gender: 6000,
  phone: 6000,
  dob_5yr: 65000,
  dob_10yr: 80000,
  address: 6000,
} as const;

export const INITIAL_NIN_MOD_FORM: NinModFormState = {
  tab: 'dob_5yr',
  affidavitOption: 'with_affidavit',
  nin: '',
  dobFirstName: '',
  dobSurname: '',
  dobMiddleName: '',
  oldDateOfBirth: '',
  newDateOfBirth: '',
  oldFirstName: '',
  oldSurname: '',
  oldMiddleName: '',
  newFirstName: '',
  newSurname: '',
  newMiddleName: '',
  correctGender: '',
  oldPhoneNumber: '',
  newPhoneNumber: '',
  oldAddress: '',
  newAddress: '',
  addressState: '',
  addressLga: '',
  addressDocType: 'utility_bill',
  fullShoulderPhoto: null,
  affidavitImage: null,
  addressDocument: null,
};

export function getNinModFee(tab: NinModTab, _affidavitOption?: NinModAffidavitOption): number {
  if (tab === 'dob_5yr') return NIN_MOD_PRICING.dob_5yr;
  if (tab === 'dob_10yr') return NIN_MOD_PRICING.dob_10yr;
  if (tab === 'address') return NIN_MOD_PRICING.address;
  if (tab === 'name') return NIN_MOD_PRICING.name;
  if (tab === 'phone') return NIN_MOD_PRICING.phone;
  return NIN_MOD_PRICING.gender;
}

export function getNinModAddressDocLabel(docType: NinModAddressDocType): string {
  if (docType === 'residential_document') return 'Residential Document';
  if (docType === 'court_order') return 'Court Order';
  return 'Utility Bill';
}

export function getNinModMeta(
  tab: NinModTab,
  affidavitOption: NinModAffidavitOption
): {
  shortLabel: string;
  title: string;
  submitLabel: string;
  fee: number;
} {
  const fee = getNinModFee(tab, affidavitOption);
  if (tab === 'dob_5yr') {
    return {
      shortLabel: 'DOB (<5 Yrs)',
      title: 'Date of Birth Correction — Less than 5 Years',
      submitLabel: 'Submit DOB (<5 Yrs) Modification',
      fee,
    };
  }
  if (tab === 'dob_10yr') {
    return {
      shortLabel: 'DOB (5–10 Yrs)',
      title: 'Date of Birth Correction — 5 to 10 Years',
      submitLabel: 'Submit DOB (5–10 Yrs) Modification',
      fee,
    };
  }
  if (tab === 'address') {
    return {
      shortLabel: 'Address',
      title: 'Address Modification',
      submitLabel: 'Submit Address Modification',
      fee,
    };
  }
  if (tab === 'phone') {
    return {
      shortLabel: 'Phone',
      title: 'Phone Number Modification',
      submitLabel: 'Submit Phone Number Modification',
      fee,
    };
  }
  if (tab === 'gender') {
    return {
      shortLabel: 'Gender',
      title: 'Gender Modification',
      submitLabel: 'Submit Gender Modification',
      fee,
    };
  }
  return {
    shortLabel: 'Name',
    title: 'Name Modification',
    submitLabel: 'Submit Name Modification',
    fee,
  };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressNinModFile(file: File, allowPdf = false): Promise<NinModAttachment> {
  const mime = file.type.toLowerCase();
  const isPdf = allowPdf && (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
  const allowedImageMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

  if (!isPdf && !allowedImageMimes.includes(mime)) {
    throw new Error(
      allowPdf
        ? 'Please upload a valid document (JPG, PNG, WEBP, or PDF).'
        : 'Please upload a valid photo (JPG, PNG, or WEBP).'
    );
  }
  if (isPdf && file.size > 2 * 1024 * 1024) {
    throw new Error('PDF document must be 2MB or smaller.');
  }
  if (!isPdf && file.size > 10 * 1024 * 1024) {
    throw new Error('Photo exceeds 10MB maximum file size.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });

  if (isPdf) {
    return {
      fileName: file.name || 'document.pdf',
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      dataUrl: rawDataUrl,
    };
  }

  const optimizedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.8);
      resolve(jpegUrl.length < rawDataUrl.length ? jpegUrl : rawDataUrl);
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/.exec(optimizedDataUrl);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Body = optimizedDataUrl.slice(optimizedDataUrl.indexOf(',') + 1);
  const approxBytes = Math.round((base64Body.length * 3) / 4);

  if (approxBytes > 2 * 1024 * 1024) {
    throw new Error('Compressed photo still exceeds 2MB. Please select a smaller image.');
  }

  return {
    fileName: file.name || 'photo.jpg',
    mimeType,
    sizeBytes: approxBytes,
    dataUrl: optimizedDataUrl,
  };
}

interface NinModificationPanelProps {
  form: NinModFormState;
  onChange: (patch: Partial<NinModFormState>) => void;
  walletBalance: number;
  transactions: WalletTransaction[];
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

const inputCls =
  'w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20';

const labelCls = 'block text-xs font-semibold text-slate-200 mb-1.5';

const TABS: Array<{
  id: NinModTab;
  label: string;
  priceHint: string;
  icon: typeof Calendar;
}> = [
  { id: 'name', label: 'Name', priceHint: '₦6k', icon: PenLine },
  { id: 'address', label: 'Address', priceHint: '₦6k', icon: Home },
  { id: 'gender', label: 'Gender', priceHint: '₦6k', icon: Users },
  { id: 'phone', label: 'Phone', priceHint: '₦6k', icon: Phone },
  { id: 'dob_5yr', label: 'Date of Birth (<5yr)', priceHint: '₦65k', icon: Calendar },
  { id: 'dob_10yr', label: 'Date of Birth (5-10yr)', priceHint: '₦80k', icon: CalendarClock },
];

export default function NinModificationPanel({
  form,
  onChange,
  walletBalance,
  transactions,
  submitting,
  onSubmit,
  onOpenTopUp,
}: NinModificationPanelProps) {
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoCameraRef = useRef<HTMLInputElement | null>(null);
  const addressDocInputRef = useRef<HTMLInputElement | null>(null);
  const addressDocCameraRef = useRef<HTMLInputElement | null>(null);

  const [uploadBusy, setUploadBusy] = useState<'fullShoulderPhoto' | 'addressDocument' | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const meta = getNinModMeta(form.tab, form.affidavitOption);
  const activeFee = meta.fee;
  const insufficientBalance = walletBalance < activeFee;
  const formattedFee = `₦${activeFee.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  const isDobTab = form.tab === 'dob_5yr' || form.tab === 'dob_10yr';

  const ninModHistory = transactions
    .filter((tx) =>
      /NIN.*Modification|NIN.*DOB|NIN.*Gender|NIN.*Name|NIN.*Phone|NIN.*Address/i.test(tx.description)
    )
    .slice(0, 5);

  const handleFileChange = async (
    target: 'fullShoulderPhoto' | 'addressDocument',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadBusy(target);
    try {
      const processed = await compressNinModFile(file, target === 'addressDocument');
      onChange(
        target === 'fullShoulderPhoto'
          ? { fullShoulderPhoto: processed }
          : { addressDocument: processed }
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process the selected file.');
    } finally {
      setUploadBusy(null);
    }
  };

  return (
    <div className="space-y-5 w-full min-w-0">
      {/* 6-Card Selector Grid (2 columns on mobile, 3 columns on desktop) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2 rounded-2xl bg-[#070D1B] border border-white/12 w-full min-w-0">
        {TABS.map((t) => {
          const IconComp = t.icon;
          const active = form.tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onChange({ tab: t.id })}
              className={`w-full min-w-0 flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-xl text-center transition cursor-pointer ${
                active
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white shadow-md shadow-blue-600/30 border border-sky-400/30'
                  : 'text-slate-300 border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.07]'
              }`}
            >
              <IconComp className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-sky-400'}`} />
              <span className="text-[11px] sm:text-xs font-extrabold leading-tight break-words w-full">
                {t.label}
              </span>
              <span
                className={`text-[10px] sm:text-[11px] font-bold tabular-nums ${
                  active ? 'text-blue-100' : 'text-slate-400'
                }`}
              >
                {t.priceHint}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab-Specific Info Banner */}
      {isDobTab && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-400/25 border-l-4 border-l-amber-400 px-4 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <Info className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{meta.title}</span>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] text-amber-100/85 pl-6 leading-relaxed">
            {form.tab === 'dob_5yr'
              ? 'Correct a Date of Birth difference of less than 5 years on your NIN record.'
              : 'Correct a Date of Birth difference of 5 to 10 years on your NIN record.'}{' '}
            <strong className="text-amber-300">Fee: {formattedFee}</strong>
          </p>
        </div>
      )}

      {form.tab === 'name' && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-400/25 border-l-4 border-l-amber-400 px-4 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <Info className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Name Modification</span>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] text-amber-100/85 pl-6 leading-relaxed">
            Provide your NIN, old name, new name, and one full shoulder picture.{' '}
            <strong className="text-amber-300">Fee: ₦6,000.00</strong>
          </p>
        </div>
      )}

      {form.tab === 'gender' && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-400/25 border-l-4 border-l-amber-400 px-4 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <Users className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Gender Modification</span>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] text-amber-100/85 pl-6 leading-relaxed">
            Correct the gender on your NIN record. Select Male or Female below.{' '}
            <strong className="text-amber-300">Fee: ₦6,000.00</strong>
          </p>
        </div>
      )}

      {form.tab === 'phone' && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-400/25 border-l-4 border-l-amber-400 px-4 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <Phone className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Phone Number Modification</span>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] text-amber-100/85 pl-6 leading-relaxed">
            Update the linked phone number on your NIN record. Enter the new 11-digit Nigerian phone number below.{' '}
            <strong className="text-amber-300">Fee: ₦6,000.00</strong>
          </p>
        </div>
      )}

      {form.tab === 'address' && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-400/25 border-l-4 border-l-amber-400 px-4 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
            <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Address Modification</span>
          </div>
          <p className="mt-1 text-xs sm:text-[13px] text-amber-100/85 pl-6 leading-relaxed">
            Update the residential address on your NIN record. Upload a{' '}
            <strong className="text-white">Utility Bill</strong>,{' '}
            <strong className="text-white">Residential Document</strong>, or{' '}
            <strong className="text-white">Court Order</strong>.{' '}
            <strong className="text-amber-300">Fee: ₦6,000.00</strong>
          </p>
        </div>
      )}



      {/* Common 11-Digit NIN Input */}
      <div>
        <label htmlFor="nin-mod-nin" className="flex items-center gap-1.5 text-xs font-semibold text-slate-200 mb-1.5">
          <IdCard className="w-4 h-4 text-sky-400" />
          <span>
            NIN <span className="text-rose-400">*</span>
          </span>
        </label>
        <input
          id="nin-mod-nin"
          type="text"
          inputMode="numeric"
          maxLength={11}
          value={form.nin}
          onChange={(e) => onChange({ nin: e.target.value.replace(/\D/g, '').slice(0, 11) })}
          placeholder="11-digit NIN"
          className={`${inputCls} text-center tracking-wider font-mono`}
        />
      </div>

      {/* TAB CONTENT: DOB (<5yr or 5-10yr) */}
      {isDobTab && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="nin-mod-dob-first" className={labelCls}>
                First Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-dob-first"
                type="text"
                value={form.dobFirstName}
                onChange={(e) => onChange({ dobFirstName: e.target.value })}
                placeholder="First name"
                className={inputCls}
              />
            </div>

            <div>
              <label htmlFor="nin-mod-dob-surname" className={labelCls}>
                Surname <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-dob-surname"
                type="text"
                value={form.dobSurname}
                onChange={(e) => onChange({ dobSurname: e.target.value })}
                placeholder="Surname"
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label htmlFor="nin-mod-dob-middle" className={labelCls}>
              Middle Name
            </label>
            <input
              id="nin-mod-dob-middle"
              type="text"
              value={form.dobMiddleName}
              onChange={(e) => onChange({ dobMiddleName: e.target.value })}
              placeholder="Optional"
              className={inputCls}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-rose-500/[0.08] border border-rose-400/25 p-3.5">
              <label htmlFor="nin-mod-old-dob" className={labelCls}>
                Old Date of Birth (on NIN) <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-old-dob"
                type="date"
                value={form.oldDateOfBirth}
                onChange={(e) => onChange({ oldDateOfBirth: e.target.value })}
                className={inputCls}
              />
            </div>

            <div className="rounded-2xl bg-emerald-500/[0.08] border border-emerald-400/25 p-3.5">
              <label htmlFor="nin-mod-new-dob" className={labelCls}>
                New Date of Birth (Corrected) <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-new-dob"
                type="date"
                value={form.newDateOfBirth}
                onChange={(e) => onChange({ newDateOfBirth: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: NAME MODIFICATION */}
      {form.tab === 'name' && (
        <div className="space-y-4">
          {/* Step 1: Old Name */}
          <div className="rounded-2xl bg-rose-500/[0.08] border border-rose-400/25 p-4 space-y-3.5">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full bg-rose-500 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                1
              </span>
              <div className="flex flex-wrap items-baseline gap-1.5">
                <span className="text-sm font-extrabold text-rose-200">Old Name</span>
                <span className="text-xs text-rose-300/80">(as on current NIN record)</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="nin-mod-old-first" className={labelCls}>
                  Old First Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="nin-mod-old-first"
                  type="text"
                  value={form.oldFirstName}
                  onChange={(e) => onChange({ oldFirstName: e.target.value })}
                  placeholder="Old first name"
                  className={inputCls}
                />
              </div>

              <div>
                <label htmlFor="nin-mod-old-surname" className={labelCls}>
                  Old Surname <span className="text-rose-400">*</span>
                </label>
                <input
                  id="nin-mod-old-surname"
                  type="text"
                  value={form.oldSurname}
                  onChange={(e) => onChange({ oldSurname: e.target.value })}
                  placeholder="Old surname"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <label htmlFor="nin-mod-old-middle" className={labelCls}>
                Old Middle Name
              </label>
              <input
                id="nin-mod-old-middle"
                type="text"
                value={form.oldMiddleName}
                onChange={(e) => onChange({ oldMiddleName: e.target.value })}
                placeholder="Optional"
                className={inputCls}
              />
            </div>
          </div>

          {/* Step 2: New Name */}
          <div className="rounded-2xl bg-emerald-500/[0.08] border border-emerald-400/25 p-4 space-y-3.5">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full bg-emerald-500 text-slate-950 text-xs font-extrabold flex items-center justify-center shrink-0">
                2
              </span>
              <div className="flex flex-wrap items-baseline gap-1.5">
                <span className="text-sm font-extrabold text-emerald-200">New Name</span>
                <span className="text-xs text-emerald-300/80">(corrected name)</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="nin-mod-new-first" className={labelCls}>
                  New First Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="nin-mod-new-first"
                  type="text"
                  value={form.newFirstName}
                  onChange={(e) => onChange({ newFirstName: e.target.value })}
                  placeholder="New first name"
                  className={inputCls}
                />
              </div>

              <div>
                <label htmlFor="nin-mod-new-surname" className={labelCls}>
                  New Surname <span className="text-rose-400">*</span>
                </label>
                <input
                  id="nin-mod-new-surname"
                  type="text"
                  value={form.newSurname}
                  onChange={(e) => onChange({ newSurname: e.target.value })}
                  placeholder="New surname"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <label htmlFor="nin-mod-new-middle" className={labelCls}>
                New Middle Name
              </label>
              <input
                id="nin-mod-new-middle"
                type="text"
                value={form.newMiddleName}
                onChange={(e) => onChange({ newMiddleName: e.target.value })}
                placeholder="Optional"
                className={inputCls}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: GENDER MODIFICATION */}
      {form.tab === 'gender' && (
        <div className="space-y-2.5">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Users className="w-4 h-4 text-violet-400" />
            <span>
              Correct Gender <span className="text-rose-400">*</span>
            </span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            {(['Male', 'Female'] as const).map((g) => {
              const selected = form.correctGender === g;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => onChange({ correctGender: g })}
                  className={`flex items-center justify-center gap-2.5 rounded-2xl px-4 py-4 transition cursor-pointer ${
                    selected
                      ? 'border-2 border-blue-500 bg-blue-500/15 shadow-lg shadow-blue-500/15'
                      : 'border border-white/15 bg-white/[0.03] hover:bg-white/[0.06]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                      selected ? 'border-sky-400 bg-sky-400' : 'border-slate-500'
                    }`}
                  >
                    {selected && <span className="w-1.5 h-1.5 rounded-full bg-slate-950" />}
                  </span>
                  <UserRound
                    className={`w-4 h-4 ${g === 'Male' ? 'text-sky-400' : 'text-pink-400'}`}
                  />
                  <span className="text-sm font-extrabold text-white">{g}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB CONTENT: PHONE NUMBER MODIFICATION (₦6,000) */}
      {form.tab === 'phone' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="nin-mod-old-phone" className={labelCls}>
              Old Phone Number (Optional)
            </label>
            <input
              id="nin-mod-old-phone"
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={form.oldPhoneNumber}
              onChange={(e) =>
                onChange({ oldPhoneNumber: e.target.value.replace(/\D/g, '').slice(0, 11) })
              }
              placeholder="e.g. 08012345678"
              className={`${inputCls} font-mono tracking-wider`}
            />
          </div>

          <div>
            <label htmlFor="nin-mod-new-phone" className={labelCls}>
              New Phone Number <span className="text-rose-400">*</span>
            </label>
            <input
              id="nin-mod-new-phone"
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={form.newPhoneNumber}
              onChange={(e) =>
                onChange({ newPhoneNumber: e.target.value.replace(/\D/g, '').slice(0, 11) })
              }
              placeholder="11-digit phone number"
              className={`${inputCls} font-mono tracking-wider`}
            />
          </div>
        </div>
      )}

      {/* TAB CONTENT: ADDRESS MODIFICATION (₦6,000) */}
      {form.tab === 'address' && (
        <div className="space-y-4">
          <div>
            <label htmlFor="nin-mod-new-address" className={labelCls}>
              New Residential Address <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="nin-mod-new-address"
              rows={3}
              value={form.newAddress}
              onChange={(e) => onChange({ newAddress: e.target.value })}
              placeholder="Enter complete new residential address"
              className={`${inputCls} resize-y min-h-[88px]`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="nin-mod-address-state" className={labelCls}>
                State <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-address-state"
                type="text"
                value={form.addressState}
                onChange={(e) => onChange({ addressState: e.target.value })}
                placeholder="e.g. Kaduna, Lagos, Kano"
                className={inputCls}
              />
            </div>

            <div>
              <label htmlFor="nin-mod-address-lga" className={labelCls}>
                LGA <span className="text-rose-400">*</span>
              </label>
              <input
                id="nin-mod-address-lga"
                type="text"
                value={form.addressLga}
                onChange={(e) => onChange({ addressLga: e.target.value })}
                placeholder="Local Government Area"
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label htmlFor="nin-mod-old-address" className={labelCls}>
              Old Address (Optional)
            </label>
            <input
              id="nin-mod-old-address"
              type="text"
              value={form.oldAddress}
              onChange={(e) => onChange({ oldAddress: e.target.value })}
              placeholder="Current address on NIN (optional)"
              className={inputCls}
            />
          </div>

          {/* Proof of Address Document Type Selector */}
          <div className="space-y-2">
            <label className={labelCls}>
              Supporting Document Type <span className="text-rose-400">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'utility_bill', label: 'Utility Bill' },
                  { id: 'residential_document', label: 'Residential Document' },
                  { id: 'court_order', label: 'Court Order' },
                ] as const
              ).map((opt) => {
                const selected = form.addressDocType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ addressDocType: opt.id })}
                    className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-extrabold transition cursor-pointer ${
                      selected
                        ? 'border-2 border-blue-500 bg-blue-500/15 text-white shadow-md shadow-blue-500/15'
                        : 'border border-white/15 bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Supporting Proof of Address Upload (Utility Bill / Residential Document / Court Order) */}
          <div className="space-y-2.5">
            <label className={labelCls}>
              Upload {getNinModAddressDocLabel(form.addressDocType)} (JPG, PNG, or PDF){' '}
              <span className="text-rose-400">*</span>
            </label>

            <input
              ref={addressDocInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => void handleFileChange('addressDocument', e)}
              className="hidden"
            />
            <input
              ref={addressDocCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleFileChange('addressDocument', e)}
              className="hidden"
            />

            {form.addressDocument ? (
              <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center gap-3.5">
                {form.addressDocument.mimeType === 'application/pdf' ? (
                  <div className="w-16 h-16 rounded-xl bg-rose-500/15 border border-rose-400/30 flex flex-col items-center justify-center text-rose-300 shrink-0">
                    <FileText className="w-6 h-6" />
                    <span className="text-[10px] font-extrabold mt-0.5">PDF</span>
                  </div>
                ) : (
                  <img
                    src={form.addressDocument.dataUrl}
                    alt="Address document preview"
                    className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-[#070D1B]"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{form.addressDocument.fileName}</span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {getNinModAddressDocLabel(form.addressDocType)} ·{' '}
                    {formatFileSize(form.addressDocument.sizeBytes)}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => addressDocInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-sky-200 cursor-pointer transition"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange({ addressDocument: null })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-200 cursor-pointer transition"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border-2 border-dashed border-sky-400/30 bg-[#070D1B]/80 hover:border-sky-400/60 transition p-5 text-center space-y-3">
                <button
                  type="button"
                  disabled={uploadBusy === 'addressDocument'}
                  onClick={() => addressDocInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-full bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-sky-400">
                    {uploadBusy === 'addressDocument' ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-5 h-5" />
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-medium text-slate-300">
                    {uploadBusy === 'addressDocument'
                      ? 'Processing document...'
                      : `Click to upload ${getNinModAddressDocLabel(form.addressDocType)} (JPG, PNG, PDF)`}
                  </p>
                  <span className="text-xs font-bold text-sky-400">No file chosen</span>
                </button>

                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => addressDocInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                  >
                    <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                    <span>Upload File / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addressDocCameraRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                  >
                    <Camera className="w-3.5 h-3.5 text-sky-400" />
                    <span>Use Camera</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Upload Error Alert */}
      {uploadError && (
        <div className="flex items-center gap-2 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Full Shoulder Picture Upload (Required for Name & DOB tabs) */}
      {(form.tab === 'name' || isDobTab) && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-full bg-slate-700 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
              {form.tab === 'name' ? '3' : '2'}
            </span>
            <span className="text-sm font-extrabold text-slate-100">
              Full Shoulder Picture <span className="text-rose-400">*</span>
            </span>
          </div>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleFileChange('fullShoulderPhoto', e)}
            className="hidden"
          />
          <input
            ref={photoCameraRef}
            type="file"
            accept="image/*"
            capture="user"
            onChange={(e) => void handleFileChange('fullShoulderPhoto', e)}
            className="hidden"
          />

          {form.fullShoulderPhoto ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center gap-3.5">
              <img
                src={form.fullShoulderPhoto.dataUrl}
                alt="Full shoulder preview"
                className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-[#070D1B]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{form.fullShoulderPhoto.fileName}</span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Optimized · {formatFileSize(form.fullShoulderPhoto.sizeBytes)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-sky-200 cursor-pointer transition"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ fullShoulderPhoto: null })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-200 cursor-pointer transition"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border-2 border-dashed border-sky-400/30 bg-[#070D1B]/80 hover:border-sky-400/60 transition p-5 text-center space-y-3">
              <button
                type="button"
                disabled={uploadBusy === 'fullShoulderPhoto'}
                onClick={() => photoInputRef.current?.click()}
                className="w-full flex flex-col items-center justify-center gap-2 cursor-pointer"
              >
                <div className="w-11 h-11 rounded-full bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-sky-400">
                  {uploadBusy === 'fullShoulderPhoto' ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <CloudUpload className="w-5 h-5" />
                  )}
                </div>
                <p className="text-xs sm:text-sm font-medium text-slate-300">
                  {uploadBusy === 'fullShoulderPhoto'
                    ? 'Optimizing photo...'
                    : 'Click to upload photo (JPG/PNG, max 10MB)'}
                </p>
              </button>

              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                >
                  <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                  <span>Gallery / Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => photoCameraRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                >
                  <Camera className="w-3.5 h-3.5 text-sky-400" />
                  <span>Use Camera</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}



      {/* Service Fee & Balance Summary */}
      <div className="rounded-xl bg-white/[0.04] border border-white/12 px-4 py-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-bold text-slate-200">Service Fee ({meta.shortLabel})</span>
          <span className="font-extrabold text-sky-400 tabular-nums shrink-0">{formattedFee}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm pt-1.5 border-t border-white/10">
          <span className="text-slate-300 font-medium">Your Balance</span>
          <span
            className={`font-extrabold tabular-nums ${
              insufficientBalance ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            ₦
            {walletBalance.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </span>
        </div>
      </div>

      {insufficientBalance && (
        <div className="flex items-center gap-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>Insufficient balance. Please fund your wallet.</span>
        </div>
      )}

      {/* Submit & Top Up */}
      <div className="space-y-2.5">
        <button
          type="button"
          disabled={submitting || uploadBusy !== null}
          onClick={onSubmit}
          className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 disabled:opacity-65 text-white font-extrabold text-sm shadow-lg shadow-blue-600/30 active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Submitting Modification...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>
                {meta.submitLabel} (₦{activeFee.toLocaleString()})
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

      {/* Your Requests History */}
      <div className="pt-2 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-300">
          <History className="w-4 h-4 text-sky-400" />
          <span>Your Requests</span>
        </div>

        {ninModHistory.length === 0 ? (
          <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-5 text-center text-xs text-slate-400">
            No NIN modification requests submitted yet.
          </div>
        ) : (
          <div className="space-y-2">
            {ninModHistory.map((tx) => (
              <div
                key={tx.id}
                className="rounded-xl bg-white/[0.03] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-100 truncate">{tx.description}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {tx.reference} · {tx.timestamp}
                  </p>
                </div>
                <span className="font-extrabold text-sky-300 shrink-0 tabular-nums">
                  ₦{Math.abs(tx.amount).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  CloudUpload,
  FileImage,
  Home,
  IdCard,
  Info,
  ListChecks,
  Loader2,
  Phone,
  Send,
  Trash2,
  UserPen,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react';

export type BvnModType = 'name' | 'dob' | 'phone' | 'address' | 'gender';
export type BvnModInstitution = 'Agency';

export interface BvnModAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface BvnModFormState {
  modificationType: BvnModType;
  bvn: string;
  nin: string;
  institution: BvnModInstitution;
  newFirstName: string;
  newLastName: string;
  newMiddleName: string;
  newDateOfBirth: string;
  newPhoneNumber: string;
  newResidentialAddress: string;
  correctGender: '' | 'Male' | 'Female';
  ninSlip: BvnModAttachment | null;
  supportingDocument: BvnModAttachment | null;
}

export const BVN_MOD_FEE = 6000;

export const INITIAL_BVN_MOD_FORM: BvnModFormState = {
  modificationType: 'name',
  bvn: '',
  nin: '',
  institution: 'Agency',
  newFirstName: '',
  newLastName: '',
  newMiddleName: '',
  newDateOfBirth: '',
  newPhoneNumber: '',
  newResidentialAddress: '',
  correctGender: '',
  ninSlip: null,
  supportingDocument: null,
};

export function getBvnModFee(): number {
  return BVN_MOD_FEE;
}

export function getBvnModTypeLabel(type: BvnModType): string {
  switch (type) {
    case 'dob':
      return 'DOB';
    case 'phone':
      return 'Phone';
    case 'address':
      return 'Address';
    case 'gender':
      return 'Gender';
    case 'name':
    default:
      return 'Name';
  }
}

function formatDobInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressImageFile(file: File): Promise<BvnModAttachment> {
  const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(file.type.toLowerCase())) {
    throw new Error('Please upload a valid image file (JPEG, PNG, or WEBP).');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Image file is too large (maximum 8MB before compression).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });

  // Optimize/resize via canvas for fast uploads over mobile networks while keeping text crisp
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
    throw new Error('Compressed image still exceeds 2MB. Please choose a smaller photo.');
  }

  return {
    fileName: file.name || 'document.jpg',
    mimeType,
    sizeBytes: approxBytes,
    dataUrl: optimizedDataUrl,
  };
}

interface BvnModificationPanelProps {
  form: BvnModFormState;
  onChange: (patch: Partial<BvnModFormState>) => void;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

const inputCls =
  'w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20';

const labelCls = 'block text-xs font-semibold text-slate-200 mb-1.5';

const MOD_TYPE_CARDS: Array<{
  id: BvnModType;
  label: string;
  icon: typeof UserPen;
}> = [
  { id: 'name', label: 'Name', icon: UserPen },
  { id: 'dob', label: 'DOB', icon: Calendar },
  { id: 'phone', label: 'Phone', icon: Phone },
  { id: 'address', label: 'Address', icon: Home },
  { id: 'gender', label: 'Gender', icon: Users },
];

export default function BvnModificationPanel({
  form,
  onChange,
  walletBalance,
  submitting,
  onSubmit,
  onOpenTopUp,
}: BvnModificationPanelProps) {
  const ninSlipInputRef = useRef<HTMLInputElement | null>(null);
  const ninSlipCameraRef = useRef<HTMLInputElement | null>(null);
  const supportingDocInputRef = useRef<HTMLInputElement | null>(null);
  const supportingDocCameraRef = useRef<HTMLInputElement | null>(null);

  const [uploadBusy, setUploadBusy] = useState<'ninSlip' | 'supportingDocument' | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const activeFee = getBvnModFee();
  const insufficientBalance = walletBalance < activeFee;
  const formattedFee = `₦${activeFee.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  const handleFileSelect = async (
    target: 'ninSlip' | 'supportingDocument',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadBusy(target);
    try {
      const processed = await compressImageFile(file);
      onChange(target === 'ninSlip' ? { ninSlip: processed } : { supportingDocument: processed });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process the selected image.');
    } finally {
      setUploadBusy(null);
    }
  };

  return (
    <div className="space-y-5 w-full min-w-0">
      {/* Info Banner */}
      <div className="rounded-xl bg-blue-500/10 border border-blue-400/25 border-l-4 border-l-blue-500 px-4 py-3.5">
        <div className="flex items-center gap-2 text-sm font-bold text-blue-100">
          <Info className="w-4 h-4 text-blue-400 shrink-0" />
          <span>BVN Modification</span>
        </div>
        <p className="mt-1 text-xs sm:text-[13px] text-blue-200/85 pl-6 leading-relaxed">
          Choose your modification type and complete your identification details. All 5 BVN
          modification types are priced strictly at{' '}
          <strong className="text-white">₦6,000.00</strong>.
        </p>
      </div>

      {/* Section 1: MODIFICATION TYPE (All 5 types at ₦6,000.00 — 2 cols mobile, 3 cols desktop) */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <ListChecks className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Modification Type
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 w-full min-w-0">
          {MOD_TYPE_CARDS.map((card) => {
            const IconComp = card.icon;
            const selected = form.modificationType === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onChange({ modificationType: card.id })}
                className={`relative w-full min-w-0 flex flex-col items-center justify-center text-center rounded-2xl px-3 py-5 transition cursor-pointer ${
                  selected
                    ? 'border-2 border-blue-500 bg-blue-500/15 shadow-lg shadow-blue-500/15'
                    : 'border border-white/15 bg-white/[0.03] hover:bg-white/[0.06]'
                }`}
              >
                {selected && (
                  <span className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full bg-blue-500 text-white flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </span>
                )}
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center mb-2.5 ${
                    selected
                      ? 'bg-blue-500/25 border border-blue-400/40 text-sky-300'
                      : 'bg-white/[0.06] border border-white/10 text-sky-400'
                  }`}
                >
                  <IconComp className="w-5 h-5" />
                </div>
                <div className="text-sm sm:text-base font-extrabold text-white break-words">
                  {card.label}
                </div>
                <div className="mt-1 text-xs sm:text-sm font-bold text-sky-400 tabular-nums">
                  {formattedFee}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: YOUR IDENTIFICATION */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <IdCard className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Your Identification
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="bvn-mod-bvn" className={labelCls}>
              BVN Number (11 digits) <span className="text-rose-400">*</span>
            </label>
            <input
              id="bvn-mod-bvn"
              type="text"
              inputMode="numeric"
              maxLength={11}
              value={form.bvn}
              onChange={(e) => onChange({ bvn: e.target.value.replace(/\D/g, '').slice(0, 11) })}
              placeholder="Enter 11-digit BVN"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="bvn-mod-nin" className={labelCls}>
              NIN Number (11 digits) <span className="text-rose-400">*</span>
            </label>
            <input
              id="bvn-mod-nin"
              type="text"
              inputMode="numeric"
              maxLength={11}
              value={form.nin}
              onChange={(e) => onChange({ nin: e.target.value.replace(/\D/g, '').slice(0, 11) })}
              placeholder="Enter 11-digit NIN"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="bvn-mod-institution" className={labelCls}>
            Institution <span className="text-rose-400">*</span>
          </label>
          <select
            id="bvn-mod-institution"
            value="Agency"
            onChange={() => onChange({ institution: 'Agency' })}
            className={inputCls}
          >
            <option value="Agency">Agency</option>
            <option value="Bank" disabled>
              Bank (Suspended)
            </option>
          </select>
        </div>

        {/* Dynamic Fields per Selected Modification Type */}
        {form.modificationType === 'name' && (
          <div className="space-y-3.5 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="bvn-mod-first-name" className={labelCls}>
                  New First Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="bvn-mod-first-name"
                  type="text"
                  value={form.newFirstName}
                  onChange={(e) => onChange({ newFirstName: e.target.value })}
                  placeholder="Enter new first name"
                  className={inputCls}
                />
              </div>

              <div>
                <label htmlFor="bvn-mod-last-name" className={labelCls}>
                  New Last Name <span className="text-rose-400">*</span>
                </label>
                <input
                  id="bvn-mod-last-name"
                  type="text"
                  value={form.newLastName}
                  onChange={(e) => onChange({ newLastName: e.target.value })}
                  placeholder="Enter new last name"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <label htmlFor="bvn-mod-middle-name" className={labelCls}>
                New Middle Name (Optional)
              </label>
              <input
                id="bvn-mod-middle-name"
                type="text"
                value={form.newMiddleName}
                onChange={(e) => onChange({ newMiddleName: e.target.value })}
                placeholder="Enter new middle name (optional)"
                className={inputCls}
              />
            </div>
          </div>
        )}

        {form.modificationType === 'dob' && (
          <div className="pt-1">
            <label htmlFor="bvn-mod-dob" className={labelCls}>
              New Date of Birth (DD-MM-YYYY) <span className="text-rose-400">*</span>
            </label>
            <input
              id="bvn-mod-dob"
              type="text"
              inputMode="numeric"
              maxLength={10}
              value={form.newDateOfBirth}
              onChange={(e) => onChange({ newDateOfBirth: formatDobInput(e.target.value) })}
              placeholder="e.g. 15-06-1990"
              className={inputCls}
            />
          </div>
        )}

        {form.modificationType === 'phone' && (
          <div className="pt-1">
            <label htmlFor="bvn-mod-phone" className={labelCls}>
              New Phone Number (11 digits) <span className="text-rose-400">*</span>
            </label>
            <input
              id="bvn-mod-phone"
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={form.newPhoneNumber}
              onChange={(e) =>
                onChange({ newPhoneNumber: e.target.value.replace(/\D/g, '').slice(0, 11) })
              }
              placeholder="e.g. 08012345678"
              className={inputCls}
            />
          </div>
        )}

        {form.modificationType === 'address' && (
          <div className="pt-1">
            <label htmlFor="bvn-mod-address" className={labelCls}>
              New Residential Address <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="bvn-mod-address"
              rows={3}
              value={form.newResidentialAddress}
              onChange={(e) => onChange({ newResidentialAddress: e.target.value })}
              placeholder="Enter complete new residential address"
              className={`${inputCls} resize-y min-h-[88px]`}
            />
          </div>
        )}

        {form.modificationType === 'gender' && (
          <div className="space-y-2.5 pt-1">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Users className="w-4 h-4 text-sky-400" />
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
      </div>

      {/* Section 3: SUPPORTING DOCUMENTS */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <FileImage className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Supporting Documents
          </span>
        </div>

        {uploadError && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}

        {/* NIN Slip (Required) */}
        <div className="space-y-2">
          <label className={labelCls}>
            NIN Slip (Image) <span className="text-rose-400">*</span>
          </label>
          <input
            ref={ninSlipInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleFileSelect('ninSlip', e)}
            className="hidden"
          />
          <input
            ref={ninSlipCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleFileSelect('ninSlip', e)}
            className="hidden"
          />

          {form.ninSlip ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center gap-3.5">
              <img
                src={form.ninSlip.dataUrl}
                alt="NIN Slip preview"
                className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-[#070D1B]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{form.ninSlip.fileName}</span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Optimized · {formatFileSize(form.ninSlip.sizeBytes)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => ninSlipInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-sky-200 cursor-pointer transition"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ ninSlip: null })}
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
                disabled={uploadBusy === 'ninSlip'}
                onClick={() => ninSlipInputRef.current?.click()}
                className="w-full flex flex-col items-center justify-center gap-2 cursor-pointer"
              >
                <div className="w-11 h-11 rounded-full bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-sky-400">
                  {uploadBusy === 'ninSlip' ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <CloudUpload className="w-5 h-5" />
                  )}
                </div>
                <p className="text-xs sm:text-sm font-medium text-slate-300">
                  {uploadBusy === 'ninSlip'
                    ? 'Optimizing NIN slip image...'
                    : 'Click to upload NIN slip (JPEG, PNG)'}
                </p>
                <span className="text-xs font-bold text-sky-400">No file chosen</span>
              </button>

              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => ninSlipInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                >
                  <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                  <span>Gallery / Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => ninSlipCameraRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                >
                  <Camera className="w-3.5 h-3.5 text-sky-400" />
                  <span>Use Camera</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Supporting Document (Optional) */}
        <div className="space-y-2">
          <label className={labelCls}>Supporting Document (Optional)</label>
          <input
            ref={supportingDocInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleFileSelect('supportingDocument', e)}
            className="hidden"
          />
          <input
            ref={supportingDocCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleFileSelect('supportingDocument', e)}
            className="hidden"
          />

          {form.supportingDocument ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center gap-3.5">
              <img
                src={form.supportingDocument.dataUrl}
                alt="Supporting Document preview"
                className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-[#070D1B]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{form.supportingDocument.fileName}</span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Optimized · {formatFileSize(form.supportingDocument.sizeBytes)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => supportingDocInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-sky-200 cursor-pointer transition"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ supportingDocument: null })}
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
                disabled={uploadBusy === 'supportingDocument'}
                onClick={() => supportingDocInputRef.current?.click()}
                className="w-full flex flex-col items-center justify-center gap-2 cursor-pointer"
              >
                <div className="w-11 h-11 rounded-full bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-sky-400">
                  {uploadBusy === 'supportingDocument' ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <CloudUpload className="w-5 h-5" />
                  )}
                </div>
                <p className="text-xs sm:text-sm font-medium text-slate-300">
                  {uploadBusy === 'supportingDocument'
                    ? 'Optimizing supporting document...'
                    : 'Click to upload supporting document (JPEG, PNG)'}
                </p>
                <span className="text-xs font-bold text-sky-400">Optional</span>
              </button>

              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => supportingDocInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
                >
                  <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                  <span>Gallery / Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => supportingDocCameraRef.current?.click()}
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

      {/* Fee & Balance Summary */}
      <div className="rounded-xl bg-white/[0.04] border border-white/12 px-4 py-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-bold text-slate-200">
            BVN {getBvnModTypeLabel(form.modificationType)} Modification
          </span>
          <span className="font-extrabold text-sky-400 shrink-0 tabular-nums">{formattedFee}</span>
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
          <span>Insufficient wallet balance. Please fund your wallet to continue.</span>
        </div>
      )}

      {/* Submit & Top-up */}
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
              <span>Submit Modification (₦{activeFee.toLocaleString()})</span>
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

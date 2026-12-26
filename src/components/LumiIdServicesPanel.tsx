import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  Camera,
  CheckCircle2,
  Landmark,
  ScanFace,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';

export type LumiIdToolType =
  | 'cac_basic'
  | 'cac_premium'
  | 'kyb_tin'
  | 'nuban_resolve'
  | 'nuban_banks'
  | 'face_match'
  | 'liveness';

export interface LumiIdImagePayload {
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export interface LumiIdFormState {
  toolType: LumiIdToolType;
  rcNumber: string;
  businessName: string;
  tinNumber: string;
  accountNumber: string;
  bankCode: string;
  selfiePhoto: LumiIdImagePayload | null;
  referencePhoto: LumiIdImagePayload | null;
  consentAcknowledged: boolean;
}

export const LUMIID_TOOL_PRICING: Record<
  LumiIdToolType,
  { fee: number; label: string; shortLabel: string; group: 'kyb' | 'nuban' | 'biometrics'; desc: string }
> = {
  cac_basic: {
    fee: 500,
    label: 'KYB CAC Basic',
    shortLabel: 'CAC Basic',
    group: 'kyb',
    desc: 'Verify RC / BN registration status & company name via CAC.',
  },
  cac_premium: {
    fee: 1500,
    label: 'KYB CAC Premium',
    shortLabel: 'CAC Premium',
    group: 'kyb',
    desc: 'Full CAC corporate dossier including directors & legal status.',
  },
  kyb_tin: {
    fee: 500,
    label: 'KYB TIN Verification',
    shortLabel: 'KYB TIN',
    group: 'kyb',
    desc: 'Verify JTB / FIRS Tax Identification Number instantly.',
  },
  nuban_resolve: {
    fee: 100,
    label: 'NUBAN Resolve',
    shortLabel: 'NUBAN Resolve',
    group: 'nuban',
    desc: 'Confirm 10-digit Nigerian bank account holder name.',
  },
  nuban_banks: {
    fee: 150,
    label: 'NUBAN Possible Banks',
    shortLabel: 'Possible Banks',
    group: 'nuban',
    desc: 'Identify matching Nigerian banks for any 10-digit NUBAN.',
  },
  face_match: {
    fee: 350,
    label: 'Biometrics Face Match',
    shortLabel: 'Face Match',
    group: 'biometrics',
    desc: '1:1 AI biometric facial comparison between selfie & ID portrait.',
  },
  liveness: {
    fee: 300,
    label: 'Biometrics Liveness Detection',
    shortLabel: 'Liveness Check',
    group: 'biometrics',
    desc: 'Passive anti-spoof & deepfake liveness check on a live selfie.',
  },
};

export const NIGERIAN_BANK_CODES: Array<{ code: string; name: string }> = [
  { code: '044', name: 'Access Bank' },
  { code: '050', name: 'Ecobank Nigeria' },
  { code: '070', name: 'Fidelity Bank' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '214', name: 'First City Monument Bank (FCMB)' },
  { code: '058', name: 'Guaranty Trust Bank (GTBank)' },
  { code: '301', name: 'Jaiz Bank' },
  { code: '082', name: 'Keystone Bank' },
  { code: '50211', name: 'Kuda Microfinance Bank' },
  { code: '50515', name: 'Moniepoint MFB' },
  { code: '999992', name: 'OPay Digital Services' },
  { code: '999991', name: 'PalmPay' },
  { code: '076', name: 'Polaris Bank' },
  { code: '101', name: 'Providus Bank' },
  { code: '221', name: 'Stanbic IBTC Bank' },
  { code: '232', name: 'Sterling Bank' },
  { code: '032', name: 'Union Bank of Nigeria' },
  { code: '033', name: 'United Bank for Africa (UBA)' },
  { code: '215', name: 'Unity Bank' },
  { code: '035', name: 'Wema Bank' },
  { code: '057', name: 'Zenith Bank' },
];

export const INITIAL_LUMIID_FORM: LumiIdFormState = {
  toolType: 'cac_basic',
  rcNumber: '',
  businessName: '',
  tinNumber: '',
  accountNumber: '',
  bankCode: '058',
  selfiePhoto: null,
  referencePhoto: null,
  consentAcknowledged: false,
};

interface LumiIdServicesPanelProps {
  mode: 'kyb_cac' | 'kyb_tin' | 'nuban' | 'biometrics';
  value: LumiIdFormState;
  onChange: (next: LumiIdFormState) => void;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onFundWallet: () => void;
}

function compressPhotoFile(file: File): Promise<LumiIdImagePayload> {
  return new Promise((resolve, reject) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      reject(new Error('Please upload a JPG, PNG, or WEBP photo.'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error('Image file must be 10MB or smaller.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 960;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Unable to optimize photo on this device.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
        resolve({
          fileName: file.name || 'biometric_photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl,
          sizeBytes: approxBytes,
        });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export default function LumiIdServicesPanel({
  mode,
  value,
  onChange,
  walletBalance,
  submitting,
  onSubmit,
  onFundWallet,
}: LumiIdServicesPanelProps) {
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const selfieFileRef = useRef<HTMLInputElement>(null);
  const selfieCamRef = useRef<HTMLInputElement>(null);
  const refFileRef = useRef<HTMLInputElement>(null);
  const refCamRef = useRef<HTMLInputElement>(null);

  const meta = LUMIID_TOOL_PRICING[value.toolType];
  const insufficient = walletBalance < meta.fee;

  const updateField = <K extends keyof LumiIdFormState>(key: K, val: LumiIdFormState[K]) => {
    onChange({ ...value, [key]: val });
  };

  const handlePhotoUpload = async (
    target: 'selfiePhoto' | 'referencePhoto',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr(null);
    try {
      const processed = await compressPhotoFile(file);
      updateField(target, processed);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Unable to process photo.');
    }
  };

  const renderTabs = () => {
    if (mode === 'kyb_cac') {
      const tabs: LumiIdToolType[] = ['cac_basic', 'cac_premium'];
      return (
        <div className="grid grid-cols-2 gap-2.5">
          {tabs.map((t) => {
            const item = LUMIID_TOOL_PRICING[t];
            const active = value.toolType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => updateField('toolType', t)}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/15 border-sky-400/60 text-white shadow-sm'
                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{item.shortLabel}</span>
                  <span className="text-xs font-extrabold text-sky-300 tabular-nums">
                    ₦{item.fee.toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-snug">{item.desc}</p>
              </button>
            );
          })}
        </div>
      );
    }

    if (mode === 'nuban') {
      const tabs: LumiIdToolType[] = ['nuban_resolve', 'nuban_banks'];
      return (
        <div className="grid grid-cols-2 gap-2.5">
          {tabs.map((t) => {
            const item = LUMIID_TOOL_PRICING[t];
            const active = value.toolType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => updateField('toolType', t)}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-400/60 text-white shadow-sm'
                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{item.shortLabel}</span>
                  <span className="text-xs font-extrabold text-emerald-300 tabular-nums">
                    ₦{item.fee.toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-snug">{item.desc}</p>
              </button>
            );
          })}
        </div>
      );
    }

    if (mode === 'biometrics') {
      const tabs: LumiIdToolType[] = ['face_match', 'liveness'];
      return (
        <div className="grid grid-cols-2 gap-2.5">
          {tabs.map((t) => {
            const item = LUMIID_TOOL_PRICING[t];
            const active = value.toolType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => updateField('toolType', t)}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-violet-500/15 border-violet-400/60 text-white shadow-sm'
                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{item.shortLabel}</span>
                  <span className="text-xs font-extrabold text-violet-300 tabular-nums">
                    ₦{item.fee.toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-snug">{item.desc}</p>
              </button>
            );
          })}
        </div>
      );
    }

    return null;
  };

  const renderPhotoSlot = (
    label: string,
    hint: string,
    field: 'selfiePhoto' | 'referencePhoto',
    fileRef: React.RefObject<HTMLInputElement | null>,
    camRef: React.RefObject<HTMLInputElement | null>,
    captureMode: 'user' | 'environment'
  ) => {
    const current = value[field];
    return (
      <div className="space-y-2">
        <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
          <span>{label}</span>
          <span className="text-rose-400">*</span>
        </label>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => void handlePhotoUpload(field, e)}
        />
        <input
          ref={camRef}
          type="file"
          accept="image/*"
          capture={captureMode}
          className="hidden"
          onChange={(e) => void handlePhotoUpload(field, e)}
        />
        {current ? (
          <div className="p-3 rounded-xl bg-[#070D1B] border border-emerald-400/35 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={current.dataUrl}
                alt={label}
                className="w-12 h-12 rounded-lg object-cover border border-white/15 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-emerald-300 truncate">{current.fileName}</p>
                <p className="text-[11px] text-slate-400">
                  {Math.max(1, Math.round(current.sizeBytes / 1024))} KB · Ready
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => updateField(field, null)}
              className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 transition cursor-pointer shrink-0"
              aria-label={`Remove ${label}`}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-[#070D1B] border border-dashed border-white/20 space-y-2.5">
            <p className="text-[11px] text-slate-400">{hint}</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="py-2 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Upload className="w-3.5 h-3.5 text-sky-300" />
                <span>Upload Photo</span>
              </button>
              <button
                type="button"
                onClick={() => camRef.current?.click()}
                className="py-2 px-3 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-bold text-sky-200 inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Camera className="w-3.5 h-3.5 text-sky-300" />
                <span>{captureMode === 'user' ? 'Take Selfie' : 'Use Camera'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-400/30 flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-sky-400/20 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
          {mode === 'biometrics' ? (
            <ScanFace className="w-5 h-5" />
          ) : mode === 'nuban' ? (
            <Landmark className="w-5 h-5" />
          ) : mode === 'kyb_tin' ? (
            <BadgeCheck className="w-5 h-5" />
          ) : (
            <Building2 className="w-5 h-5" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-white">{meta.label}</p>
          <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">{meta.desc}</p>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      {renderTabs()}

      {/* Dynamic Fields by Mode */}
      {(value.toolType === 'cac_basic' || value.toolType === 'cac_premium') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200">
              RC / BN / IT Number <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={value.rcNumber}
              onChange={(e) => updateField('rcNumber', e.target.value.toUpperCase())}
              placeholder="e.g. RC1234567 or BN3456789"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400/70 outline-none text-xs text-white placeholder:text-slate-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200">Business / Company Name</label>
            <input
              type="text"
              value={value.businessName}
              onChange={(e) => updateField('businessName', e.target.value)}
              placeholder="Optional company name"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400/70 outline-none text-xs text-white placeholder:text-slate-500"
            />
          </div>
        </div>
      )}

      {value.toolType === 'kyb_tin' && (
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-200">
            Tax Identification Number (TIN) <span className="text-rose-400">*</span>
          </label>
          <input
            type="text"
            value={value.tinNumber}
            onChange={(e) => updateField('tinNumber', e.target.value.replace(/[^0-9-]/g, ''))}
            placeholder="e.g. 12345678-0001"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400/70 outline-none text-xs text-white font-mono placeholder:text-slate-500"
          />
        </div>
      )}

      {(value.toolType === 'nuban_resolve' || value.toolType === 'nuban_banks') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200">
              10-Digit NUBAN Account Number <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={10}
              value={value.accountNumber}
              onChange={(e) =>
                updateField('accountNumber', e.target.value.replace(/\D/g, '').slice(0, 10))
              }
              placeholder="0123456789"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-emerald-400/70 outline-none text-xs text-white font-mono tracking-wider placeholder:text-slate-500"
            />
          </div>
          {value.toolType === 'nuban_resolve' && (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-200">
                Select Bank <span className="text-rose-400">*</span>
              </label>
              <select
                value={value.bankCode}
                onChange={(e) => updateField('bankCode', e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-emerald-400/70 outline-none text-xs text-white"
              >
                {NIGERIAN_BANK_CODES.map((bank) => (
                  <option key={bank.code} value={bank.code} className="bg-[#070D1B] text-white">
                    {bank.name} ({bank.code})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {value.toolType === 'face_match' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {renderPhotoSlot(
            'Live Selfie Photo',
            'Clear, well-lit front face photo.',
            'selfiePhoto',
            selfieFileRef,
            selfieCamRef,
            'user'
          )}
          {renderPhotoSlot(
            'ID / Target Portrait Photo',
            'Reference portrait or ID photo to compare.',
            'referencePhoto',
            refFileRef,
            refCamRef,
            'environment'
          )}
        </div>
      )}

      {value.toolType === 'liveness' && (
        <div>
          {renderPhotoSlot(
            'Live Face Selfie',
            'Capture or upload a single clear selfie for passive liveness verification.',
            'selfiePhoto',
            selfieFileRef,
            selfieCamRef,
            'user'
          )}
        </div>
      )}

      {uploadErr && (
        <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{uploadErr}</span>
        </div>
      )}

      {/* Consent Checkbox */}
      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
        <input
          type="checkbox"
          checked={value.consentAcknowledged}
          onChange={(e) => updateField('consentAcknowledged', e.target.checked)}
          className="mt-0.5 rounded border-white/25 bg-[#070D1B] accent-sky-400"
        />
        <span className="text-[11px] text-slate-300 leading-relaxed">
          I confirm I have obtained lawful authorization and data-subject consent to run this live
          verification check.
        </span>
      </label>

      {/* Fee & Wallet Balance Box */}
      <div className="p-3.5 rounded-2xl bg-[#070D1B] border border-white/10 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Service Fee</span>
          <span className="font-extrabold text-sky-300 tabular-nums">
            ₦{meta.fee.toLocaleString()}.00
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Wallet Balance</span>
          <span
            className={`font-extrabold tabular-nums ${
              insufficient ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            ₦{walletBalance.toLocaleString()}.00
          </span>
        </div>
      </div>

      {insufficient && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            Insufficient balance. Please fund your wallet.
          </span>
          <button
            type="button"
            onClick={onFundWallet}
            className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-[11px] cursor-pointer transition"
          >
            Fund Wallet
          </button>
        </div>
      )}

      {/* Submit CTA */}
      <button
        type="button"
        disabled={submitting || insufficient}
        onClick={onSubmit}
        className="w-full py-3 px-4 rounded-xl glow-btn text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
      >
        {submitting ? (
          <>
            <ShieldCheck className="w-4 h-4 animate-pulse" />
            <span>VERIFYING LIVE...</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="w-4 h-4" />
            <span>Run {meta.label} (₦{meta.fee.toLocaleString()})</span>
          </>
        )}
      </button>
    </div>
  );
}

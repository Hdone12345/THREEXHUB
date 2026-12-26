import {
  AlertTriangle,
  Calendar,
  Check,
  FilePenLine,
  History,
  Info,
  Loader2,
  MapPin,
  PenLine,
  Send,
  Wallet,
} from 'lucide-react';

export type NewspaperPubType = 'change_of_name' | 'change_of_year';

export interface NewspaperPubFormState {
  publicationType: NewspaperPubType;
  newFirstName: string;
  newMiddleName: string;
  newSurname: string;
  newDateOfBirth: string;
  oldFirstName: string;
  oldMiddleName: string;
  oldSurname: string;
  oldDateOfBirth: string;
  address: string;
  reasons: string;
}

export const INITIAL_NEWSPAPER_PUB_FORM: NewspaperPubFormState = {
  publicationType: 'change_of_name',
  newFirstName: '',
  newMiddleName: '',
  newSurname: '',
  newDateOfBirth: '',
  oldFirstName: '',
  oldMiddleName: '',
  oldSurname: '',
  oldDateOfBirth: '',
  address: '',
  reasons: '',
};

export function getNewspaperPubMeta(type: NewspaperPubType): {
  label: string;
  fee: number;
  description: string;
} {
  if (type === 'change_of_year') {
    return {
      label: 'Change of Year',
      fee: 6000,
      description: 'Publish a change of date of birth notice',
    };
  }
  return {
    label: 'Change of Name',
    fee: 5000,
    description: 'Publish a legal change of name notice',
  };
}

interface NewspaperPublicationPanelProps {
  form: NewspaperPubFormState;
  onChange: (patch: Partial<NewspaperPubFormState>) => void;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

const inputCls =
  'w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20';

const labelCls = 'block text-xs font-semibold text-slate-200 mb-1.5';

export default function NewspaperPublicationPanel({
  form,
  onChange,
  walletBalance,
  submitting,
  onSubmit,
  onOpenTopUp,
}: NewspaperPublicationPanelProps) {
  const activeMeta = getNewspaperPubMeta(form.publicationType);
  const insufficientBalance = walletBalance < activeMeta.fee;

  return (
    <div className="space-y-5">
      {/* Info Banner */}
      <div className="rounded-xl bg-blue-500/10 border border-blue-400/25 border-l-4 border-l-blue-500 px-4 py-3.5">
        <div className="flex items-center gap-2 text-sm font-bold text-blue-100">
          <Info className="w-4 h-4 text-blue-400 shrink-0" />
          <span>Newspaper Publication</span>
        </div>
        <p className="mt-1 text-xs sm:text-[13px] text-blue-200/85 pl-6 leading-relaxed">
          Select a publication type and complete the New Details, Old Details, Address &amp; Reasons
          below, then submit. Service fee is deducted from your wallet on submission. Admin will
          return a signed publication PDF once processed.
        </p>
      </div>

      {/* Publication Type Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onChange({ publicationType: 'change_of_name' })}
          className={`relative flex flex-col items-center text-center rounded-2xl p-5 transition cursor-pointer ${
            form.publicationType === 'change_of_name'
              ? 'border-2 border-blue-500 bg-blue-500/15 shadow-lg shadow-blue-500/15'
              : 'border border-white/15 bg-white/[0.03] hover:bg-white/[0.06]'
          }`}
        >
          {form.publicationType === 'change_of_name' && (
            <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-blue-500 text-white flex items-center justify-center">
              <Check className="w-3 h-3" />
            </span>
          )}
          <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 mb-3">
            <PenLine className="w-6 h-6" />
          </div>
          <div className="text-base font-extrabold text-white">Change of Name</div>
          <div className="mt-1 text-base font-extrabold text-blue-400">₦5,000</div>
          <p className="mt-1.5 text-xs text-slate-300">Publish a legal change of name notice</p>
        </button>

        <button
          type="button"
          onClick={() => onChange({ publicationType: 'change_of_year' })}
          className={`relative flex flex-col items-center text-center rounded-2xl p-5 transition cursor-pointer ${
            form.publicationType === 'change_of_year'
              ? 'border-2 border-blue-500 bg-blue-500/15 shadow-lg shadow-blue-500/15'
              : 'border border-white/15 bg-white/[0.03] hover:bg-white/[0.06]'
          }`}
        >
          {form.publicationType === 'change_of_year' && (
            <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-blue-500 text-white flex items-center justify-center">
              <Check className="w-3 h-3" />
            </span>
          )}
          <div className="w-12 h-12 rounded-xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300 mb-3">
            <Calendar className="w-6 h-6" />
          </div>
          <div className="text-base font-extrabold text-white">Change of Year</div>
          <div className="mt-1 text-base font-extrabold text-blue-400">₦6,000</div>
          <p className="mt-1.5 text-xs text-slate-300">
            Publish a change of date of birth notice
          </p>
        </button>
      </div>

      {/* Section 1: NEW DETAILS */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <FilePenLine className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            New Details
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="pub-new-first" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-new-first"
              type="text"
              value={form.newFirstName}
              onChange={(e) => onChange({ newFirstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-new-middle" className={labelCls}>
              Middle Name
            </label>
            <input
              id="pub-new-middle"
              type="text"
              value={form.newMiddleName}
              onChange={(e) => onChange({ newMiddleName: e.target.value })}
              placeholder="Middle name (optional)"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-new-surname" className={labelCls}>
              Surname <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-new-surname"
              type="text"
              value={form.newSurname}
              onChange={(e) => onChange({ newSurname: e.target.value })}
              placeholder="Surname"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-new-dob" className={labelCls}>
              Date of Birth <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-new-dob"
              type="date"
              value={form.newDateOfBirth}
              onChange={(e) => onChange({ newDateOfBirth: e.target.value })}
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Section 2: OLD DETAILS */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <History className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Old Details
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="pub-old-first" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-old-first"
              type="text"
              value={form.oldFirstName}
              onChange={(e) => onChange({ oldFirstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-old-middle" className={labelCls}>
              Middle Name
            </label>
            <input
              id="pub-old-middle"
              type="text"
              value={form.oldMiddleName}
              onChange={(e) => onChange({ oldMiddleName: e.target.value })}
              placeholder="Middle name (optional)"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-old-surname" className={labelCls}>
              Surname <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-old-surname"
              type="text"
              value={form.oldSurname}
              onChange={(e) => onChange({ oldSurname: e.target.value })}
              placeholder="Surname"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-old-dob" className={labelCls}>
              Date of Birth <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-old-dob"
              type="date"
              value={form.oldDateOfBirth}
              onChange={(e) => onChange({ oldDateOfBirth: e.target.value })}
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Section 3: ADDRESS & REASONS */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 rounded-xl bg-blue-500/10 border border-blue-400/20 border-l-4 border-l-blue-500 px-3.5 py-2.5">
          <MapPin className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-sky-200">
            Address &amp; Reasons
          </span>
        </div>

        <div className="space-y-3.5">
          <div>
            <label htmlFor="pub-address" className={labelCls}>
              Address <span className="text-rose-400">*</span>
            </label>
            <input
              id="pub-address"
              type="text"
              value={form.address}
              onChange={(e) => onChange({ address: e.target.value })}
              placeholder="Residential address"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="pub-reasons" className={labelCls}>
              Reasons <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="pub-reasons"
              rows={3}
              value={form.reasons}
              onChange={(e) => onChange({ reasons: e.target.value })}
              placeholder="State the reason for this publication"
              className={`${inputCls} resize-y min-h-[88px]`}
            />
          </div>
        </div>
      </div>

      {/* Fee & Balance Summary */}
      <div className="rounded-xl bg-white/[0.04] border border-white/12 px-4 py-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-bold text-slate-200">{activeMeta.label} — Service Fee</span>
          <span className="font-extrabold text-sky-400">
            ₦{activeMeta.fee.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs sm:text-sm pt-1.5 border-t border-white/10">
          <span className="text-slate-300 font-medium">Your Balance</span>
          <span
            className={`font-extrabold ${
              insufficientBalance ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>

      {/* Insufficient Balance Notice */}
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
          disabled={submitting}
          onClick={onSubmit}
          className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 disabled:opacity-65 text-white font-extrabold text-sm shadow-lg shadow-blue-600/30 active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Submitting Publication...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>
                Submit Publication Request (₦{activeMeta.fee.toLocaleString()})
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

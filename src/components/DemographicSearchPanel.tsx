import { Loader2, Search, Wallet } from 'lucide-react';

export type DemoSearchVersion = 'v1' | 'v2';
export type DemoSlipType = 'basic' | 'regular' | 'standard' | 'premium';

export const DEMO_SLIP_OPTIONS: Array<{ id: DemoSlipType; label: string; fee: number }> = [
  { id: 'basic', label: 'Basic Slip', fee: 250 },
  { id: 'regular', label: 'Regular Slip', fee: 250 },
  { id: 'standard', label: 'Standard Slip', fee: 250 },
  { id: 'premium', label: 'Premium Slip', fee: 250 },
];

interface DemographicSearchPanelProps {
  version: DemoSearchVersion;
  onVersionChange: (version: DemoSearchVersion) => void;
  firstName: string;
  onFirstNameChange: (value: string) => void;
  lastName: string;
  onLastNameChange: (value: string) => void;
  gender: '' | 'Male' | 'Female';
  onGenderChange: (value: '' | 'Male' | 'Female') => void;
  dateOfBirth: string;
  onDateOfBirthChange: (value: string) => void;
  slipType: DemoSlipType;
  onSlipTypeChange: (value: DemoSlipType) => void;
  serviceFee?: number;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

export default function DemographicSearchPanel({
  version,
  onVersionChange,
  firstName,
  onFirstNameChange,
  lastName,
  onLastNameChange,
  gender,
  onGenderChange,
  dateOfBirth,
  onDateOfBirthChange,
  slipType,
  onSlipTypeChange,
  serviceFee,
  walletBalance,
  submitting,
  onSubmit,
  onOpenTopUp,
}: DemographicSearchPanelProps) {
  const selectedSlip = DEMO_SLIP_OPTIONS.find((s) => s.id === slipType) || DEMO_SLIP_OPTIONS[0];
  const unifiedFee =
    typeof serviceFee === 'number' && Number.isFinite(serviceFee) && serviceFee >= 0
      ? serviceFee
      : selectedSlip.fee;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#070D1B] border border-white/10">
        {(['v2', 'v1'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => onVersionChange(v)}
            className={`py-2.5 px-3 rounded-xl text-xs font-extrabold uppercase tracking-wide transition cursor-pointer ${
              version === v
                ? 'bg-sky-400 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Demographic {v.toUpperCase()}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="demo-first-name"
            className="block text-xs font-semibold text-slate-200 mb-1.5"
          >
            First Name <span className="text-rose-400">*</span>
          </label>
          <input
            id="demo-first-name"
            type="text"
            value={firstName}
            onChange={(e) => onFirstNameChange(e.target.value)}
            placeholder="e.g. Ibrahim"
            className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
          />
        </div>

        <div>
          <label
            htmlFor="demo-last-name"
            className="block text-xs font-semibold text-slate-200 mb-1.5"
          >
            Surname / Last Name <span className="text-rose-400">*</span>
          </label>
          <input
            id="demo-last-name"
            type="text"
            value={lastName}
            onChange={(e) => onLastNameChange(e.target.value)}
            placeholder="e.g. Musa"
            className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="demo-gender"
            className="block text-xs font-semibold text-slate-200 mb-1.5"
          >
            Gender <span className="text-rose-400">*</span>
          </label>
          <select
            id="demo-gender"
            value={gender}
            onChange={(e) => onGenderChange(e.target.value as '' | 'Male' | 'Female')}
            className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
          >
            <option value="">Select Gender</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
          </select>
        </div>

        <div>
          <label htmlFor="demo-dob" className="block text-xs font-semibold text-slate-200 mb-1.5">
            Date of Birth (DD-MM-YYYY) <span className="text-rose-400">*</span>
          </label>
          <input
            id="demo-dob"
            type="text"
            value={dateOfBirth}
            onChange={(e) => onDateOfBirthChange(e.target.value)}
            placeholder="01-01-1990"
            maxLength={10}
            className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-mono placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="demo-slip-type"
          className="block text-xs font-semibold text-slate-200 mb-1.5"
        >
          Slip Type
        </label>
        <select
          id="demo-slip-type"
          value={slipType}
          onChange={(e) => onSlipTypeChange(e.target.value as DemoSlipType)}
          className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
        >
          {DEMO_SLIP_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label} (₦{unifiedFee.toLocaleString()})
            </option>
          ))}
        </select>
      </div>

      <div className="p-3.5 rounded-xl bg-[#070D1B]/80 border border-white/10 flex items-center justify-between text-xs">
        <span className="text-slate-400 font-medium">Service Fee ({selectedSlip.label})</span>
        <span className="font-extrabold text-sky-300 tabular-nums">
          ₦{unifiedFee.toLocaleString()}.00
        </span>
      </div>

      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          disabled={submitting}
          onClick={onSubmit}
          className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-65 text-slate-950 font-extrabold text-sm tracking-wide uppercase shadow-md shadow-sky-500/20 active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Searching Demographic...</span>
            </>
          ) : (
            <>
              <Search className="w-4 h-4" />
              <span>Search &amp; Generate Slip (₦{unifiedFee.toLocaleString()})</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenTopUp}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 font-semibold text-xs transition cursor-pointer"
        >
          <Wallet className="w-4 h-4" />
          <span>Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})</span>
        </button>
      </div>
    </div>
  );
}

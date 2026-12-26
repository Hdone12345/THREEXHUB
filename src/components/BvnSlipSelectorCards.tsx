import React, { useState } from 'react';
import { Check, Fingerprint, Search, ShieldCheck, X } from 'lucide-react';
import {
  VERIFYPLATFORM_BVN_SLIPS,
  type AuthenticBvnSlipType,
} from '../../lib/verifyplatformConfig';

interface BvnSlipSelectorCardsProps {
  selectedSlip: AuthenticBvnSlipType;
  onSelectSlip: (slipType: AuthenticBvnSlipType) => void;
  fees?: Partial<Record<AuthenticBvnSlipType, number>>;
}

function MiniPortrait({ className = 'w-9 h-12' }: { className?: string }) {
  return (
    <div
      className={`${className} rounded-[3px] bg-slate-200 border border-slate-300 flex items-end justify-center overflow-hidden shrink-0`}
    >
      <svg viewBox="0 0 24 28" className="w-full h-full text-slate-400" aria-hidden="true">
        <circle cx="12" cy="9.5" r="4.5" fill="currentColor" />
        <path d="M3 27c0-5 4-8.5 9-8.5s9 3.5 9 8.5z" fill="currentColor" />
      </svg>
    </div>
  );
}

function BvnSlipMiniaturePreview({
  slipType,
  large = false,
}: {
  slipType: AuthenticBvnSlipType;
  large?: boolean;
}) {
  if (slipType === 'full_details') {
    const rowText = large ? 'text-[9.5px]' : 'text-[5px]';
    return (
      <div className="relative w-full h-full bg-white text-slate-800 p-2 flex flex-col justify-between overflow-hidden select-none">
        {/* Top Navy Header Strip */}
        <div className="flex items-center justify-between gap-1.5 border-b border-slate-300 pb-1">
          <div className="px-1.5 py-0.5 rounded-[3px] bg-[#0B1F4B] text-white font-black leading-tight">
            <div className={large ? 'text-[8.5px]' : 'text-[4.8px]'}>Bank Verification Number</div>
          </div>
          <div className={`font-bold text-slate-700 truncate ${large ? 'text-[9px]' : 'text-[4.8px]'}`}>
            The BVN has successfully been verified.
          </div>
        </div>

        {/* Portrait Left + Tabular Personal Info Right */}
        <div className="grid grid-cols-12 gap-1.5 items-stretch my-auto pt-1">
          <div className="col-span-4 flex items-center justify-center">
            <MiniPortrait className={large ? 'w-20 h-28' : 'w-11 h-16'} />
          </div>
          <div className="col-span-8 border border-slate-300 rounded-[2px] overflow-hidden">
            <div
              className={`bg-slate-100 text-center font-bold text-slate-700 border-b border-slate-300 py-0.5 ${
                large ? 'text-[8.5px]' : 'text-[4.5px]'
              }`}
            >
              Personal Information
            </div>
            <div className={`divide-y divide-slate-200 ${rowText}`}>
              {[
                ['BVN', '1234 567 8901'],
                ['First Name', 'JOHN'],
                ['Last Name', 'SAMPLE'],
                ['Phone', '08000000000'],
                ['Date of birth', '01 JAN 1990'],
                ['Gender', 'M'],
                ['Enrollment Bank', 'Sample Bank'],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-12 px-1 py-[1px]">
                  <span className="col-span-5 font-bold text-slate-600 truncate">{k}</span>
                  <span className="col-span-7 font-semibold text-slate-900 truncate">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 flex items-center justify-center -rotate-24 font-black tracking-widest text-rose-500/20 ${
            large ? 'text-4xl' : 'text-xl'
          }`}
        >
          SAMPLE
        </div>
      </div>
    );
  }

  // Premium BVN Digital Card Slip
  const fieldText = large ? 'text-[9.5px]' : 'text-[5.2px]';
  return (
    <div className="relative w-full h-full bg-gradient-to-br from-[#f8fafc] via-[#eef4ff] to-[#e2ebfa] text-slate-900 p-2 flex flex-col justify-between overflow-hidden select-none">
      {/* Top Card Header */}
      <div className="flex items-start justify-between gap-1">
        <div className="leading-tight">
          <div className={`font-black text-[#1E3A8A] ${large ? 'text-[10px]' : 'text-[5.2px]'}`}>
            BANK VERIFICATION
          </div>
          <div className={`font-black text-[#1E3A8A] ${large ? 'text-[10px]' : 'text-[5.2px]'}`}>
            NUMBER
          </div>
        </div>
        <ShieldCheck className={`${large ? 'w-6 h-6' : 'w-3.5 h-3.5'} text-blue-800 shrink-0`} />
        <div className="flex flex-col items-center">
          <Fingerprint className={`${large ? 'w-8 h-8' : 'w-5 h-5'} text-indigo-900`} />
          <span className={`font-black text-emerald-700 ${large ? 'text-[9.5px]' : 'text-[5px]'}`}>
            NGA
          </span>
        </div>
      </div>

      {/* Portrait + Biodata */}
      <div className="flex items-center gap-2 my-auto">
        <MiniPortrait className={large ? 'w-16 h-20' : 'w-9 h-11'} />
        <div className={`flex-1 space-y-0.5 leading-tight ${fieldText}`}>
          <div className="text-slate-500 font-semibold">SURNAME</div>
          <div className="font-extrabold text-slate-900">SAMPLE</div>
          <div className="text-slate-500 font-semibold">FIRSTNAME/OTHER NAMES</div>
          <div className="font-extrabold text-slate-900">JOHN DOE</div>
          <div className="flex items-center justify-between gap-1 pt-0.5">
            <div>
              <div className="text-slate-400">DATE OF BIRTH</div>
              <div className="font-bold">01 JAN 1990</div>
            </div>
            <div>
              <div className="text-slate-400">GENDER</div>
              <div className="font-bold">M</div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Spaced BVN Number */}
      <div className="text-center border-t border-blue-900/15 pt-0.5">
        <div className={`font-extrabold text-blue-900 tracking-wide ${large ? 'text-[8.5px]' : 'text-[4.6px]'}`}>
          BANK VERIFICATION NUMBER (BVN)
        </div>
        <div
          className={`font-mono font-black tracking-[0.18em] text-slate-950 ${
            large ? 'text-sm' : 'text-[8.5px]'
          }`}
        >
          1234 567 8901
        </div>
      </div>

      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 flex items-center justify-center -rotate-24 font-black tracking-widest text-rose-500/20 ${
          large ? 'text-4xl' : 'text-xl'
        }`}
      >
        SAMPLE
      </div>
    </div>
  );
}

export default function BvnSlipSelectorCards({
  selectedSlip,
  onSelectSlip,
  fees,
}: BvnSlipSelectorCardsProps) {
  const [zoomSlip, setZoomSlip] = useState<AuthenticBvnSlipType | null>(null);
  const zoomedMeta = zoomSlip
    ? VERIFYPLATFORM_BVN_SLIPS.find((item) => item.id === zoomSlip) || null
    : null;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="block text-xs font-semibold text-slate-200">
          Select Official 3X Hub BVN Slip Type
        </span>
        <span className="text-[11px] font-medium text-slate-400">
          100% Authentic 3X Hub PDF
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Official 3X Hub BVN Slip Types"
        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
      >
        {VERIFYPLATFORM_BVN_SLIPS.map((slip) => {
          const isSelected = selectedSlip === slip.id;
          const price = fees?.[slip.id] ?? slip.defaultFee;

          return (
            <div
              key={slip.id}
              role="radio"
              aria-checked={isSelected}
              tabIndex={0}
              onClick={() => onSelectSlip(slip.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSlip(slip.id);
                }
              }}
              className={`group relative rounded-2xl p-2.5 border transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                isSelected
                  ? 'bg-[#10203D] border-sky-400 shadow-[0_0_0_1px_rgba(56,189,248,0.45),0_10px_24px_rgba(2,6,23,0.45)]'
                  : 'bg-[#070D1B] border-white/12 hover:border-white/25 hover:bg-[#0B1428]'
              }`}
            >
              {/* Authentic Miniature BVN Slip Preview */}
              <div className="relative w-full aspect-[1.55/1] rounded-xl overflow-hidden border border-slate-200/80 shadow-inner bg-white">
                <BvnSlipMiniaturePreview slipType={slip.id} />

                <button
                  type="button"
                  aria-label={`Preview ${slip.label} layout`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setZoomSlip(slip.id);
                  }}
                  className="absolute right-1.5 bottom-1.5 w-6 h-6 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white flex items-center justify-center shadow transition cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Slip Title, Live Price & Radio Indicator */}
              <div className="flex items-center justify-between gap-2 pt-2.5 px-0.5">
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-extrabold text-white truncate">
                    {slip.label}
                  </p>
                  <p className="text-xs font-extrabold text-orange-400 tabular-nums mt-0.5">
                    +₦{price.toLocaleString()}
                  </p>
                </div>

                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                    isSelected
                      ? 'border-sky-400 bg-sky-400 text-slate-950'
                      : 'border-slate-500/70 bg-transparent group-hover:border-slate-300'
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Zoomed Sample Lightbox */}
      {zoomSlip && zoomedMeta && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          onClick={() => setZoomSlip(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D1629] border border-white/15 p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-white">{zoomedMeta.label}</h4>
                <p className="text-xs text-slate-400">{zoomedMeta.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setZoomSlip(null)}
                aria-label="Close sample preview"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="w-full aspect-[1.55/1] rounded-xl overflow-hidden border border-slate-300 shadow-lg bg-white">
              <BvnSlipMiniaturePreview slipType={zoomSlip} large />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs font-extrabold text-orange-400 tabular-nums">
                Fee: ₦{(fees?.[zoomSlip] ?? zoomedMeta.defaultFee).toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => {
                  onSelectSlip(zoomSlip);
                  setZoomSlip(null);
                }}
                className="px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer transition"
              >
                Select {zoomedMeta.label}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

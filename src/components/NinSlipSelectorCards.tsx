import React, { useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import {
  VERIFYPLATFORM_NIN_SLIPS,
  type AuthenticNinSlipType,
} from '../../lib/verifyplatformConfig';

interface NinSlipSelectorCardsProps {
  selectedSlip: AuthenticNinSlipType;
  onSelectSlip: (slipType: AuthenticNinSlipType) => void;
  fees?: Partial<Record<AuthenticNinSlipType, number>>;
}

function MiniQrSvg({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect width="28" height="28" fill="#ffffff" />
      <rect x="1" y="1" width="7" height="7" fill="#0f172a" />
      <rect x="2.5" y="2.5" width="4" height="4" fill="#ffffff" />
      <rect x="3.5" y="3.5" width="2" height="2" fill="#0f172a" />

      <rect x="20" y="1" width="7" height="7" fill="#0f172a" />
      <rect x="21.5" y="2.5" width="4" height="4" fill="#ffffff" />
      <rect x="22.5" y="3.5" width="2" height="2" fill="#0f172a" />

      <rect x="1" y="20" width="7" height="7" fill="#0f172a" />
      <rect x="2.5" y="21.5" width="4" height="4" fill="#ffffff" />
      <rect x="3.5" y="22.5" width="2" height="2" fill="#0f172a" />

      <rect x="10" y="2" width="2" height="2" fill="#0f172a" />
      <rect x="14" y="2" width="2" height="4" fill="#0f172a" />
      <rect x="10" y="6" width="3" height="2" fill="#0f172a" />
      <rect x="2" y="10" width="3" height="2" fill="#0f172a" />
      <rect x="7" y="10" width="4" height="2" fill="#0f172a" />
      <rect x="13" y="10" width="3" height="3" fill="#0f172a" />
      <rect x="18" y="10" width="4" height="2" fill="#0f172a" />
      <rect x="24" y="10" width="3" height="3" fill="#0f172a" />
      <rect x="2" y="14" width="2" height="4" fill="#0f172a" />
      <rect x="6" y="14" width="4" height="2" fill="#0f172a" />
      <rect x="12" y="15" width="2" height="4" fill="#0f172a" />
      <rect x="16" y="14" width="3" height="3" fill="#0f172a" />
      <rect x="21" y="15" width="3" height="2" fill="#0f172a" />
      <rect x="10" y="20" width="3" height="2" fill="#0f172a" />
      <rect x="15" y="20" width="2" height="4" fill="#0f172a" />
      <rect x="19" y="19" width="4" height="3" fill="#0f172a" />
      <rect x="24" y="20" width="3" height="2" fill="#0f172a" />
      <rect x="10" y="24" width="4" height="2" fill="#0f172a" />
      <rect x="18" y="24" width="3" height="2" fill="#0f172a" />
      <rect x="23" y="24" width="4" height="3" fill="#0f172a" />
    </svg>
  );
}

function MiniAvatarSilhouette({ className = 'w-7 h-8' }: { className?: string }) {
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

function SlipMiniaturePreview({
  slipType,
  large = false,
}: {
  slipType: AuthenticNinSlipType;
  large?: boolean;
}) {
  const scaleText = large ? 'text-[10px]' : 'text-[6px]';

  if (slipType === 'basic_slip') {
    return (
      <div className="relative w-full h-full bg-white text-slate-800 p-2 flex flex-col justify-between overflow-hidden select-none">
        <div className="text-center leading-tight">
          <div className={`font-extrabold text-slate-900 ${large ? 'text-xs' : 'text-[6.5px]'}`}>
            Federal Republic of Nigeria
          </div>
          <div className={`font-semibold text-slate-600 ${large ? 'text-[10px]' : 'text-[5.5px]'}`}>
            Verified NIN Details
          </div>
        </div>
        <div className="grid grid-cols-12 gap-1.5 items-center my-auto">
          <div className={`col-span-4 space-y-0.5 leading-tight ${scaleText}`}>
            <div className="font-bold text-slate-800">JOHN</div>
            <div className="font-bold text-slate-800">SAMPLE</div>
            <div className="text-slate-500">01 JAN 1990</div>
            <div className="text-slate-500 font-mono">12345678901</div>
          </div>
          <div className="col-span-3 flex justify-center">
            <MiniAvatarSilhouette className={large ? 'w-14 h-16' : 'w-7 h-8'} />
          </div>
          <div className={`col-span-5 space-y-0.5 leading-tight ${scaleText}`}>
            <div className="font-extrabold text-emerald-600 text-right">Verified</div>
            <div className="text-slate-500">Official NIMC verified summary slip</div>
            <div className="font-bold text-rose-600">NOT EXPIRE</div>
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

  if (slipType === 'regular_slip') {
    return (
      <div className="relative w-full h-full bg-white text-slate-800 p-1.5 flex flex-col justify-between overflow-hidden select-none">
        <div className="text-center leading-tight border-b border-slate-300 pb-1">
          <div className={`font-extrabold text-slate-900 ${large ? 'text-xs' : 'text-[6px]'}`}>
            National Identity Management System
          </div>
          <div className={`text-slate-600 ${large ? 'text-[9.5px]' : 'text-[5px]'}`}>
            National Identification Number Slip (NINS)
          </div>
        </div>
        <div className={`grid grid-cols-3 border border-slate-300 divide-x divide-slate-300 my-1 ${scaleText}`}>
          <div className="p-1 space-y-0.5">
            <div className="text-slate-500">NIN:</div>
            <div className="font-mono font-bold">12345678901</div>
          </div>
          <div className="p-1 space-y-0.5">
            <div>
              <span className="text-slate-500">Surname:</span> <strong>SAMPLE</strong>
            </div>
            <div>
              <span className="text-slate-500">First:</span> <strong>JOHN</strong>
            </div>
            <div>
              <span className="text-slate-500">Gender:</span> <strong>M</strong>
            </div>
          </div>
          <div className="p-1 space-y-0.5">
            <div className="text-slate-500">Address:</div>
            <div className="font-semibold">1 SAMPLE ST, LAGOS</div>
          </div>
        </div>
        <div className="flex items-center justify-between bg-emerald-50 border-t border-emerald-200 px-1.5 py-0.5 text-emerald-800 font-semibold">
          <span className={large ? 'text-[9px]' : 'text-[4.5px]'}>www.nimc.gov.ng</span>
          <span className={large ? 'text-[9px]' : 'text-[4.5px]'}>NIMC NIGERIA</span>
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

  if (slipType === 'standard_slip') {
    return (
      <div className="relative w-full h-full bg-white text-slate-900 p-2 flex flex-col justify-between overflow-hidden select-none">
        <div className="flex items-center justify-between">
          <span className="w-3" />
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 inline-block" />
            <span className={`font-extrabold tracking-wide text-slate-700 ${large ? 'text-[10px]' : 'text-[5.5px]'}`}>
              NIGERIA
            </span>
          </div>
          <span className={`font-extrabold text-slate-800 ${large ? 'text-[10px]' : 'text-[5.5px]'}`}>
            NGA
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 my-auto">
          <MiniAvatarSilhouette className={large ? 'w-14 h-16' : 'w-7 h-8'} />
          <div className={`flex-1 space-y-0.5 leading-tight ${scaleText}`}>
            <div className="text-slate-400">Surname/Nom</div>
            <div className="font-extrabold">SAMPLE</div>
            <div className="text-slate-400">Given Names</div>
            <div className="font-extrabold">JOHN DOE</div>
            <div className="text-slate-500">01 JAN 1990</div>
          </div>
          <MiniQrSvg className={large ? 'w-14 h-14' : 'w-8 h-8'} />
        </div>

        <div className="text-center border-t border-slate-200 pt-1">
          <div className={`text-slate-500 font-semibold ${large ? 'text-[9px]' : 'text-[4.8px]'}`}>
            National Identification Number (NIN)
          </div>
          <div className={`font-mono font-black tracking-[0.18em] text-slate-900 ${large ? 'text-sm' : 'text-[8px]'}`}>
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

  if (slipType === 'premium_slip') {
    return (
      <div className="relative w-full h-full bg-gradient-to-br from-[#dff3e4] via-[#eef8f0] to-[#cfead5] text-slate-900 p-2 flex flex-col justify-between overflow-hidden select-none">
        <div className="flex items-center justify-between border-b border-emerald-700/20 pb-0.5">
          <div className="leading-tight">
            <div className={`font-black text-emerald-900 ${large ? 'text-[10.5px]' : 'text-[5.5px]'}`}>
              FEDERAL REPUBLIC OF NIGERIA
            </div>
            <div className={`font-extrabold text-emerald-700 ${large ? 'text-[9.5px]' : 'text-[5px]'}`}>
              DIGITAL NIN SLIP
            </div>
          </div>
          <span className={`font-black text-emerald-900 ${large ? 'text-[10px]' : 'text-[5.5px]'}`}>
            NGA
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 my-auto">
          <MiniAvatarSilhouette className={large ? 'w-14 h-16' : 'w-7 h-8'} />
          <div className={`flex-1 space-y-0.5 leading-tight ${scaleText}`}>
            <div className="text-emerald-800/70">SURNAME/NOM</div>
            <div className="font-black text-slate-900">SAMPLE</div>
            <div className="text-emerald-800/70">GIVEN NAMES</div>
            <div className="font-black text-slate-900">JOHN DOE</div>
            <div className="text-slate-700 font-bold">01 JAN 1990 · M</div>
          </div>
          <MiniQrSvg className={large ? 'w-14 h-14' : 'w-8 h-8'} />
        </div>

        <div className="text-center border-t border-emerald-700/20 pt-0.5">
          <div className={`text-emerald-900/80 font-bold ${large ? 'text-[8.5px]' : 'text-[4.5px]'}`}>
            National Identification Number (NIN)
          </div>
          <div className={`font-mono font-black tracking-[0.18em] text-slate-950 ${large ? 'text-sm' : 'text-[8px]'}`}>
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

  // vnin_slip
  return (
    <div className="relative w-full h-full bg-white text-slate-900 p-2 flex flex-col justify-between overflow-hidden select-none">
      <div className="text-center leading-tight">
        <div className={`font-black text-emerald-700 tracking-wide ${large ? 'text-sm' : 'text-[8px]'}`}>
          Nimc
        </div>
        <div className={`font-bold text-slate-600 ${large ? 'text-[9.5px]' : 'text-[5px]'}`}>
          Verification-as-a-Service
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5 my-auto">
        <MiniQrSvg className={large ? 'w-10 h-10' : 'w-5 h-5'} />
        <div className={`flex-1 space-y-0.5 leading-tight ${scaleText}`}>
          <div className="text-slate-400">Surname/Nom</div>
          <div className="font-extrabold">SAMPLE</div>
          <div className="text-slate-400">Given Names</div>
          <div className="font-extrabold">JOHN DOE</div>
        </div>
        <MiniQrSvg className={large ? 'w-12 h-12' : 'w-7 h-7'} />
      </div>

      <div className="rounded bg-slate-800 text-white px-1.5 py-0.5 flex items-center justify-between font-mono">
        <span className={large ? 'text-[8.5px]' : 'text-[4.3px]'}>TOKEN: VNIN-VERIFIED</span>
        <span className={`text-emerald-300 font-bold ${large ? 'text-[8.5px]' : 'text-[4.3px]'}`}>
          OK
        </span>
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

export default function NinSlipSelectorCards({
  selectedSlip,
  onSelectSlip,
  fees,
}: NinSlipSelectorCardsProps) {
  const [zoomSlip, setZoomSlip] = useState<AuthenticNinSlipType | null>(null);
  const zoomedMeta = zoomSlip
    ? VERIFYPLATFORM_NIN_SLIPS.find((item) => item.id === zoomSlip) || null
    : null;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="block text-xs font-semibold text-slate-200">
          Select Official 3X Hub Slip Type
        </span>
        <span className="text-[11px] font-medium text-slate-400">
          100% Authentic 3X Hub PDF
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Official 3X Hub NIN Slip Types"
        className="grid grid-cols-2 sm:grid-cols-3 gap-2.5"
      >
        {VERIFYPLATFORM_NIN_SLIPS.map((slip) => {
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
              className={`group relative rounded-2xl p-2 border transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                isSelected
                  ? 'bg-[#10203D] border-sky-400 shadow-[0_0_0_1px_rgba(56,189,248,0.45),0_10px_24px_rgba(2,6,23,0.45)]'
                  : 'bg-[#070D1B] border-white/12 hover:border-white/25 hover:bg-[#0B1428]'
              }`}
            >
              {/* Miniature Authentic Slip Preview Window */}
              <div className="relative w-full aspect-[1.55/1] rounded-xl overflow-hidden border border-slate-200/80 shadow-inner bg-white">
                <SlipMiniaturePreview slipType={slip.id} />

                {/* Zoom Sample Preview Button */}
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

              {/* Slip Name, Price & Radio Selection Indicator */}
              <div className="flex items-center justify-between gap-1.5 pt-2 px-0.5">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-white truncate">{slip.label}</p>
                  <p className="text-[11px] font-extrabold text-orange-400 tabular-nums mt-0.5">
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

      {/* Zoomed Sample Layout Lightbox */}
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
              <SlipMiniaturePreview slipType={zoomSlip} large />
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

import React, { useEffect, useRef } from 'react';
import { Check, Copy, Eye, EyeOff, Plus, RefreshCw } from 'lucide-react';

export interface WalletCardAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
  bankAccountName?: string;
}

interface WalletAccountCardProps {
  walletBalance: number;
  showBalance: boolean;
  onToggleShowBalance: () => void;
  isRefreshingWallet?: boolean;
  onRefreshWallet?: () => void;
  primaryAccount: WalletCardAccount | null;
  accountHolderFallback: string;
  copiedAcc: string | null;
  onCopyAccount: (accountNumber: string) => void;
  onGenerateAccount?: () => void;
  onFundWithPaystack?: () => void;
  compact?: boolean;
}

function formatGroupedAccountNumber(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  if (digits.length > 6) {
    return digits.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
  }
  return raw;
}

export default function WalletAccountCard({
  walletBalance,
  showBalance,
  onToggleShowBalance,
  isRefreshingWallet = false,
  onRefreshWallet,
  primaryAccount,
  accountHolderFallback,
  copiedAcc,
  onCopyAccount,
  onGenerateAccount,
  onFundWithPaystack,
  compact = false,
}: WalletAccountCardProps) {
  const formattedBalance = walletBalance.toLocaleString('en-NG', {
    minimumFractionDigits: walletBalance % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });

  const bankLabel = (primaryAccount?.bankName || 'PAYSTACK-TITAN').toUpperCase();
  const holderLabel = (
    primaryAccount?.bankAccountName ||
    primaryAccount?.accountName ||
    accountHolderFallback ||
    '3X HUB USER'
  ).toUpperCase();

  const cardRef = useRef<HTMLElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const card = cardRef.current;
    if (!card) return;

    const rect = card.getBoundingClientRect();
    const px = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    const py = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);

    const rotateY = (px - 0.5) * 7.5; // subtle ±3.75deg horizontal tilt
    const rotateX = (0.5 - py) * 6.5; // subtle ±3.25deg vertical tilt

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      card.setAttribute('data-tilting', 'true');
      card.style.setProperty('--wallet-rx', `${rotateX.toFixed(2)}deg`);
      card.style.setProperty('--wallet-ry', `${rotateY.toFixed(2)}deg`);
      card.style.setProperty('--wallet-mx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--wallet-my', `${(py * 100).toFixed(1)}%`);
      card.style.setProperty('--wallet-glow-opacity', '1');
    });
  };

  const handlePointerLeave = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const card = cardRef.current;
    if (!card) return;
    card.removeAttribute('data-tilting');
    card.style.setProperty('--wallet-rx', '0deg');
    card.style.setProperty('--wallet-ry', '0deg');
    card.style.setProperty('--wallet-glow-opacity', '0');
  };

  return (
    <div className="wallet-card-3d-stage">
      <section
        ref={cardRef}
        aria-label="3X Hub Wallet Account Card"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
        className={`wallet-card-3d relative overflow-hidden rounded-[22px] bg-[#0B1426] border border-white/[0.09] text-white shadow-[0_18px_42px_rgba(2,6,23,0.65)] ${
          compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
        }`}
      >
        {/* Subtle BigiSub-style deep navy radial spheres & card sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0F1B35]/90 via-[#0B1426] to-[#081020]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-14 -right-12 w-52 h-52 rounded-full bg-[#192A54]/35 border border-white/[0.04] blur-[1px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-[22%] -translate-y-1/2 w-36 h-36 rounded-full bg-[#1A2D5A]/30 border border-white/[0.03]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 left-[12%] w-44 h-44 rounded-full bg-[#1C2E5E]/35 border border-white/[0.04]"
        />
        {/* Pointer-tracked soft specular sheen & luminous edge rim */}
        <div
          aria-hidden="true"
          className="wallet-card-sheen pointer-events-none absolute inset-0 rounded-[22px]"
        />
        <div
          aria-hidden="true"
          className="wallet-card-rim pointer-events-none absolute inset-0 rounded-[22px]"
        />

        <div className="relative z-10 flex flex-col gap-4">
        {/* Top Row: Brand wordmark + Paystack / Instant Deposit header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-0.5 select-none">
            <span className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
              3xhub
            </span>
            <span className="text-lg sm:text-xl font-extrabold text-[#F97316]">.</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <img
              src="/assets/aistudio/image_823938a5.png"
              alt="Paystack"
              referrerPolicy="no-referrer"
              className="h-6 sm:h-7 w-auto rounded-md object-contain shadow-sm"
            />
            {onFundWithPaystack && (
              <button
                type="button"
                onClick={onFundWithPaystack}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-500/12 hover:bg-emerald-500/22 border border-emerald-400/45 text-emerald-300 text-[11px] font-bold tracking-wider uppercase transition cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Money</span>
              </button>
            )}
          </div>
        </div>

        {/* Balance Block */}
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-bold tracking-[0.09em] uppercase text-[#F59E0B]">
              Available Balance
            </span>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <p className="text-3xl sm:text-[38px] font-extrabold tracking-tight leading-none text-white tabular-nums">
              <span className="text-slate-400 font-bold mr-0.5">₦</span>
              {showBalance ? formattedBalance : '••••••'}
            </p>

            <button
              type="button"
              onClick={onToggleShowBalance}
              aria-label={showBalance ? 'Hide balance' : 'Show balance'}
              className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] flex items-center justify-center text-slate-300 hover:text-white transition cursor-pointer shrink-0"
            >
              {showBalance ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            {onRefreshWallet && (
              <button
                type="button"
                disabled={isRefreshingWallet}
                onClick={onRefreshWallet}
                aria-label="Refresh wallet balance"
                title="Refresh live balance"
                className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] flex items-center justify-center text-sky-300 hover:text-sky-200 transition cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshingWallet ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Chip + Contactless Row & Bank Name */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2.5">
            {/* Realistic Metallic Gold EMV Chip */}
            <svg
              viewBox="0 0 46 34"
              className="wallet-emv-chip w-10 h-7 sm:w-11 sm:h-8 rounded-[6px] shadow-md shrink-0"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="emvGoldChip" x1="0" y1="0" x2="46" y2="34" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FDE68A" />
                  <stop offset="35%" stopColor="#D9A84E" />
                  <stop offset="70%" stopColor="#F3CF7A" />
                  <stop offset="100%" stopColor="#B8832D" />
                </linearGradient>
              </defs>
              <rect width="46" height="34" rx="5.5" fill="url(#emvGoldChip)" />
              <rect x="0.75" y="0.75" width="44.5" height="32.5" rx="4.75" stroke="#8C621B" strokeOpacity="0.45" />
              <line x1="15" y1="1" x2="15" y2="33" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="31" y1="1" x2="31" y2="33" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="1" y1="11.5" x2="15" y2="11.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="1" y1="22.5" x2="15" y2="22.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="31" y1="11.5" x2="45" y2="11.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="31" y1="22.5" x2="45" y2="22.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
              <rect x="17" y="10" width="12" height="14" rx="2" stroke="#7C5616" strokeOpacity="0.45" strokeWidth="1" />
            </svg>

            {/* Contactless NFC Waves */}
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5 text-slate-400/80 shrink-0"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M8.5 8.5C10.2 10.4 10.2 13.6 8.5 15.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M11.8 6.2C14.7 9.4 14.7 14.6 11.8 17.8"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M15.1 4C19.2 8.4 19.2 15.6 15.1 20"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <span className="text-xs sm:text-[13px] font-bold tracking-[0.1em] uppercase text-slate-300 truncate">
            {bankLabel}
          </span>
        </div>

        {/* Account Number + Copy Button Row */}
        <div className="flex items-center justify-between gap-3">
          {primaryAccount ? (
            <>
              <p className="font-mono text-xl sm:text-[26px] font-bold tracking-[0.14em] text-white tabular-nums truncate">
                {formatGroupedAccountNumber(primaryAccount.accountNumber)}
              </p>

              <button
                type="button"
                onClick={() => onCopyAccount(primaryAccount.accountNumber)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/20 text-white text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap"
              >
                {copiedAcc === primaryAccount.accountNumber ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-200" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <p className="font-mono text-sm sm:text-base font-semibold tracking-wider text-slate-300 truncate">
                •••• ••• ••••
              </p>
              {onGenerateAccount && (
                <button
                  type="button"
                  onClick={onGenerateAccount}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-sky-400/15 hover:bg-sky-400/25 border border-sky-400/45 text-sky-200 text-xs font-bold transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span>Generate Account</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Dashed Divider + Account Holder Footer */}
        <div className="pt-3 border-t border-dashed border-white/[0.15] flex items-center justify-between gap-3">
          <p className="text-[11px] sm:text-xs font-bold tracking-[0.09em] uppercase text-slate-200/95 truncate">
            {holderLabel}
          </p>
          <span className="text-[10px] sm:text-[11px] font-semibold tracking-wider uppercase text-slate-400 whitespace-nowrap shrink-0">
            1% Funding Fee
          </span>
        </div>
        </div>
      </section>
    </div>
  );
}

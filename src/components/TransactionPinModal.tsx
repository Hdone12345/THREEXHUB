import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MessageCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, setStoredSessionToken } from '../services/apiClient';

interface TransactionPinModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 'authorize' before every transaction, or 'manage' from Profile to set/change PIN */
  mode?: 'authorize' | 'manage';
  hasTransactionPin: boolean;
  onPinUpdated: () => void;
  serviceLabel?: string;
  targetSummary?: string;
  amountFee?: number;
  submitting?: boolean;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onConfirmPin?: (pin: string) => void;
}

export default function TransactionPinModal({
  isOpen,
  onClose,
  mode = 'authorize',
  hasTransactionPin,
  onPinUpdated,
  serviceLabel,
  targetSummary,
  amountFee,
  submitting = false,
  externalError = null,
  onClearExternalError,
  onConfirmPin,
}: TransactionPinModalProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [confirmDigits, setConfirmDigits] = useState<string[]>(['', '', '', '']);
  const [currentDigits, setCurrentDigits] = useState<string[]>(['', '', '', '']);
  const [accountPassword, setAccountPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifyMethod, setVerifyMethod] = useState<'password' | 'currentPin'>('password');
  const [resetDuringAuthorize, setResetDuringAuthorize] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [savingPin, setSavingPin] = useState(false);
  const [showAdminResetForm, setShowAdminResetForm] = useState(false);
  const [recIdentifier, setRecIdentifier] = useState('');
  const [recAccountNumber, setRecAccountNumber] = useState('');
  const [recNin, setRecNin] = useState('');
  const [recNote, setRecNote] = useState('');
  const [recSubmitting, setRecSubmitting] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recSuccess, setRecSuccess] = useState<{ reference: string; message: string } | null>(null);

  const primaryRefs = useRef<Array<HTMLInputElement | null>>([]);
  const confirmRefs = useRef<Array<HTMLInputElement | null>>([]);
  const currentRefs = useRef<Array<HTMLInputElement | null>>([]);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const isChangingExistingPin =
    hasTransactionPin && (mode === 'manage' || resetDuringAuthorize);
  const isSetupFlow = !hasTransactionPin || mode === 'manage' || resetDuringAuthorize;

  useEffect(() => {
    if (!isOpen) return;
    setDigits(['', '', '', '']);
    setConfirmDigits(['', '', '', '']);
    setCurrentDigits(['', '', '', '']);
    setAccountPassword('');
    setShowPassword(false);
    setVerifyMethod('password');
    setResetDuringAuthorize(false);
    setLocalError(null);
    setSuccessMsg(null);
    setShowPin(false);
    setShowAdminResetForm(false);
    setRecIdentifier('');
    setRecAccountNumber('');
    setRecNin('');
    setRecNote('');
    setRecError(null);
    setRecSuccess(null);
    const focusTimer = window.setTimeout(() => {
      if (mode === 'manage' && hasTransactionPin) {
        passwordInputRef.current?.focus();
      } else {
        primaryRefs.current[0]?.focus();
      }
    }, 60);
    return () => window.clearTimeout(focusTimer);
  }, [isOpen, mode, hasTransactionPin]);

  // Clear entered digits on backend PIN error so user can quickly re-enter
  useEffect(() => {
    if (externalError && isOpen && !resetDuringAuthorize) {
      setDigits(['', '', '', '']);
      window.setTimeout(() => primaryRefs.current[0]?.focus(), 50);
    }
  }, [externalError, isOpen, resetDuringAuthorize]);

  if (!isOpen) return null;

  const updateDigitGroup = (
    group: string[],
    setGroup: React.Dispatch<React.SetStateAction<string[]>>,
    refs: React.MutableRefObject<Array<HTMLInputElement | null>>,
    index: number,
    rawVal: string
  ) => {
    setLocalError(null);
    onClearExternalError?.();

    const cleaned = rawVal.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...group];
      next[index] = '';
      setGroup(next);
      return;
    }

    // Handle paste of multiple digits
    if (cleaned.length > 1) {
      const next = [...group];
      for (let i = 0; i < 4 && i < cleaned.length; i += 1) {
        next[i] = cleaned[i];
      }
      setGroup(next);
      const focusIdx = Math.min(3, cleaned.length - 1);
      refs.current[focusIdx]?.focus();
      return;
    }

    const next = [...group];
    next[index] = cleaned.slice(-1);
    setGroup(next);
    if (index < 3) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleKeyDownGroup = (
    group: string[],
    setGroup: React.Dispatch<React.SetStateAction<string[]>>,
    refs: React.MutableRefObject<Array<HTMLInputElement | null>>,
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'Backspace') {
      if (group[index]) {
        const next = [...group];
        next[index] = '';
        setGroup(next);
      } else if (index > 0) {
        refs.current[index - 1]?.focus();
        const next = [...group];
        next[index - 1] = '';
        setGroup(next);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      refs.current[index + 1]?.focus();
    }
  };

  const pinValue = digits.join('');
  const confirmValue = confirmDigits.join('');
  const currentValue = currentDigits.join('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearExternalError?.();

    if (!isSetupFlow) {
      if (!/^\d{4}$/.test(pinValue)) {
        setLocalError('Please enter all 4 digits of your Transaction PIN.');
        return;
      }
      onConfirmPin?.(pinValue);
      return;
    }

    // Setup or Change PIN flow
    if (isChangingExistingPin) {
      if (verifyMethod === 'password') {
        if (!accountPassword.trim()) {
          setLocalError('Please enter your account password to change your 4-digit PIN.');
          return;
        }
      } else if (!/^\d{4}$/.test(currentValue)) {
        setLocalError('Please enter your current 4-digit Transaction PIN.');
        return;
      }
    }

    if (!/^\d{4}$/.test(pinValue)) {
      setLocalError('Please enter a valid 4-digit numeric Transaction PIN.');
      return;
    }
    if (pinValue !== confirmValue) {
      setLocalError('PIN confirmation does not match. Please re-enter.');
      return;
    }

    setSavingPin(true);
    try {
      const payload: Record<string, string> = { newPin: pinValue };
      if (isChangingExistingPin) {
        if (verifyMethod === 'password') {
          payload.accountPassword = accountPassword;
        } else {
          payload.currentPin = currentValue;
        }
      }

      const res = await apiFetch('/api/auth/pin/set', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Could not save Transaction PIN. Please try again.');
        return;
      }
      if (data.token) {
        setStoredSessionToken(data.token);
      }
      onPinUpdated();

      if (mode === 'authorize' && onConfirmPin) {
        setResetDuringAuthorize(false);
        onConfirmPin(pinValue);
      } else {
        setSuccessMsg(data.message || '4-Digit Transaction PIN saved successfully.');
        window.setTimeout(() => {
          onClose();
        }, 1200);
      }
    } catch {
      setLocalError('Network error while saving Transaction PIN. Please try again.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleSubmitAdminPinReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecError(null);
    const cleanedAcct = recAccountNumber.replace(/\D/g, '').slice(0, 10);
    const cleanedNin = recNin.replace(/\D/g, '').slice(0, 11);
    if (!recIdentifier.trim() && !cleanedAcct && !cleanedNin) {
      setRecError(
        'Enter your 10-digit Account Number, 11-digit NIN, or email/phone so Admin can verify your identity.'
      );
      return;
    }
    if (cleanedAcct && cleanedAcct.length !== 10) {
      setRecError('Account Number must be exactly 10 digits.');
      return;
    }
    if (cleanedNin && cleanedNin.length !== 11) {
      setRecError('NIN must be exactly 11 digits.');
      return;
    }
    setRecSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/recovery-request', {
        method: 'POST',
        body: JSON.stringify({
          recoveryType: 'reset_pin',
          identifier: recIdentifier.trim(),
          accountNumber: cleanedAcct,
          nin: cleanedNin,
          note: recNote.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reference?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setRecError(data.error || 'Could not send PIN reset request. Please try again.');
        return;
      }
      setRecSuccess({
        reference: data.reference || 'REC-3XHUB',
        message:
          data.message ||
          'Your Transaction PIN reset request has been sent to 3XHUB Admin.',
      });
    } catch {
      setRecError('Network error while sending PIN reset request. Please try again.');
    } finally {
      setRecSubmitting(false);
    }
  };

  const displayError = localError || externalError;
  const busy = submitting || savingPin;
  const isAuthInputMissing =
    isChangingExistingPin &&
    (verifyMethod === 'password' ? accountPassword.trim().length === 0 : currentValue.length < 4);

  const renderPinBoxes = (
    label: string,
    group: string[],
    setGroup: React.Dispatch<React.SetStateAction<string[]>>,
    refs: React.MutableRefObject<Array<HTMLInputElement | null>>,
    idPrefix: string
  ) => (
    <div className="space-y-2">
      <label className="block text-xs font-semibold text-slate-300 text-center">{label}</label>
      <div className="flex items-center justify-center gap-3">
        {[0, 1, 2, 3].map((idx) => (
          <input
            key={`${idPrefix}-${idx}`}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type={showPin ? 'text' : 'password'}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={group[idx]}
            disabled={busy}
            onChange={(e) => updateDigitGroup(group, setGroup, refs, idx, e.target.value)}
            onKeyDown={(e) => handleKeyDownGroup(group, setGroup, refs, idx, e)}
            aria-label={`${label} digit ${idx + 1}`}
            className="w-13 h-14 sm:w-14 sm:h-14 text-center text-xl font-extrabold rounded-2xl bg-[#0B142B] border border-sky-400/35 text-white focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/30 outline-none transition disabled:opacity-50"
          />
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-pin-modal-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#070E21] border border-sky-400/30 shadow-[0_24px_60px_rgba(0,0,0,0.65)] p-6 relative my-auto">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close PIN dialog"
          className="absolute top-4 right-4 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white transition cursor-pointer disabled:opacity-50"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center mb-3">
            {isChangingExistingPin ? <KeyRound className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <h3 id="tx-pin-modal-title" className="text-lg font-extrabold text-white">
            {showAdminResetForm
              ? 'Request Admin PIN Reset'
              : isChangingExistingPin
                ? 'Change 4-Digit Transaction PIN'
                : !hasTransactionPin
                  ? 'Create 4-Digit Transaction PIN'
                  : 'Enter 4-Digit Transaction PIN'}
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {showAdminResetForm
              ? 'Provide your 10-digit Account Number and/or 11-digit NIN so 3XHUB Admin can verify you and reset your PIN.'
              : isChangingExistingPin
                ? verifyMethod === 'password'
                  ? 'Enter your account password to set a new 4-digit Transaction PIN.'
                  : 'Enter your current 4-digit PIN to set a new Transaction PIN.'
                : !hasTransactionPin
                  ? 'Create your 4-digit PIN once to authorize this and all future transactions.'
                  : 'Enter your 4-digit security PIN to authorize this transaction.'}
          </p>
        </div>

        {/* Transaction Summary Card */}
        {!showAdminResetForm && mode === 'authorize' && serviceLabel && (
          <div className="mb-5 p-3.5 rounded-2xl bg-[#0B142B] border border-white/10 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Transaction</span>
              <span className="font-bold text-slate-100 text-right">{serviceLabel}</span>
            </div>
            {targetSummary && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Details</span>
                <span className="font-mono text-sky-300 font-semibold truncate max-w-[210px]">
                  {targetSummary}
                </span>
              </div>
            )}
            {typeof amountFee === 'number' && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10">
                <span className="text-slate-400">Amount</span>
                <span className="font-extrabold text-emerald-300 text-sm tabular-nums">
                  ₦{amountFee.toLocaleString()}
                </span>
              </div>
            )}
          </div>
        )}

        {showAdminResetForm ? (
          recSuccess ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/35 space-y-2">
                <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>PIN Reset Request Sent</span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">{recSuccess.message}</p>
                <div className="flex items-center justify-between gap-2 text-xs bg-black/30 rounded-xl px-3 py-2 border border-white/10">
                  <span className="text-slate-400">Reference</span>
                  <span className="font-mono font-extrabold text-emerald-300 tracking-wider">
                    {recSuccess.reference}
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                <a
                  href={`https://wa.me/2347053929006?text=${encodeURIComponent(
                    `Hello 3XHUB Support, I submitted a Transaction PIN reset request (${recSuccess.reference}). Please verify my Account Number / NIN and reset my PIN.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>WhatsApp Support</span>
                </a>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold cursor-pointer transition"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitAdminPinReset} className="space-y-3">
              <div>
                <label
                  htmlFor="tx-pin-rec-id"
                  className="block text-[11px] font-semibold text-slate-300 mb-1"
                >
                  Registered Email, Username, or Phone
                </label>
                <input
                  id="tx-pin-rec-id"
                  type="text"
                  value={recIdentifier}
                  onChange={(e) => {
                    setRecIdentifier(e.target.value);
                    setRecError(null);
                  }}
                  placeholder="e.g. your email, @username, or phone"
                  className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-sky-400/30 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="tx-pin-rec-acct"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    10-Digit Account Number
                  </label>
                  <input
                    id="tx-pin-rec-acct"
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    value={recAccountNumber}
                    onChange={(e) => {
                      setRecAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10));
                      setRecError(null);
                    }}
                    placeholder="10 digits"
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-sky-400/30 text-xs font-mono text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tx-pin-rec-nin"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    11-Digit NIN
                  </label>
                  <input
                    id="tx-pin-rec-nin"
                    type="text"
                    inputMode="numeric"
                    maxLength={11}
                    value={recNin}
                    onChange={(e) => {
                      setRecNin(e.target.value.replace(/\D/g, '').slice(0, 11));
                      setRecError(null);
                    }}
                    placeholder="11 digits"
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-sky-400/30 text-xs font-mono text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="tx-pin-rec-note"
                  className="block text-[11px] font-semibold text-slate-300 mb-1"
                >
                  Note for Admin (Optional)
                </label>
                <input
                  id="tx-pin-rec-note"
                  type="text"
                  maxLength={250}
                  value={recNote}
                  onChange={(e) => setRecNote(e.target.value)}
                  placeholder="e.g. Please reset my PIN and send to my WhatsApp"
                  className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                />
              </div>

              {recError && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <span>{recError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={recSubmitting}
                  onClick={() => {
                    setShowAdminResetForm(false);
                    setRecError(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold cursor-pointer transition"
                >
                  Back to PIN
                </button>
                <button
                  type="submit"
                  disabled={recSubmitting}
                  className="flex-[1.6] py-2.5 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 hover:brightness-110 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                >
                  {recSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Submit for Admin Reset</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
          {isChangingExistingPin && (
            <div className="space-y-3">
              {/* Verification method switch: Account Password (default) vs Current PIN */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B142B] border border-white/10 text-[11px] font-bold">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setVerifyMethod('password');
                    setLocalError(null);
                    window.setTimeout(() => passwordInputRef.current?.focus(), 40);
                  }}
                  className={`py-2 px-2.5 rounded-lg transition cursor-pointer ${
                    verifyMethod === 'password'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Use Password
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setVerifyMethod('currentPin');
                    setLocalError(null);
                    window.setTimeout(() => currentRefs.current[0]?.focus(), 40);
                  }}
                  className={`py-2 px-2.5 rounded-lg transition cursor-pointer ${
                    verifyMethod === 'currentPin'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Use Current PIN
                </button>
              </div>

              {verifyMethod === 'password' ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="pin-change-account-password"
                    className="block text-xs font-semibold text-slate-300"
                  >
                    Account Password
                  </label>
                  <div className="relative">
                    <input
                      id="pin-change-account-password"
                      ref={passwordInputRef}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="Enter your 3X Hub login password"
                      value={accountPassword}
                      disabled={busy}
                      onChange={(e) => {
                        setAccountPassword(e.target.value);
                        setLocalError(null);
                        onClearExternalError?.();
                      }}
                      className="w-full py-3 pl-3.5 pr-11 rounded-xl bg-[#0B142B] border border-sky-400/35 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/25 outline-none transition disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-sky-300 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              ) : (
                renderPinBoxes(
                  'Current 4-Digit PIN',
                  currentDigits,
                  setCurrentDigits,
                  currentRefs,
                  'cur'
                )
              )}
            </div>
          )}

          {renderPinBoxes(
            isSetupFlow ? 'New 4-Digit PIN' : '4-Digit Transaction PIN',
            digits,
            setDigits,
            primaryRefs,
            'pin'
          )}

          {isSetupFlow &&
            renderPinBoxes('Confirm 4-Digit PIN', confirmDigits, setConfirmDigits, confirmRefs, 'cnf')}

          <div className="flex items-center justify-center gap-4 flex-wrap">
            <button
              type="button"
              onClick={() => setShowPin((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 hover:text-sky-300 transition cursor-pointer"
            >
              {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPin ? 'Hide PIN' : 'Show PIN'}</span>
            </button>

            {mode === 'authorize' && hasTransactionPin && !resetDuringAuthorize && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setResetDuringAuthorize(true);
                  setVerifyMethod('password');
                  setDigits(['', '', '', '']);
                  setConfirmDigits(['', '', '', '']);
                  setAccountPassword('');
                  setLocalError(null);
                  onClearExternalError?.();
                  window.setTimeout(() => passwordInputRef.current?.focus(), 50);
                }}
                className="text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 transition cursor-pointer disabled:opacity-50"
              >
                Forgot PIN? Change with Password
              </button>
            )}

            {mode === 'authorize' && resetDuringAuthorize && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setResetDuringAuthorize(false);
                  setDigits(['', '', '', '']);
                  setConfirmDigits(['', '', '', '']);
                  setAccountPassword('');
                  setLocalError(null);
                  onClearExternalError?.();
                  window.setTimeout(() => primaryRefs.current[0]?.focus(), 50);
                }}
                className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2 transition cursor-pointer disabled:opacity-50"
              >
                Back to Enter PIN
              </button>
            )}
            {hasTransactionPin && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowAdminResetForm(true);
                  setRecError(null);
                  setRecSuccess(null);
                }}
                className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2 transition cursor-pointer disabled:opacity-50"
              >
                Forgot both Password &amp; PIN? Request Admin Reset (Account No. / NIN)
              </button>
            )}
          </div>

          {displayError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="flex-1 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold cursor-pointer transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                busy ||
                pinValue.length < 4 ||
                (isSetupFlow && confirmValue.length < 4) ||
                isAuthInputMissing
              }
              className="flex-[1.6] py-3 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 hover:brightness-110 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isSetupFlow ? 'Saving PIN...' : 'Authorizing...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {mode === 'manage'
                      ? 'Save 4-Digit PIN'
                      : resetDuringAuthorize
                        ? 'Change PIN & Continue'
                        : !hasTransactionPin
                          ? 'Save PIN & Continue'
                          : 'Confirm & Pay'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}

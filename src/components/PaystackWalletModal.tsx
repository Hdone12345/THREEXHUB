import React, { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  IdCard,
  Landmark,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import { uploadPaymentReceiptToFirebaseStorage } from '../services/cloudStorage';
import { useSuccessModal } from '../context/SuccessModalContext';

export interface VirtualAccount {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bankAccountName?: string;
}

export interface WalletTransaction {
  id: string;
  reference: string;
  type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
  description: string;
  amount: number;
  status: 'PAID' | 'COMPLETED' | 'REFUNDED' | 'FAILED';
  timestamp: string;
}

export interface PaystackReceiptData {
  reference: string;
  amountPaid: number;
  grossAmount?: number;
  fundingFee?: number;
  paymentMethod: string;
  channel: string;
  paidOn: string;
  customerName: string;
  customerEmail: string;
  walletBalance?: number;
}

function formatNairaExact(value: number): string {
  return `₦${Number(value || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface PaystackWalletModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
  user: { name: string; email: string; username?: string };
  authSessionToken: string | null;
  virtualAccounts: VirtualAccount[];
  onUpdateVirtualAccounts: (accounts: VirtualAccount[]) => void;
  onCreditWallet: (payload: {
    amount: number;
    reference: string;
    method: string;
    walletBalance?: number;
    transaction?: WalletTransaction | null;
  }) => void;
  initialTab?: 'checkout' | 'virtual';
  initialReceipt?: PaystackReceiptData | null;
  onClearInitialReceipt?: () => void;
  onRequireSignIn?: (reason?: string) => void;
  onRefreshBalance?: () => Promise<{
    walletBalance: number;
    newlyCreditedCount?: number;
    newlyCreditedAmount?: number;
  } | null>;
}

function isTrustedPaystackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'checkout.paystack.com' || parsed.hostname.endsWith('.paystack.com'))
    );
  } catch {
    return false;
  }
}

function formatReceiptDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatChannelLabel(channel: string, method: string): string {
  const clean = (channel || method || 'PAYSTACK').replace(/^PAYSTACK_/i, '').replace(/_/g, ' ');
  return clean
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function buildReceiptCanvas(receipt: PaystackReceiptData): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1120;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background
  const bgGrad = ctx.createLinearGradient(0, 0, 900, 1120);
  bgGrad.addColorStop(0, '#040918');
  bgGrad.addColorStop(1, '#0B1633');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 900, 1120);

  // Outer card
  ctx.fillStyle = '#0D1836';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(50, 50, 800, 1020, 32);
  ctx.fill();
  ctx.stroke();

  // Top accent bar
  const accentGrad = ctx.createLinearGradient(50, 50, 850, 50);
  accentGrad.addColorStop(0, '#06B6D4');
  accentGrad.addColorStop(1, '#10B981');
  ctx.fillStyle = accentGrad;
  ctx.fillRect(50, 50, 800, 10);

  // Brand Header
  ctx.fillStyle = '#38BDF8';
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('3X HUB DIGITAL PORTAL', 450, 128);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 36px system-ui, -apple-system, sans-serif';
  ctx.fillText('OFFICIAL PAYMENT RECEIPT', 450, 178);

  // Status badge
  ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(310, 206, 280, 44, 22);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#34D399';
  ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('PAID · PAYSTACK VERIFIED', 450, 235);

  // Amount Paid Box
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(100, 284, 700, 140, 22);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('NET AMOUNT CREDITED TO WALLET', 450, 326);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(formatNairaExact(receipt.amountPaid), 450, 392);

  // Detail rows
  const rows: Array<[string, string]> = [
    ['Transaction Reference', receipt.reference],
    ['Status', 'SUCCESSFUL (VERIFIED)'],
    ...(typeof receipt.grossAmount === 'number' && typeof receipt.fundingFee === 'number'
      ? [
          ['Deposit Amount', formatNairaExact(receipt.grossAmount)] as [string, string],
          ['Wallet Funding Charge (1%)', `-${formatNairaExact(receipt.fundingFee)}`] as [string, string],
        ]
      : []),
    ['Payer Name', receipt.customerName || '3X Hub User'],
    ['Account Email', receipt.customerEmail || '—'],
    ['Payment Channel', formatChannelLabel(receipt.channel, receipt.paymentMethod)],
    ['Date & Time', formatReceiptDate(receipt.paidOn)],
  ];
  if (typeof receipt.walletBalance === 'number') {
    rows.push(['New Wallet Balance', formatNairaExact(receipt.walletBalance)]);
  }

  let y = 478;
  rows.forEach(([label, value], index) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 19px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, 110, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = index === 1 ? '#34D399' : '#F8FAFC';
    ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
    ctx.fillText(value.slice(0, 42), 790, y);

    if (index < rows.length - 1) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(110, y + 20);
      ctx.lineTo(790, y + 20);
      ctx.stroke();
    }
    y += 58;
  });

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('Electronically generated & verified via Paystack Live API · 3X Hub', 450, 1020);

  return canvas;
}

function archiveReceiptToFirebaseStorage(receipt: PaystackReceiptData, userId?: string): void {
  const canvas = buildReceiptCanvas(receipt);
  if (!canvas) return;
  canvas.toBlob(
    (blob) => {
      if (!blob) return;
      void uploadPaymentReceiptToFirebaseStorage({
        userId: userId || receipt.customerEmail || 'user',
        txId: receipt.reference,
        blob,
        fileName: `3XHub-Receipt-${receipt.reference}.png`,
        label: `Paystack Receipt · ${formatNairaExact(receipt.amountPaid)} (${receipt.reference})`,
      });
    },
    'image/png',
    0.95
  );
}

function downloadReceiptPng(receipt: PaystackReceiptData, userId?: string): void {
  const canvas = buildReceiptCanvas(receipt);
  if (!canvas) return;

  // Also ensure the receipt PNG is archived directly to Firebase Storage (receipts/{uid}/{txId}.png)
  canvas.toBlob(
    (blob) => {
      if (!blob) return;
      void uploadPaymentReceiptToFirebaseStorage({
        userId: userId || receipt.customerEmail || 'user',
        txId: receipt.reference,
        blob,
        fileName: `3XHub-Receipt-${receipt.reference}.png`,
        label: `Paystack Receipt · ${formatNairaExact(receipt.amountPaid)} (${receipt.reference})`,
      });
    },
    'image/png',
    0.95
  );

  const link = document.createElement('a');
  link.download = `3XHub-Receipt-${receipt.reference}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export default function PaystackWalletModal({
  isOpen,
  onClose,
  userId,
  user,
  authSessionToken,
  virtualAccounts,
  onUpdateVirtualAccounts,
  onCreditWallet,
  initialTab = 'checkout',
  initialReceipt,
  onClearInitialReceipt,
  onRequireSignIn,
  onRefreshBalance,
}: PaystackWalletModalProps) {
  const { showSuccess } = useSuccessModal();
  const [activeTab, setActiveTab] = useState<'checkout' | 'virtual'>(initialTab);
  const [amount, setAmount] = useState('500');
  const [kycType, setKycType] = useState<'bvn' | 'nin'>('bvn');
  const [kycNumber, setKycNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [refreshingBalance, setRefreshingBalance] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ tone: 'success' | 'info'; text: string } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [needsReauth, setNeedsReauth] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [receipt, setReceipt] = useState<PaystackReceiptData | null>(null);
  const archivedReceiptRefs = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!receipt?.reference) return;
    if (archivedReceiptRefs.current.has(receipt.reference)) return;
    archivedReceiptRefs.current.add(receipt.reference);
    archiveReceiptToFirebaseStorage(receipt, userId);
  }, [receipt, userId]);

  const [pendingTx, setPendingTx] = useState<{
    mode: string;
    reference: string;
    accessCode: string | null;
    authorizationUrl: string | null;
    amount: number;
    accountName?: string;
  } | null>(null);

  const formattedAccountName = (
    virtualAccounts[0]?.bankAccountName ||
    virtualAccounts[0]?.accountName ||
    user.name ||
    user.username ||
    '3X HUB USER'
  )
    .trim()
    .toUpperCase();

  useEffect(() => {
    if (isOpen && !initialReceipt) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab, initialReceipt]);

  useEffect(() => {
    if (initialReceipt) {
      setReceipt(initialReceipt);
      setPendingTx(null);
      setErrorMsg('');
    }
  }, [initialReceipt]);

  const verifyReferenceAndShowReceipt = useCallback(
    async (reference: string, expectedAmount?: number, silentIfPending = false) => {
      setVerifying(true);
      if (!silentIfPending) {
        setErrorMsg('');
        setNeedsReauth(false);
      }
      try {
        const response = await apiFetch(
          `/api/paystack/verify?reference=${encodeURIComponent(reference)}`,
          {
            method: 'GET',
            tokenOverride: authSessionToken ?? undefined,
          }
        );
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
          if (!silentIfPending) {
            setNeedsReauth(true);
            setErrorMsg(data.error || 'Your live session expired. Please sign in again to verify payment.');
          }
          return false;
        }
        if (!response.ok || !data.verified) {
          if (!silentIfPending) {
            setErrorMsg(
              data.error || 'Payment not yet confirmed on Paystack. Please complete payment first.'
            );
          }
          return false;
        }

        try {
          window.sessionStorage.removeItem('3xhub_pending_paystack_ref');
        } catch {
          // ignore storage restrictions
        }

        const grossAmount = Number(data.grossAmount || expectedAmount || 0);
        const fundingFee =
          typeof data.fundingFee === 'number'
            ? data.fundingFee
            : Math.round(grossAmount * 0.01 * 100) / 100;
        const paidAmount =
          typeof data.amountPaid === 'number'
            ? data.amountPaid
            : Math.round((grossAmount - fundingFee) * 100) / 100;
        const verifiedRef = String(data.reference || reference);
        const paymentMethod = String(data.paymentMethod || 'PAYSTACK_CHECKOUT');
        const channel = String(data.channel || 'CHECKOUT');

        onCreditWallet({
          amount: paidAmount,
          reference: verifiedRef,
          method: paymentMethod,
          walletBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
          transaction: data.transaction || null,
        });

        // Pull latest balance & full transaction list immediately
        void onRefreshBalance?.();

        setPendingTx(null);
        setErrorMsg('');
        const nextReceipt: PaystackReceiptData = {
          reference: verifiedRef,
          amountPaid: paidAmount,
          grossAmount: grossAmount > 0 ? grossAmount : undefined,
          fundingFee: fundingFee > 0 ? fundingFee : undefined,
          paymentMethod,
          channel,
          paidOn: String(data.paidOn || new Date().toISOString()),
          customerName: String(data.customerName || user.name),
          customerEmail: String(data.customerEmail || user.email),
          walletBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
        };
        setReceipt(nextReceipt);
        showSuccess({
          title: 'Transaction Successful!',
          message: `Your 3XHUB wallet has been credited with ${formatNairaExact(paidAmount)}.`,
          reference: verifiedRef,
          amount: paidAmount,
          serviceId: 'wallet_funding',
          serviceName: '3XHUB Wallet Funding',
          theme: 'emerald',
          statusLabel: 'Credited',
          dateLabel: formatReceiptDate(nextReceipt.paidOn),
          details: [
            { label: 'Payment Channel', value: formatChannelLabel(channel, paymentMethod) },
            ...(typeof data.walletBalance === 'number'
              ? [{ label: 'New Balance', value: formatNairaExact(data.walletBalance) }]
              : []),
          ],
          primaryButtonLabel: 'View Receipt',
          secondaryButtonLabel: 'Fund Again',
          onPrimaryAction: () => {
            // Keep Paystack receipt open underneath
          },
          onSecondaryAction: () => {
            setReceipt(null);
          },
          onBackToHome: () => {
            setReceipt(null);
            onClose();
          },
        });
        return true;
      } catch {
        if (!silentIfPending) {
          setErrorMsg('Verification request failed. Please try again.');
        }
        return false;
      } finally {
        setVerifying(false);
      }
    },
    [authSessionToken, onClose, onCreditWallet, onRefreshBalance, showSuccess, user.email, user.name]
  );

  // Auto-verify payment as soon as user returns from Paystack tab/window
  useEffect(() => {
    if (!isOpen || !pendingTx || receipt) return;
    const handleReturnFocus = () => {
      if (document.visibilityState === 'hidden') return;
      void verifyReferenceAndShowReceipt(pendingTx.reference, pendingTx.amount, true);
    };
    window.addEventListener('focus', handleReturnFocus);
    document.addEventListener('visibilitychange', handleReturnFocus);
    return () => {
      window.removeEventListener('focus', handleReturnFocus);
      document.removeEventListener('visibilitychange', handleReturnFocus);
    };
  }, [isOpen, pendingTx, receipt, verifyReferenceAndShowReceipt]);

  const handleCloseModal = useCallback(() => {
    setReceipt(null);
    setErrorMsg('');
    onClearInitialReceipt?.();
    onClose();
  }, [onClearInitialReceipt, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCloseModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleCloseModal]);

  if (!isOpen) return null;

  const handleInitCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setNeedsReauth(false);

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 500) {
      setErrorMsg('Minimum funding amount is ₦500.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiFetch('/api/paystack/init-payment', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          amount: numAmount,
          customerName: user.name,
          customerEmail: user.email,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setNeedsReauth(true);
        setErrorMsg(data.error || 'Your live session expired. Please sign in again to fund your wallet.');
        return;
      }
      if (!response.ok || !data.authorizationUrl || !isTrustedPaystackUrl(data.authorizationUrl)) {
        setErrorMsg(data.error || 'Could not initialize live Paystack checkout.');
        return;
      }

      try {
        window.sessionStorage.setItem('3xhub_pending_paystack_ref', String(data.reference || ''));
      } catch {
        // ignore storage restrictions
      }

      setPendingTx(data);

      // Redirect directly to Paystack Checkout on standalone browser, or open direct top/new-tab link if inside an iframe preview
      let inIframe = false;
      try {
        inIframe = window.self !== window.top;
      } catch {
        inIframe = true;
      }

      if (!inIframe) {
        window.location.assign(data.authorizationUrl);
      } else {
        const directLink = document.createElement('a');
        directLink.href = data.authorizationUrl;
        directLink.target = '_blank';
        directLink.rel = 'noopener noreferrer';
        document.body.appendChild(directLink);
        directLink.click();
        document.body.removeChild(directLink);
      }
    } catch {
      setErrorMsg('Network error connecting to Paystack gateway.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyPayment = async () => {
    if (!pendingTx) return;
    await verifyReferenceAndShowReceipt(pendingTx.reference, pendingTx.amount, false);
  };

  const handleManualBalanceRefresh = async () => {
    if (!onRefreshBalance || refreshingBalance) return;
    setRefreshingBalance(true);
    setErrorMsg('');
    setSyncNotice(null);
    try {
      const result = await onRefreshBalance();
      if (!result) {
        setErrorMsg('Unable to refresh wallet balance right now. Please try again.');
        return;
      }
      if ((result.newlyCreditedCount ?? 0) > 0 && (result.newlyCreditedAmount ?? 0) > 0) {
        setSyncNotice({
          tone: 'success',
          text: `Transfer confirmed! ₦${(result.newlyCreditedAmount ?? 0).toLocaleString()} credited. New wallet balance: ₦${result.walletBalance.toLocaleString()}.`,
        });
      } else {
        setSyncNotice({
          tone: 'info',
          text: `Balance refreshed (₦${result.walletBalance.toLocaleString()}). If you just sent a bank transfer, wait 10–30 seconds and tap refresh again.`,
        });
      }
    } catch {
      setErrorMsg('Network error while checking your wallet balance. Please try again.');
    } finally {
      setRefreshingBalance(false);
    }
  };

  const handleRefreshDedicatedAccounts = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (virtualAccounts.length > 0) {
      return;
    }
    setNeedsReauth(false);

    const cleanedKyc = kycNumber.replace(/\s+/g, '').trim();
    if (!/^\d{11}$/.test(cleanedKyc)) {
      setErrorMsg(`Please enter a valid 11-digit ${kycType.toUpperCase()} number to generate your account number.`);
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const response = await apiFetch('/api/paystack/dedicated-account', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          customerName: user.name,
          customerEmail: user.email,
          kycType,
          kycNumber: cleanedKyc,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setNeedsReauth(true);
        setErrorMsg(
          data.error || 'Your live session expired. Please sign in again to generate your virtual account.'
        );
      } else if (response.status === 409 && Array.isArray(data.accounts) && data.accounts.length > 0) {
        onUpdateVirtualAccounts(data.accounts.slice(0, 1));
        setKycNumber('');
        setErrorMsg('');
      } else if (!response.ok) {
        setErrorMsg(data.error || 'Failed to allocate live Paystack Dedicated Virtual Account.');
      } else if (Array.isArray(data.accounts)) {
        onUpdateVirtualAccounts(data.accounts.slice(0, 1));
        setKycNumber('');
      }
    } catch {
      setErrorMsg('Network error fetching Paystack Dedicated Virtual Account.');
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = (accNum: string) => {
    void copyTextToClipboard(accNum);
    setCopiedAccount(accNum);
    window.setTimeout(() => setCopiedAccount(null), 2000);
  };

  const copyReference = (ref: string) => {
    void copyTextToClipboard(ref);
    setCopiedRef(true);
    window.setTimeout(() => setCopiedRef(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Fund Wallet"
    >
      <div className="glass-card max-w-lg w-full max-h-[86dvh] sm:max-h-[90vh] rounded-2xl sm:rounded-3xl border border-cyan-400/40 relative flex flex-col overflow-hidden shadow-2xl">
        {/* Always-Visible Sticky Header Bar with Prominent Close Button */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-6 py-3 border-b border-white/10 bg-[#0A1328]/95 backdrop-blur-md print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/assets/aistudio/image_823938a5.png"
              alt="Paystack"
              referrerPolicy="no-referrer"
              className="h-6 w-auto rounded-md object-contain shadow-sm shrink-0"
            />
            <div className="flex items-center gap-1.5 min-w-0">
              <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                {receipt ? 'Payment Receipt' : 'Fund Wallet'}
              </h3>
            </div>
            <span className="hidden xs:inline-flex sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 text-[10px] font-bold shrink-0">
              <ShieldCheck className="w-3 h-3" />
              NG
            </span>
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 active:scale-95 border border-rose-400/45 text-rose-100 hover:text-white text-xs font-bold cursor-pointer transition shrink-0"
            aria-label="Close Fund Wallet modal"
          >
            <X className="w-4 h-4 stroke-[2.5]" />
            <span>Close</span>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-6 sm:py-5">
        {/* Official Verified Payment Receipt View */}
        {receipt ? (
          <div className="space-y-4">
            <div className="text-center space-y-2 pt-1">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-400 flex items-center justify-center shadow-lg">
                <Receipt className="w-7 h-7" />
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold tracking-wider uppercase">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Payment Confirmed · Receipt Generated
              </span>
              <h3 className="text-xl font-extrabold text-white">3X Hub Payment Receipt</h3>
            </div>

            <div className="p-4 rounded-2xl bg-gradient-to-br from-cyan-950/60 to-emerald-950/40 border border-emerald-400/35 text-center space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-gray-300 font-semibold">
                Net Amount Credited to Wallet
              </p>
              <p className="text-3xl font-extrabold text-white tabular-nums">
                {formatNairaExact(receipt.amountPaid)}
              </p>
              {typeof receipt.grossAmount === 'number' && typeof receipt.fundingFee === 'number' && (
                <p className="text-[11px] text-cyan-200/90 font-medium tabular-nums">
                  Deposit: {formatNairaExact(receipt.grossAmount)} · 1% Fee: -{formatNairaExact(receipt.fundingFee)}
                </p>
              )}
              {typeof receipt.walletBalance === 'number' && (
                <p className="text-xs text-emerald-300 font-semibold tabular-nums">
                  New Balance: {formatNairaExact(receipt.walletBalance)}
                </p>
              )}
            </div>

            <div className="rounded-2xl bg-white/[0.04] border border-white/10 divide-y divide-white/10 text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Reference</span>
                <button
                  type="button"
                  onClick={() => copyReference(receipt.reference)}
                  className="inline-flex items-center gap-1.5 font-mono font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                >
                  <span className="truncate max-w-[200px]">{receipt.reference}</span>
                  {copiedRef ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Account Name</span>
                <span className="font-bold text-cyan-300 truncate">{formattedAccountName}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Payer</span>
                <span className="font-semibold text-white truncate">{receipt.customerName}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Email</span>
                <span className="font-semibold text-gray-200 truncate">{receipt.customerEmail}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Method</span>
                <span className="font-semibold text-white">
                  Paystack ({formatChannelLabel(receipt.channel, receipt.paymentMethod)})
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Date &amp; Time</span>
                <span className="font-semibold text-gray-200">
                  {formatReceiptDate(receipt.paidOn)}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-gray-400">Status</span>
                <span className="font-bold text-emerald-400">PAID · VERIFIED</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 print:hidden">
              <button
                type="button"
                onClick={() => downloadReceiptPng(receipt, userId)}
                className="glow-btn py-3 px-4 rounded-xl text-black font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="py-3 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Printer className="w-4 h-4" />
                <span>Print / Save PDF</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCloseModal}
              className="w-full py-2.5 rounded-xl border border-white/15 text-xs font-semibold text-gray-300 hover:bg-white/10 transition cursor-pointer print:hidden"
            >
              Done · Return to Dashboard
            </button>
          </div>
        ) : (
          <>
            <p className="text-[11px] sm:text-xs text-gray-300 mb-3 leading-relaxed">
              Choose Virtual Account or Paystack Checkout to fund your 3X Hub wallet instantly.
            </p>

            {/* Funding Method Selector Cards (Compact 2-Column Grid on Mobile & Desktop) */}
            <div className="grid grid-cols-2 gap-2.5 mb-3.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('virtual');
                  setErrorMsg('');
                }}
                className={`text-left p-3 sm:p-3.5 rounded-2xl border transition cursor-pointer flex flex-col items-start gap-2 ${
                  activeTab === 'virtual'
                    ? 'bg-sky-500/12 border-[#0BA4DB] ring-1 ring-[#0BA4DB]/45 shadow-lg shadow-sky-500/10'
                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.07] hover:border-sky-400/40'
                }`}
              >
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#DFF5FD] flex items-center justify-center shrink-0">
                  <svg
                    viewBox="0 0 28 28"
                    className="w-5 h-5"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                  >
                    <rect x="4" y="4" width="18" height="3.6" rx="1.2" fill="#00A6E8" />
                    <rect x="4" y="9.8" width="20" height="3.6" rx="1.2" fill="#00A6E8" />
                    <rect x="4" y="15.6" width="18" height="3.6" rx="1.2" fill="#00A6E8" />
                    <rect x="4" y="21.4" width="11" height="3.6" rx="1.2" fill="#00A6E8" />
                  </svg>
                </div>

                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-extrabold text-white leading-snug">
                    Virtual Account
                  </p>
                  <p className="text-[10px] sm:text-[11px] text-slate-300/90 leading-snug">
                    Automated bank transfer
                  </p>
                </div>

                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#0B6EFE] text-white text-[10px] font-extrabold tracking-wide">
                  1% Fee
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('checkout');
                  setErrorMsg('');
                }}
                className={`text-left p-3 sm:p-3.5 rounded-2xl border transition cursor-pointer flex flex-col items-start gap-2 ${
                  activeTab === 'checkout'
                    ? 'bg-sky-500/12 border-[#0BA4DB] ring-1 ring-[#0BA4DB]/45 shadow-lg shadow-sky-500/10'
                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.07] hover:border-sky-400/40'
                }`}
              >
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#DFF5FD] text-[#00A6E8] flex items-center justify-center shrink-0">
                  <CreditCard className="w-5 h-5" />
                </div>

                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-extrabold text-white leading-snug">
                    Paystack Checkout
                  </p>
                  <p className="text-[10px] sm:text-[11px] text-slate-300/90 leading-snug">
                    Card, transfer or USSD
                  </p>
                </div>

                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#0B6EFE] text-white text-[10px] font-extrabold tracking-wide">
                  1% Fee
                </span>
              </button>
            </div>

            {errorMsg && (
              <div className="mb-4 p-3.5 rounded-xl bg-red-500/15 border border-red-400/40 text-red-200 text-xs font-medium space-y-2.5">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
                {needsReauth && onRequireSignIn && (
                  <button
                    type="button"
                    onClick={() =>
                      onRequireSignIn('Please sign in to refresh your live 3X Hub session.')
                    }
                    className="w-full py-2 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer transition"
                  >
                    Sign In to Refresh Session
                  </button>
                )}
              </div>
            )}

            {activeTab === 'checkout' ? (
              <div>
                {!pendingTx ? (
                  <form onSubmit={handleInitCheckout} className="space-y-3">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-cyan-500/10 border border-cyan-400/25 text-xs">
                      <span className="text-gray-300 font-medium">Account Name</span>
                      <span className="font-bold text-cyan-300 tracking-wide truncate">
                        {formattedAccountName}
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs text-gray-300 mb-1" htmlFor="paystack-amount">
                        Enter Amount to Fund (₦)
                      </label>
                      <input
                        id="paystack-amount"
                        type="number"
                        min={500}
                        step={100}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white text-base sm:text-lg font-bold outline-none focus:border-cyan-400 tabular-nums"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {['500', '1000', '2500', '5000', '10000', '25000'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAmount(preset)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer tabular-nums ${
                            amount === preset
                              ? 'bg-cyan-400/20 border-cyan-400 text-cyan-300'
                              : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
                          }`}
                        >
                          ₦{Number(preset).toLocaleString()}
                        </button>
                      ))}
                    </div>

                    {(() => {
                      const grossVal = Number(amount || 0);
                      const validGross = Number.isFinite(grossVal) && grossVal > 0 ? grossVal : 0;
                      const feeVal = Math.round(validGross * 0.01 * 100) / 100;
                      const netVal = Math.round((validGross - feeVal) * 100) / 100;
                      return (
                        <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 text-xs space-y-1.5">
                          <div className="flex items-center justify-between text-gray-300">
                            <span>Deposit Amount</span>
                            <span className="font-semibold tabular-nums">{formatNairaExact(validGross)}</span>
                          </div>
                          <div className="flex items-center justify-between text-amber-300">
                            <span>Wallet Funding Charge (1%)</span>
                            <span className="font-semibold tabular-nums">-{formatNairaExact(feeVal)}</span>
                          </div>
                          <div className="pt-1.5 border-t border-white/10 flex items-center justify-between text-emerald-300 font-bold">
                            <span>Credited to Wallet (99%)</span>
                            <span className="tabular-nums">{formatNairaExact(netVal)}</span>
                          </div>
                        </div>
                      );
                    })()}

                    <button
                      type="submit"
                      disabled={loading}
                      className="glow-btn w-full py-3.5 rounded-xl text-black font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>
                        {loading
                          ? 'Redirecting to Paystack...'
                          : `Pay with Paystack (₦${Number(amount || 0).toLocaleString()})`}
                      </span>
                    </button>
                  </form>
                ) : (
                  <div className="space-y-4">
                    <div className="p-4 rounded-2xl bg-cyan-950/50 border border-cyan-400/40 space-y-2.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="text-cyan-300 font-semibold inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Paystack Checkout Opened
                        </span>
                        <span className="font-mono text-[11px] text-gray-300 truncate">
                          {pendingTx.reference}
                        </span>
                      </div>
                      <p className="text-2xl font-bold text-white tabular-nums">
                        ₦{pendingTx.amount.toLocaleString()}.00
                      </p>
                      <p className="text-xs font-bold text-cyan-300 tracking-wide">
                        Account Name: {pendingTx.accountName || formattedAccountName}
                      </p>

                      {pendingTx.authorizationUrl && (
                        <div className="pt-2 border-t border-white/10 space-y-2">
                          <p className="text-xs text-gray-300">
                            Finish your payment on Paystack — your wallet will credit and your receipt will appear automatically once verified.
                          </p>
                          <a
                            href={pendingTx.authorizationUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-200 font-bold text-xs transition"
                          >
                            <ExternalLink className="w-4 h-4" />
                            <span>Re-open Paystack Checkout</span>
                          </a>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <button
                        type="button"
                        disabled={verifying}
                        onClick={handleVerifyPayment}
                        className="glow-btn flex-1 py-3.5 rounded-xl text-black font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <Receipt className="w-4 h-4" />
                        <span>
                          {verifying ? 'Verifying & Generating Receipt...' : 'Verify & Generate Receipt'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingTx(null)}
                        className="px-4 py-3.5 rounded-xl border border-white/20 text-xs font-semibold text-gray-300 hover:bg-white/10 cursor-pointer"
                      >
                        Change Amount
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {virtualAccounts.length === 0 ? (
                  <>
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 text-xs text-gray-300 space-y-1.5">
                      <p className="font-semibold text-white">No dedicated bank account generated yet.</p>
                      <p className="text-gray-400">
                        Select <strong className="text-cyan-300">BVN</strong> or <strong className="text-cyan-300">NIN</strong> below and enter your 11-digit number to generate your single dedicated bank account (one account, one bank).
                      </p>
                    </div>

                    <form
                      onSubmit={handleRefreshDedicatedAccounts}
                      className="pt-3 border-t border-white/10 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          className="flex items-center gap-1.5 text-xs font-semibold text-gray-200"
                          htmlFor="paystack-kyc-input"
                        >
                          <IdCard className="w-3.5 h-3.5 text-cyan-400" />
                          <span>Verify Identity (BVN or NIN Required)</span>
                        </label>
                        <div className="inline-flex rounded-lg bg-white/5 border border-white/10 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setKycType('bvn');
                              setErrorMsg('');
                            }}
                            className={`px-3 py-1 rounded-md font-bold transition cursor-pointer ${
                              kycType === 'bvn'
                                ? 'bg-cyan-400 text-black'
                                : 'text-gray-300 hover:text-white'
                            }`}
                          >
                            BVN
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setKycType('nin');
                              setErrorMsg('');
                            }}
                            className={`px-3 py-1 rounded-md font-bold transition cursor-pointer ${
                              kycType === 'nin'
                                ? 'bg-cyan-400 text-black'
                                : 'text-gray-300 hover:text-white'
                            }`}
                          >
                            NIN
                          </button>
                        </div>
                      </div>

                      <input
                        id="paystack-kyc-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={11}
                        placeholder={
                          kycType === 'bvn'
                            ? 'Enter your 11-digit BVN'
                            : 'Enter your 11-digit NIN'
                        }
                        value={kycNumber}
                        onChange={(e) => setKycNumber(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        className="w-full p-3 rounded-xl bg-white/10 border border-white/20 text-white text-sm font-mono tracking-wider outline-none focus:border-cyan-400"
                      />

                      <button
                        type="submit"
                        disabled={loading}
                        className="glow-btn w-full py-3 px-4 rounded-xl text-black font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                        <span>
                          {loading
                            ? 'Generating Account Number...'
                            : `Generate Account Number with ${kycType.toUpperCase()}`}
                        </span>
                      </button>

                      <p className="text-[11px] text-gray-400 leading-relaxed">
                        CBN KYC compliance requires your 11-digit BVN or NIN to allocate your permanent dedicated bank account number (one bank account per user). Your ID is sent directly to Paystack and never stored in plaintext.
                      </p>
                    </form>
                  </>
                ) : (
                  <div className="space-y-2.5">
                    {virtualAccounts.slice(0, 1).map((acc) => {
                      const digits = String(acc.accountNumber || '').replace(/\D/g, '');
                      const groupedAcc =
                        digits.length === 10
                          ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`
                          : acc.accountNumber;
                      return (
                        <div
                          key={acc.accountNumber}
                          className="relative overflow-hidden rounded-[20px] bg-[#0B1426] border border-white/[0.1] p-4 sm:p-5 text-white shadow-xl space-y-3.5"
                        >
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute -top-12 -right-10 w-36 h-36 rounded-full bg-[#192A54]/35 border border-white/[0.04]"
                          />
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute -bottom-12 left-8 w-32 h-32 rounded-full bg-[#1C2E5E]/35 border border-white/[0.04]"
                          />

                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <div className="flex items-baseline gap-0.5">
                              <span className="text-base font-extrabold tracking-tight text-white">3xhub</span>
                              <span className="text-base font-extrabold text-[#F97316]">.</span>
                            </div>
                            <img
                              src="/assets/aistudio/image_823938a5.png"
                              alt="Paystack"
                              referrerPolicy="no-referrer"
                              className="h-5 w-auto rounded object-contain"
                            />
                          </div>

                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <svg
                                viewBox="0 0 46 34"
                                className="w-9 h-6 rounded-[5px] shadow shrink-0"
                                fill="none"
                                xmlns="http://www.w3.org/2000/svg"
                                aria-hidden="true"
                              >
                                <defs>
                                  <linearGradient id="modalEmvGold" x1="0" y1="0" x2="46" y2="34" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#FDE68A" />
                                    <stop offset="40%" stopColor="#D9A84E" />
                                    <stop offset="75%" stopColor="#F3CF7A" />
                                    <stop offset="100%" stopColor="#B8832D" />
                                  </linearGradient>
                                </defs>
                                <rect width="46" height="34" rx="5.5" fill="url(#modalEmvGold)" />
                                <line x1="15" y1="1" x2="15" y2="33" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <line x1="31" y1="1" x2="31" y2="33" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <line x1="1" y1="11.5" x2="15" y2="11.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <line x1="1" y1="22.5" x2="15" y2="22.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <line x1="31" y1="11.5" x2="45" y2="11.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <line x1="31" y1="22.5" x2="45" y2="22.5" stroke="#7C5616" strokeOpacity="0.5" strokeWidth="1" />
                                <rect x="17" y="10" width="12" height="14" rx="2" stroke="#7C5616" strokeOpacity="0.45" strokeWidth="1" />
                              </svg>
                              <Landmark className="w-4 h-4 text-slate-400" />
                            </div>
                            <span className="text-xs font-bold tracking-[0.09em] uppercase text-slate-300 truncate">
                              {acc.bankName}
                            </span>
                          </div>

                          <div className="relative z-10 flex items-center justify-between gap-3">
                            <p className="text-xl font-bold font-mono tracking-[0.13em] text-white tabular-nums truncate">
                              {groupedAcc}
                            </p>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(acc.accountNumber)}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.15] border border-white/20 text-white text-xs font-semibold cursor-pointer shrink-0 transition"
                            >
                              {copiedAccount === acc.accountNumber ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  <span className="text-emerald-300">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>

                          <div className="relative z-10 pt-2.5 border-t border-dashed border-white/[0.15] flex items-center justify-between gap-2">
                            <p className="text-xs font-bold tracking-[0.08em] uppercase text-slate-200 truncate">
                              {(acc.bankAccountName || acc.accountName).toUpperCase()}
                            </p>
                            <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-400 whitespace-nowrap shrink-0">
                              1% Funding Fee
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    <p className="text-[11px] text-gray-400">
                      This is your permanent dedicated bank account (one account, one bank). A <strong className="text-amber-300">1% wallet funding charge</strong> applies to every deposit (99% is credited to your wallet automatically).
                    </p>

                    {onRefreshBalance && (
                      <div className="pt-1 space-y-2.5">
                        <button
                          type="button"
                          disabled={refreshingBalance}
                          onClick={() => void handleManualBalanceRefresh()}
                          className="w-full py-3 px-4 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-200 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-4 h-4 ${refreshingBalance ? 'animate-spin' : ''}`}
                          />
                          <span>
                            {refreshingBalance
                              ? 'Checking Paystack & Updating Balance...'
                              : "Refresh Balance / I've Sent the Transfer"}
                          </span>
                        </button>

                        {syncNotice && (
                          <div
                            className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                              syncNotice.tone === 'success'
                                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                : 'bg-cyan-500/12 border-cyan-400/30 text-cyan-200'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{syncNotice.text}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}

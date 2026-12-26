import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Fingerprint,
  History,
  KeyRound,
  Mail,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, sendAdminPasswordReset } from '../firebase';
import { apiFetch } from '../services/apiClient';
import {
  createBroadcastNotification,
  isProtectedSuperAdminUser,
  writeAuditLog,
} from '../services/adminControlService';

export interface RecoveryRequestEnriched {
  id: string;
  reference: string;
  recoveryType: 'reset_pin' | 'forgot_password' | 'forgot_details';
  submittedIdentifier: string;
  submittedAccountNumber: string;
  submittedNin: string;
  note: string;
  status: 'Pending' | 'Resolved' | 'Rejected';
  adminNote: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
  createdAtMs: number;
  matchedUser: {
    email: string;
    userId: string;
    name: string;
    username: string;
    phone: string;
    status: string;
    walletBalance: number;
  } | null;
  storedAccountNumbers: string[];
  storedNins: string[];
  accountNumberMatch: 'match' | 'mismatch' | 'not_on_file' | 'not_provided';
  ninMatch: 'match' | 'mismatch' | 'not_on_file' | 'not_provided';
}

export interface RecoveryUserTarget {
  id: string;
  name: string;
  username?: string;
  email: string;
  phone: string;
  role?: string;
  virtualAccount?: string;
  walletBalance?: number;
  status?: string;
  hasTransactionPin?: boolean;
  joinedAt?: string;
  lastLoginAt?: string;
}

interface RecoveryProfileData {
  id: string;
  name: string;
  username: string;
  email: string;
  phone: string;
  role: string;
  status: 'Active' | 'Suspended';
  walletBalance: number;
  joinedAt: string;
  lastLoginAt: string;
  hasTransactionPin: boolean;
  virtualAccounts: Array<{ accountNumber: string; bankName: string; accountName: string }>;
  ninRecords: Array<{ nin: string; source: string; fullName?: string; timestamp?: string }>;
  bvnRecords: Array<{ bvn: string; source: string; fullName?: string; timestamp?: string }>;
  lastPasswordResetAt: string | null;
  lastPinResetAt: string | null;
  lastResetBy: string | null;
}

interface UserLedgerEntry {
  id: string;
  reference: string;
  type: string;
  description: string;
  amount: number;
  status: string;
  dateLabel: string;
}

interface UserVerificationEntry {
  id: string;
  reference: string;
  serviceLabel: string;
  fullName: string;
  identifier: string;
  status: string;
  dateLabel: string;
}

interface UserSubmissionEntry {
  id: string;
  reference: string;
  serviceLabel: string;
  status: string;
  fee: number;
  dateLabel: string;
}

type ModalTab = 'profile' | 'ledger' | 'verifications' | 'submissions';

function formatWaNumber(raw: string): string {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0') && d.length === 11) return `234${d.slice(1)}`;
  return d;
}

function maskDigits(val: string, visibleLast = 4): string {
  const clean = String(val || '').trim();
  if (clean.length <= visibleLast) return clean;
  return `${'•'.repeat(clean.length - visibleLast)}${clean.slice(-visibleLast)}`;
}

function formatAnyDate(value: unknown): string {
  if (!value) return '—';
  if (value instanceof Timestamp) {
    return value.toDate().toLocaleString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (
    typeof value === 'object' &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    const ms = ((value as { seconds: number }).seconds || 0) * 1000;
    if (ms > 0) {
      return new Date(ms).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return value;
  }
  return '—';
}

// ============================================================================
// 1. Secure User Details & Account Management Modal (No Plain-Text Passwords/PINs)
// ============================================================================
interface AdminUserRecoveryModalProps {
  target: RecoveryUserTarget;
  linkedRequest?: RecoveryRequestEnriched | null;
  adminEmail: string;
  adminUid?: string;
  isSuperAdmin?: boolean;
  firebaseAuthSignedIn: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onUpdated?: () => void;
  onToggleStatus?: (target: {
    id: string;
    name: string;
    email: string;
    phone: string;
    status: 'Active' | 'Suspended';
  }) => Promise<void> | void;
  onRequestDeleteUser?: (target: {
    id: string;
    name: string;
    email: string;
    role?: string;
  }) => void;
}

export function AdminUserRecoveryModal({
  target,
  linkedRequest,
  adminEmail,
  adminUid,
  isSuperAdmin = false,
  firebaseAuthSignedIn,
  onClose,
  onNotify,
  onUpdated,
  onToggleStatus,
  onRequestDeleteUser,
}: AdminUserRecoveryModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('profile');
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<RecoveryProfileData | null>(null);
  const [ledger, setLedger] = useState<UserLedgerEntry[]>([]);
  const [verifications, setVerifications] = useState<UserVerificationEntry[]>([]);
  const [submissions, setSubmissions] = useState<UserSubmissionEntry[]>([]);
  const [revealNin, setRevealNin] = useState(false);

  const [verifiedNinInput, setVerifiedNinInput] = useState(linkedRequest?.submittedNin || '');
  const [verifiedAccInput, setVerifiedAccInput] = useState(
    linkedRequest?.submittedAccountNumber || ''
  );
  const [adminNote, setAdminNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [resetEmailSent, setResetEmailSent] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (target.email) params.set('email', target.email);
      if (target.id) params.set('userId', target.id);

      const [serverRes, firestoreUserSnap, ledgerSnap, verSnap, subSnap] = await Promise.all([
        apiFetch(`/api/admin/users/recovery-profile?${params.toString()}`, {
          method: 'GET',
        }).catch(() => null),
        firebaseAuthSignedIn && target.id
          ? getDoc(doc(db, 'users', target.id)).catch(() => null)
          : Promise.resolve(null),
        firebaseAuthSignedIn && target.id
          ? getDocs(
              query(
                collection(db, 'users', target.id, 'transactions'),
                orderBy('createdAt', 'desc'),
                limit(50)
              )
            ).catch(() => null)
          : Promise.resolve(null),
        firebaseAuthSignedIn && target.id
          ? getDocs(
              query(collection(db, 'verifications'), where('userId', '==', target.id), limit(50))
            ).catch(() => null)
          : Promise.resolve(null),
        firebaseAuthSignedIn && target.id
          ? getDocs(
              query(collection(db, 'review_requests'), where('userId', '==', target.id), limit(50))
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      let serverProfile: Partial<RecoveryProfileData> | null = null;
      if (serverRes && serverRes.ok) {
        const data = (await serverRes.json()) as { profile?: Partial<RecoveryProfileData> };
        serverProfile = data.profile || null;
      }

      const fsData = firestoreUserSnap && firestoreUserSnap.exists() ? firestoreUserSnap.data() : null;

      const mergedNin = [...(serverProfile?.ninRecords || [])];
      const mergedBvn = [...(serverProfile?.bvnRecords || [])];
      const seenNin = new Set(mergedNin.map((n) => n.nin));
      const seenBvn = new Set(mergedBvn.map((b) => b.bvn));
      const verEntries: UserVerificationEntry[] = [];

      if (verSnap) {
        for (const d of verSnap.docs) {
          const raw = d.data();
          const nin = String(raw.nin || '').replace(/\D/g, '');
          const bvn = String(raw.bvn || '').replace(/\D/g, '');
          const fullName = typeof raw.fullName === 'string' ? raw.fullName : '—';
          if (nin.length === 11 && !seenNin.has(nin)) {
            seenNin.add(nin);
            mergedNin.push({
              nin,
              source: `Verified Slip (${String(raw.reference || d.id)})`,
              fullName,
            });
          }
          if (bvn.length === 11 && !seenBvn.has(bvn)) {
            seenBvn.add(bvn);
            mergedBvn.push({
              bvn,
              source: `Verified Slip (${String(raw.reference || d.id)})`,
              fullName,
            });
          }
          verEntries.push({
            id: d.id,
            reference: String(raw.reference || d.id),
            serviceLabel: String(raw.type || raw.serviceLabel || 'Verification').toUpperCase(),
            fullName,
            identifier: nin || bvn || String(raw.queryIdentifier || '—'),
            status: String(raw.status || 'Verified'),
            dateLabel: formatAnyDate(raw.createdAt || raw.timestamp),
          });
        }
      }
      setVerifications(verEntries);

      const ledgerEntries: UserLedgerEntry[] = [];
      if (ledgerSnap) {
        for (const d of ledgerSnap.docs) {
          const raw = d.data();
          ledgerEntries.push({
            id: d.id,
            reference: String(raw.reference || d.id),
            type: String(raw.type || 'SERVICE_DEBIT'),
            description: String(raw.description || 'Portal Transaction'),
            amount: typeof raw.amount === 'number' ? raw.amount : 0,
            status: String(raw.status || 'COMPLETED'),
            dateLabel: formatAnyDate(raw.createdAt),
          });
        }
      }
      setLedger(ledgerEntries);

      const subEntries: UserSubmissionEntry[] = [];
      if (subSnap) {
        for (const d of subSnap.docs) {
          const raw = d.data();
          subEntries.push({
            id: d.id,
            reference: String(raw.reference || d.id),
            serviceLabel: String(raw.serviceLabel || raw.serviceId || 'Manual Submission'),
            status: String(raw.status || 'Pending'),
            fee: typeof raw.fee === 'number' ? raw.fee : 0,
            dateLabel: formatAnyDate(raw.createdAt),
          });
        }
      }
      setSubmissions(subEntries);

      const fallbackAccList = [...(serverProfile?.virtualAccounts || [])];
      if (fallbackAccList.length === 0 && target.virtualAccount) {
        const match = target.virtualAccount.match(/(\d{10})/);
        if (match) {
          fallbackAccList.push({
            accountNumber: match[1],
            bankName: 'Virtual Account',
            accountName: target.name,
          });
        }
      }

      const rawStatus = String(
        fsData?.status || serverProfile?.status || target.status || 'active'
      ).toLowerCase();

      const resolvedHasPin =
        typeof fsData?.hasTransactionPin === 'boolean'
          ? fsData.hasTransactionPin
          : typeof target.hasTransactionPin === 'boolean'
            ? target.hasTransactionPin
            : Boolean(serverProfile?.hasTransactionPin);

      const finalProfile: RecoveryProfileData = {
        id: String(fsData?.uid || serverProfile?.id || target.id),
        name: String(fsData?.fullName || fsData?.displayName || serverProfile?.name || target.name),
        username: String(fsData?.username || serverProfile?.username || target.username || ''),
        email: String(fsData?.email || serverProfile?.email || target.email),
        phone: String(fsData?.phone || serverProfile?.phone || target.phone || ''),
        role: String(fsData?.role || target.role || 'user'),
        status: rawStatus === 'suspended' ? 'Suspended' : 'Active',
        walletBalance:
          typeof fsData?.walletBalance === 'number' && Number.isFinite(fsData.walletBalance)
            ? fsData.walletBalance
            : serverProfile?.walletBalance ?? target.walletBalance ?? 0,
        joinedAt:
          (fsData?.createdAt ? formatAnyDate(fsData.createdAt) : '') ||
          target.joinedAt ||
          serverProfile?.joinedAt ||
          '—',
        lastLoginAt:
          (fsData?.lastLoginAt ? formatAnyDate(fsData.lastLoginAt) : '') ||
          target.lastLoginAt ||
          (fsData?.updatedAt ? formatAnyDate(fsData.updatedAt) : '—'),
        hasTransactionPin: resolvedHasPin,
        virtualAccounts: fallbackAccList,
        ninRecords: mergedNin,
        bvnRecords: mergedBvn,
        lastPasswordResetAt: serverProfile?.lastPasswordResetAt || null,
        lastPinResetAt: serverProfile?.lastPinResetAt || null,
        lastResetBy: serverProfile?.lastResetBy || null,
      };

      setProfile(finalProfile);
    } catch {
      onNotify('Could not load complete user profile.');
    } finally {
      setLoading(false);
    }
  }, [firebaseAuthSignedIn, onNotify, target]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const copyValue = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`${label} copied.`);
    } catch {
      onNotify('Copy failed — please select and copy manually.');
    }
  };

  // Secure Action 1: Send Firebase Password Reset Email (no plain-text password ever created/shown)
  const handleSendPasswordResetEmail = async () => {
    if (!profile?.email || !profile.email.includes('@')) {
      onNotify('A valid user email is required to send a password reset link.');
      return;
    }
    setBusyAction('password_email');
    try {
      await sendAdminPasswordReset(profile.email);
      await writeAuditLog({
        adminEmail,
        adminUid,
        actionType: 'RESET_PASSWORD_EMAIL',
        targetId: profile.email || profile.id,
        details: `Sent Firebase password reset email to ${profile.name} (${profile.email})${
          linkedRequest ? ` (Ticket ${linkedRequest.reference})` : ''
        }`,
      });
      setResetEmailSent(true);
      onNotify(`Password reset email sent to ${profile.email}.`);
      onUpdated?.();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not send password reset email.';
      onNotify(msg);
    } finally {
      setBusyAction(null);
    }
  };

  // Secure Action 2: Reset Transaction PIN Flag (clears hashed PIN; user creates new PIN on next use)
  const handleResetTransactionPinFlag = async () => {
    if (!profile) return;
    setBusyAction('reset_pin');
    try {
      if (firebaseAuthSignedIn && profile.id) {
        await updateDoc(doc(db, 'users', profile.id), {
          hasTransactionPin: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      const res = await apiFetch('/api/admin/users/reset-pin-flag', {
        method: 'POST',
        body: JSON.stringify({
          email: profile.email,
          userId: profile.id,
          recoveryRequestId: linkedRequest?.id || undefined,
          adminNote: adminNote.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Could not reset Transaction PIN status.');
      }

      await writeAuditLog({
        adminEmail,
        adminUid,
        actionType: 'RESET_PIN',
        targetId: profile.email || profile.id,
        details: `Reset Transaction PIN flag for ${profile.name} (${profile.email}) — user will set a new PIN on next use.${
          linkedRequest ? ` (Ticket ${linkedRequest.reference})` : ''
        }`,
      });

      setProfile((prev) => (prev ? { ...prev, hasTransactionPin: false } : prev));
      onNotify(`Transaction PIN reset for ${profile.name}. They will set a new PIN on next use.`);
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset Transaction PIN flag.');
    } finally {
      setBusyAction(null);
    }
  };

  // Secure Action 3: Save verified NIN / Account Number (optional identity verification metadata)
  const handleSaveIdentitySignals = async () => {
    if (!profile) return;
    if (verifiedNinInput.length !== 11 && verifiedAccInput.length !== 10) {
      onNotify('Enter a valid 10-digit Account Number or 11-digit NIN to save.');
      return;
    }
    setBusyAction('identity');
    try {
      const res = await apiFetch('/api/admin/users/reset-credentials', {
        method: 'POST',
        body: JSON.stringify({
          email: profile.email,
          userId: profile.id,
          name: profile.name,
          phone: profile.phone,
          username: profile.username,
          verifiedNin: verifiedNinInput.length === 11 ? verifiedNinInput : undefined,
          verifiedAccountNumber: verifiedAccInput.length === 10 ? verifiedAccInput : undefined,
          recoveryRequestId: linkedRequest?.id || undefined,
          adminNote: adminNote.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed saving verified identity details.');
      }
      await writeAuditLog({
        adminEmail,
        adminUid,
        actionType: 'VERIFY_USER_RECOVERY_ID',
        targetId: profile.email || profile.id,
        details: `Updated verified Account Number / NIN metadata for ${profile.email}`,
      });
      onNotify(`Saved verified identity record for ${profile.name}.`);
      await loadProfile();
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving identity record.');
    } finally {
      setBusyAction(null);
    }
  };

  // Secure Action 4: Suspend / Reactivate User
  const handleToggleAccountStatus = async () => {
    if (!profile) return;
    setBusyAction('status');
    try {
      if (onToggleStatus) {
        await onToggleStatus({
          id: profile.id,
          name: profile.name,
          email: profile.email,
          phone: profile.phone,
          status: profile.status,
        });
      } else {
        const nextStatus = profile.status === 'Active' ? 'Suspended' : 'Active';
        if (firebaseAuthSignedIn && profile.id) {
          await updateDoc(doc(db, 'users', profile.id), {
            status: nextStatus === 'Suspended' ? 'suspended' : 'active',
            updatedAt: serverTimestamp(),
          });
        }
        await apiFetch('/api/admin/agents/update', {
          method: 'POST',
          body: JSON.stringify({
            agentId: profile.id,
            agentName: profile.name,
            agentEmail: profile.email,
            agentPhone: profile.phone,
            status: nextStatus,
          }),
        }).catch(() => null);
        await writeAuditLog({
          adminEmail,
          adminUid,
          actionType: nextStatus === 'Suspended' ? 'SUSPEND_USER' : 'ACTIVATE_USER',
          targetId: profile.email || profile.id,
          details: `Set account status of ${profile.name} (${profile.email}) to ${nextStatus}`,
        });
        onNotify(`${profile.name} is now ${nextStatus}.`);
      }
      setProfile((prev) =>
        prev ? { ...prev, status: prev.status === 'Active' ? 'Suspended' : 'Active' } : prev
      );
      onUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update account status.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendInAppAlert = async () => {
    if (!profile) return;
    setBusyAction('alert');
    try {
      await createBroadcastNotification({
        format: 'text',
        title: '3XHUB Account Security Notice',
        message:
          'Your account recovery / Transaction PIN reset request has been processed securely by 3XHUB Admin. Please check your email for any password reset link or create a new Transaction PIN the next time you transact.',
        imageUrl: '',
        imageStoragePath: '',
        targetType: 'targeted',
        targetUsers: [profile.email, profile.id].filter(Boolean),
        adminEmail,
      });
      onNotify(`Sent targeted in-app security notice to ${profile.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send in-app alert.');
    } finally {
      setBusyAction(null);
    }
  };

  const submittedAccMatches =
    linkedRequest?.submittedAccountNumber &&
    profile?.virtualAccounts.some((a) => a.accountNumber === linkedRequest.submittedAccountNumber);
  const submittedNinMatches =
    linkedRequest?.submittedNin &&
    profile?.ninRecords.some((n) => n.nin === linkedRequest.submittedNin);

  const safeNoticeMessage = profile
    ? [
        '3XHUB Account Notice',
        `Hello ${profile.name},`,
        'Your 3XHUB account review request has been processed securely.',
        'For your security, passwords and PINs are never shared by staff.',
        'Check your email for a password reset link or sign in to set a new Transaction PIN.',
        'Support: 07053929006 | abba3timescyberguru@gmail.com',
      ].join('\n')
    : '';

  const isProtected = profile
    ? isProtectedSuperAdminUser({ id: profile.id, email: profile.email, role: profile.role }, adminUid)
    : true;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4">
      <div className="w-full max-w-3xl rounded-2xl bg-[#0D1629] border border-sky-400/35 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3 bg-[#091124]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-extrabold text-white truncate">
                  {profile?.name || target.name}
                </h3>
                {profile && (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                      profile.status === 'Active'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {profile.status}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 truncate">
                {profile?.email || target.email} · UID: {profile?.id || target.id}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close user details modal"
            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 border-b border-white/10 bg-[#091124]/60 flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'profile' as ModalTab, label: 'Profile & Security', icon: ShieldCheck },
            { id: 'ledger' as ModalTab, label: `Wallet Ledger (${ledger.length})`, icon: Wallet },
            {
              id: 'verifications' as ModalTab,
              label: `Verifications (${verifications.length})`,
              icon: History,
            },
            {
              id: 'submissions' as ModalTab,
              label: `Submissions (${submissions.length})`,
              icon: FileText,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold border-b-2 transition whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-sky-400 text-sky-300'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {loading || !profile ? (
            <div className="py-12 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-sky-400" />
              Loading permanent Firestore user profile, ledger &amp; history...
            </div>
          ) : activeTab === 'profile' ? (
            <>
              {/* Linked Recovery Request Comparison Banner */}
              {linkedRequest && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/30 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-amber-200">
                      Recovery Ticket {linkedRequest.reference} ·{' '}
                      {linkedRequest.recoveryType === 'reset_pin'
                        ? 'Reset Transaction PIN'
                        : linkedRequest.recoveryType === 'forgot_password'
                          ? 'Forgot Password'
                          : 'Forgot Account Details'}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-[10px] font-bold text-amber-200 uppercase">
                      {linkedRequest.status}
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded-lg bg-[#070D1B] border border-white/10">
                      <span className="text-slate-400 block">Submitted Account Number:</span>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="font-mono font-bold text-white">
                          {linkedRequest.submittedAccountNumber || 'Not provided'}
                        </span>
                        {linkedRequest.submittedAccountNumber && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              submittedAccMatches
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {submittedAccMatches ? 'MATCH' : 'CHECK'}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#070D1B] border border-white/10">
                      <span className="text-slate-400 block">Submitted NIN:</span>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="font-mono font-bold text-white">
                          {linkedRequest.submittedNin || 'Not provided'}
                        </span>
                        {linkedRequest.submittedNin && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              submittedNinMatches
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {submittedNinMatches ? 'MATCH' : 'CHECK'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {linkedRequest.note && (
                    <p className="text-[11px] text-slate-300">
                      User Note: <span className="text-white">{linkedRequest.note}</span>
                    </p>
                  )}
                </div>
              )}

              {/* Account Identity Grid */}
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-[#070D1B] border border-white/10 space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Permanent Firestore Profile
                  </p>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Full Name</span>
                      <span className="font-bold text-white text-right truncate">
                        {profile.name}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Username</span>
                      <span className="font-mono font-bold text-sky-300">
                        {profile.username ? `@${profile.username}` : 'Not set'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Email</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-slate-200 truncate">{profile.email}</span>
                        <button
                          type="button"
                          onClick={() => void copyValue(profile.email, 'Email')}
                          className="text-slate-400 hover:text-white cursor-pointer shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Phone</span>
                      <span className="font-mono text-slate-200">{profile.phone || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Role</span>
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold uppercase">
                        {profile.role}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Wallet Balance</span>
                      <span className="font-mono font-bold text-emerald-300 tabular-nums">
                        ₦
                        {profile.walletBalance.toLocaleString('en-NG', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Transaction PIN</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          profile.hasTransactionPin
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {profile.hasTransactionPin ? 'Set' : 'Not Set'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Registered</span>
                      <span className="text-slate-200 text-[11px]">{profile.joinedAt}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Last Login</span>
                      <span className="text-slate-200 text-[11px] inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {profile.lastLoginAt}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Account Number & NIN Verification Panel */}
                <div className="p-3.5 rounded-xl bg-[#070D1B] border border-sky-400/20 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1">
                      <Fingerprint className="w-3.5 h-3.5" />
                      Identity Signals on File
                    </p>
                    <button
                      type="button"
                      onClick={() => setRevealNin((v) => !v)}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-300 hover:text-white cursor-pointer"
                    >
                      {revealNin ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      {revealNin ? 'Mask' : 'Reveal'}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1">
                      <Building2 className="w-3 h-3" />
                      Dedicated Virtual Account(s)
                    </span>
                    {profile.virtualAccounts.length === 0 ? (
                      <p className="text-[11px] text-slate-500 italic">
                        No virtual account number recorded yet.
                      </p>
                    ) : (
                      profile.virtualAccounts.map((acc) => (
                        <div
                          key={acc.accountNumber}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/10 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-bold text-emerald-300">
                              {acc.accountNumber}
                            </p>
                            <p className="text-[10px] text-slate-400 truncate">{acc.bankName}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyValue(acc.accountNumber, 'Account Number')}
                            className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] font-semibold text-slate-400">
                      Linked NIN Record(s)
                    </span>
                    {profile.ninRecords.length === 0 ? (
                      <p className="text-[11px] text-slate-500 italic">
                        No NIN verification found yet.
                      </p>
                    ) : (
                      profile.ninRecords.slice(0, 4).map((rec) => (
                        <div
                          key={rec.nin}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/10 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-bold text-sky-300">
                              {revealNin ? rec.nin : maskDigits(rec.nin, 4)}
                            </p>
                            <p className="text-[10px] text-slate-400 truncate">
                              {rec.fullName ? `${rec.fullName} · ` : ''}
                              {rec.source}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyValue(rec.nin, 'NIN')}
                            className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Secure Password & PIN Management (Zero Plain-Text Credentials) */}
              <div className="p-4 rounded-xl bg-white/[0.03] border border-emerald-400/25 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-300" />
                    Secure Account Actions
                  </p>
                  <span className="text-[10px] font-semibold text-emerald-300">
                    Passwords &amp; PINs are hashed and never visible
                  </span>
                </div>

                <div className="grid sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSendPasswordResetEmail()}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-bold text-sky-200 cursor-pointer disabled:opacity-50 transition"
                  >
                    <Mail className="w-4 h-4" />
                    {busyAction === 'password_email'
                      ? 'Sending Email...'
                      : resetEmailSent
                        ? 'Reset Email Sent'
                        : 'Send Password Reset Email'}
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleResetTransactionPinFlag()}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-xs font-bold text-amber-200 cursor-pointer disabled:opacity-50 transition"
                  >
                    <KeyRound className="w-4 h-4" />
                    {busyAction === 'reset_pin' ? 'Resetting PIN...' : 'Reset Transaction PIN'}
                  </button>

                  {isSuperAdmin && (
                    <button
                      type="button"
                      disabled={busyAction !== null || isProtected}
                      onClick={() => void handleToggleAccountStatus()}
                      className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-bold cursor-pointer disabled:opacity-45 transition ${
                        profile.status === 'Active'
                          ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/30 text-amber-200'
                          : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/30 text-emerald-200'
                      }`}
                    >
                      {profile.status === 'Active' ? (
                        <>
                          <PauseCircle className="w-4 h-4" />
                          Suspend User
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-4 h-4" />
                          Reactivate User
                        </>
                      )}
                    </button>
                  )}

                  {isSuperAdmin && onRequestDeleteUser && !isProtected && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        onClose();
                        onRequestDeleteUser({
                          id: profile.id,
                          name: profile.name,
                          email: profile.email,
                          role: profile.role,
                        });
                      }}
                      className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-bold text-rose-200 cursor-pointer disabled:opacity-50 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete User
                    </button>
                  )}
                </div>

                {/* Optional identity verification note */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="grid sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      value={verifiedAccInput}
                      onChange={(e) =>
                        setVerifiedAccInput(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="Attach verified 10-digit account #"
                      className="w-full px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={verifiedNinInput}
                      onChange={(e) =>
                        setVerifiedNinInput(e.target.value.replace(/\D/g, '').slice(0, 11))
                      }
                      placeholder="Attach verified 11-digit NIN"
                      className="w-full px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={adminNote}
                      onChange={(e) => setAdminNote(e.target.value)}
                      placeholder="Optional admin audit note"
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-emerald-400"
                    />
                    {(verifiedNinInput.length === 11 || verifiedAccInput.length === 10) && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleSaveIdentitySignals()}
                        className="px-3 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-xs font-bold text-emerald-200 cursor-pointer disabled:opacity-50"
                      >
                        Save Identity Record
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Safe User Communication (No Credentials Included) */}
              <div className="p-3.5 rounded-xl bg-[#070D1B] border border-white/10 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-300">Notify User Safely</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyValue(safeNoticeMessage, 'Safe Notice')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold text-xs cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Notice
                  </button>
                  <a
                    href={`https://wa.me/${formatWaNumber(profile.phone)}?text=${encodeURIComponent(safeNoticeMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-bold text-xs"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSendInAppAlert()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    In-App Alert
                  </button>
                </div>
              </div>
            </>
          ) : activeTab === 'ledger' ? (
            <div className="space-y-2">
              {ledger.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#070D1B] border border-white/10 text-center text-xs text-slate-400">
                  No wallet ledger entries recorded in Firestore for this user yet.
                </div>
              ) : (
                ledger.map((tx) => (
                  <div
                    key={tx.id}
                    className="p-3 rounded-xl bg-[#070D1B] border border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{tx.description}</p>
                      <p className="text-[11px] text-slate-400 font-mono truncate">
                        {tx.reference} · {tx.dateLabel}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-xs font-bold tabular-nums ${
                          tx.amount >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {tx.amount >= 0 ? '+' : ''}₦
                        {Math.abs(tx.amount).toLocaleString('en-NG', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </p>
                      <span className="text-[10px] text-slate-400 uppercase">{tx.status}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : activeTab === 'verifications' ? (
            <div className="space-y-2">
              {verifications.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#070D1B] border border-white/10 text-center text-xs text-slate-400">
                  No verification history records found for this user.
                </div>
              ) : (
                verifications.map((ver) => (
                  <div
                    key={ver.id}
                    className="p-3 rounded-xl bg-[#070D1B] border border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {ver.serviceLabel} · {ver.fullName}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono truncate">
                        {ver.reference} · {maskDigits(ver.identifier, 4)} · {ver.dateLabel}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold shrink-0">
                      {ver.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {submissions.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#070D1B] border border-white/10 text-center text-xs text-slate-400">
                  No manual review submissions found for this user.
                </div>
              ) : (
                submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="p-3 rounded-xl bg-[#070D1B] border border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{sub.serviceLabel}</p>
                      <p className="text-[11px] text-slate-400 font-mono truncate">
                        {sub.reference} · {sub.dateLabel}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold">
                        {sub.status}
                      </span>
                      {sub.fee > 0 && (
                        <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                          ₦{sub.fee.toLocaleString('en-NG')}
                        </p>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Pending User Recovery Requests & Quick Account/NIN Lookup Panel (Inside Users Tab)
// ============================================================================
interface AdminRecoveryDeskCardProps {
  requests: RecoveryRequestEnriched[];
  loading: boolean;
  onRefresh: () => void;
  onInspectUser: (target: RecoveryUserTarget, linkedReq?: RecoveryRequestEnriched | null) => void;
  onResolveRequest: (requestId: string, status: 'Resolved' | 'Rejected') => Promise<void>;
  onLookupByQuery: (queryText: string) => Promise<void>;
}

export function AdminRecoveryDeskCard({
  requests,
  loading,
  onRefresh,
  onInspectUser,
  onResolveRequest,
  onLookupByQuery,
}: AdminRecoveryDeskCardProps) {
  const [lookupInput, setLookupInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  const pendingList = requests.filter((r) => r.status === 'Pending');
  const visibleList = showResolved ? requests.slice(0, 20) : pendingList.slice(0, 12);

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    setLookupBusy(true);
    try {
      await onLookupByQuery(lookupInput.trim());
    } finally {
      setLookupBusy(false);
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-[#0D1629] border border-amber-400/25 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-extrabold text-white">
                PIN Reset &amp; Account Recovery Desk
              </h3>
              {pendingList.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-[10px] font-extrabold text-amber-200">
                  {pendingList.length} Pending
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Look up any user by 10-digit Account Number, 11-digit NIN, username, or email to send a password reset link or reset their Transaction PIN flag securely.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowResolved((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-300 cursor-pointer"
          >
            {showResolved ? 'Pending Only' : `All (${requests.length})`}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 cursor-pointer"
            title="Refresh recovery requests"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Quick Lookup by Account Number / NIN / Username / Email */}
      <form onSubmit={(e) => void handleLookupSubmit(e)} className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Lookup by 10-digit Account Number, 11-digit NIN, @username, or email..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-amber-400"
          />
        </div>
        <button
          type="submit"
          disabled={lookupBusy || !lookupInput.trim()}
          className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
        >
          {lookupBusy ? 'Searching...' : 'Inspect User'}
        </button>
      </form>

      {/* Recovery Requests List */}
      {visibleList.length === 0 ? (
        <p className="text-[11px] text-slate-400 px-1">
          No pending Forgot PIN / Password recovery requests right now. Click any user row below to view full details or manage account security.
        </p>
      ) : (
        <div className="space-y-2">
          {visibleList.map((item) => (
            <div
              key={item.id}
              className="p-3 rounded-xl bg-[#070D1B] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-[11px] font-bold text-amber-300">
                    {item.reference}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold">
                    {item.recoveryType === 'reset_pin'
                      ? 'Reset Transaction PIN'
                      : item.recoveryType === 'forgot_password'
                        ? 'Forgot Password'
                        : 'Forgot Details'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      item.status === 'Resolved'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : item.status === 'Rejected'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
                <p className="text-xs text-white truncate">
                  {item.matchedUser
                    ? `${item.matchedUser.name} (${item.matchedUser.email})`
                    : item.submittedIdentifier || 'Unmatched User'}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  {item.submittedAccountNumber && (
                    <span className="inline-flex items-center gap-1">
                      Acct:{' '}
                      <strong className="font-mono text-slate-200">
                        {item.submittedAccountNumber}
                      </strong>
                      {item.accountNumberMatch === 'match' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      {item.accountNumberMatch === 'mismatch' && (
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      )}
                    </span>
                  )}
                  {item.submittedNin && (
                    <span className="inline-flex items-center gap-1">
                      NIN:{' '}
                      <strong className="font-mono text-slate-200">{item.submittedNin}</strong>
                      {item.ninMatch === 'match' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      {item.ninMatch === 'mismatch' && (
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      )}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {item.matchedUser && (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectUser(
                        {
                          id: item.matchedUser!.userId,
                          name: item.matchedUser!.name,
                          username: item.matchedUser!.username,
                          email: item.matchedUser!.email,
                          phone: item.matchedUser!.phone,
                          walletBalance: item.matchedUser!.walletBalance,
                          status: item.matchedUser!.status,
                        },
                        item
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                  >
                    View Details
                  </button>
                )}
                {item.status === 'Pending' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void onResolveRequest(item.id, 'Resolved')}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 text-xs font-bold cursor-pointer"
                    >
                      Resolve
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResolveRequest(item.id, 'Rejected')}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 text-xs font-bold cursor-pointer"
                    >
                      Reject
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Filter,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Mail,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ADMIN_PERMISSION_OPTIONS,
  addAdminMember,
  CONTROLLED_SERVICE_CATALOG,
  createBroadcastNotification,
  deleteAdminMember,
  deleteBroadcastNotification,
  REVIEW_REQUEST_STATUSES,
  saveServiceControl,
  SUPER_ADMIN_EMAIL,
  toggleBroadcastNotification,
  updateAdminMember,
  updateReviewRequestByAdmin,
  uploadBroadcastImageToStorage,
  uploadReviewResultFileToStorage,
  writeAuditLog,
  type AdminMemberRecord,
  type BroadcastFormat,
  type BroadcastNotificationRecord,
  type ManualReviewRequestRecord,
  type ReviewRequestStatus,
  type SecurityAuditLogRecord,
  type ServiceControlRecord,
  type ServiceVisibilityStatus,
} from '../services/adminControlService';
import { apiFetch } from '../services/apiClient';
import { useSuccessModal } from '../context/SuccessModalContext';

export interface StaffCredentialVaultItem {
  adminId: string;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  phone: string;
  role: 'admin' | 'admin_1';
  permissions: string[];
  password: string | null;
  transactionPin: string | null;
  passwordUpdatedAt?: string;
  pinUpdatedAt?: string;
  shareMessage: string;
}

function formatWhatsAppPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) return `234${digits.slice(1)}`;
  return digits;
}

function generateLocalRandomCredentials(displayName?: string, email?: string) {
  const base =
    (displayName || email?.split('@')[0] || 'staff')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 10) || 'staff';
  const randBytes = new Uint32Array(16);
  crypto.getRandomValues(randBytes);
  const suffix = String(1000 + (randBytes[0] % 9000));
  const username = `adm_${base}_${suffix}`.slice(0, 24);
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const chars = [
    upper[randBytes[1] % upper.length],
    lower[randBytes[2] % lower.length],
    digits[randBytes[3] % digits.length],
    symbols[randBytes[4] % symbols.length],
  ];
  for (let i = 4; i < 12; i += 1) {
    chars.push(all[randBytes[i + 1] % all.length]);
  }
  const password = chars.join('');
  const pin = String(1000 + (randBytes[15] % 9000));
  return { username, password, transactionPin: pin };
}

// ============================================================================
// 1. Admin Management Panel (Super Admin Add / Edit / Delete Admins + Vault)
// ============================================================================
interface AdminTeamManagerProps {
  admins: AdminMemberRecord[];
  knownUsers: Array<{ id: string; email: string; name: string; phone?: string; username?: string }>;
  isSuperAdmin: boolean;
  currentAdminEmail: string;
  currentAdminUid?: string;
  onNotify: (msg: string) => void;
}

export function AdminTeamManager({
  admins,
  knownUsers,
  isSuperAdmin,
  currentAdminEmail,
  currentAdminUid,
  onNotify,
}: AdminTeamManagerProps) {
  const [email, setEmail] = useState('');
  const [uid, setUid] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [transactionPin, setTransactionPin] = useState('');
  const [showFormPassword, setShowFormPassword] = useState(true);
  const [generatingPreview, setGeneratingPreview] = useState(false);

  const [role, setRole] = useState<'admin' | 'admin_1'>('admin');
  const [permissions, setPermissions] = useState<string[]>([
    'manage_users',
    'review_queue',
    'broadcasts',
    'view_audit_logs',
  ]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [editingMember, setEditingMember] = useState<AdminMemberRecord | null>(null);
  const [confirmDeleteMember, setConfirmDeleteMember] = useState<AdminMemberRecord | null>(null);

  // Super Admin Credential Vault state (Review & Resend)
  const [vaultMap, setVaultMap] = useState<Record<string, StaffCredentialVaultItem>>({});
  const [reviewModalItem, setReviewModalItem] = useState<StaffCredentialVaultItem | null>(null);
  const [revealVaultPassword, setRevealVaultPassword] = useState(false);
  const [revealVaultPin, setRevealVaultPin] = useState(false);
  const [resetCustomPassword, setResetCustomPassword] = useState('');
  const [resetCustomPin, setResetCustomPin] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  const loadStaffVault = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const res = await apiFetch('/api/admin/staff/credentials', { method: 'GET' });
      if (!res.ok) return;
      const data = (await res.json()) as { items?: StaffCredentialVaultItem[] };
      if (Array.isArray(data.items)) {
        const next: Record<string, StaffCredentialVaultItem> = {};
        for (const item of data.items) {
          next[item.email.toLowerCase()] = item;
        }
        setVaultMap(next);
      }
    } catch {
      // non-fatal
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void loadStaffVault();
  }, [loadStaffVault]);

  const handleGenerateRandomCredentials = async (
    seedName?: string,
    seedEmail?: string,
    target: 'all' | 'username' | 'password' | 'pin' = 'all'
  ) => {
    setGeneratingPreview(true);
    try {
      const res = await apiFetch('/api/admin/staff/generate-preview', {
        method: 'POST',
        body: JSON.stringify({
          displayName: seedName ?? displayName,
          email: seedEmail ?? email,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          username?: string;
          password?: string;
          transactionPin?: string;
        };
        if ((target === 'all' || target === 'username') && data.username) setUsername(data.username);
        if ((target === 'all' || target === 'password') && data.password) setPassword(data.password);
        if ((target === 'all' || target === 'pin') && data.transactionPin)
          setTransactionPin(data.transactionPin);
        return;
      }
    } catch {
      // fallback to local Web Crypto generator
    } finally {
      setGeneratingPreview(false);
    }
    const local = generateLocalRandomCredentials(seedName ?? displayName, seedEmail ?? email);
    if (target === 'all' || target === 'username') setUsername(local.username);
    if (target === 'all' || target === 'password') setPassword(local.password);
    if (target === 'all' || target === 'pin') setTransactionPin(local.transactionPin);
  };

  const togglePermission = (permId: string) => {
    setPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  };

  const resetForm = () => {
    setEmail('');
    setUid('');
    setDisplayName('');
    setPhone('');
    setUsername('');
    setPassword('');
    setTransactionPin('');
    setRole('admin');
    setPermissions(['manage_users', 'review_queue', 'broadcasts', 'view_audit_logs']);
    setEditingMember(null);
    setErr('');
  };

  const handleSelectExistingUser = (selectedId: string) => {
    const found = knownUsers.find((u) => u.id === selectedId);
    if (!found) return;
    setEmail(found.email);
    setUid(found.id);
    setDisplayName(found.name);
    if (found.phone) setPhone(found.phone);
    void handleGenerateRandomCredentials(found.name, found.email, 'all');
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${label} copied to clipboard.`);
    } catch {
      onNotify('Unable to copy automatically — please copy manually.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) {
      setErr('Only the Super Admin can add or modify administrators.');
      return;
    }
    setErr('');
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const matchedUser = knownUsers.find((u) => u.email.trim().toLowerCase() === cleanEmail);
      let resolvedUid = uid.trim() || matchedUser?.id || '';
      const resolvedName = displayName.trim() || matchedUser?.name || cleanEmail.split('@')[0];
      const resolvedPhone = phone.trim() || matchedUser?.phone || '';

      let provisionedItem: StaffCredentialVaultItem | null = null;

      if (editingMember) {
        await updateAdminMember({
          adminId: editingMember.adminId,
          uid: resolvedUid,
          email: cleanEmail,
          displayName: resolvedName,
          role,
          permissions,
          updatedByEmail: currentAdminEmail,
        });
        // Sync any password / PIN / username update if supplied
        if (password.trim() || transactionPin.trim() || username.trim()) {
          const res = await apiFetch('/api/admin/staff/provision', {
            method: 'POST',
            body: JSON.stringify({
              email: cleanEmail,
              uid: resolvedUid,
              displayName: resolvedName,
              phone: resolvedPhone,
              username: username.trim() || undefined,
              password: password.trim() || undefined,
              transactionPin: transactionPin.trim() || undefined,
              role,
              permissions,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              staff?: { adminId: string; uid: string; passwordUpdatedAt?: string; pinUpdatedAt?: string };
              credentials?: {
                username: string;
                email: string;
                password: string;
                transactionPin: string;
                shareMessage: string;
              };
            };
            if (data.credentials) {
              provisionedItem = {
                adminId: data.staff?.adminId || editingMember.adminId,
                uid: data.staff?.uid || resolvedUid,
                email: data.credentials.email,
                username: data.credentials.username,
                displayName: resolvedName,
                phone: resolvedPhone,
                role,
                permissions,
                password: data.credentials.password,
                transactionPin: data.credentials.transactionPin,
                passwordUpdatedAt: data.staff?.passwordUpdatedAt,
                pinUpdatedAt: data.staff?.pinUpdatedAt,
                shareMessage: data.credentials.shareMessage,
              };
            }
          }
        }
        onNotify(`Updated Admin permissions for ${cleanEmail}`);
      } else {
        // Provision random/custom username, password, and 4-digit PIN on server FIRST
        const provRes = await apiFetch('/api/admin/staff/provision', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            uid: resolvedUid,
            displayName: resolvedName,
            phone: resolvedPhone,
            username: username.trim() || undefined,
            password: password.trim() || undefined,
            transactionPin: transactionPin.trim() || undefined,
            role,
            permissions,
          }),
        });
        const provData = (await provRes.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          staff?: { adminId: string; uid: string; passwordUpdatedAt?: string; pinUpdatedAt?: string };
          credentials?: {
            username: string;
            email: string;
            password: string;
            transactionPin: string;
            shareMessage: string;
          };
        };
        if (!provRes.ok || !provData.ok) {
          throw new Error(provData.error || 'Could not provision Admin login credentials.');
        }
        if (provData.staff?.uid && !resolvedUid) {
          resolvedUid = provData.staff.uid;
        }
        if (provData.credentials) {
          provisionedItem = {
            adminId: provData.staff?.adminId || resolvedUid || cleanEmail,
            uid: resolvedUid,
            email: provData.credentials.email,
            username: provData.credentials.username,
            displayName: resolvedName,
            phone: resolvedPhone,
            role,
            permissions,
            password: provData.credentials.password,
            transactionPin: provData.credentials.transactionPin,
            passwordUpdatedAt: provData.staff?.passwordUpdatedAt,
            pinUpdatedAt: provData.staff?.pinUpdatedAt,
            shareMessage: provData.credentials.shareMessage,
          };
        }

        await addAdminMember({
          email: cleanEmail,
          uid: resolvedUid,
          displayName: resolvedName,
          role,
          permissions,
          addedByEmail: currentAdminEmail,
        });
        onNotify(`Created Admin ${resolvedName} with random login credentials.`);
      }

      await loadStaffVault();
      resetForm();
      if (provisionedItem) {
        setReviewModalItem(provisionedItem);
        setRevealVaultPassword(true);
        setRevealVaultPin(true);
      }
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to save administrator.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenReviewCredentials = async (member: AdminMemberRecord) => {
    const key = member.email.toLowerCase();
    const existing = vaultMap[key];
    setResetCustomPassword('');
    setResetCustomPin('');
    setRevealVaultPassword(false);
    setRevealVaultPin(false);

    if (existing) {
      setReviewModalItem(existing);
      return;
    }

    // Member exists in Firestore `admins` without a server-vault entry yet — open modal with option to generate credentials
    const matchedUser = knownUsers.find((u) => u.email.toLowerCase() === key);
    setReviewModalItem({
      adminId: member.adminId,
      uid: member.uid,
      email: member.email,
      username: matchedUser?.username || member.email.split('@')[0],
      displayName: member.displayName,
      phone: matchedUser?.phone || '',
      role: member.role === 'admin_1' ? 'admin_1' : 'admin',
      permissions: member.permissions,
      password: null,
      transactionPin: null,
      shareMessage: `3XHUB Admin Account\nName: ${member.displayName}\nEmail: ${member.email}`,
    });
  };

  const handleResetStaffCredentials = async (options: {
    resetPassword?: boolean;
    resetPin?: boolean;
    regenerateUsername?: boolean;
  }) => {
    if (!reviewModalItem) return;
    setVaultBusy(true);
    try {
      const res = await apiFetch('/api/admin/staff/reset-credentials', {
        method: 'POST',
        body: JSON.stringify({
          email: reviewModalItem.email,
          uid: reviewModalItem.uid,
          displayName: reviewModalItem.displayName,
          phone: reviewModalItem.phone,
          role: reviewModalItem.role,
          permissions: reviewModalItem.permissions,
          resetPassword: Boolean(options.resetPassword),
          resetPin: Boolean(options.resetPin),
          regenerateUsername: Boolean(options.regenerateUsername),
          customPassword: options.resetPassword ? resetCustomPassword.trim() : undefined,
          customPin: options.resetPin ? resetCustomPin.replace(/\D/g, '').slice(0, 4) : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        credentials?: StaffCredentialVaultItem;
      };
      if (!res.ok || !data.ok || !data.credentials) {
        throw new Error(data.error || 'Could not reset admin credentials.');
      }

      const updated: StaffCredentialVaultItem = {
        ...reviewModalItem,
        ...data.credentials,
      };
      setReviewModalItem(updated);
      setVaultMap((prev) => ({
        ...prev,
        [updated.email.toLowerCase()]: updated,
      }));
      setResetCustomPassword('');
      setResetCustomPin('');
      if (options.resetPassword) setRevealVaultPassword(true);
      if (options.resetPin) setRevealVaultPin(true);

      const actionLabel = options.resetPassword
        ? 'RESET_ADMIN_PASSWORD'
        : options.resetPin
          ? 'RESET_ADMIN_PIN'
          : 'RESET_ADMIN_USERNAME';
      await writeAuditLog({
        adminEmail: currentAdminEmail,
        adminUid: currentAdminUid,
        actionType: actionLabel,
        targetId: updated.uid || updated.email,
        details: `Updated ${options.resetPassword ? 'password' : options.resetPin ? '4-digit transaction PIN' : 'username'} for Admin ${updated.email} (@${updated.username})`,
      });
      onNotify(`Updated Admin credentials for ${updated.displayName}. Ready to resend.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Credential update failed.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteMember) return;
    setBusy(true);
    try {
      await apiFetch('/api/admin/staff/revoke', {
        method: 'POST',
        body: JSON.stringify({ email: confirmDeleteMember.email }),
      }).catch(() => null);

      await deleteAdminMember({
        member: confirmDeleteMember,
        actorEmail: currentAdminEmail,
        actorUid: currentAdminUid,
      });
      setVaultMap((prev) => {
        const clone = { ...prev };
        delete clone[confirmDeleteMember.email.toLowerCase()];
        return clone;
      });
      onNotify(`Revoked Admin access for ${confirmDeleteMember.email}`);
      setConfirmDeleteMember(null);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Failed to revoke admin.');
    } finally {
      setBusy(false);
    }
  };

  const isProtectedSuperAdmin = (member: AdminMemberRecord) =>
    member.email.toLowerCase() === SUPER_ADMIN_EMAIL ||
    member.role === 'super_admin' ||
    Boolean(currentAdminUid && (member.uid === currentAdminUid || member.adminId === currentAdminUid));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
            <UserCog className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Admin Team &amp; Access Control</h1>
            <p className="text-xs text-slate-400">
              Provision Staff Admins with auto-generated random usernames, passwords &amp; PINs, then review or resend anytime.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold">
          <ShieldCheck className="w-4 h-4" />
          {admins.length + 1} Active Admins
        </span>
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        {/* Add / Edit Admin Form */}
        <div className="lg:col-span-5 p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-bold text-white">
                {editingMember ? `Edit Admin: ${editingMember.email}` : 'Add New Admin'}
              </h3>
            </div>
            {editingMember && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel Edit
              </button>
            )}
          </div>

          {!isSuperAdmin ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>Only the Super Admin can add, modify, or revoke administrator accounts.</span>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              {knownUsers.length > 0 && !editingMember && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Quick-Pick Registered User (Optional)
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => handleSelectExistingUser(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                  >
                    <option value="">-- Pick an existing registered user --</option>
                    {knownUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Admin Email *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@3xhub.ng"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Firebase UID (Auto-matched if registered)
                  </label>
                  <input
                    type="text"
                    value={uid}
                    onChange={(e) => setUid(e.target.value)}
                    placeholder="Optional Firebase UID"
                    className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Staff Name"
                    className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              {/* Auto-Generated Random Username, Password & Transaction PIN Box */}
              <div className="p-3.5 rounded-xl bg-[#070D1B] border border-sky-400/25 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-300">
                    <KeyRound className="w-3.5 h-3.5" />
                    Admin Login Credentials (Random / Custom)
                  </span>
                  <button
                    type="button"
                    disabled={generatingPreview}
                    onClick={() => void handleGenerateRandomCredentials(displayName, email, 'all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[10px] font-bold text-sky-200 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className={`w-3 h-3 ${generatingPreview ? 'animate-spin' : ''}`} />
                    Generate All Random
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-semibold text-slate-400">
                        Username (Auto if blank)
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void handleGenerateRandomCredentials(displayName, email, 'username')
                        }
                        className="text-[10px] font-bold text-sky-400 hover:text-sky-300 cursor-pointer"
                      >
                        Random
                      </button>
                    </div>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 24))}
                      placeholder="adm_staff_4829"
                      className="w-full px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-semibold text-slate-400">
                        Password (Auto if blank)
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void handleGenerateRandomCredentials(displayName, email, 'password')
                        }
                        className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        Random
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showFormPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Auto strong password"
                        className="w-full pl-3 pr-8 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowFormPassword((v) => !v)}
                        aria-label={showFormPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showFormPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-semibold text-slate-400">
                        4-Digit Transaction PIN
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void handleGenerateRandomCredentials(displayName, email, 'pin')
                        }
                        className="text-[10px] font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                      >
                        Random PIN
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={transactionPin}
                      onChange={(e) => setTransactionPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="Auto 4-digit PIN"
                      className="w-full px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                      WhatsApp / Phone (For Resend)
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="08012345678"
                      className="w-full px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Leave blank to auto-generate a secure random username, password &amp; PIN. You can review, reset, or resend them anytime from the Admin list.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Admin Role
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'admin' | 'admin_1')}
                  className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                >
                  <option value="admin">Admin (Standard Staff Access)</option>
                  <option value="admin_1">Admin 1 (Senior Operations)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
                  Permissions
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {ADMIN_PERMISSION_OPTIONS.map((opt) => {
                    const checked = permissions.includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition ${
                          checked
                            ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                            : 'bg-[#070D1B] border-white/10 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePermission(opt.id)}
                          className="accent-sky-400"
                        />
                        <span className="truncate">{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {err && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl px-3 py-2">
                  {err}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                {busy
                  ? 'Saving Admin...'
                  : editingMember
                    ? 'Save Admin Changes'
                    : 'Grant Admin Access & Generate Login'}
              </button>
            </form>
          )}
        </div>

        {/* Admins Directory */}
        <div className="lg:col-span-7 space-y-3">
          {/* Primary Super Admin Protected Card */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-sky-500/15 via-[#0D1629] to-emerald-500/10 border border-sky-400/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-sky-400/20 border border-sky-400/40 text-sky-300 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-extrabold text-white truncate">Primary Super Admin</p>
                  <span className="px-2 py-0.5 rounded-md bg-sky-400/20 border border-sky-400/40 text-[10px] font-extrabold text-sky-200 uppercase">
                    Protected
                  </span>
                </div>
                <p className="text-xs text-slate-300 truncate">{SUPER_ADMIN_EMAIL}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300">
              <Lock className="w-3.5 h-3.5 text-sky-400" />
              Self-deletion disabled
            </span>
          </div>

          {admins.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
              No additional Staff Admins added yet. Use the form on the left to create an Admin with auto-generated random username &amp; password.
            </div>
          ) : (
            admins.map((member) => {
              const protectedSuper = isProtectedSuperAdmin(member);
              const vaultRec = vaultMap[member.email.toLowerCase()];
              return (
                <div
                  key={member.adminId}
                  className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-white truncate">{member.displayName}</p>
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.07] border border-white/10 text-[10px] font-bold text-sky-300 uppercase">
                        {member.role}
                      </span>
                      {vaultRec?.username && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-[10px] font-mono font-bold text-amber-200">
                          @{vaultRec.username}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 truncate">
                      {member.email}
                      {member.uid ? ` · UID: ${member.uid.slice(0, 12)}...` : ''}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {member.permissions.map((perm) => (
                        <span
                          key={perm}
                          className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-400/20 text-[10px] font-semibold text-emerald-300"
                        >
                          {perm.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  </div>

                  {isSuperAdmin && !protectedSuper && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleOpenReviewCredentials(member)}
                        title="Review Password, Username & PIN / Resend"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-bold text-amber-200 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Review &amp; Resend
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMember(member);
                          setEmail(member.email);
                          setUid(member.uid);
                          setDisplayName(member.displayName);
                          setPhone(vaultRec?.phone || '');
                          setUsername(vaultRec?.username || '');
                          setPassword('');
                          setTransactionPin('');
                          setRole(member.role === 'admin_1' ? 'admin_1' : 'admin');
                          setPermissions(member.permissions);
                        }}
                        title="Edit Admin"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-sky-400" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMember(member)}
                        title="Delete & Revoke Admin"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-bold text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Super Admin Staff Credential Review, Reset & Resend Modal */}
      {reviewModalItem && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0D1629] border border-sky-400/35 p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-white truncate">
                    Admin Credentials Vault
                  </h3>
                  <p className="text-xs text-slate-400 truncate">
                    {reviewModalItem.displayName} · {reviewModalItem.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReviewModalItem(null)}
                aria-label="Close credentials modal"
                className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Credential Summary Card */}
            <div className="p-4 rounded-xl bg-[#070D1B] border border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400 font-semibold">Username</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-sky-300">
                    @{reviewModalItem.username}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(reviewModalItem.username, 'Username')}
                    className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                    title="Copy Username"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs border-t border-white/5 pt-2.5">
                <span className="text-slate-400 font-semibold">Password</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-emerald-300">
                    {reviewModalItem.password
                      ? revealVaultPassword
                        ? reviewModalItem.password
                        : '••••••••••••'
                      : 'Not generated yet'}
                  </span>
                  {reviewModalItem.password && (
                    <>
                      <button
                        type="button"
                        onClick={() => setRevealVaultPassword((v) => !v)}
                        className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                        title={revealVaultPassword ? 'Hide Password' : 'Reveal Password'}
                      >
                        {revealVaultPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(reviewModalItem.password || '', 'Password')
                        }
                        className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                        title="Copy Password"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs border-t border-white/5 pt-2.5">
                <span className="text-slate-400 font-semibold">4-Digit Transaction PIN</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-amber-300">
                    {reviewModalItem.transactionPin
                      ? revealVaultPin
                        ? reviewModalItem.transactionPin
                        : '••••'
                      : 'Not issued yet'}
                  </span>
                  {reviewModalItem.transactionPin && (
                    <>
                      <button
                        type="button"
                        onClick={() => setRevealVaultPin((v) => !v)}
                        className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                        title={revealVaultPin ? 'Hide PIN' : 'Reveal PIN'}
                      >
                        {revealVaultPin ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(reviewModalItem.transactionPin || '', 'Transaction PIN')
                        }
                        className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                        title="Copy PIN"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Reset / Regenerate Controls */}
            <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Reset &amp; Regenerate Credentials
              </p>

              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={resetCustomPassword}
                  onChange={(e) => setResetCustomPassword(e.target.value)}
                  placeholder="Optional custom password"
                  className="px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleResetStaffCredentials({ resetPassword: true })}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-bold text-sky-200 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaultBusy ? 'animate-spin' : ''}`} />
                  {resetCustomPassword.trim() ? 'Set Password' : 'New Random Password'}
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={resetCustomPin}
                  onChange={(e) => setResetCustomPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Optional 4-digit PIN"
                  className="px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs font-mono text-white outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleResetStaffCredentials({ resetPin: true })}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-xs font-bold text-amber-200 cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {resetCustomPin.length === 4 ? 'Set 4-Digit PIN' : 'New Random PIN'}
                </button>
              </div>

              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleResetStaffCredentials({ regenerateUsername: true })}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                Generate New Random Username
              </button>
            </div>

            {/* Resend Actions */}
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Resend to Admin
              </p>
              <div className="grid sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(reviewModalItem.shareMessage, 'Full Admin Login Message')
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy All
                </button>
                <a
                  href={`https://wa.me/${formatWhatsAppPhone(reviewModalItem.phone)}?text=${encodeURIComponent(reviewModalItem.shareMessage)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-bold text-xs"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </a>
                <a
                  href={`mailto:${encodeURIComponent(reviewModalItem.email)}?subject=${encodeURIComponent('Your 3XHUB Admin Login Credentials')}&body=${encodeURIComponent(reviewModalItem.shareMessage)}`}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-slate-100 font-bold text-xs"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Email
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Deleting / Revoking Admin */}
      {confirmDeleteMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0D1629] border border-rose-500/35 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/30 text-rose-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete / Revoke Admin?</h3>
                <p className="text-xs text-slate-400">
                  {confirmDeleteMember.displayName || confirmDeleteMember.email} ({confirmDeleteMember.email}) will immediately lose Admin Dashboard permissions and be reset to a standard user.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteMember(null)}
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Revoking...' : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. Service & Product Visibility / Suspension Controls
// ============================================================================
interface KnownPortalUserOption {
  id: string;
  name: string;
  email: string;
  phone?: string;
}

interface AdminServiceControlsProps {
  controls: Record<string, ServiceControlRecord>;
  knownUsers?: KnownPortalUserOption[];
  adminEmail: string;
  onNotify: (msg: string) => void;
}

export function AdminServiceControls({
  controls,
  knownUsers = [],
  adminEmail,
  onNotify,
}: AdminServiceControlsProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        status: ServiceVisibilityStatus;
        suspendMessage: string;
        allowedUserIds: string[];
      }
    >
  >({});
  const [openPickerId, setOpenPickerId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [manualIdInput, setManualIdInput] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const categories = ['All', 'VTU & Digital', 'NIN & Identity', 'BVN Services', 'CAC & Legal', 'Tools & Lookups'];

  const knownUserLookup = useMemo(() => {
    const byId = new Map<string, KnownPortalUserOption>();
    for (const u of knownUsers) {
      byId.set(u.id.trim().toLowerCase(), u);
      if (u.email && u.email !== '—') {
        byId.set(u.email.trim().toLowerCase(), u);
      }
    }
    return byId;
  }, [knownUsers]);

  const getEffectiveDraft = (serviceId: string) => {
    if (drafts[serviceId]) return drafts[serviceId];
    const cfg = controls[serviceId];
    const rawIds =
      cfg?.allowedUserIds && cfg.allowedUserIds.length > 0
        ? cfg.allowedUserIds
        : cfg?.allowedUsers || [];
    return {
      status: cfg?.status || ('active' as ServiceVisibilityStatus),
      suspendMessage: cfg?.suspendMessage ?? cfg?.suspendReason ?? '',
      allowedUserIds: Array.from(new Set(rawIds.map((x) => x.trim()).filter(Boolean))),
    };
  };

  const patchDraft = (
    serviceId: string,
    patch: Partial<{
      status: ServiceVisibilityStatus;
      suspendMessage: string;
      allowedUserIds: string[];
    }>
  ) => {
    const current = getEffectiveDraft(serviceId);
    setDrafts((prev) => ({
      ...prev,
      [serviceId]: { ...current, ...patch },
    }));
  };

  const toggleAllowedUser = (serviceId: string, userId: string) => {
    const current = getEffectiveDraft(serviceId);
    const key = userId.trim().toLowerCase();
    const exists = current.allowedUserIds.some((entry) => entry.trim().toLowerCase() === key);
    const nextIds = exists
      ? current.allowedUserIds.filter((entry) => entry.trim().toLowerCase() !== key)
      : [...current.allowedUserIds, userId.trim()].slice(0, 200);
    patchDraft(serviceId, { allowedUserIds: nextIds });
  };

  const addManualAllowedUser = (serviceId: string) => {
    const trimmed = manualIdInput.trim();
    if (trimmed.length < 3) return;
    const current = getEffectiveDraft(serviceId);
    const key = trimmed.toLowerCase();
    if (!current.allowedUserIds.some((entry) => entry.trim().toLowerCase() === key)) {
      patchDraft(serviceId, {
        allowedUserIds: [...current.allowedUserIds, trimmed].slice(0, 200),
      });
    }
    setManualIdInput('');
  };

  const handleSave = async (serviceId: string, name: string, category: string) => {
    const d = getEffectiveDraft(serviceId);
    setSavingId(serviceId);
    try {
      await saveServiceControl({
        serviceId,
        name,
        category,
        status: d.status,
        suspendMessage: d.suspendMessage,
        allowedUserIds: d.allowedUserIds,
        adminEmail,
      });
      setOpenPickerId((prev) => (prev === serviceId ? null : prev));
      onNotify(
        `Saved "${name}" (${d.status.toUpperCase()}${
          d.allowedUserIds.length > 0 ? ` · ${d.allowedUserIds.length} allowed` : ''
        }).`
      );
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Failed to save service control.');
    } finally {
      setSavingId(null);
    }
  };

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CONTROLLED_SERVICE_CATALOG.filter((svc) => {
      if (categoryFilter !== 'All' && svc.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        svc.id.toLowerCase().includes(q) ||
        svc.category.toLowerCase().includes(q)
      );
    });
  }, [search, categoryFilter]);

  const filteredPickerUsers = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return knownUsers.slice(0, 60);
    return knownUsers
      .filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [knownUsers, pickerSearch]);

  const counts = useMemo(() => {
    let active = 0;
    let hidden = 0;
    let suspended = 0;
    for (const svc of CONTROLLED_SERVICE_CATALOG) {
      const st = controls[svc.id]?.status || 'active';
      if (st === 'hidden') hidden += 1;
      else if (st === 'suspended') suspended += 1;
      else active += 1;
    }
    return { active, hidden, suspended };
  }, [controls]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Services &amp; Products Visibility</h1>
            <p className="text-xs text-slate-400">
              Global rules apply to everyone by default. Add per-user exceptions (Allowed Users) to bypass Hidden or Suspended restrictions for selected accounts.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300">
            {counts.active} Active
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300">
            {counts.suspended} Suspended
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-500/20 text-slate-300">
            {counts.hidden} Hidden
          </span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0D1629] border border-white/10">
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-sky-400 text-slate-950'
                  : 'bg-white/[0.05] text-slate-300 hover:bg-white/10'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search services..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          />
        </div>
      </div>

      {/* Services Grid */}
      <div className="grid md:grid-cols-2 gap-3.5">
        {filteredCatalog.map((svc) => {
          const draft = getEffectiveDraft(svc.id);
          const isSaving = savingId === svc.id;
          const isPickerOpen = openPickerId === svc.id;
          const allowedCount = draft.allowedUserIds.length;
          return (
            <div
              key={svc.id}
              className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-sky-400 truncate">
                    {svc.category} · {svc.id}
                  </p>
                  <h3 className="text-sm font-bold text-white truncate">{svc.name}</h3>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {allowedCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-500/15 border border-sky-400/30 text-sky-300">
                      {allowedCount} Allowed
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                      draft.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : draft.status === 'suspended'
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-slate-500/20 text-slate-300'
                    }`}
                  >
                    {draft.status}
                  </span>
                </div>
              </div>

              {/* 3-State Selector */}
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#070D1B]">
                <button
                  type="button"
                  onClick={() => patchDraft(svc.id, { status: 'active' })}
                  className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    draft.status === 'active'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => patchDraft(svc.id, { status: 'suspended' })}
                  className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    draft.status === 'suspended'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  Suspend
                </button>
                <button
                  type="button"
                  onClick={() => patchDraft(svc.id, { status: 'hidden' })}
                  className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    draft.status === 'hidden'
                      ? 'bg-slate-300 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  Hide
                </button>
              </div>

              {/* Suspend Reason / Comment */}
              {draft.status === 'suspended' && (
                <div>
                  <label className="block text-[10px] font-semibold text-amber-300 mb-1">
                    Suspend Reason / Comment (Shown when blocked users tap this service)
                  </label>
                  <input
                    type="text"
                    maxLength={280}
                    value={draft.suspendMessage}
                    onChange={(e) => patchDraft(svc.id, { suspendMessage: e.target.value })}
                    placeholder="e.g., Under maintenance — service will resume shortly"
                    className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-amber-400/30 text-xs text-white outline-none focus:border-amber-400"
                  />
                </div>
              )}

              {/* Allowed Users (Exceptions) Multi-Select Searchable Picker */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isPickerOpen) {
                      setOpenPickerId(null);
                    } else {
                      setOpenPickerId(svc.id);
                      setPickerSearch('');
                      setManualIdInput('');
                    }
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 hover:border-sky-400/40 text-xs transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 text-slate-200 font-semibold truncate">
                    <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="truncate">Allowed Users (Exceptions)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-bold text-sky-300">
                      {allowedCount} Allowed
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                        isPickerOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {/* Selected Exception Chips */}
                {allowedCount > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {draft.allowedUserIds.slice(0, 8).map((id) => {
                      const matched = knownUserLookup.get(id.toLowerCase());
                      const display = matched
                        ? `${matched.name} (${matched.email !== '—' ? matched.email : matched.id.slice(0, 8)})`
                        : id;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/25 text-[10px] text-sky-200 max-w-full"
                        >
                          <span className="truncate max-w-[170px]">{display}</span>
                          <button
                            type="button"
                            onClick={() => toggleAllowedUser(svc.id, id)}
                            aria-label={`Remove ${display}`}
                            className="text-sky-300 hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                    {allowedCount > 8 && (
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] text-slate-300">
                        +{allowedCount - 8} more
                      </span>
                    )}
                  </div>
                )}

                {isPickerOpen && (
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-sky-400/30 space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder="Search user name, email, phone, or UID..."
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/10 text-[11px] text-white outline-none focus:border-sky-400"
                      />
                    </div>

                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {filteredPickerUsers.length === 0 ? (
                        <p className="text-[11px] text-slate-400 text-center py-2">
                          No matching registered users found.
                        </p>
                      ) : (
                        filteredPickerUsers.map((u) => {
                          const keyLower = u.id.trim().toLowerCase();
                          const emailLower = u.email && u.email !== '—' ? u.email.trim().toLowerCase() : '';
                          const isChecked = draft.allowedUserIds.some((entry) => {
                            const e = entry.trim().toLowerCase();
                            return e === keyLower || (emailLower && e === emailLower);
                          });
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => toggleAllowedUser(svc.id, u.id)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] transition cursor-pointer ${
                                isChecked
                                  ? 'bg-sky-500/20 border border-sky-400/35 text-white'
                                  : 'bg-white/[0.03] hover:bg-white/[0.08] border border-transparent text-slate-300'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-semibold truncate">{u.name}</p>
                                <p className="text-[10px] text-slate-400 truncate">
                                  {u.email !== '—' ? u.email : u.id}
                                </p>
                              </div>
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                                  isChecked
                                    ? 'bg-sky-400 border-sky-400 text-slate-950'
                                    : 'border-white/25'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3" strokeWidth={3} />}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {/* Optional direct UID entry */}
                    <div className="flex items-center gap-1.5 pt-1.5 border-t border-white/10">
                      <input
                        type="text"
                        value={manualIdInput}
                        onChange={(e) => setManualIdInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addManualAllowedUser(svc.id);
                          }
                        }}
                        placeholder="Add UID manually..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/10 text-[11px] text-white outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() => addManualAllowedUser(svc.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 text-[11px] font-bold cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave(svc.id, svc.name, svc.category)}
                className="w-full py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-sky-200 text-xs font-bold transition cursor-pointer disabled:opacity-60"
              >
                {isSaving ? 'Saving...' : 'Apply Service Setting'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 3. Manual Review Workflow Queue (CAC, NIN Modification, BVN Modification)
// ============================================================================
interface AdminManualReviewQueueProps {
  requests: ManualReviewRequestRecord[];
  adminEmail: string;
  onNotify: (msg: string) => void;
}

export function AdminManualReviewQueue({
  requests,
  adminEmail,
  onNotify,
}: AdminManualReviewQueueProps) {
  const { showSuccess } = useSuccessModal();
  const [statusFilter, setStatusFilter] = useState<'All' | ReviewRequestStatus>('All');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        status: ReviewRequestStatus;
        adminComment: string;
        resultDownloadURL: string;
        resultStoragePath: string;
        resultFileName: string;
      }
    >
  >({});
  const [uploadPct, setUploadPct] = useState<Record<string, number>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const getDraft = (req: ManualReviewRequestRecord) =>
    drafts[req.requestId] || {
      status: req.status,
      adminComment: req.adminComment,
      resultDownloadURL: req.resultDownloadURL,
      resultStoragePath: req.resultStoragePath,
      resultFileName: req.resultFileName,
    };

  const patchDraft = (
    req: ManualReviewRequestRecord,
    patch: Partial<{
      status: ReviewRequestStatus;
      adminComment: string;
      resultDownloadURL: string;
      resultStoragePath: string;
      resultFileName: string;
    }>
  ) => {
    const cur = getDraft(req);
    setDrafts((prev) => ({ ...prev, [req.requestId]: { ...cur, ...patch } }));
  };

  const handleUploadResult = async (req: ManualReviewRequestRecord, file: File) => {
    setUploadPct((prev) => ({ ...prev, [req.requestId]: 5 }));
    try {
      const uploaded = await uploadReviewResultFileToStorage({
        file,
        requestReference: req.reference,
        onProgress: (pct) => setUploadPct((prev) => ({ ...prev, [req.requestId]: pct })),
      });
      patchDraft(req, {
        resultDownloadURL: uploaded.downloadURL,
        resultStoragePath: uploaded.storagePath,
        resultFileName: uploaded.fileName,
        status: 'Completed / Released',
      });
      onNotify(`Uploaded result "${uploaded.fileName}" to Firebase Storage. Click Save & Release to notify user.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Failed to upload result file.');
    } finally {
      setUploadPct((prev) => {
        const copy = { ...prev };
        delete copy[req.requestId];
        return copy;
      });
    }
  };

  const handleSaveRelease = async (req: ManualReviewRequestRecord) => {
    const d = getDraft(req);
    setSavingId(req.requestId);
    try {
      await updateReviewRequestByAdmin({
        request: req,
        status: d.status,
        adminComment: d.adminComment,
        resultDownloadURL: d.resultDownloadURL,
        resultStoragePath: d.resultStoragePath,
        resultFileName: d.resultFileName,
        adminEmail,
      });
      onNotify(`Updated ${req.reference} -> ${d.status}`);
      showSuccess({
        title: 'Submission Updated Successfully!',
        message: `Submission ${req.reference} (${req.serviceTitle}) has been updated to "${d.status}".`,
        reference: req.reference,
        amount: Number(req.fee || 0),
        serviceId: req.serviceId || 'admin_review',
        serviceName: req.serviceTitle || 'Submission Release',
        theme: 'emerald',
        statusLabel: d.status,
        dateLabel: new Date().toLocaleString(),
        details: [
          { label: 'User', value: req.userName || req.userEmail || 'User' },
          { label: 'Status', value: d.status },
          ...(d.adminComment ? [{ label: 'Admin Note', value: d.adminComment }] : []),
        ],
        primaryButtonLabel: 'View Receipt',
        secondaryButtonLabel: 'Continue',
        backToHomeLabel: 'Close',
        onBackToHome: () => {},
      });
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Failed to update review request.');
    } finally {
      setSavingId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.reference.toLowerCase().includes(q) ||
        r.userName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        r.serviceTitle.toLowerCase().includes(q) ||
        r.targetIdentity.toLowerCase().includes(q) ||
        r.details.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, search]);

  const statusBadgeClass = (status: ReviewRequestStatus) => {
    if (status === 'Completed / Released') return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30';
    if (status === 'Rejected') return 'bg-rose-500/15 text-rose-300 border-rose-400/30';
    if (status === 'Action Required') return 'bg-amber-500/15 text-amber-300 border-amber-400/30';
    if (status === 'In Progress') return 'bg-sky-500/15 text-sky-300 border-sky-400/30';
    return 'bg-purple-500/15 text-purple-300 border-purple-400/30';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#0D1629] border border-white/10">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['All', ...REVIEW_REQUEST_STATUSES] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                statusFilter === st
                  ? 'bg-sky-400 text-slate-950'
                  : 'bg-white/[0.05] text-slate-300 hover:bg-white/10'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference, user, CAC/NIN/BVN..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
          No manual review requests in Firestore yet for this filter. Newly submitted CAC, NIN Modification, and BVN Modification orders appear here automatically in real time.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((req) => {
            const draft = getDraft(req);
            const pct = uploadPct[req.requestId];
            const isSaving = savingId === req.requestId;
            return (
              <div
                key={req.requestId}
                className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-sky-300">{req.reference}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${statusBadgeClass(req.status)}`}
                      >
                        {req.status}
                      </span>
                      <span className="text-slate-400">· {req.createdAtLabel}</span>
                    </div>
                    <h3 className="text-base font-bold text-white">{req.serviceTitle}</h3>
                    <p className="text-xs text-slate-300">
                      User: <strong className="text-white">{req.userName}</strong> ({req.userEmail || req.userId})
                    </p>
                    {req.targetIdentity && (
                      <p className="text-xs font-mono text-emerald-300">
                        Target: {req.targetIdentity}
                      </p>
                    )}
                    <p className="text-xs text-slate-300 whitespace-pre-wrap break-words bg-[#070D1B] border border-white/10 rounded-xl p-3 mt-1">
                      {req.details}
                    </p>
                    {req.attachments.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {req.attachments.map((att, idx) =>
                          att.downloadURL ? (
                            <a
                              key={`${req.requestId}-att-${idx}`}
                              href={att.downloadURL}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-semibold text-sky-200"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              {att.label || att.fileName}
                            </a>
                          ) : null
                        )}
                      </div>
                    )}
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-xs font-extrabold text-emerald-300 tabular-nums shrink-0">
                    ₦{req.fee.toLocaleString()}
                  </span>
                </div>

                {/* Admin Review & Result Release Controls */}
                <div className="grid md:grid-cols-12 gap-3 pt-3 border-t border-white/10">
                  <div className="md:col-span-4 space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Update Review Status
                    </label>
                    <select
                      value={draft.status}
                      onChange={(e) =>
                        patchDraft(req, { status: e.target.value as ReviewRequestStatus })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                    >
                      {REVIEW_REQUEST_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    {/* Upload Result File to Firebase Storage */}
                    <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-bold text-emerald-200 cursor-pointer transition">
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {typeof pct === 'number'
                          ? `Uploading ${pct}%...`
                          : draft.resultDownloadURL
                            ? 'Replace Released Result (PDF/Img)'
                            : 'Upload Final Result (PDF/Image)'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadResult(req, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {draft.resultDownloadURL && (
                      <a
                        href={draft.resultDownloadURL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-300 hover:underline"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        Attached: {draft.resultFileName || 'Released Document'}
                      </a>
                    )}
                  </div>

                  <div className="md:col-span-5 space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Admin Comment / Note (Visible directly in user&apos;s service panel)
                    </label>
                    <textarea
                      rows={3}
                      value={draft.adminComment}
                      onChange={(e) => patchDraft(req, { adminComment: e.target.value })}
                      placeholder="Write a clear status update, instructions, or completion note for the user..."
                      className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="md:col-span-3 flex flex-col justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSaving || typeof pct === 'number'}
                      onClick={() => void handleSaveRelease(req)}
                      className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <ClipboardCheck className="w-4 h-4" />
                      {isSaving ? 'Saving...' : 'Save & Release'}
                    </button>
                    {req.reviewedBy && (
                      <p className="text-[10px] text-slate-400 text-center truncate">
                        Last updated by {req.reviewedBy}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. Immutable Security Audit Logs Viewer
// ============================================================================
interface AdminSecurityAuditLogsProps {
  logs: SecurityAuditLogRecord[];
}

export function AdminSecurityAuditLogs({ logs }: AdminSecurityAuditLogsProps) {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'super_admin' | 'admin' | 'user'>('ALL');
  const [dateFilter, setDateFilter] = useState('');

  const actionTypes = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) set.add(l.action || l.actionType);
    return ['ALL', ...Array.from(set).sort()];
  }, [logs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      const actionVal = l.action || l.actionType;
      if (actionFilter !== 'ALL' && actionVal !== actionFilter) return false;
      if (roleFilter !== 'ALL' && l.actorRole !== roleFilter) return false;
      if (dateFilter && l.dateKey !== dateFilter) return false;
      if (!q) return true;
      return (
        (l.actorEmail || l.adminEmail).toLowerCase().includes(q) ||
        (l.actorName || '').toLowerCase().includes(q) ||
        actionVal.toLowerCase().includes(q) ||
        (l.referenceId || l.targetId).toLowerCase().includes(q) ||
        (l.summary || l.details).toLowerCase().includes(q)
      );
    });
  }, [logs, search, actionFilter, roleFilter, dateFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-white">Real-Time Audit Logs</h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-bold text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Immutable Firestore audit trail of user, Admin, and Super Admin actions ({logs.length} events · newest first).
            </p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3.5 rounded-2xl bg-[#0D1629] border border-white/10">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search email, name, ref..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          />
        </div>
        <div className="relative">
          <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <select
            aria-label="Filter audit logs by action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          >
            {actionTypes.map((t) => (
              <option key={t} value={t}>
                {t === 'ALL' ? 'All Actions' : t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <select
            aria-label="Filter audit logs by role"
            value={roleFilter}
            onChange={(e) =>
              setRoleFilter(e.target.value as 'ALL' | 'super_admin' | 'admin' | 'user')
            }
            className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          >
            <option value="ALL">All Roles</option>
            <option value="super_admin">Super Admin</option>
            <option value="admin">Admin</option>
            <option value="user">User</option>
          </select>
        </div>
        <div className="relative flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="date"
            aria-label="Filter audit logs by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
          />
          {dateFilter && (
            <button
              type="button"
              onClick={() => setDateFilter('')}
              className="p-2 rounded-lg bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              title="Clear Date"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
          No audit log entries match the current filter.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((log) => {
            const roleBadgeClass =
              log.actorRole === 'super_admin'
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                : log.actorRole === 'admin'
                  ? 'bg-indigo-500/15 border-indigo-400/35 text-indigo-300'
                  : 'bg-white/5 border-white/15 text-slate-300';
            const roleLabel =
              log.actorRole === 'super_admin'
                ? 'Super Admin'
                : log.actorRole === 'admin'
                  ? 'Admin'
                  : 'User';
            return (
              <div
                key={log.logId}
                className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-[10px] font-extrabold text-sky-300 font-mono">
                      {log.action || log.actionType}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${roleBadgeClass}`}>
                      {roleLabel}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                        log.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {log.status}
                    </span>
                    <span className="text-white font-semibold truncate">
                      {log.actorName ? `${log.actorName} (${log.actorEmail || log.adminEmail})` : log.actorEmail || log.adminEmail}
                    </span>
                    {(log.referenceId || log.targetId) && (
                      <span className="text-slate-400 font-mono text-[11px] break-all">
                        Ref: {log.referenceId || log.targetId}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-300 break-words">{log.summary || log.details}</p>
                </div>
                <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                  {log.createdAtLabel}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 5. Broadcast Pop-ups & Notifications Manager (Image, Text, Image + Text)
// ============================================================================
interface AdminBroadcastPopupsProps {
  notifications: BroadcastNotificationRecord[];
  adminEmail: string;
  onNotify: (msg: string) => void;
}

export function AdminBroadcastPopups({
  notifications,
  adminEmail,
  onNotify,
}: AdminBroadcastPopupsProps) {
  const [format, setFormat] = useState<BroadcastFormat>('image_text');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetType, setTargetType] = useState<'all' | 'targeted'>('all');
  const [targetUsersText, setTargetUsersText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imageStoragePath, setImageStoragePath] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const handleImagePick = async (file: File) => {
    setErr('');
    setUploadPct(5);
    try {
      const uploaded = await uploadBroadcastImageToStorage({
        file,
        onProgress: (pct) => setUploadPct(pct),
      });
      setImageUrl(uploaded.downloadURL);
      setImageStoragePath(uploaded.storagePath);
      onNotify('Broadcast banner image uploaded to Firebase Storage.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to upload image.');
    } finally {
      setUploadPct(null);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const targetUsers = targetUsersText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await createBroadcastNotification({
        format,
        title,
        message,
        imageUrl: format === 'text' ? '' : imageUrl,
        imageStoragePath: format === 'text' ? '' : imageStoragePath,
        targetType,
        targetUsers,
        adminEmail,
      });
      setTitle('');
      setMessage('');
      setImageUrl('');
      setImageStoragePath('');
      setTargetUsersText('');
      onNotify('Broadcast pop-up published live!');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to publish broadcast pop-up.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-12 gap-5">
        {/* Composer */}
        <form
          onSubmit={(e) => void handlePublish(e)}
          className="lg:col-span-5 p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3.5"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-sky-400" />
            <div>
              <h3 className="text-base font-bold text-white">Create Broadcast Pop-up</h3>
              <p className="text-[11px] text-slate-400">
                Displays as a live modal pop-up to all or targeted users.
              </p>
            </div>
          </div>

          {/* 3 Formats */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#070D1B]">
            {(
              [
                { id: 'image', label: 'Image Only', icon: ImageIcon },
                { id: 'text', label: 'Text Only', icon: FileText },
                { id: 'image_text', label: 'Image + Text', icon: Layers },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id)}
                  className={`inline-flex items-center justify-center gap-1 py-2 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    format === opt.id
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Audience */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070D1B]">
            <button
              type="button"
              onClick={() => setTargetType('all')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                targetType === 'all' ? 'bg-emerald-400 text-slate-950' : 'text-slate-300'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              All Users
            </button>
            <button
              type="button"
              onClick={() => setTargetType('targeted')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                targetType === 'targeted' ? 'bg-emerald-400 text-slate-950' : 'text-slate-300'
              }`}
            >
              <UserCog className="w-3.5 h-3.5" />
              Targeted Users
            </button>
          </div>

          {targetType === 'targeted' && (
            <input
              type="text"
              value={targetUsersText}
              onChange={(e) => setTargetUsersText(e.target.value)}
              placeholder="Target emails or UIDs (comma-separated)..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
            />
          )}

          {format !== 'image' && (
            <>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Pop-up Headline (e.g. New Promo / Maintenance Notice)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
              />
              <textarea
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write the full pop-up notification message..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
              />
            </>
          )}

          {format !== 'text' && (
            <div className="space-y-2">
              <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-dashed border-sky-400/40 text-xs font-bold text-sky-200 cursor-pointer transition">
                <Upload className="w-4 h-4" />
                <span>
                  {uploadPct !== null
                    ? `Uploading to Firebase Storage (${uploadPct}%)...`
                    : imageUrl
                      ? 'Change Broadcast Image'
                      : 'Upload Broadcast Image (PNG/JPG/WEBP)'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImagePick(file);
                    e.target.value = '';
                  }}
                />
              </label>
              {imageUrl && (
                <div className="relative rounded-xl overflow-hidden border border-white/15 bg-[#070D1B]">
                  <img
                    src={imageUrl}
                    alt="Broadcast preview"
                    className="w-full max-h-44 object-contain"
                  />
                </div>
              )}
            </div>
          )}

          {err && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl px-3 py-2">
              {err}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || uploadPct !== null}
            className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            {busy ? 'Publishing Pop-up...' : 'Publish Broadcast Pop-up'}
          </button>
        </form>

        {/* Active & Saved Broadcasts */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">
              Broadcast Pop-ups ({notifications.length})
            </h3>
            <span className="text-xs text-emerald-300 font-semibold">
              {notifications.filter((n) => n.active).length} Active Now
            </span>
          </div>

          {notifications.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
              No broadcast pop-ups created yet. Publish an image, text, or combined pop-up on the left.
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.notifId}
                className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 flex flex-col sm:flex-row items-start justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {notif.imageUrl && (
                    <img
                      src={notif.imageUrl}
                      alt={notif.title || 'Broadcast'}
                      className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0"
                    />
                  )}
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                          notif.active
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
                            : 'bg-white/5 text-slate-400 border border-white/10'
                        }`}
                      >
                        {notif.active ? 'Active' : 'Paused'}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-[10px] font-bold text-sky-300 uppercase">
                        {notif.format.replace('_', ' + ')}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {notif.targetType === 'all'
                          ? 'All Users'
                          : `${notif.targetUsers.length} targeted`}
                      </span>
                    </div>
                    {notif.title && (
                      <p className="text-sm font-bold text-white truncate">{notif.title}</p>
                    )}
                    {notif.message && (
                      <p className="text-xs text-slate-300 line-clamp-2 break-words">
                        {notif.message}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-500">{notif.createdAtLabel}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      await toggleBroadcastNotification({ notif, adminEmail });
                      onNotify(
                        notif.active ? 'Broadcast pop-up paused.' : 'Broadcast pop-up activated.'
                      );
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      notif.active
                        ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300'
                    }`}
                  >
                    {notif.active ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5" />
                        Activate
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteBroadcastNotification({ notif, adminEmail });
                      onNotify('Broadcast pop-up deleted.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// Re-export CheckCircle2 so callers can use consistent status badge icons if needed
export { CheckCircle2 };

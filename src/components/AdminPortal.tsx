import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  AtSign,
  BellRing,
  Building2,
  CheckSquare,
  ClipboardList,
  DollarSign,
  Eye,
  EyeOff,
  Fingerprint,
  HardDrive,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Lock,
  Mail,
  Megaphone,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Smartphone,
  Square,
  Trash2,
  TrendingUp,
  UserCheck,
  UserCog,
  Users,
  Wifi,
} from 'lucide-react';
import {
  auth,
  db,
  logout as firebaseLogout,
  sendAdminPasswordReset,
  subscribeToAllUsersForAdmin,
  type AdminFirestoreUserRecord,
} from '../firebase';
import { apiFetch, setStoredSessionToken } from '../services/apiClient';
import {
  bulkUpdateServiceAllowlist,
  bulkUpdateUsersStatus,
  CONTROLLED_SERVICE_CATALOG,
  deleteUsersBySuperAdmin,
  isProtectedSuperAdminUser,
  subscribeToAdmins,
  subscribeToAdminReviewRequests,
  subscribeToAuditLogs,
  subscribeToBroadcastNotifications,
  subscribeToServiceControls,
  writeAuditLog,
  type AdminMemberRecord,
  type BroadcastNotificationRecord,
  type ManualReviewRequestRecord,
  type SecurityAuditLogRecord,
  type ServiceControlRecord,
} from '../services/adminControlService';
import { useSuccessModal } from '../context/SuccessModalContext';
import {
  AdminBroadcastPopups,
  AdminSecurityAuditLogs,
  AdminServiceControls,
  AdminTeamManager,
} from './AdminControlPanels';
import AdminSubmissionsReviewHub from './AdminSubmissionsReviewHub';
import VerificationRecoveryPanel from './VerificationRecoveryPanel';
import AdminBvnRetrievalsSection from './AdminBvnRetrievalsSection';
import VerifiedSlipModal, { type VerifiedIdentitySlipData } from './VerifiedSlipModal';
import AdminVtuPanel, { AdminVtuBalanceWidget } from './AdminVtuPanel';
import CloudStorageManager from './CloudStorageManager';
import SuperAdminProfitPanel from './SuperAdminProfitPanel';
import {
  AdminRecoveryDeskCard,
  AdminUserRecoveryModal,
  type RecoveryRequestEnriched,
  type RecoveryUserTarget,
} from './AdminUserRecoveryModal';

interface AgentAccount {
  id: string;
  name: string;
  username?: string;
  email: string;
  phone: string;
  tier: 'Sub-Agent' | 'API Partner' | 'Standard User';
  walletBalance: number;
  virtualAccount: string;
  status: 'Active' | 'Suspended';
  hasTransactionPin?: boolean;
  joinedAt: string;
  lastLoginAt?: string;
  lastLoginAtMs?: number;
  role?: string;
  createdAtMs?: number;
}

interface ServiceQueueAttachment {
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
  downloadURL?: string;
  storagePath?: string;
}

interface ServiceQueueItem {
  id: string;
  reference: string;
  agentName: string;
  agentEmail: string;
  category:
    | 'NIN_VERIFY'
    | 'BVN_LOOKUP'
    | 'NIN_MODIFICATION'
    | 'BVN_MODIFICATION'
    | 'CAC_FILING'
    | 'BVN_ENROLLMENT';
  serviceTitle: string;
  targetIdentity: string;
  details: string;
  fee: number;
  status: 'Pending' | 'Processing' | 'Approved' | 'Rejected';
  submittedAt: string;
  attachments?: ServiceQueueAttachment[];
}

interface ServicePricingItem {
  id: string;
  category: 'Identity (NIMC / BVN)' | 'Modification' | 'VTU Data & Airtime' | 'CAC & Agency';
  serviceName: string;
  userPrice: number;
  agentPrice: number;
  apiCost: number;
  status: 'Online' | 'Maintenance';
}

interface AdminAnnouncement {
  id: string;
  title: string;
  message: string;
  tone: 'info' | 'promo' | 'alert';
  durationSeconds: number;
  active: boolean;
  createdAt: string;
  createdAtMs: number;
}

type AdminRole = 'super_admin' | 'admin_1';

type AdminPageId =
  | 'overview'
  | 'profit_analytics'
  | 'users'
  | 'admins'
  | 'services'
  | 'review_queue'
  | 'audit_logs'
  | 'broadcasts'
  | 'settings';

type ReviewSubTab = 'manual_reviews' | 'slip_recovery' | 'bvn_retrievals' | 'portal_queue';
type SettingsSubTab = 'vtu_hub' | 'pricing' | 'gateways' | 'cloud_storage' | 'profile';

interface AdminPortalProps {
  initialRole: AdminRole;
  initialEmail: string;
  initialUsername: string;
  onProfileUpdated: (updated: {
    username: string;
    email: string;
    name?: string;
    role?: AdminRole;
    token?: string;
  }) => void;
  onRequireLogin: (reason?: string) => void;
  onForbidden: () => void;
  onSignOut: () => void;
  onNavigateStarter: () => void;
  onNavigateAgentDashboard: () => void;
  onWalletsReset?: () => void;
}

export default function AdminPortal({
  initialRole,
  initialEmail,
  initialUsername,
  onProfileUpdated,
  onRequireLogin,
  onForbidden,
  onSignOut,
  onNavigateStarter,
  onNavigateAgentDashboard,
  onWalletsReset,
}: AdminPortalProps) {
  const [adminRole, setAdminRole] = useState<AdminRole>(initialRole);
  const [adminEmail, setAdminEmail] = useState<string>(initialEmail);
  const [adminUsername, setAdminUsername] = useState<string>(initialUsername);
  const [profileUsername, setProfileUsername] = useState<string>(initialUsername);
  const [profileEmail, setProfileEmail] = useState<string>(initialEmail);
  const [profileBusy, setProfileBusy] = useState<boolean>(false);
  const [profileErr, setProfileErr] = useState<string>('');
  const [profileMsg, setProfileMsg] = useState<string>('');
  const [sessionVerified, setSessionVerified] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [totalAgentsCount, setTotalAgentsCount] = useState<number>(0);
  const [newOwnerPasscode, setNewOwnerPasscode] = useState('');
  const [confirmOwnerPasscode, setConfirmOwnerPasscode] = useState('');
  const [passcodeBusy, setPasscodeBusy] = useState(false);
  const [passcodeErr, setPasscodeErr] = useState('');
  const [passcodeMsg, setPasscodeMsg] = useState('');

  const [activePage, setActivePage] = useState<AdminPageId>('overview');
  const [reviewSubTab, setReviewSubTab] = useState<ReviewSubTab>('manual_reviews');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('vtu_hub');

  const [agents, setAgents] = useState<AgentAccount[]>([]);
  const [firestoreUsers, setFirestoreUsers] = useState<AdminFirestoreUserRecord[]>([]);
  const [firebaseAuthSignedIn, setFirebaseAuthSignedIn] = useState<boolean>(() =>
    Boolean(auth.currentUser)
  );
  const [firebaseUid, setFirebaseUid] = useState<string>(() => auth.currentUser?.uid || '');

  // Real-time Control Center Firestore state
  const [adminMembers, setAdminMembers] = useState<AdminMemberRecord[]>([]);
  const [serviceControls, setServiceControls] = useState<Record<string, ServiceControlRecord>>({});
  const [reviewRequests, setReviewRequests] = useState<ManualReviewRequestRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLogRecord[]>([]);
  const [broadcastPopups, setBroadcastPopups] = useState<BroadcastNotificationRecord[]>([]);

  // Bulk user selection state
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkServiceId, setBulkServiceId] = useState<string>(CONTROLLED_SERVICE_CATALOG[0].id);

  // Legacy backend state preserved
  const [queue, setQueue] = useState<ServiceQueueItem[]>([]);
  const [pricing, setPricing] = useState<ServicePricingItem[]>([]);
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annTone, setAnnTone] = useState<'info' | 'promo' | 'alert'>('info');
  const [annDuration, setAnnDuration] = useState('10');
  const [annBusy, setAnnBusy] = useState(false);
  const [annError, setAnnError] = useState<string | null>(null);
  const [paystackStatus, setPaystackStatus] = useState<{
    configured: boolean;
    mode: string;
    keyType: string;
  } | null>(null);
  const [lumiIdStatus, setLumiIdStatus] = useState<{
    verifyplatformConfigured?: boolean;
    lumiidConfigured: boolean;
    webhookConfigured: boolean;
    provider: string;
    webhookPath: string;
    recentWebhookCount: number;
    services: string[];
  } | null>(null);

  const [queueFilter, setQueueFilter] = useState<
    'All' | 'Pending' | 'Processing' | 'Approved' | 'Rejected'
  >('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'user' | 'admin'>('all');
  const [usersPage, setUsersPage] = useState<number>(1);
  const USERS_PER_PAGE = 25;
  const [fundModalAgent, setFundModalAgent] = useState<AgentAccount | null>(null);
  const [fundAmount, setFundAmount] = useState('');
  const [fundAction, setFundAction] = useState<'credit' | 'debit'>('credit');
  const [resetAllModalOpen, setResetAllModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetAllBusy, setResetAllBusy] = useState(false);
  const [resetAllErr, setResetAllErr] = useState('');
  const { showSuccess } = useSuccessModal();
  const [deleteTargetUsers, setDeleteTargetUsers] = useState<AgentAccount[]>([]);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [adminPreviewSlip, setAdminPreviewSlip] = useState<VerifiedIdentitySlipData | null>(null);
  const [adminSlipModalMode, setAdminSlipModalMode] = useState<'slip' | 'thermal'>('slip');
  const [recoveryRequests, setRecoveryRequests] = useState<RecoveryRequestEnriched[]>([]);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryModalTarget, setRecoveryModalTarget] = useState<RecoveryUserTarget | null>(null);
  const [recoveryLinkedReq, setRecoveryLinkedReq] = useState<RecoveryRequestEnriched | null>(null);

  const onProfileUpdatedRef = useRef(onProfileUpdated);
  const onRequireLoginRef = useRef(onRequireLogin);
  const onForbiddenRef = useRef(onForbidden);
  useEffect(() => {
    onProfileUpdatedRef.current = onProfileUpdated;
    onRequireLoginRef.current = onRequireLogin;
    onForbiddenRef.current = onForbidden;
  }, [onProfileUpdated, onRequireLogin, onForbidden]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3800);
  }, []);

  const loadRecoveryRequests = useCallback(async () => {
    setRecoveryLoading(true);
    try {
      const res = await apiFetch('/api/admin/recovery-requests', { method: 'GET' });
      if (!res.ok) return;
      const data = (await res.json()) as { items?: RecoveryRequestEnriched[] };
      if (Array.isArray(data.items)) {
        setRecoveryRequests(data.items);
      }
    } catch {
      // non-fatal
    } finally {
      setRecoveryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activePage === 'users' || activePage === 'overview') {
      void loadRecoveryRequests();
    }
  }, [activePage, loadRecoveryRequests]);

  const handleResolveRecoveryRequest = async (
    requestId: string,
    status: 'Resolved' | 'Rejected'
  ) => {
    try {
      const res = await apiFetch('/api/admin/recovery-requests/resolve', {
        method: 'POST',
        body: JSON.stringify({ requestId, status }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not update recovery ticket.');
      }
      await writeAuditLog({
        adminEmail,
        adminUid: firebaseUid,
        actionType: status === 'Resolved' ? 'RESOLVE_RECOVERY' : 'REJECT_RECOVERY',
        targetId: requestId,
        details: `Marked recovery request ${requestId} as ${status}`,
      });
      showToast(`Recovery request marked as ${status}.`);
      await loadRecoveryRequests();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update recovery request.');
    }
  };

  const handleLookupUserForRecovery = async (queryText: string) => {
    const qLower = queryText.trim().toLowerCase();
    const digitsOnly = queryText.replace(/\D/g, '');
    const localHit = mergedUsersList.find(
      (u) =>
        u.email.toLowerCase() === qLower ||
        u.name.toLowerCase().includes(qLower) ||
        (digitsOnly.length >= 10 &&
          (u.phone.replace(/\D/g, '').includes(digitsOnly) ||
            u.virtualAccount.replace(/\D/g, '').includes(digitsOnly)))
    );
    if (localHit) {
      setRecoveryLinkedReq(null);
      setRecoveryModalTarget({
        id: localHit.id,
        name: localHit.name,
        email: localHit.email,
        phone: localHit.phone,
        virtualAccount: localHit.virtualAccount,
        walletBalance: localHit.walletBalance,
        status: localHit.status,
        joinedAt: localHit.joinedAt,
      });
      return;
    }

    try {
      const res = await apiFetch(
        `/api/admin/users/recovery-profile?q=${encodeURIComponent(queryText)}`,
        { method: 'GET' }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          profile?: {
            id: string;
            name: string;
            username: string;
            email: string;
            phone: string;
            walletBalance: number;
            status: string;
            joinedAt: string;
          };
        };
        if (data.profile?.email) {
          setRecoveryLinkedReq(null);
          setRecoveryModalTarget({
            id: data.profile.id,
            name: data.profile.name,
            username: data.profile.username,
            email: data.profile.email,
            phone: data.profile.phone,
            walletBalance: data.profile.walletBalance,
            status: data.profile.status,
            joinedAt: data.profile.joinedAt,
          });
          return;
        }
      }
      showToast(`No user matched "${queryText}". Check the email, Account Number, or NIN.`);
    } catch {
      showToast('Lookup failed. Try selecting the user from the list below.');
    }
  };

  const loadOverview = useCallback(async () => {
    setRefreshing(true);
    try {
      const [ovRes, idStatusRes] = await Promise.all([
        apiFetch('/api/admin/overview', { method: 'GET' }),
        apiFetch('/api/identity/status', { method: 'GET' }).catch(() => null),
      ]);

      if (ovRes.status === 401) {
        onRequireLoginRef.current('Admin session expired. Please sign in again.');
        return;
      }
      if (ovRes.status === 403) {
        onForbiddenRef.current();
        return;
      }

      const data = (await ovRes.json().catch(() => ({}))) as {
        role?: AdminRole;
        email?: string;
        username?: string;
        agents?: AgentAccount[];
        totalAgentsCount?: number;
        queue?: ServiceQueueItem[];
        pricing?: ServicePricingItem[];
        announcements?: AdminAnnouncement[];
        paystackStatus?: { configured: boolean; mode: string; keyType: string } | null;
      };

      if (data.role) setAdminRole(data.role);
      if (data.email) {
        setAdminEmail(data.email);
        setProfileEmail(data.email);
      }
      if (data.username) {
        setAdminUsername(data.username);
        setProfileUsername(data.username);
      }
      setAgents(Array.isArray(data.agents) ? data.agents : []);
      setTotalAgentsCount(
        typeof data.totalAgentsCount === 'number'
          ? data.totalAgentsCount
          : Array.isArray(data.agents)
            ? data.agents.length
            : 0
      );
      setQueue(Array.isArray(data.queue) ? data.queue : []);
      setPricing(Array.isArray(data.pricing) ? data.pricing : []);
      setAnnouncements(Array.isArray(data.announcements) ? data.announcements : []);
      setPaystackStatus(data.paystackStatus || null);
      setSessionVerified(true);

      if (idStatusRes && idStatusRes.ok) {
        const idJson = (await idStatusRes.json().catch(() => null)) as {
          verifyplatformConfigured?: boolean;
          lumiidConfigured?: boolean;
          webhookConfigured?: boolean;
          provider?: string;
          webhookPath?: string;
          recentWebhookCount?: number;
          services?: string[];
        } | null;
        if (idJson) {
          setLumiIdStatus({
            verifyplatformConfigured: Boolean(idJson.verifyplatformConfigured),
            lumiidConfigured: Boolean(idJson.lumiidConfigured),
            webhookConfigured: Boolean(idJson.webhookConfigured),
            provider: idJson.provider || '3X Hub',
            webhookPath: idJson.webhookPath || '/api/lumiid/webhook',
            recentWebhookCount: idJson.recentWebhookCount ?? 0,
            services: Array.isArray(idJson.services) ? idJson.services : [],
          });
        }
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const isSuperAdmin = adminRole === 'super_admin';
  const isAuthenticatedAdmin =
    sessionVerified && (adminRole === 'super_admin' || adminRole === 'admin_1');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseAuthSignedIn(Boolean(fbUser));
      setFirebaseUid(fbUser?.uid || '');
    });
    return unsub;
  }, []);

  // Live Firestore subscriptions for Admin Control Center
  useEffect(() => {
    if (!isAuthenticatedAdmin || !firebaseAuthSignedIn) return;
    const unsubs = [
      subscribeToAllUsersForAdmin((liveUsers) => setFirestoreUsers(liveUsers)),
      subscribeToAdmins((list) => setAdminMembers(list)),
      subscribeToServiceControls((map) => setServiceControls(map)),
      subscribeToAdminReviewRequests((list) => setReviewRequests(list)),
      subscribeToAuditLogs((logs) => setAuditLogs(logs)),
      subscribeToBroadcastNotifications((items) => setBroadcastPopups(items)),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [isAuthenticatedAdmin, firebaseAuthSignedIn]);

  // Live Firestore `users` is the single source of truth (no in-memory ghost/mock users).
  // Backend `agents` is only used to enrich dedicated virtualAccount metadata on matching UID/email.
  const mergedUsersList = useMemo<AgentAccount[]>(() => {
    const virtualMetaByKey = new Map<string, string>();
    for (const a of agents) {
      if (a.virtualAccount && a.virtualAccount !== '—') {
        if (a.id) virtualMetaByKey.set(`id:${a.id}`, a.virtualAccount);
        if (a.email) virtualMetaByKey.set(`email:${a.email.toLowerCase()}`, a.virtualAccount);
      }
    }

    const mapped = firestoreUsers.map((u: AdminFirestoreUserRecord): AgentAccount => {
      const normalizedRole = (u.role || 'user').toLowerCase();
      const tier: AgentAccount['tier'] =
        normalizedRole === 'admin' ||
        normalizedRole === 'super_admin' ||
        normalizedRole === 'admin_1'
          ? 'API Partner'
          : 'Standard User';
      const emailKey = u.email ? `email:${u.email.toLowerCase()}` : '';
      const enrichedVirtual =
        virtualMetaByKey.get(`id:${u.uid}`) ||
        (emailKey ? virtualMetaByKey.get(emailKey) : '') ||
        '—';
      return {
        id: u.uid,
        name: u.fullName || u.displayName || u.email.split('@')[0] || '3X Hub User',
        username: u.username || '',
        email: u.email || '—',
        phone: u.phone || (u.username ? `@${u.username}` : '—'),
        tier,
        walletBalance: u.walletBalance,
        virtualAccount: enrichedVirtual,
        status: u.status === 'suspended' ? 'Suspended' : 'Active',
        hasTransactionPin: Boolean(u.hasTransactionPin),
        joinedAt: u.joinedAt || '—',
        lastLoginAt: u.lastLoginAt || '—',
        lastLoginAtMs: u.lastLoginAtMs || 0,
        role: u.role || 'user',
        createdAtMs: u.createdAtMs || 0,
      };
    });

    return mapped.sort(
      (a, b) => (b.createdAtMs || b.lastLoginAtMs || 0) - (a.createdAtMs || a.lastLoginAtMs || 0)
    );
  }, [firestoreUsers, agents]);

  const liveTotalUsersCount = mergedUsersList.length || totalAgentsCount;

  const filteredAgents = useMemo(() => {
    const q = agentSearch.trim().toLowerCase();
    return mergedUsersList.filter((a) => {
      if (userStatusFilter === 'active' && a.status !== 'Active') return false;
      if (userStatusFilter === 'suspended' && a.status !== 'Suspended') return false;
      const rLow = (a.role || 'user').toLowerCase();
      const isStaff = rLow === 'admin' || rLow === 'super_admin' || rLow === 'admin_1';
      if (userRoleFilter === 'admin' && !isStaff) return false;
      if (userRoleFilter === 'user' && isStaff) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q) ||
        (a.username || '').toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q)
      );
    });
  }, [mergedUsersList, agentSearch, userStatusFilter, userRoleFilter]);

  const totalUsersPages = Math.max(1, Math.ceil(filteredAgents.length / USERS_PER_PAGE));
  const safeUsersPage = Math.min(usersPage, totalUsersPages);
  const paginatedAgents = useMemo(() => {
    const start = (safeUsersPage - 1) * USERS_PER_PAGE;
    return filteredAgents.slice(start, start + USERS_PER_PAGE);
  }, [filteredAgents, safeUsersPage]);

  const allFilteredSelected =
    filteredAgents.length > 0 &&
    filteredAgents.every((a) => selectedUserIds.includes(a.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredAgents.map((a) => a.id));
      setSelectedUserIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const merged = new Set([...selectedUserIds, ...filteredAgents.map((a) => a.id)]);
      setSelectedUserIds(Array.from(merged));
    }
  };

  const toggleSelectUser = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleBulkStatus = async (nextStatus: 'Active' | 'Suspended') => {
    const selectedUsers = mergedUsersList.filter((u) => selectedUserIds.includes(u.id));
    if (selectedUsers.length === 0) return;
    setBulkBusy(true);
    try {
      const count = await bulkUpdateUsersStatus({
        users: selectedUsers,
        nextStatus,
        adminEmail,
        adminUid: firebaseUid,
      });
      setAgents((prev) =>
        prev.map((a) => (selectedUserIds.includes(a.id) ? { ...a, status: nextStatus } : a))
      );
      setSelectedUserIds([]);
      showToast(`${nextStatus === 'Suspended' ? 'Suspended' : 'Activated'} ${count} user(s).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bulk user update failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkServiceAccess = async (mode: 'grant' | 'revoke') => {
    const selectedUsers = mergedUsersList.filter((u) => selectedUserIds.includes(u.id));
    if (selectedUsers.length === 0) return;
    const meta = CONTROLLED_SERVICE_CATALOG.find((s) => s.id === bulkServiceId);
    if (!meta) return;
    setBulkBusy(true);
    try {
      const identifiers =
        mode === 'grant'
          ? selectedUsers.map((u) => u.id).filter(Boolean)
          : selectedUsers.flatMap((u) =>
              [u.id, u.email && u.email !== '—' ? u.email : ''].filter(Boolean)
            );
      await bulkUpdateServiceAllowlist({
        serviceId: meta.id,
        serviceMeta: meta,
        currentControl: serviceControls[meta.id],
        identifiers,
        mode,
        adminEmail,
      });
      showToast(
        `${mode === 'grant' ? 'Allowed' : 'Revoked'} "${meta.name}" access for ${selectedUsers.length} selected user(s).`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update service access allowlist.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErr('');
    setProfileMsg('');
    setProfileBusy(true);
    try {
      const res = await apiFetch('/api/admin/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          username: profileUsername.trim(),
          email: profileEmail.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        profile?: { username: string; email: string; name?: string; role?: AdminRole };
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setProfileErr(data.error || 'Unable to update admin profile.');
        return;
      }
      if (data.token) {
        setStoredSessionToken(data.token);
      }
      if (data.profile) {
        setAdminUsername(data.profile.username);
        setAdminEmail(data.profile.email);
        onProfileUpdatedRef.current({
          username: data.profile.username,
          email: data.profile.email,
          name: data.profile.name,
          role: data.profile.role,
          token: data.token,
        });
      }
      setProfileMsg('Admin profile updated successfully.');
      showToast('Admin profile saved.');
    } finally {
      setProfileBusy(false);
    }
  };

  const handleUpdatePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeErr('');
    setPasscodeMsg('');
    if (newOwnerPasscode.trim().length < 6) {
      setPasscodeErr('New passcode must be at least 6 characters.');
      return;
    }
    if (newOwnerPasscode.trim() !== confirmOwnerPasscode.trim()) {
      setPasscodeErr('Passcodes do not match.');
      return;
    }
    setPasscodeBusy(true);
    try {
      const res = await apiFetch('/api/admin/passcode/update', {
        method: 'POST',
        body: JSON.stringify({
          newPasscode: newOwnerPasscode.trim(),
          confirmPasscode: confirmOwnerPasscode.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setPasscodeErr(data.error || 'Failed to update owner passcode.');
        return;
      }
      setNewOwnerPasscode('');
      setConfirmOwnerPasscode('');
      setPasscodeMsg(data.message || 'Owner passcode updated.');
      showToast('Owner passcode updated.');
    } finally {
      setPasscodeBusy(false);
    }
  };

  const handleSendPasswordReset = async () => {
    try {
      await sendAdminPasswordReset(adminEmail);
      showToast(`Password reset email sent to ${adminEmail}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send password reset email.');
    }
  };

  const handleQueueStatusChange = async (
    requestId: string,
    status: 'Pending' | 'Processing' | 'Approved' | 'Rejected'
  ) => {
    const res = await apiFetch('/api/admin/requests/update', {
      method: 'POST',
      body: JSON.stringify({ requestId, status }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      item?: ServiceQueueItem;
      error?: string;
    };
    if (!res.ok) {
      showToast(data.error || 'Failed to update queue item.');
      return;
    }
    if (data.item) {
      setQueue((prev) => prev.map((q) => (q.id === data.item!.id ? data.item! : q)));
    }
    void writeAuditLog({
      adminEmail,
      adminUid: firebaseUid,
      actionType:
        status === 'Approved'
          ? 'APPROVE_ORDER'
          : status === 'Rejected'
            ? 'REJECT_ORDER'
            : 'UPDATE_ORDER',
      targetId: requestId,
      details: `Updated legacy queue request ${requestId} to ${status}`,
    });
    showToast(`Request marked as ${status}.`);
  };

  const handleFundAgentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fundModalAgent) return;
    const numericAmount = Number(fundAmount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      showToast('Enter a valid amount.');
      return;
    }
    const res = await apiFetch('/api/admin/agents/fund', {
      method: 'POST',
      body: JSON.stringify({
        agentId: fundModalAgent.id,
        agentName: fundModalAgent.name,
        agentEmail: fundModalAgent.email,
        agentPhone: fundModalAgent.phone,
        amount: numericAmount,
        action: fundAction,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { agent?: AgentAccount; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Unable to update agent wallet.');
      return;
    }
    if (data.agent) {
      setAgents((prev) => {
        const exists = prev.some((a) => a.id === data.agent!.id);
        return exists
          ? prev.map((a) => (a.id === data.agent!.id ? data.agent! : a))
          : [data.agent!, ...prev];
      });
      if (firebaseAuthSignedIn && fundModalAgent.id) {
        void updateDoc(doc(db, 'users', fundModalAgent.id), {
          walletBalance: data.agent.walletBalance,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    void writeAuditLog({
      adminEmail,
      adminUid: firebaseUid,
      actionType: fundAction === 'credit' ? 'FUND_USER' : 'DEBIT_USER',
      targetId: fundModalAgent.email || fundModalAgent.id,
      details: `${fundAction === 'credit' ? 'Credited' : 'Debited'} ₦${numericAmount.toLocaleString()} for ${fundModalAgent.name}`,
    });
    showToast(
      `${fundAction === 'credit' ? 'Credited' : 'Debited'} ₦${numericAmount.toLocaleString()} for ${fundModalAgent.name}`
    );
    const fundedAgent = fundModalAgent;
    const fundedAction = fundAction;
    setFundModalAgent(null);
    showSuccess({
      title: 'Transaction Successful!',
      message: `${fundedAction === 'credit' ? 'Credited' : 'Debited'} ₦${numericAmount.toLocaleString()} ${fundedAction === 'credit' ? 'to' : 'from'} ${fundedAgent.name}'s 3XHUB wallet.`,
      reference: `ADM-${Date.now()}`,
      amount: numericAmount,
      serviceId: 'wallet_funding',
      serviceName: fundedAction === 'credit' ? 'Admin Wallet Credit' : 'Admin Wallet Debit',
      theme: fundedAction === 'credit' ? 'emerald' : 'amber',
      statusLabel: fundedAction === 'credit' ? 'Credited' : 'Debited',
      dateLabel: new Date().toLocaleString(),
      details: [
        { label: 'User', value: fundedAgent.name },
        { label: 'Email', value: fundedAgent.email },
        ...(data.agent
          ? [{ label: 'New Balance', value: `₦${data.agent.walletBalance.toLocaleString()}` }]
          : []),
      ],
      primaryButtonLabel: 'View Receipt',
      secondaryButtonLabel: 'Continue',
      backToHomeLabel: 'Close',
      onBackToHome: () => {},
    });
  };

  const handleConfirmDeleteUsers = async () => {
    if (deleteTargetUsers.length === 0 || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const { deletedIds, skippedProtected } = await deleteUsersBySuperAdmin({
        users: deleteTargetUsers.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
        })),
        adminEmail,
        adminUid: firebaseUid,
      });

      const deletedSet = new Set(deletedIds);
      setAgents((prev) => prev.filter((a) => !deletedSet.has(a.id)));
      setSelectedUserIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      const deletedCount = deletedIds.length;
      const singleName = deleteTargetUsers[0]?.name || deleteTargetUsers[0]?.email || 'User';
      setDeleteTargetUsers([]);

      const msg =
        deletedCount === 1
          ? `Deleted ${singleName} permanently from 3XHUB.`
          : `Deleted ${deletedCount} user accounts permanently from 3XHUB.${
              skippedProtected > 0 ? ' (Protected Super Admin skipped.)' : ''
            }`;
      showToast(msg);
      showSuccess({
        title: 'User Deleted Successfully!',
        message: msg,
        reference: `DEL-${Date.now()}`,
        serviceId: 'admin_delete_user',
        serviceName: deletedCount === 1 ? 'Delete User' : 'Bulk Delete Users',
        theme: 'rose',
        statusLabel: 'Deleted',
        dateLabel: new Date().toLocaleString(),
        primaryButtonLabel: 'View Receipt',
        secondaryButtonLabel: 'Done',
        backToHomeLabel: 'Close',
        onBackToHome: () => {},
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete user.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleResetAllWallets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetConfirmText.trim().toUpperCase() !== 'RESET') {
      setResetAllErr('Type RESET in uppercase to confirm wiping all wallet balances to ₦0.00.');
      return;
    }
    setResetAllBusy(true);
    setResetAllErr('');
    try {
      const res = await apiFetch('/api/admin/wallets/reset-all', {
        method: 'POST',
        body: JSON.stringify({ confirmText: 'RESET' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        agents?: AgentAccount[];
        resetEpoch?: number;
        message?: string;
        error?: string;
      };
      if (res.status === 401) {
        onRequireLoginRef.current('Admin session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data.ok) {
        setResetAllErr(data.error || 'Failed to reset all wallets in Cloud Firestore.');
        return;
      }
      if (Array.isArray(data.agents)) {
        setAgents(data.agents);
      } else {
        setAgents((prev) => prev.map((a) => ({ ...a, walletBalance: 0 })));
      }
      setResetAllModalOpen(false);
      setResetConfirmText('');
      showToast(
        data.message ||
          `All user wallets have been permanently reset to ₦0.00 (Epoch #${data.resetEpoch ?? 1}).`
      );
      onWalletsReset?.();
      void loadOverview();
    } catch {
      setResetAllErr('Network error while resetting cloud wallets. Please try again.');
    } finally {
      setResetAllBusy(false);
    }
  };

  const handleToggleAgentStatus = async (agent: AgentAccount) => {
    const nextStatus = agent.status === 'Active' ? 'Suspended' : 'Active';
    const res = await apiFetch('/api/admin/agents/update', {
      method: 'POST',
      body: JSON.stringify({
        agentId: agent.id,
        agentName: agent.name,
        agentEmail: agent.email,
        agentPhone: agent.phone,
        status: nextStatus,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { agent?: AgentAccount; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Unable to update agent status.');
      return;
    }
    if (data.agent) {
      setAgents((prev) => {
        const exists = prev.some((a) => a.id === data.agent!.id);
        return exists
          ? prev.map((a) => (a.id === data.agent!.id ? data.agent! : a))
          : [data.agent!, ...prev];
      });
    }
    if (firebaseAuthSignedIn && agent.id) {
      void updateDoc(doc(db, 'users', agent.id), {
        status: nextStatus === 'Suspended' ? 'suspended' : 'active',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    void writeAuditLog({
      adminEmail,
      adminUid: firebaseUid,
      actionType: nextStatus === 'Suspended' ? 'SUSPEND_USER' : 'ACTIVATE_USER',
      targetId: agent.email || agent.id,
      details: `Set account status of ${agent.name} (${agent.email}) to ${nextStatus}`,
    });
    showToast(`${agent.name} is now ${nextStatus}.`);
  };

  const handleUpdatePricing = async (item: ServicePricingItem) => {
    const res = await apiFetch('/api/admin/pricing/update', {
      method: 'POST',
      body: JSON.stringify({
        priceId: item.id,
        userPrice: item.userPrice,
        agentPrice: item.agentPrice,
        apiCost: item.apiCost,
        status: item.status,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      item?: ServicePricingItem;
      error?: string;
    };
    if (!res.ok) {
      showToast(data.error || 'Failed to update pricing.');
      return;
    }
    if (data.item) {
      setPricing((prev) => prev.map((p) => (p.id === data.item!.id ? data.item! : p)));
    }
    showToast(`Saved pricing for ${item.serviceName}`);
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnnError(null);
    if (annMessage.trim().length < 3) {
      setAnnError('Enter an announcement message.');
      return;
    }
    setAnnBusy(true);
    try {
      const res = await apiFetch('/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: annTitle.trim() || '3X Hub Announcement',
          message: annMessage.trim(),
          tone: annTone,
          durationSeconds: Number(annDuration) || 10,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        announcements?: AdminAnnouncement[];
        error?: string;
      };
      if (!res.ok) {
        setAnnError(data.error || 'Unable to publish announcement.');
        return;
      }
      if (Array.isArray(data.announcements)) setAnnouncements(data.announcements);
      setAnnTitle('');
      setAnnMessage('');
      showToast('Header marquee announcement published.');
    } finally {
      setAnnBusy(false);
    }
  };

  const handleToggleAnnouncement = async (id: string) => {
    const res = await apiFetch('/api/admin/announcements/toggle', {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      announcement?: AdminAnnouncement;
      announcements?: AdminAnnouncement[];
    };
    if (res.ok && Array.isArray(data.announcements)) {
      setAnnouncements(data.announcements);
      showToast(
        data.announcement?.active
          ? 'Announcement is now live in the top marquee.'
          : 'Announcement hidden from marquee.'
      );
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    const res = await apiFetch(`/api/admin/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = (await res.json().catch(() => ({}))) as { announcements?: AdminAnnouncement[] };
    if (res.ok && Array.isArray(data.announcements)) {
      setAnnouncements(data.announcements);
      showToast('Announcement deleted from marquee.');
    }
  };

  const handleClearAllAnnouncements = async () => {
    const res = await apiFetch('/api/admin/announcements', {
      method: 'DELETE',
    });
    const data = (await res.json().catch(() => ({}))) as { announcements?: AdminAnnouncement[] };
    if (res.ok && Array.isArray(data.announcements)) {
      setAnnouncements(data.announcements);
      showToast('All marquee announcements cleared.');
    }
  };

  const handleAdminSignOut = async () => {
    await apiFetch('/api/admin/logout', { method: 'POST' }).catch(() => null);
    await firebaseLogout().catch(() => null);
    onSignOut();
  };

  const filterQueueList = (items: ServiceQueueItem[]) => {
    const needle = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (queueFilter !== 'All' && item.status !== queueFilter) return false;
      if (!needle) return true;
      return (
        item.reference.toLowerCase().includes(needle) ||
        item.agentName.toLowerCase().includes(needle) ||
        item.agentEmail.toLowerCase().includes(needle) ||
        item.targetIdentity.toLowerCase().includes(needle) ||
        item.serviceTitle.toLowerCase().includes(needle) ||
        item.details.toLowerCase().includes(needle)
      );
    });
  };

  const renderCategoryIcon = (category: ServiceQueueItem['category']) => {
    if (category === 'CAC_FILING') {
      return (
        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
          <Building2 className="w-5 h-5" />
        </div>
      );
    }
    if (category === 'BVN_ENROLLMENT') {
      return (
        <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-400/30 text-blue-300 flex items-center justify-center shrink-0">
          <UserCheck className="w-5 h-5" />
        </div>
      );
    }
    if (category === 'BVN_LOOKUP' || category === 'BVN_MODIFICATION') {
      return (
        <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center shrink-0">
          <Landmark className="w-5 h-5" />
        </div>
      );
    }
    return (
      <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
        <Fingerprint className="w-5 h-5" />
      </div>
    );
  };

  const pendingManualReviewsCount = reviewRequests.filter(
    (r) => r.status === 'Pending Review' || r.status === 'In Progress'
  ).length;
  const activePopupsCount = broadcastPopups.filter((b) => b.active).length;
  const hiddenOrSuspendedServicesCount = Object.values(serviceControls).filter(
    (s) => s.status !== 'active'
  ).length;

  const allNavItems: Array<{
    id: AdminPageId;
    label: string;
    tooltip: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    superOnly?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Overview',
      tooltip: 'Control center metrics & live VTU balance',
      icon: LayoutDashboard,
    },
    {
      id: 'profit_analytics',
      label: 'Profit Report',
      tooltip: 'Super Admin Only: Revenue, Outflow & Net Profit (Today / Week / Month / Year)',
      icon: TrendingUp,
      superOnly: true,
    },
    {
      id: 'users',
      label: 'Users',
      tooltip: 'Real-time registered users, wallets & bulk actions',
      icon: Users,
      badge: liveTotalUsersCount,
    },
    {
      id: 'admins',
      label: 'Admins',
      tooltip: 'Add, edit, or revoke Admin accounts',
      icon: UserCog,
      badge: adminMembers.length + 1,
    },
    {
      id: 'services',
      label: 'Services & Products',
      tooltip: 'Active, Hidden (allowlist), or Suspended service controls',
      icon: Sliders,
      badge: hiddenOrSuspendedServicesCount || undefined,
    },
    {
      id: 'review_queue',
      label: 'Review Queue',
      tooltip: 'CAC, NIN & BVN manual reviews, result uploads & slip recovery',
      icon: ClipboardList,
      badge: pendingManualReviewsCount || undefined,
    },
    {
      id: 'audit_logs',
      label: 'Audit Logs',
      tooltip: 'Immutable security audit trail of all Admin actions',
      icon: ShieldAlert,
      badge: auditLogs.length || undefined,
    },
    {
      id: 'broadcasts',
      label: 'Broadcasts',
      tooltip: 'Pop-up notifications (Image / Text) & top header marquee',
      icon: BellRing,
      badge: activePopupsCount || undefined,
    },
    {
      id: 'settings',
      label: 'Settings',
      tooltip: 'VTU margins, pricing, API gateways, cloud storage & passcode',
      icon: Settings,
    },
  ];
  const navItems = allNavItems.filter((item) => !item.superOnly || isSuperAdmin);

  const totalRevenue = queue
    .filter((q) => q.status === 'Approved')
    .reduce((acc, q) => acc + (q.fee || 0), 0);

  return (
    <div className="min-h-screen dashboard-grid-bg text-slate-100">
      {/* Admin Top Header */}
      <header className="sticky top-0 z-40 bg-[#081022]/92 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                3X Hub Admin Command
              </h2>
              <p className="text-[11px] text-sky-300 truncate">
                {isSuperAdmin ? 'Super Admin' : 'Staff Admin'} · {adminEmail || `@${adminUsername}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={refreshing}
              title="Refresh admin data"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-sky-400 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onNavigateAgentDashboard}
              className="px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-bold text-sky-200 cursor-pointer"
            >
              Agent View
            </button>
            <button
              type="button"
              onClick={onNavigateStarter}
              className="hidden sm:inline-flex px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => void handleAdminSignOut()}
              className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-bold text-rose-200 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {toastMsg && (
        <div className="fixed top-20 right-4 z-50 px-4 py-3 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs shadow-xl">
          {toastMsg}
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Icon-Driven Responsive Admin Control Center Navigation */}
        <nav
          aria-label="Admin Control Center sections"
          className={`grid grid-cols-2 sm:grid-cols-4 ${isSuperAdmin ? 'lg:grid-cols-9' : 'lg:grid-cols-8'} gap-2 p-2 rounded-2xl bg-[#0D1629] border border-white/[0.08]`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.tooltip}
                onClick={() => setActivePage(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                  active
                    ? 'bg-sky-400 text-slate-950 shadow-md shadow-sky-500/20'
                    : 'bg-white/[0.03] text-slate-300 hover:bg-white/[0.08] hover:text-white border border-white/[0.05]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-extrabold tabular-nums ${
                      active ? 'bg-slate-950/20 text-slate-950' : 'bg-sky-500/20 text-sky-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {!sessionVerified && refreshing ? (
          <div className="p-10 text-center text-slate-400 text-sm">Loading admin workspace...</div>
        ) : (
          <>
            {/* 1. OVERVIEW */}
            {activePage === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                  <button
                    type="button"
                    onClick={() => setActivePage('users')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-sky-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-sky-400 mb-2">
                      <Users className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Live</span>
                    </div>
                    <p className="text-2xl font-extrabold text-white tabular-nums">
                      {liveTotalUsersCount.toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Registered Users</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePage('review_queue')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-amber-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-amber-400 mb-2">
                      <ClipboardList className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Queue</span>
                    </div>
                    <p className="text-2xl font-extrabold text-amber-300 tabular-nums">
                      {pendingManualReviewsCount}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Pending Reviews</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePage('admins')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-sky-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-emerald-400 mb-2">
                      <UserCog className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Staff</span>
                    </div>
                    <p className="text-2xl font-extrabold text-white tabular-nums">
                      {adminMembers.length + 1}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Active Admins</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePage('services')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-sky-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-cyan-400 mb-2">
                      <Sliders className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Controls</span>
                    </div>
                    <p className="text-2xl font-extrabold text-cyan-300 tabular-nums">
                      {hiddenOrSuspendedServicesCount}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Hidden / Suspended</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePage('broadcasts')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-sky-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-purple-400 mb-2">
                      <BellRing className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Pop-ups</span>
                    </div>
                    <p className="text-2xl font-extrabold text-purple-300 tabular-nums">
                      {activePopupsCount}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Active Broadcasts</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePage('audit_logs')}
                    className="p-4 rounded-2xl bg-[#0D1629] hover:border-emerald-400/40 border border-white/10 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-emerald-400 mb-2">
                      <ShieldAlert className="w-5 h-5" />
                      <span className="text-[10px] font-bold uppercase text-slate-400">Audit</span>
                    </div>
                    <p className="text-2xl font-extrabold text-emerald-300 tabular-nums">
                      ₦{totalRevenue.toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {auditLogs.length} Audit Events
                    </p>
                  </button>
                </div>

                {/* Super Admin-Only Profit & Outflow Quick Access */}
                {isSuperAdmin && (
                  <div className="p-4 rounded-2xl bg-[#0D1629] border border-emerald-400/30 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
                        <TrendingUp className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white">
                          Super Admin Profit &amp; Outflow Report
                        </p>
                        <p className="text-xs text-slate-400">
                          Private Super Admin view — check Today, Week, Month, and Year revenue, provider outflow, and net profit.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePage('profit_analytics')}
                      className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer whitespace-nowrap"
                    >
                      Open Profit Report
                    </button>
                  </div>
                )}

                {/* Live Partner VTU Provider Wallet Balance Sync */}
                <AdminVtuBalanceWidget
                  onOpenFullVtuPanel={() => {
                    setSettingsSubTab('vtu_hub');
                    setActivePage('settings');
                  }}
                />
              </div>
            )}

            {/* 1B. SUPER ADMIN ONLY PROFIT & OUTFLOW ANALYTICS */}
            {activePage === 'profit_analytics' && isSuperAdmin && (
              <SuperAdminProfitPanel
                isSuperAdmin={isSuperAdmin}
                firebaseAuthSignedIn={firebaseAuthSignedIn}
                reviewRequests={reviewRequests}
                onOpenPricingSettings={() => {
                  setSettingsSubTab('pricing');
                  setActivePage('settings');
                }}
                onNotify={showToast}
              />
            )}

            {/* 2. USERS + BULK MANAGEMENT */}
            {activePage === 'users' && isAuthenticatedAdmin && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div>
                      <h1 className="text-xl font-bold text-white">Users &amp; Bulk Management</h1>
                      <p className="text-xs text-slate-400">
                        Live registered users synced in real time from Cloud Firestore ({mergedUsersList.length.toLocaleString()} total)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <input
                      type="text"
                      placeholder="Search by name, email, phone, UID..."
                      value={agentSearch}
                      onChange={(e) => {
                        setAgentSearch(e.target.value);
                        setUsersPage(1);
                      }}
                      className="flex-1 sm:w-56 px-3.5 py-2 rounded-xl bg-[#0D1629] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                    />
                    <select
                      aria-label="Filter users by status"
                      value={userStatusFilter}
                      onChange={(e) => {
                        setUserStatusFilter(e.target.value as 'all' | 'active' | 'suspended');
                        setUsersPage(1);
                      }}
                      className="px-2.5 py-2 rounded-xl bg-[#0D1629] border border-white/15 text-xs text-white outline-none"
                    >
                      <option value="all">All Status</option>
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                    </select>
                    <select
                      aria-label="Filter users by role"
                      value={userRoleFilter}
                      onChange={(e) => {
                        setUserRoleFilter(e.target.value as 'all' | 'user' | 'admin');
                        setUsersPage(1);
                      }}
                      className="px-2.5 py-2 rounded-xl bg-[#0D1629] border border-white/15 text-xs text-white outline-none"
                    >
                      <option value="all">All Roles</option>
                      <option value="user">Users</option>
                      <option value="admin">Admins</option>
                    </select>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setResetConfirmText('');
                          setResetAllErr('');
                          setResetAllModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-300 text-xs font-bold transition cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Wallets
                      </button>
                    )}
                  </div>
                </div>

                {/* PIN Reset & Forgotten Details Recovery Desk */}
                <AdminRecoveryDeskCard
                  requests={recoveryRequests}
                  loading={recoveryLoading}
                  onRefresh={() => void loadRecoveryRequests()}
                  onInspectUser={(target, linked) => {
                    setRecoveryLinkedReq(linked || null);
                    setRecoveryModalTarget(target);
                  }}
                  onResolveRequest={handleResolveRecoveryRequest}
                  onLookupByQuery={handleLookupUserForRecovery}
                />

                {/* Select All + Bulk Actions Toolbar */}
                <div className="p-3.5 rounded-2xl bg-[#0D1629] border border-sky-400/25 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer"
                  >
                    {allFilteredSelected ? (
                      <CheckSquare className="w-4 h-4 text-sky-400" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                    <span>
                      Select All ({selectedUserIds.length} of {filteredAgents.length} selected)
                    </span>
                  </button>

                  {selectedUserIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => void handleBulkStatus('Suspended')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-amber-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        Suspend Selected
                      </button>
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => void handleBulkStatus('Active')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <PlayCircle className="w-3.5 h-3.5" />
                        Activate Selected
                      </button>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={bulkBusy || deleteBusy}
                          onClick={() => {
                            const targets = mergedUsersList.filter(
                              (u) =>
                                selectedUserIds.includes(u.id) &&
                                !isProtectedSuperAdminUser(u, firebaseUid)
                            );
                            if (targets.length === 0) {
                              showToast('Super Admin account cannot be deleted.');
                              return;
                            }
                            setDeleteTargetUsers(targets);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Selected
                        </button>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-white/10">
                        <select
                          value={bulkServiceId}
                          onChange={(e) => setBulkServiceId(e.target.value)}
                          aria-label="Select service for allowlist update"
                          className="px-2.5 py-1.5 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                        >
                          {CONTROLLED_SERVICE_CATALOG.map((svc) => {
                            const status = serviceControls[svc.id]?.status || 'active';
                            const tag =
                              status === 'hidden'
                                ? ' [Hidden]'
                                : status === 'suspended'
                                  ? ' [Suspended]'
                                  : ' [Active]';
                            return (
                              <option key={svc.id} value={svc.id}>
                                {svc.name}
                                {tag}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => void handleBulkServiceAccess('grant')}
                          title="Add selected users to this service's allowedUserIds exceptions"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Allow Service Access
                        </button>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => void handleBulkServiceAccess('revoke')}
                          title="Remove selected users from this service's allowedUserIds exceptions"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          Revoke Service Access
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  {filteredAgents.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
                      {!firebaseAuthSignedIn
                        ? 'Sign in with Firebase Admin authentication to stream permanent Firestore users.'
                        : 'No matching registered users found in Firestore.'}
                    </div>
                  ) : (
                    paginatedAgents.map((agent) => {
                      const checked = selectedUserIds.includes(agent.id);
                      const openUserDetails = () => {
                        setRecoveryLinkedReq(null);
                        setRecoveryModalTarget({
                          id: agent.id,
                          name: agent.name,
                          username: agent.username,
                          email: agent.email,
                          phone: agent.phone,
                          role: agent.role,
                          virtualAccount: agent.virtualAccount,
                          walletBalance: agent.walletBalance,
                          status: agent.status,
                          hasTransactionPin: agent.hasTransactionPin,
                          joinedAt: agent.joinedAt,
                          lastLoginAt: agent.lastLoginAt,
                        });
                      };
                      return (
                        <div
                          key={agent.id}
                          className={`p-4 rounded-2xl bg-[#0D1629] border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                            checked ? 'border-sky-400/50 bg-sky-500/[0.06]' : 'border-white/10 hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <button
                              type="button"
                              onClick={() => toggleSelectUser(agent.id)}
                              aria-label={`Select ${agent.name}`}
                              className="mt-0.5 text-slate-400 hover:text-sky-400 cursor-pointer shrink-0"
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-sky-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={openUserDetails}
                              className="space-y-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-sm font-bold text-white hover:text-sky-300 truncate transition">
                                  {agent.name}
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    agent.status === 'Active'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-rose-500/15 text-rose-300'
                                  }`}
                                >
                                  {agent.status}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-white/5 text-[10px] font-bold text-slate-300 uppercase">
                                  {agent.role || 'user'}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    agent.hasTransactionPin
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-amber-500/15 text-amber-300'
                                  }`}
                                >
                                  PIN: {agent.hasTransactionPin ? 'Set' : 'Not Set'}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 truncate">
                                {agent.email} · {agent.phone}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                Registered: {agent.joinedAt || '—'} · Last Login: {agent.lastLoginAt || '—'}
                              </p>
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <span className="px-3 py-1.5 rounded-lg bg-[#070D1B] border border-white/10 text-xs font-bold text-emerald-300 tabular-nums">
                              ₦
                              {agent.walletBalance.toLocaleString('en-NG', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                            <button
                              type="button"
                              onClick={openUserDetails}
                              title="Open User Details, History, Ledger & Security Controls"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 font-bold text-xs cursor-pointer transition"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              View Details
                            </button>
                            {isSuperAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFundModalAgent(agent);
                                    setFundAction('credit');
                                    setFundAmount('');
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                                >
                                  Fund / Debit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleAgentStatus(agent)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                                    agent.status === 'Active'
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                  }`}
                                >
                                  {agent.status === 'Active' ? 'Suspend' : 'Activate'}
                                </button>
                                {!isProtectedSuperAdminUser(agent, firebaseUid) && (
                                  <button
                                    type="button"
                                    disabled={deleteBusy}
                                    onClick={() => setDeleteTargetUsers([agent])}
                                    title={`Delete ${agent.name}`}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 text-xs font-bold cursor-pointer disabled:opacity-50 transition"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Pagination Bar */}
                {filteredAgents.length > USERS_PER_PAGE && (
                  <div className="p-3 rounded-xl bg-[#0D1629] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span>
                      Showing {(safeUsersPage - 1) * USERS_PER_PAGE + 1}–
                      {Math.min(safeUsersPage * USERS_PER_PAGE, filteredAgents.length)} of{' '}
                      {filteredAgents.length.toLocaleString()} users
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeUsersPage <= 1}
                        onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <span className="font-mono text-[11px] text-slate-400">
                        Page {safeUsersPage} / {totalUsersPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeUsersPage >= totalUsersPages}
                        onClick={() => setUsersPage((p) => Math.min(totalUsersPages, p + 1))}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. ADMINS MANAGEMENT */}
            {activePage === 'admins' && (
              <AdminTeamManager
                admins={adminMembers}
                knownUsers={mergedUsersList.map((u) => ({
                  id: u.id,
                  email: u.email,
                  name: u.name,
                  phone: u.phone,
                }))}
                isSuperAdmin={isSuperAdmin}
                currentAdminEmail={adminEmail}
                currentAdminUid={firebaseUid}
                onNotify={showToast}
              />
            )}

            {/* 4. SERVICES & PRODUCTS VISIBILITY */}
            {activePage === 'services' && (
              <AdminServiceControls
                controls={serviceControls}
                knownUsers={mergedUsersList.map((u) => ({
                  id: u.id,
                  name: u.name,
                  email: u.email,
                  phone: u.phone,
                }))}
                adminEmail={adminEmail}
                onNotify={showToast}
              />
            )}

            {/* 5. REVIEW QUEUE (CAC / NIN / BVN + SLIP RECOVERY + BVN RETRIEVALS) */}
            {activePage === 'review_queue' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
                      <ClipboardList className="w-5 h-5" />
                    </div>
                    <div>
                      <h1 className="text-xl font-bold text-white">
                        Submissions &amp; Review Hub
                      </h1>
                      <p className="text-xs text-slate-400">
                        Unified hub for NIN, BVN, CAC, TIN, Attestation &amp; Newspaper submissions — preview user files, download attachments, and release final PDFs/images.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#0D1629] border border-white/10">
                    {(
                      [
                        { id: 'manual_reviews', label: `Submissions Hub (${reviewRequests.length})` },
                        { id: 'slip_recovery', label: 'Verified Slips' },
                        { id: 'bvn_retrievals', label: 'BVN Retrievals' },
                        { id: 'portal_queue', label: `Legacy Queue (${queue.length})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setReviewSubTab(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                          reviewSubTab === tab.id
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {reviewSubTab === 'manual_reviews' && (
                  <AdminSubmissionsReviewHub
                    requests={reviewRequests}
                    knownUsers={mergedUsersList.map((u) => ({
                      id: u.id,
                      name: u.name,
                      email: u.email,
                      phone: u.phone,
                    }))}
                    adminEmail={adminEmail}
                    onNotify={showToast}
                  />
                )}

                {reviewSubTab === 'slip_recovery' && (
                  <VerificationRecoveryPanel
                    scope="admin"
                    onSelectSlip={(slip, mode) => {
                      setAdminPreviewSlip(slip);
                      setAdminSlipModalMode(mode);
                    }}
                  />
                )}

                {reviewSubTab === 'bvn_retrievals' && <AdminBvnRetrievalsSection />}

                {reviewSubTab === 'portal_queue' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-[#0d1428] border border-white/10">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['All', 'Pending', 'Processing', 'Approved', 'Rejected'] as const).map(
                          (st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setQueueFilter(st)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                                queueFilter === st
                                  ? 'bg-cyan-400 text-black'
                                  : 'bg-white/5 text-gray-300 hover:bg-white/10'
                              }`}
                            >
                              {st}
                            </button>
                          )
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="Search NIN, BVN, Reference, or Agent..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full sm:w-72 px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-white outline-none focus:border-cyan-400"
                      />
                    </div>

                    {filterQueueList(queue).length === 0 ? (
                      <div className="p-8 rounded-2xl bg-[#0d1428] border border-white/10 text-center text-xs text-slate-400">
                        No matching legacy queue items.
                      </div>
                    ) : (
                      filterQueueList(queue).map((item) => (
                        <div
                          key={item.id}
                          className="p-5 rounded-2xl bg-[#0d1428] border border-white/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
                        >
                          <div className="flex items-start gap-3.5">
                            {renderCategoryIcon(item.category)}
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono text-cyan-300 font-bold">
                                  {item.reference}
                                </span>
                                <span>·</span>
                                <span className="text-gray-300">{item.agentName}</span>
                                <span>·</span>
                                <span className="text-gray-400">{item.submittedAt}</span>
                                <span>·</span>
                                <span className="text-sky-300 font-bold">{item.status}</span>
                              </div>
                              <h3 className="text-base font-bold text-white">
                                {item.serviceTitle}
                              </h3>
                              <p className="text-xs font-mono text-emerald-300">
                                {item.targetIdentity}
                              </p>
                              <p className="text-xs text-gray-300">{item.details}</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 self-end md:self-center shrink-0">
                            <span className="px-3 py-1.5 rounded-lg bg-white/5 text-xs font-bold tabular-nums">
                              ₦{item.fee.toLocaleString()}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleQueueStatusChange(item.id, 'Processing')}
                              className="px-3 py-1.5 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 text-xs font-bold cursor-pointer"
                            >
                              Processing
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQueueStatusChange(item.id, 'Approved')}
                              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 text-black text-xs font-bold hover:bg-emerald-400 cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQueueStatusChange(item.id, 'Rejected')}
                              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 text-xs font-bold cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 6. SECURITY AUDIT LOGS */}
            {activePage === 'audit_logs' && <AdminSecurityAuditLogs logs={auditLogs} />}

            {/* 7. BROADCAST POP-UPS & HEADER MARQUEE ANNOUNCEMENTS */}
            {activePage === 'broadcasts' && (
              <div className="space-y-6">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-purple-500/15 border border-purple-400/30 text-purple-300 flex items-center justify-center shrink-0">
                    <BellRing className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold text-white">
                      Broadcast Pop-ups &amp; Header Announcements
                    </h1>
                    <p className="text-xs text-slate-400">
                      Send live Image, Text, or Image + Text pop-up modals to users, plus manage the top Sanarwa marquee.
                    </p>
                  </div>
                </div>

                {/* New Firestore Broadcast Pop-ups */}
                <AdminBroadcastPopups
                  notifications={broadcastPopups}
                  adminEmail={adminEmail}
                  onNotify={showToast}
                />

                {/* Existing Top-Header Sanarwa Marquee */}
                <div className="pt-4 border-t border-white/10 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-sky-400" />
                      <h2 className="text-sm font-extrabold uppercase tracking-wider text-sky-300">
                        Top-Header Scrolling Marquee (Sanarwa)
                      </h2>
                    </div>
                    {announcements.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearAllAnnouncements()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear All Marquee
                      </button>
                    )}
                  </div>

                  <div className="grid lg:grid-cols-2 gap-5">
                    <form
                      onSubmit={(e) => void handleCreateAnnouncement(e)}
                      className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3"
                    >
                      <input
                        type="text"
                        value={annTitle}
                        onChange={(e) => setAnnTitle(e.target.value)}
                        placeholder="Marquee Title (e.g. Sanarwa / NIN Live)"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                      />
                      <textarea
                        rows={2}
                        value={annMessage}
                        onChange={(e) => setAnnMessage(e.target.value)}
                        placeholder="Write top-bar marquee text..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                      />
                      <div className="grid grid-cols-2 gap-2.5">
                        <select
                          value={annTone}
                          onChange={(e) =>
                            setAnnTone(e.target.value as 'info' | 'promo' | 'alert')
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white"
                        >
                          <option value="info">Info (Blue)</option>
                          <option value="promo">Promo (Green)</option>
                          <option value="alert">Urgent Alert (Amber)</option>
                        </select>
                        <input
                          type="number"
                          min={5}
                          max={30}
                          value={annDuration}
                          onChange={(e) => setAnnDuration(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#070D1B] border border-white/15 text-xs text-white"
                        />
                      </div>
                      {annError && <p className="text-xs text-rose-400">{annError}</p>}
                      <button
                        type="submit"
                        disabled={annBusy}
                        className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs cursor-pointer"
                      >
                        {annBusy ? 'Publishing...' : 'Publish to Header Marquee'}
                      </button>
                    </form>

                    <div className="space-y-2.5">
                      {announcements.length === 0 ? (
                        <div className="p-6 rounded-2xl bg-[#0D1629] border border-white/10 text-center text-xs text-slate-400">
                          No marquee announcements published yet.
                        </div>
                      ) : (
                        announcements.map((ann) => (
                          <div
                            key={ann.id}
                            className="p-3.5 rounded-2xl bg-[#0D1629] border border-white/10 flex items-start justify-between gap-3"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-xs font-bold text-white">{ann.title}</p>
                              <p className="text-xs text-slate-300 break-words">{ann.message}</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleToggleAnnouncement(ann.id)}
                                className="px-2.5 py-1 rounded-lg bg-white/10 text-xs font-bold text-sky-300 cursor-pointer"
                              >
                                {ann.active ? 'Hide' : 'Show'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAnnouncement(ann.id)}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-bold cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 8. SETTINGS (VTU HUB, PRICING, API GATEWAYS, CLOUD STORAGE, ADMIN PROFILE & PASSCODE) */}
            {activePage === 'settings' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0D1629] border border-white/10">
                  {(
                    [
                      { id: 'vtu_hub', label: 'VTU & Profit Margins', icon: Smartphone, superOnly: false },
                      { id: 'pricing', label: 'Service Pricing', icon: DollarSign, superOnly: true },
                      { id: 'gateways', label: 'API Gateways', icon: Wifi, superOnly: true },
                      { id: 'cloud_storage', label: 'Cloud Storage', icon: HardDrive, superOnly: true },
                      { id: 'profile', label: 'Profile & Passcode', icon: Lock, superOnly: false },
                    ] as const
                  )
                    .filter((t) => !t.superOnly || isSuperAdmin)
                    .map((tab) => {
                      const Icon = tab.icon;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSettingsSubTab(tab.id)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                            settingsSubTab === tab.id
                              ? 'bg-sky-400 text-slate-950'
                              : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {tab.label}
                        </button>
                      );
                    })}
                </div>

                {settingsSubTab === 'vtu_hub' && (
                  <AdminVtuPanel isSuperAdmin={isSuperAdmin} onNotify={showToast} />
                )}

                {settingsSubTab === 'pricing' && isSuperAdmin && (
                  <div className="space-y-3">
                    {pricing.map((item) => (
                      <div
                        key={item.id}
                        className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-xs text-sky-300">{item.category}</p>
                          <p className="text-sm font-bold text-white">{item.serviceName}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span>Sell ₦</span>
                            <input
                              type="number"
                              value={item.userPrice}
                              onChange={(e) =>
                                setPricing((prev) =>
                                  prev.map((p) =>
                                    p.id === item.id ? { ...p, userPrice: Number(e.target.value) } : p
                                  )
                                )
                              }
                              aria-label={`User price for ${item.serviceName}`}
                              className="w-24 px-2.5 py-1.5 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white font-mono tabular-nums"
                            />
                          </label>
                          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span>Cost ₦</span>
                            <input
                              type="number"
                              value={item.apiCost}
                              onChange={(e) =>
                                setPricing((prev) =>
                                  prev.map((p) =>
                                    p.id === item.id ? { ...p, apiCost: Number(e.target.value) } : p
                                  )
                                )
                              }
                              aria-label={`API cost for ${item.serviceName}`}
                              className="w-24 px-2.5 py-1.5 rounded-lg bg-[#070D1B] border border-rose-400/25 text-xs text-rose-200 font-mono tabular-nums"
                            />
                          </label>
                          <span className="text-[11px] font-mono tabular-nums text-emerald-300 px-1.5">
                            Profit: ₦{Math.max(0, (item.userPrice || 0) - (item.apiCost || 0)).toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleUpdatePricing(item)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {settingsSubTab === 'gateways' && isSuperAdmin && (
                  <div className="grid md:grid-cols-2 gap-4">
                    <div className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-5 h-5 text-sky-400" />
                        <h3 className="text-base font-bold text-white">Paystack Payment Gateway</h3>
                      </div>
                      <p className="text-xs text-slate-300">
                        Status:{' '}
                        <strong
                          className={
                            paystackStatus?.configured ? 'text-emerald-400' : 'text-amber-300'
                          }
                        >
                          {paystackStatus?.configured ? 'Configured' : 'Not Configured'}
                        </strong>
                      </p>
                      <p className="text-xs text-slate-400">
                        Mode: {paystackStatus?.mode || 'unconfigured'} · Key Type:{' '}
                        {paystackStatus?.keyType || 'Not Configured'}
                      </p>
                    </div>

                    <div className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Wifi className="w-5 h-5 text-emerald-400" />
                        <h3 className="text-base font-bold text-white">
                          {lumiIdStatus?.provider || '3X Hub'} Identity &amp; Verification API
                        </h3>
                      </div>
                      <p className="text-xs text-slate-300">
                        3X Hub Verification API Key:{' '}
                        <strong
                          className={
                            lumiIdStatus?.verifyplatformConfigured
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }
                        >
                          {lumiIdStatus?.verifyplatformConfigured
                            ? 'Active (Server Env)'
                            : 'Not Configured (Add Gateway Key in Secrets)'}
                        </strong>
                      </p>
                      <p className="text-xs text-slate-300">
                        Webhook Secret:{' '}
                        <strong
                          className={
                            lumiIdStatus?.webhookConfigured ? 'text-emerald-400' : 'text-amber-300'
                          }
                        >
                          {lumiIdStatus?.webhookConfigured ? 'Verified HMAC Active' : 'Missing'}
                        </strong>
                      </p>
                    </div>
                  </div>
                )}

                {settingsSubTab === 'cloud_storage' && isSuperAdmin && (
                  <CloudStorageManager
                    scope="admin"
                    title="Firebase Storage Document Manager"
                    subtitle="Inspect verified 3X Hub PDFs, portrait photos, A4 sheets, review results, and payment receipts stored permanently in Firebase Storage."
                  />
                )}

                {settingsSubTab === 'profile' && (
                  <div className="grid lg:grid-cols-2 gap-5">
                    <div className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-bold text-white">Admin Profile</h3>
                        <button
                          type="button"
                          onClick={() => void handleSendPasswordReset()}
                          className="text-xs font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          Send Password Reset Email
                        </button>
                      </div>
                      <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3">
                        <div className="relative">
                          <AtSign className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={profileUsername}
                            onChange={(e) => setProfileUsername(e.target.value)}
                            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                          />
                        </div>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="email"
                            value={profileEmail}
                            onChange={(e) => setProfileEmail(e.target.value)}
                            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                          />
                        </div>
                        {profileErr && <p className="text-xs text-rose-400">{profileErr}</p>}
                        {profileMsg && <p className="text-xs text-emerald-400">{profileMsg}</p>}
                        <button
                          type="submit"
                          disabled={profileBusy}
                          className="glow-btn px-5 py-2.5 rounded-xl text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
                        >
                          {profileBusy ? 'Saving...' : 'Save Admin Profile'}
                        </button>
                      </form>
                    </div>

                    {isSuperAdmin && (
                      <div className="p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
                        <div className="flex items-center gap-2">
                          <Lock className="w-4 h-4 text-sky-400" />
                          <h3 className="text-base font-bold text-white">
                            Update Super Admin Owner Passcode
                          </h3>
                        </div>
                        <form onSubmit={(e) => void handleUpdatePasscode(e)} className="space-y-3">
                          <input
                            type="password"
                            placeholder="New Owner Passcode"
                            value={newOwnerPasscode}
                            onChange={(e) => setNewOwnerPasscode(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                          />
                          <input
                            type="password"
                            placeholder="Confirm New Passcode"
                            value={confirmOwnerPasscode}
                            onChange={(e) => setConfirmOwnerPasscode(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                          />
                          {passcodeErr && <p className="text-xs text-rose-400">{passcodeErr}</p>}
                          {passcodeMsg && <p className="text-xs text-emerald-400">{passcodeMsg}</p>}
                          <button
                            type="submit"
                            disabled={passcodeBusy}
                            className="glow-btn px-5 py-2.5 rounded-xl text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
                          >
                            {passcodeBusy ? 'Saving...' : 'Update Owner Passcode'}
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Fund / Debit Agent Wallet Modal */}
      {fundModalAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="glass-card max-w-md w-full rounded-3xl p-6 border border-sky-400/30 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Manage Wallet: {fundModalAgent.name}
              </h3>
              <button
                type="button"
                onClick={() => setFundModalAgent(null)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={(e) => void handleFundAgentSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070D1B]">
                <button
                  type="button"
                  onClick={() => setFundAction('credit')}
                  className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                    fundAction === 'credit'
                      ? 'bg-emerald-400 text-black'
                      : 'text-gray-300 hover:text-white'
                  }`}
                >
                  + Credit Wallet
                </button>
                <button
                  type="button"
                  onClick={() => setFundAction('debit')}
                  className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                    fundAction === 'debit'
                      ? 'bg-amber-400 text-black'
                      : 'text-gray-300 hover:text-white'
                  }`}
                >
                  - Debit Wallet
                </button>
              </div>
              <input
                type="number"
                min={1}
                placeholder="Enter amount (e.g. 500)"
                value={fundAmount}
                onChange={(e) => setFundAmount(e.target.value)}
                className="w-full p-3 rounded-xl bg-white/10 border border-white/20 text-white font-bold text-base tabular-nums outline-none"
              />
              <button
                type="submit"
                className="glow-btn w-full py-3 rounded-xl text-black font-bold text-sm cursor-pointer"
              >
                {fundAction === 'credit'
                  ? `Credit ₦${Number(fundAmount || 0).toLocaleString()} Now`
                  : `Debit ₦${Number(fundAmount || 0).toLocaleString()} Now`}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Protected Confirmation Modal: Delete Single or Selected User(s) */}
      {deleteTargetUsers.length > 0 && isSuperAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#0D1629] border border-rose-500/35 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-center text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-white">
                  {deleteTargetUsers.length === 1
                    ? 'Delete User Account?'
                    : `Delete ${deleteTargetUsers.length} Selected Users?`}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  This permanently removes their 3XHUB profile, revokes active sessions, and blocks future sign-in.
                </p>
              </div>
            </div>

            <div className="max-h-44 overflow-y-auto rounded-xl bg-[#070D1B] border border-white/10 divide-y divide-white/[0.06]">
              {deleteTargetUsers.map((u) => (
                <div key={u.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{u.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">{u.email}</p>
                  </div>
                  <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                    ₦{u.walletBalance.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTargetUsers([])}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleConfirmDeleteUsers()}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleteBusy
                  ? 'Deleting...'
                  : deleteTargetUsers.length === 1
                    ? 'Confirm Delete'
                    : `Delete ${deleteTargetUsers.length} Users`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Protected Confirmation Modal: Reset All Wallets to ₦0.00 */}
      {resetAllModalOpen && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0D1629] border border-red-500/35 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/35 flex items-center justify-center text-red-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Reset All Wallets to ₦0.00</h3>
                  <p className="text-xs text-red-300/90">Super Admin Production Clean-Start Tool</p>
                </div>
              </div>
              <button
                type="button"
                disabled={resetAllBusy}
                onClick={() => setResetAllModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={(e) => void handleResetAllWallets(e)} className="space-y-3.5">
              <input
                type="text"
                autoComplete="off"
                placeholder="Type RESET to confirm"
                value={resetConfirmText}
                onChange={(e) => {
                  setResetConfirmText(e.target.value);
                  if (resetAllErr) setResetAllErr('');
                }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-red-400 text-sm font-mono text-white outline-none"
              />
              {resetAllErr && (
                <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                  {resetAllErr}
                </p>
              )}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={resetAllBusy}
                  onClick={() => setResetAllModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetAllBusy || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-45 text-xs font-bold text-white cursor-pointer"
                >
                  {resetAllBusy ? 'Resetting...' : 'Confirm Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <VerifiedSlipModal
        isOpen={Boolean(adminPreviewSlip)}
        onClose={() => setAdminPreviewSlip(null)}
        slip={adminPreviewSlip}
        initialMode={adminSlipModalMode}
      />

      {recoveryModalTarget && (
        <AdminUserRecoveryModal
          target={recoveryModalTarget}
          linkedRequest={recoveryLinkedReq}
          adminEmail={adminEmail}
          adminUid={firebaseUid}
          isSuperAdmin={isSuperAdmin}
          firebaseAuthSignedIn={firebaseAuthSignedIn}
          onClose={() => {
            setRecoveryModalTarget(null);
            setRecoveryLinkedReq(null);
          }}
          onNotify={showToast}
          onUpdated={() => void loadRecoveryRequests()}
          onToggleStatus={(u) =>
            void handleToggleAgentStatus({
              id: u.id,
              name: u.name,
              email: u.email,
              phone: u.phone,
              tier: 'Standard User',
              walletBalance: 0,
              virtualAccount: '—',
              status: u.status,
              joinedAt: '—',
            })
          }
          onRequestDeleteUser={(u) =>
            setDeleteTargetUsers([
              {
                id: u.id,
                name: u.name,
                email: u.email,
                phone: '—',
                tier: 'Standard User',
                walletBalance: 0,
                virtualAccount: '—',
                status: 'Active',
                joinedAt: '—',
                role: u.role,
              },
            ])
          }
        />
      )}
    </div>
  );
}

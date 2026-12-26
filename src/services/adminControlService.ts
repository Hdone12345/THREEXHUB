import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { auth, db, storage } from '../firebase';
import { apiFetch } from './apiClient';

export const SUPER_ADMIN_EMAIL = 'harunaishaq2456@gmail.com';

export interface ControlledServiceMeta {
  id: string;
  name: string;
  category: 'VTU & Digital' | 'NIN & Identity' | 'BVN Services' | 'CAC & Legal' | 'Tools & Lookups';
}

export const CONTROLLED_SERVICE_CATALOG: ControlledServiceMeta[] = [
  { id: 'vtu_hub', name: 'VTU & Digital Hub', category: 'VTU & Digital' },
  { id: 'buy_data', name: 'Buy Data', category: 'VTU & Digital' },
  { id: 'buy_airtime', name: 'Buy Airtime', category: 'VTU & Digital' },
  { id: 'exam_pins', name: 'Exam PINs', category: 'VTU & Digital' },
  { id: 'passport_studio', name: 'Passport Studio', category: 'Tools & Lookups' },
  { id: 'plastic_id_card', name: 'Bulk A4 Plastic ID Cards', category: 'NIN & Identity' },
  { id: 'nin', name: 'NIN Verification', category: 'NIN & Identity' },
  { id: 'phone', name: 'NIN Phone Lookup', category: 'NIN & Identity' },
  { id: 'demo', name: 'NIN Demographic Search', category: 'NIN & Identity' },
  { id: 'nin_validation', name: 'NIN Validation', category: 'NIN & Identity' },
  { id: 'nin_mod', name: 'NIN Modification', category: 'NIN & Identity' },
  { id: 'nin_enrollment', name: 'NIN Enrollment', category: 'NIN & Identity' },
  { id: 'suspended_nin_bvn', name: 'Suspended NIN/BVN Generated', category: 'NIN & Identity' },
  { id: 'personalization', name: 'NIN Personalization', category: 'NIN & Identity' },
  { id: 'self_service_unblock', name: 'Self Service Unblock', category: 'NIN & Identity' },
  { id: 'biometrics_verify', name: 'Face & Liveness', category: 'NIN & Identity' },
  { id: 'ipe_clearance', name: 'IPE Clearance', category: 'NIN & Identity' },
  { id: 'ipe_mod_clearance', name: 'IPE Mod Clearance', category: 'NIN & Identity' },
  { id: 'bvn', name: 'BVN Verification', category: 'BVN Services' },
  { id: 'bvn_retrieve', name: 'BVN Retrieval', category: 'BVN Services' },
  { id: 'bvn_onboard', name: 'BVN Licence — Agent Onboarding', category: 'BVN Services' },
  { id: 'bvn_deletion', name: 'BVN Deletion', category: 'BVN Services' },
  { id: 'bvn_mod', name: 'BVN Modification', category: 'BVN Services' },
  { id: 'nuban_verify', name: 'NUBAN Lookup', category: 'BVN Services' },
  { id: 'cac', name: 'CAC Registration', category: 'CAC & Legal' },
  { id: 'cac_annual_return', name: 'CAC Annual Return', category: 'CAC & Legal' },
  { id: 'cac_modification', name: 'CAC Modification', category: 'CAC & Legal' },
  { id: 'scuml_registration', name: 'SCUML Registration', category: 'CAC & Legal' },
  { id: 'attestation', name: 'NPC Birth Attestation', category: 'CAC & Legal' },
  { id: 'newspaper_pub', name: 'Newspaper Publication', category: 'CAC & Legal' },
  { id: 'tin_number', name: 'TIN Number Generation', category: 'CAC & Legal' },
  { id: 'jamb_services', name: 'JAMB Services', category: 'CAC & Legal' },
  { id: 'kyb_cac', name: 'KYB CAC Verify', category: 'Tools & Lookups' },
  { id: 'kyb_tin', name: 'KYB TIN Verify', category: 'Tools & Lookups' },
  { id: 'verify_hub', name: 'Instant Lookups Hub', category: 'Tools & Lookups' },
];

export const ADMIN_PERMISSION_OPTIONS = [
  { id: 'manage_users', label: 'Manage Users' },
  { id: 'manage_services', label: 'Services & Visibility' },
  { id: 'review_queue', label: 'Review Queue (CAC/NIN/BVN)' },
  { id: 'broadcasts', label: 'Broadcast Pop-ups' },
  { id: 'view_audit_logs', label: 'View Audit Logs' },
  { id: 'vtu_operations', label: 'VTU Operations' },
] as const;

export type ServiceVisibilityStatus = 'active' | 'hidden' | 'suspended';

export type ReviewRequestStatus =
  | 'Pending Review'
  | 'In Progress'
  | 'Completed / Released'
  | 'Action Required'
  | 'Rejected';

export const REVIEW_REQUEST_STATUSES: ReviewRequestStatus[] = [
  'Pending Review',
  'In Progress',
  'Completed / Released',
  'Action Required',
  'Rejected',
];

export type BroadcastFormat = 'image' | 'text' | 'image_text';

export interface AdminMemberRecord {
  adminId: string;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'admin_1' | 'super_admin';
  permissions: string[];
  addedBy: string;
  createdAtMs: number;
  createdAtLabel: string;
}

export interface SecurityAuditLogRecord {
  logId: string;
  adminEmail: string;
  adminUid: string;
  actionType: string;
  targetId: string;
  details: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: 'user' | 'admin' | 'super_admin';
  action: string;
  referenceId: string;
  summary: string;
  status: 'success' | 'failed';
  createdAtMs: number;
  createdAtLabel: string;
  dateKey: string;
}

export interface ServiceControlRecord {
  serviceId: string;
  name: string;
  category: string;
  status: ServiceVisibilityStatus;
  suspendMessage: string;
  allowedUserIds: string[];
  /** Legacy alias kept in sync for backward compatibility */
  suspendReason: string;
  /** Legacy alias kept in sync for backward compatibility */
  allowedUsers: string[];
  updatedBy: string;
  updatedAtMs: number;
}

export interface ReviewRequestAttachment {
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  downloadURL?: string;
  storagePath?: string;
}

export type SubmissionHubCategory =
  | 'all'
  | 'nin'
  | 'bvn'
  | 'cac'
  | 'tin'
  | 'attestation'
  | 'newspaper';

export type ReviewPaymentStatus = 'PAID' | 'REFUNDED' | 'PENDING';

export interface ManualReviewRequestRecord {
  requestId: string;
  reference: string;
  userId: string;
  userEmail: string;
  userName: string;
  userPhone: string;
  category: string;
  serviceId: string;
  serviceTitle: string;
  targetIdentity: string;
  details: string;
  submittedFields: Record<string, string>;
  fee: number;
  paymentStatus: ReviewPaymentStatus;
  status: ReviewRequestStatus;
  adminComment: string;
  resultDownloadURL: string;
  resultStoragePath: string;
  resultFileName: string;
  attachments: ReviewRequestAttachment[];
  reviewedBy: string;
  createdAtMs: number;
  createdAtLabel: string;
  updatedAtMs: number;
}

export interface BroadcastNotificationRecord {
  notifId: string;
  format: BroadcastFormat;
  title: string;
  message: string;
  imageUrl: string;
  imageStoragePath: string;
  targetType: 'all' | 'targeted';
  targetUsers: string[];
  active: boolean;
  createdBy: string;
  createdAtMs: number;
  createdAtLabel: string;
}

function sanitizeDocId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
  if (cleaned.length >= 3) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return cleaned.slice(0, 96) || `file_${Date.now()}`;
}

function toTimestampMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toDate().getTime();
  if (
    value &&
    typeof value === 'object' &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    return ((value as { seconds: number }).seconds || 0) * 1000;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return 0;
}

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toDateKey(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ============================================================================
// 1. Immutable Security & Activity Audit Logs (`audit_logs`)
// ============================================================================
function sanitizeAuditText(raw: string, maxLen = 500): string {
  // Never log plain-text passwords, transaction PINs, Bearer tokens, or API keys
  return String(raw || '')
    .replace(/\b(password|passwd|pwd|pin|secret|apikey|api_key|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(sk_live|sk_test|pk_live|pk_test|AIza)[A-Za-z0-9_\-]{8,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .trim()
    .slice(0, maxLen);
}

function resolveCurrentActorRole(email: string, explicitRole?: string): 'user' | 'admin' | 'super_admin' {
  const r = String(explicitRole || '').trim().toLowerCase();
  if (r === 'super_admin') return 'super_admin';
  if (r === 'admin' || r === 'admin_1') return 'admin';
  if (email.toLowerCase() === SUPER_ADMIN_EMAIL) return 'super_admin';
  return 'user';
}

export async function logAuditEvent(params: {
  actorUid?: string;
  actorEmail?: string;
  actorName?: string;
  actorRole?: 'user' | 'admin' | 'super_admin';
  action: string;
  targetId?: string;
  referenceId?: string;
  summary: string;
  status?: 'success' | 'failed';
}): Promise<void> {
  if (!auth.currentUser) return;
  const logId = sanitizeDocId(
    `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    'log'
  );
  const safeUid = (params.actorUid || auth.currentUser.uid || '').trim().slice(0, 128);
  const safeEmail = (params.actorEmail || auth.currentUser.email || 'user@3xhub.ng')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const safeName = sanitizeAuditText(
    params.actorName || auth.currentUser.displayName || safeEmail.split('@')[0] || '3XHUB User',
    120
  );
  const safeRole = resolveCurrentActorRole(safeEmail, params.actorRole);
  const safeAction = params.action
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .slice(0, 64) || 'PORTAL_ACTION';
  const safeRef = sanitizeAuditText(params.referenceId || params.targetId || safeUid, 160);
  const safeTarget = sanitizeAuditText(params.targetId || params.referenceId || safeUid, 160);
  const safeSummary = sanitizeAuditText(params.summary || safeAction, 500);
  const safeStatus: 'success' | 'failed' = params.status === 'failed' ? 'failed' : 'success';

  // Non-admin users may only log strictly under their own UID with actorRole='user'
  const enforcedActorUid = safeRole === 'user' ? auth.currentUser.uid : safeUid;
  const enforcedActorRole: 'user' | 'admin' | 'super_admin' =
    safeEmail === SUPER_ADMIN_EMAIL ? 'super_admin' : safeRole;

  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      logId,
      // Legacy compatibility fields
      adminEmail: safeEmail,
      adminUid: enforcedActorUid,
      actionType: safeAction,
      targetId: safeTarget,
      details: safeSummary,
      // Unified audit fields
      actorUid: enforcedActorUid,
      actorEmail: safeEmail,
      actorName: safeName,
      actorRole: enforcedActorRole,
      action: safeAction,
      referenceId: safeRef,
      summary: safeSummary,
      status: safeStatus,
      timestamp: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[AuditLog] Failed to write audit log:', err);
  }
}

export async function writeAuditLog(params: {
  adminEmail: string;
  adminUid?: string;
  adminName?: string;
  actionType: string;
  targetId: string;
  details: string;
  status?: 'success' | 'failed';
}): Promise<void> {
  const emailLower = (params.adminEmail || auth.currentUser?.email || '').trim().toLowerCase();
  const inferredRole: 'admin' | 'super_admin' =
    emailLower === SUPER_ADMIN_EMAIL ? 'super_admin' : 'admin';
  await logAuditEvent({
    actorUid: params.adminUid,
    actorEmail: emailLower,
    actorName: params.adminName,
    actorRole: inferredRole,
    action: params.actionType,
    targetId: params.targetId,
    referenceId: params.targetId,
    summary: params.details,
    status: params.status || 'success',
  });
}

export function subscribeToAuditLogs(
  onData: (logs: SecurityAuditLogRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'audit_logs'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const items: SecurityAuditLogRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const ms = toTimestampMs(d.timestamp || d.createdAt);
        const actorEmail = String(d.actorEmail || d.adminEmail || '');
        const action = String(d.action || d.actionType || 'ADMIN_ACTION');
        const targetId = String(d.targetId || d.referenceId || '');
        const summary = String(d.summary || d.details || '');
        const rawRole = String(d.actorRole || '').toLowerCase();
        const actorRole: 'user' | 'admin' | 'super_admin' =
          rawRole === 'super_admin'
            ? 'super_admin'
            : rawRole === 'user'
              ? 'user'
              : actorEmail.toLowerCase() === SUPER_ADMIN_EMAIL
                ? 'super_admin'
                : 'admin';
        const status: 'success' | 'failed' =
          String(d.status || '').toLowerCase() === 'failed' ? 'failed' : 'success';
        return {
          logId: String(d.logId || docSnap.id),
          adminEmail: actorEmail,
          adminUid: String(d.actorUid || d.adminUid || ''),
          actionType: action,
          targetId,
          details: summary,
          actorUid: String(d.actorUid || d.adminUid || ''),
          actorEmail,
          actorName: String(d.actorName || actorEmail.split('@')[0] || '3XHUB User'),
          actorRole,
          action,
          referenceId: String(d.referenceId || targetId),
          summary,
          status,
          createdAtMs: ms,
          createdAtLabel: formatDateTime(ms),
          dateKey: toDateKey(ms),
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (err) => {
      console.warn('[AuditLog] Subscription error:', err);
      onError?.(err);
    }
  );
}

// ============================================================================
// 2. Admin Management (`admins` + `users/{uid}.role` sync)
// ============================================================================
export function subscribeToAdmins(
  onData: (admins: AdminMemberRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'admins'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: AdminMemberRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const ms = toTimestampMs(d.createdAt);
        const role =
          d.role === 'super_admin' || d.role === 'admin_1' || d.role === 'admin'
            ? d.role
            : 'admin';
        return {
          adminId: String(d.adminId || docSnap.id),
          uid: String(d.uid || ''),
          email: String(d.email || '').toLowerCase(),
          displayName: String(d.displayName || d.email || 'Admin'),
          role,
          permissions: Array.isArray(d.permissions)
            ? d.permissions.filter((p): p is string => typeof p === 'string')
            : [],
          addedBy: String(d.addedBy || ''),
          createdAtMs: ms,
          createdAtLabel: formatDateTime(ms),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.warn('[Admins] Subscription error:', err);
      onError?.(err);
    }
  );
}

export async function addAdminMember(params: {
  email: string;
  uid?: string;
  displayName?: string;
  role?: 'admin' | 'admin_1';
  permissions: string[];
  addedByEmail: string;
}): Promise<AdminMemberRecord> {
  const email = params.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Enter a valid email address for the new admin.');
  }
  const cleanUid = (params.uid || '').trim();
  const adminId = cleanUid
    ? sanitizeDocId(cleanUid, 'adm')
    : sanitizeDocId(`adm_${email.replace(/[^a-z0-9]/g, '_')}`, 'adm');
  const displayName = (params.displayName || email.split('@')[0] || 'Staff Admin')
    .trim()
    .slice(0, 120);
  const role: 'admin' | 'admin_1' = params.role === 'admin_1' ? 'admin_1' : 'admin';
  const permissions = params.permissions.slice(0, 20);
  const addedBy = (params.addedByEmail || SUPER_ADMIN_EMAIL).trim().toLowerCase().slice(0, 160);

  const docRef = doc(db, 'admins', adminId);
  const existing = await getDoc(docRef);
  if (existing.exists()) {
    await updateDoc(docRef, {
      uid: cleanUid,
      email,
      displayName,
      role,
      permissions,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(docRef, {
      adminId,
      uid: cleanUid,
      email,
      displayName,
      role,
      permissions,
      addedBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Sync matching users/{uid}.role if UID is known so Firestore rules reflect immediately
  if (cleanUid) {
    try {
      const userRef = doc(db, 'users', cleanUid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await updateDoc(userRef, {
          role,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.warn('[Admins] Could not sync users/{uid}.role:', err);
    }
  }

  await writeAuditLog({
    adminEmail: addedBy,
    actionType: existing.exists() ? 'UPDATE_ADMIN' : 'ADD_ADMIN',
    targetId: cleanUid || email,
    details: `${existing.exists() ? 'Updated' : 'Granted'} ${role} access to ${email} (${permissions.join(', ') || 'standard permissions'})`,
  });

  return {
    adminId,
    uid: cleanUid,
    email,
    displayName,
    role,
    permissions,
    addedBy,
    createdAtMs: Date.now(),
    createdAtLabel: formatDateTime(Date.now()),
  };
}

export async function updateAdminMember(params: {
  adminId: string;
  uid?: string;
  email: string;
  displayName: string;
  role: 'admin' | 'admin_1';
  permissions: string[];
  updatedByEmail: string;
}): Promise<void> {
  if (params.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
    throw new Error('The primary Super Admin account cannot be downgraded.');
  }
  const docRef = doc(db, 'admins', params.adminId);
  await updateDoc(docRef, {
    uid: (params.uid || '').trim(),
    email: params.email.trim().toLowerCase(),
    displayName: params.displayName.trim().slice(0, 120) || params.email.split('@')[0],
    role: params.role,
    permissions: params.permissions.slice(0, 20),
    updatedAt: serverTimestamp(),
  });

  if (params.uid && params.uid.trim()) {
    try {
      const userRef = doc(db, 'users', params.uid.trim());
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await updateDoc(userRef, {
          role: params.role,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }

  await writeAuditLog({
    adminEmail: params.updatedByEmail,
    actionType: 'UPDATE_ADMIN',
    targetId: params.uid || params.email,
    details: `Updated admin ${params.email} role=${params.role}, permissions=[${params.permissions.join(', ')}]`,
  });
}

export async function deleteAdminMember(params: {
  member: AdminMemberRecord;
  actorEmail: string;
  actorUid?: string;
}): Promise<void> {
  const { member, actorEmail, actorUid } = params;
  const targetEmail = member.email.trim().toLowerCase();
  if (
    targetEmail === SUPER_ADMIN_EMAIL ||
    member.role === 'super_admin' ||
    (actorUid && (member.uid === actorUid || member.adminId === actorUid))
  ) {
    throw new Error('Cannot revoke or delete the Super Admin account or your own active session.');
  }

  await deleteDoc(doc(db, 'admins', member.adminId));

  // Immediately revoke role on users/{uid} if linked
  const linkedUid = member.uid || (member.adminId.startsWith('adm_') ? '' : member.adminId);
  if (linkedUid) {
    try {
      const userRef = doc(db, 'users', linkedUid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await updateDoc(userRef, {
          role: 'user',
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.warn('[Admins] Could not reset users/{uid}.role on delete:', err);
    }
  }

  await writeAuditLog({
    adminEmail: actorEmail,
    adminUid: actorUid,
    actionType: 'DELETE_ADMIN',
    targetId: linkedUid || targetEmail,
    details: `Revoked Admin access for ${targetEmail}`,
  });
}

// ============================================================================
// 3. Service & Product Visibility / Suspension Controls (`services`)
// ============================================================================
function normalizeAllowlistIds(rawLists: Array<unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of rawLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      const key = trimmed.toLowerCase();
      if (trimmed.length >= 3 && !seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
      }
      if (out.length >= 200) return out;
    }
  }
  return out;
}

export function subscribeToServiceControls(
  onData: (controls: Record<string, ServiceControlRecord>) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'services'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, ServiceControlRecord> = {};
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        const sid = String(d.serviceId || docSnap.id);
        const status: ServiceVisibilityStatus =
          d.status === 'hidden' || d.status === 'suspended' ? d.status : 'active';
        const suspendMsg = String(d.suspendMessage ?? d.suspendReason ?? '');
        const mergedIds = normalizeAllowlistIds([d.allowedUserIds, d.allowedUsers]);
        map[sid] = {
          serviceId: sid,
          name: String(d.name || sid),
          category: String(d.category || 'General'),
          status,
          suspendMessage: suspendMsg,
          allowedUserIds: mergedIds,
          suspendReason: suspendMsg,
          allowedUsers: mergedIds,
          updatedBy: String(d.updatedBy || ''),
          updatedAtMs: toTimestampMs(d.updatedAt),
        };
      }
      onData(map);
    },
    (err) => {
      console.warn('[Services] Subscription error:', err);
      onError?.(err);
    }
  );
}

export async function saveServiceControl(params: {
  serviceId: string;
  name: string;
  category: string;
  status: ServiceVisibilityStatus;
  suspendMessage?: string;
  suspendReason?: string;
  allowedUserIds?: string[];
  allowedUsers?: string[];
  adminEmail: string;
}): Promise<void> {
  const sid = sanitizeDocId(params.serviceId, 'svc');
  const cleanAllowed = normalizeAllowlistIds([params.allowedUserIds, params.allowedUsers]);
  const cleanMessage = String(params.suspendMessage ?? params.suspendReason ?? '')
    .trim()
    .slice(0, 280);
  const safeAdmin = (params.adminEmail || auth.currentUser?.email || SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase()
    .slice(0, 160);

  await setDoc(doc(db, 'services', sid), {
    serviceId: sid,
    name: params.name.trim().slice(0, 120),
    category: params.category.trim().slice(0, 64),
    status: params.status,
    suspendMessage: cleanMessage,
    allowedUserIds: cleanAllowed,
    suspendReason: cleanMessage,
    allowedUsers: cleanAllowed,
    updatedBy: safeAdmin,
    updatedAt: serverTimestamp(),
  });

  const actionType =
    params.status === 'hidden'
      ? 'HIDE_SERVICE'
      : params.status === 'suspended'
        ? 'SUSPEND_SERVICE'
        : 'ACTIVATE_SERVICE';

  await writeAuditLog({
    adminEmail: safeAdmin,
    actionType,
    targetId: sid,
    details:
      params.status === 'suspended'
        ? `Suspended "${params.name}" (${cleanAllowed.length} allowed exception(s)) — Message: ${cleanMessage || 'Temporarily unavailable'}`
        : params.status === 'hidden'
          ? `Hidden "${params.name}" (${cleanAllowed.length} allowed exception(s))`
          : `Activated "${params.name}" for all users (${cleanAllowed.length} saved exception(s))`,
  });
}

export async function bulkUpdateServiceAllowlist(params: {
  serviceId: string;
  serviceMeta: ControlledServiceMeta;
  currentControl?: ServiceControlRecord;
  identifiers: string[];
  mode: 'grant' | 'revoke';
  adminEmail: string;
}): Promise<void> {
  const existingAllowed = normalizeAllowlistIds([
    params.currentControl?.allowedUserIds,
    params.currentControl?.allowedUsers,
  ]);
  const lowerMap = new Map<string, string>();
  for (const id of existingAllowed) {
    lowerMap.set(id.toLowerCase(), id);
  }
  const cleanTargets = params.identifiers.map((x) => x.trim()).filter((x) => x.length >= 3);

  for (const id of cleanTargets) {
    const key = id.toLowerCase();
    if (params.mode === 'grant') {
      lowerMap.set(key, id);
    } else {
      lowerMap.delete(key);
    }
  }

  const nextAllowed = Array.from(lowerMap.values()).slice(0, 200);
  const nextStatus: ServiceVisibilityStatus =
    params.currentControl?.status || 'hidden';
  const nextMessage =
    params.currentControl?.suspendMessage ?? params.currentControl?.suspendReason ?? '';

  await setDoc(doc(db, 'services', params.serviceId), {
    serviceId: params.serviceId,
    name: params.serviceMeta.name,
    category: params.serviceMeta.category,
    status: nextStatus,
    suspendMessage: nextMessage,
    allowedUserIds: nextAllowed,
    suspendReason: nextMessage,
    allowedUsers: nextAllowed,
    updatedBy: params.adminEmail.trim().toLowerCase().slice(0, 160),
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    adminEmail: params.adminEmail,
    actionType: 'BULK_SERVICE_ACCESS',
    targetId: params.serviceId,
    details: `${params.mode === 'grant' ? 'Allowed' : 'Revoked'} "${params.serviceMeta.name}" access for ${cleanTargets.length} selected user(s) (total allowed: ${nextAllowed.length}).`,
  });
}

export function isUserAllowlistedForService(
  cfg: ServiceControlRecord | undefined,
  user?: { uid?: string; email?: string; isAdmin?: boolean }
): boolean {
  if (!cfg) return false;
  if (user?.isAdmin) return true;
  const uidLower = (user?.uid || '').trim().toLowerCase();
  const emailLower = (user?.email || '').trim().toLowerCase();
  const pool = normalizeAllowlistIds([cfg.allowedUserIds, cfg.allowedUsers]);
  return pool.some((entry) => {
    const e = entry.trim().toLowerCase();
    return (uidLower && e === uidLower) || (emailLower && e === emailLower);
  });
}

export function evaluateServiceAccess(
  serviceId: string,
  controls: Record<string, ServiceControlRecord>,
  user?: { uid?: string; email?: string; isAdmin?: boolean }
): {
  visible: boolean;
  suspended: boolean;
  suspendReason: string;
  suspendMessage: string;
  bypassed: boolean;
} {
  const cfg = controls[serviceId];
  if (!cfg || cfg.status === 'active') {
    return {
      visible: true,
      suspended: false,
      suspendReason: '',
      suspendMessage: '',
      bypassed: false,
    };
  }

  // Exceptions apply to BOTH hidden and suspended services (Admin OR uid in allowedUserIds)
  if (isUserAllowlistedForService(cfg, user)) {
    return {
      visible: true,
      suspended: false,
      suspendReason: '',
      suspendMessage: '',
      bypassed: true,
    };
  }

  if (cfg.status === 'hidden') {
    return {
      visible: false,
      suspended: false,
      suspendReason: '',
      suspendMessage: '',
      bypassed: false,
    };
  }

  // Suspended: tile remains visible to everyone, blocked on tap with custom suspendMessage
  const message =
    cfg.suspendMessage ||
    cfg.suspendReason ||
    'This service is temporarily suspended by the administrator. Please check back later.';
  return {
    visible: true,
    suspended: true,
    suspendReason: message,
    suspendMessage: message,
    bypassed: false,
  };
}

// ============================================================================
// 4. Manual Review Workflow (`review_requests` + Firebase Storage release upload)
// ============================================================================
function mapReviewDoc(docId: string, d: Record<string, unknown>): ManualReviewRequestRecord {
  const createdMs = toTimestampMs(d.createdAt);
  const updatedMs = toTimestampMs(d.updatedAt) || createdMs;
  const rawStatus = String(d.status || 'Pending Review');
  const status: ReviewRequestStatus = REVIEW_REQUEST_STATUSES.includes(
    rawStatus as ReviewRequestStatus
  )
    ? (rawStatus as ReviewRequestStatus)
    : 'Pending Review';
  const rawPaymentStatus = String(d.paymentStatus || '').toUpperCase();
  const paymentStatus: ReviewPaymentStatus =
    rawPaymentStatus === 'REFUNDED'
      ? 'REFUNDED'
      : rawPaymentStatus === 'PENDING'
        ? 'PENDING'
        : status === 'Rejected'
          ? 'REFUNDED'
          : 'PAID';

  const submittedFields: Record<string, string> = {};
  if (d.submittedFields && typeof d.submittedFields === 'object' && !Array.isArray(d.submittedFields)) {
    for (const [k, v] of Object.entries(d.submittedFields as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        submittedFields[k] = v.trim();
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        submittedFields[k] = String(v);
      }
    }
  }

  const rawAtts = Array.isArray(d.attachments) ? d.attachments : [];
  const attachments: ReviewRequestAttachment[] = rawAtts
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      label: String(a.label || 'Attachment'),
      fileName: String(a.fileName || 'file'),
      mimeType: String(a.mimeType || 'application/octet-stream'),
      sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : 0,
      downloadURL: typeof a.downloadURL === 'string' ? a.downloadURL : undefined,
      storagePath: typeof a.storagePath === 'string' ? a.storagePath : undefined,
    }));

  return {
    requestId: String(d.requestId || docId),
    reference: String(d.reference || docId),
    userId: String(d.userId || ''),
    userEmail: String(d.userEmail || ''),
    userName: String(d.userName || '3X Hub User'),
    userPhone: String(d.userPhone || ''),
    category: String(d.category || 'MANUAL_SERVICE'),
    serviceId: String(d.serviceId || ''),
    serviceTitle: String(d.serviceTitle || 'Service Request'),
    targetIdentity: String(d.targetIdentity || ''),
    details: String(d.details || ''),
    submittedFields,
    fee: typeof d.fee === 'number' && Number.isFinite(d.fee) ? d.fee : 0,
    paymentStatus,
    status,
    adminComment: String(d.adminComment || ''),
    resultDownloadURL: String(d.resultDownloadURL || ''),
    resultStoragePath: String(d.resultStoragePath || ''),
    resultFileName: String(d.resultFileName || ''),
    attachments,
    reviewedBy: String(d.reviewedBy || ''),
    createdAtMs: createdMs,
    createdAtLabel: formatDateTime(createdMs),
    updatedAtMs: updatedMs,
  };
}

export function classifySubmissionHubCategory(
  req: Pick<ManualReviewRequestRecord, 'serviceId' | 'category' | 'serviceTitle'>
): Exclude<SubmissionHubCategory, 'all'> {
  const sid = (req.serviceId || '').toLowerCase().trim();
  const cat = (req.category || '').toUpperCase().trim();
  const title = (req.serviceTitle || '').toLowerCase().trim();

  if (
    sid === 'newspaper_pub' ||
    sid.includes('newspaper') ||
    title.includes('newspaper') ||
    title.includes('publication') ||
    cat.includes('NEWSPAPER')
  ) {
    return 'newspaper';
  }
  if (
    sid === 'attestation' ||
    sid.includes('attestation') ||
    title.includes('attestation') ||
    title.includes('npc') ||
    cat.includes('ATTESTATION')
  ) {
    return 'attestation';
  }
  if (
    sid === 'tin_number' ||
    sid === 'kyb_tin' ||
    sid.includes('tin') ||
    title.includes('tin') ||
    title.includes('tax') ||
    cat.includes('TIN')
  ) {
    return 'tin';
  }
  if (
    sid.startsWith('cac') ||
    sid === 'scuml_registration' ||
    sid.includes('scuml') ||
    cat === 'CAC_FILING' ||
    cat.includes('CAC') ||
    title.includes('cac') ||
    title.includes('scuml') ||
    title.includes('business name') ||
    title.includes('company registration')
  ) {
    return 'cac';
  }
  if (
    sid.startsWith('bvn') ||
    sid === 'nuban_verify' ||
    cat.startsWith('BVN_') ||
    title.includes('bvn') ||
    title.includes('bank verification')
  ) {
    return 'bvn';
  }
  return 'nin';
}

export function isImageAttachment(fileNameOrUrl: string, mimeType?: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const clean = (fileNameOrUrl || '').split('?')[0].toLowerCase();
  return /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(clean);
}

export function isPdfAttachment(fileNameOrUrl: string, mimeType?: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (mime === 'application/pdf') return true;
  const clean = (fileNameOrUrl || '').split('?')[0].toLowerCase();
  return clean.endsWith('.pdf');
}

export async function downloadStorageFile(url: string, fileName: string): Promise<void> {
  if (!url) return;
  const safeName = (fileName || 'document').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document';
  const triggerBlob = (blob: Blob) => {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = safeName;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
  };

  try {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    triggerBlob(blob);
    return;
  } catch {
    // Fall through to authenticated backend proxy for CORS-restricted Firebase Storage buckets
  }

  try {
    const proxyUrl = `/api/storage/download-proxy?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(safeName)}`;
    const proxyRes = await apiFetch(proxyUrl, { method: 'GET' });
    if (!proxyRes.ok) throw new Error(`Proxy HTTP ${proxyRes.status}`);
    const blob = await proxyRes.blob();
    triggerBlob(blob);
    return;
  } catch {
    // Final graceful fallback
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

export function subscribeToAdminReviewRequests(
  onData: (requests: ManualReviewRequestRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'review_requests'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((docSnap) =>
        mapReviewDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.warn('[ReviewQueue] Admin subscription error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToUserReviewRequests(
  userId: string,
  onData: (requests: ManualReviewRequestRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!userId || !userId.trim()) return () => {};
  const q = query(
    collection(db, 'review_requests'),
    where('userId', '==', userId.trim()),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((docSnap) =>
        mapReviewDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.warn('[ReviewQueue] User subscription error:', err);
      onError?.(err);
    }
  );
}

async function uploadFileWithFallbackPath(params: {
  file: File;
  primaryPath: string;
  fallbackPath: string;
  onProgress?: (pct: number) => void;
}): Promise<{ downloadURL: string; storagePath: string }> {
  const runUpload = (path: string) =>
    new Promise<{ downloadURL: string; storagePath: string }>((resolve, reject) => {
      const storageRef = ref(storage, path);
      const task = uploadBytesResumable(storageRef, params.file, {
        contentType: params.file.type || 'application/octet-stream',
        cacheControl: 'public, max-age=31536000, immutable',
      });
      task.on(
        'state_changed',
        (snap) => {
          if (snap.totalBytes > 0) {
            params.onProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
          }
        },
        (err) => reject(err),
        async () => {
          try {
            const url = await getDownloadURL(task.snapshot.ref);
            resolve({ downloadURL: url, storagePath: path });
          } catch (urlErr) {
            reject(urlErr);
          }
        }
      );
    });

  try {
    return await runUpload(params.primaryPath);
  } catch (err) {
    console.warn('[Storage] Primary path upload failed, retrying fallback path:', err);
    return await runUpload(params.fallbackPath);
  }
}

export async function uploadReviewResultFileToStorage(params: {
  file: File;
  requestReference: string;
  onProgress?: (pct: number) => void;
}): Promise<{ downloadURL: string; storagePath: string; fileName: string }> {
  const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
  if (params.file.type && !allowed.includes(params.file.type)) {
    throw new Error('Only PDF, PNG, JPG, or WEBP result files are allowed.');
  }
  if (params.file.size > 15 * 1024 * 1024) {
    throw new Error('Result file must be 15 MB or smaller.');
  }
  const uploaderUid = auth.currentUser?.uid || 'admin';
  const cleanName = sanitizeFileName(params.file.name);
  const stamp = Date.now();
  const safeRef = sanitizeDocId(params.requestReference, 'RES');
  const primaryPath = `review_results/${uploaderUid}/${safeRef}_${stamp}_${cleanName}`;
  const fallbackPath = `uploads/${uploaderUid}/slips/${safeRef}_${stamp}_${cleanName}`;

  const uploaded = await uploadFileWithFallbackPath({
    file: params.file,
    primaryPath,
    fallbackPath,
    onProgress: params.onProgress,
  });

  return {
    downloadURL: uploaded.downloadURL,
    storagePath: uploaded.storagePath,
    fileName: cleanName,
  };
}

export async function uploadUserSubmissionFileToStorage(params: {
  file: File;
  serviceId: string;
  label: string;
  allowPdf?: boolean;
  onProgress?: (pct: number) => void;
}): Promise<ReviewRequestAttachment> {
  const allowPdf = params.allowPdf !== false;
  const rawType = (params.file.type || '').toLowerCase().trim();
  const inferredType =
    rawType ||
    (params.file.name.toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : params.file.name.toLowerCase().endsWith('.png')
        ? 'image/png'
        : params.file.name.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg');
  const mimeType = inferredType === 'image/jpg' ? 'image/jpeg' : inferredType;
  const allowed = allowPdf
    ? ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
    : ['image/png', 'image/jpeg', 'image/webp'];

  if (!allowed.includes(mimeType)) {
    throw new Error(
      allowPdf
        ? 'Only PDF, JPG, PNG, or WEBP files are allowed.'
        : 'Only JPG, PNG, or WEBP images are allowed.'
    );
  }
  if (params.file.size <= 0 || params.file.size > 15 * 1024 * 1024) {
    throw new Error('File must be between 1 byte and 15 MB.');
  }
  if (!auth.currentUser) {
    throw new Error('Please sign in to upload files to cloud storage.');
  }

  const uploaderUid = sanitizeDocId(auth.currentUser.uid, 'user');
  const safeSvc = sanitizeDocId(params.serviceId || 'manual', 'manual');
  const cleanName = sanitizeFileName(params.file.name);
  const stamp = Date.now();
  const primaryPath = `submissions/${uploaderUid}/${safeSvc}_${stamp}_${cleanName}`;
  const fallbackPath = `uploads/${uploaderUid}/slips/${safeSvc}_${stamp}_${cleanName}`;

  const uploaded = await uploadFileWithFallbackPath({
    file: params.file,
    primaryPath,
    fallbackPath,
    onProgress: params.onProgress,
  });

  return {
    label: params.label.trim().slice(0, 80) || 'Document',
    fileName: cleanName,
    mimeType,
    sizeBytes: params.file.size,
    downloadURL: uploaded.downloadURL,
    storagePath: uploaded.storagePath,
  };
}

export async function uploadDataUrlAttachmentToStorage(params: {
  dataUrl: string;
  fileName: string;
  mimeType?: string;
  serviceId: string;
  label: string;
}): Promise<ReviewRequestAttachment | null> {
  if (!auth.currentUser || !params.dataUrl || !params.dataUrl.startsWith('data:')) {
    return null;
  }
  const match = /^data:([^;]+);base64,(.+)$/i.exec(params.dataUrl.trim());
  if (!match) return null;
  const rawMime = (match[1] || params.mimeType || 'image/jpeg').toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ext = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
    const fileName = params.fileName || `${params.label.toLowerCase().replace(/\s+/g, '_')}.${ext}`;
    const file = new File([bytes], fileName, { type: mimeType });
    return await uploadUserSubmissionFileToStorage({
      file,
      serviceId: params.serviceId,
      label: params.label,
      allowPdf: true,
    });
  } catch (err) {
    console.warn('[Storage] Failed to upload dataUrl attachment:', err);
    return null;
  }
}

export async function updateReviewRequestByAdmin(params: {
  request: ManualReviewRequestRecord;
  status: ReviewRequestStatus;
  adminComment: string;
  resultDownloadURL?: string;
  resultStoragePath?: string;
  resultFileName?: string;
  adminEmail: string;
}): Promise<void> {
  const safeAdmin = (params.adminEmail || auth.currentUser?.email || SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const docRef = doc(db, 'review_requests', params.request.requestId);

  const nextPaymentStatus: ReviewPaymentStatus =
    params.status === 'Rejected' ? 'REFUNDED' : params.request.paymentStatus || 'PAID';

  await updateDoc(docRef, {
    status: params.status,
    paymentStatus: nextPaymentStatus,
    adminComment: params.adminComment.trim().slice(0, 600),
    resultDownloadURL: (params.resultDownloadURL ?? params.request.resultDownloadURL).trim(),
    resultStoragePath: (params.resultStoragePath ?? params.request.resultStoragePath).trim(),
    resultFileName: (params.resultFileName ?? params.request.resultFileName).trim().slice(0, 140),
    reviewedBy: safeAdmin,
    updatedAt: serverTimestamp(),
  });

  // Also sync status with Express backend queue if present (handles refunds on Reject)
  const legacyStatus =
    params.status === 'Completed / Released'
      ? 'Approved'
      : params.status === 'Rejected'
        ? 'Rejected'
        : params.status === 'In Progress' || params.status === 'Action Required'
          ? 'Processing'
          : 'Pending';
  void apiFetch('/api/admin/requests/update', {
    method: 'POST',
    body: JSON.stringify({
      requestId: params.request.requestId,
      status: legacyStatus,
    }),
  }).catch(() => {});

  const actionType =
    params.status === 'Completed / Released'
      ? 'APPROVE_ORDER'
      : params.status === 'Rejected'
        ? 'REJECT_ORDER'
        : 'UPDATE_ORDER';

  await writeAuditLog({
    adminEmail: safeAdmin,
    actionType,
    targetId: params.request.reference,
    details: `${params.request.serviceTitle} -> "${params.status}"${
      params.adminComment.trim() ? ` | Note: ${params.adminComment.trim().slice(0, 180)}` : ''
    }${params.resultFileName ? ` | File: ${params.resultFileName}` : ''}`,
  });
}

// ============================================================================
// 5. Broadcast Pop-ups & Notifications (`notifications`)
// ============================================================================
export function subscribeToBroadcastNotifications(
  onData: (items: BroadcastNotificationRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'notifications'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list: BroadcastNotificationRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const ms = toTimestampMs(d.createdAt);
        const format: BroadcastFormat =
          d.format === 'image' || d.format === 'text' || d.format === 'image_text'
            ? d.format
            : 'text';
        return {
          notifId: String(d.notifId || docSnap.id),
          format,
          title: String(d.title || ''),
          message: String(d.message || ''),
          imageUrl: String(d.imageUrl || ''),
          imageStoragePath: String(d.imageStoragePath || ''),
          targetType: d.targetType === 'targeted' ? 'targeted' : 'all',
          targetUsers: Array.isArray(d.targetUsers)
            ? d.targetUsers.filter((x): x is string => typeof x === 'string')
            : [],
          active: Boolean(d.active),
          createdBy: String(d.createdBy || ''),
          createdAtMs: ms,
          createdAtLabel: formatDateTime(ms),
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.warn('[Broadcasts] Subscription error:', err);
      onError?.(err);
    }
  );
}

export async function uploadBroadcastImageToStorage(params: {
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<{ downloadURL: string; storagePath: string }> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(params.file.type)) {
    throw new Error('Broadcast banner image must be PNG, JPG, or WEBP.');
  }
  if (params.file.size > 10 * 1024 * 1024) {
    throw new Error('Broadcast image must be 10 MB or smaller.');
  }
  const uploaderUid = auth.currentUser?.uid || 'admin';
  const cleanName = sanitizeFileName(params.file.name);
  const stamp = Date.now();
  const primaryPath = `notifications/${uploaderUid}/popup_${stamp}_${cleanName}`;
  const fallbackPath = `uploads/${uploaderUid}/slips/popup_${stamp}_${cleanName}`;

  return uploadFileWithFallbackPath({
    file: params.file,
    primaryPath,
    fallbackPath,
    onProgress: params.onProgress,
  });
}

export async function createBroadcastNotification(params: {
  format: BroadcastFormat;
  title: string;
  message: string;
  imageUrl: string;
  imageStoragePath: string;
  targetType: 'all' | 'targeted';
  targetUsers: string[];
  adminEmail: string;
}): Promise<void> {
  if (params.format !== 'text' && !params.imageUrl.trim()) {
    throw new Error('Please upload a broadcast image first.');
  }
  if (params.format !== 'image' && !params.message.trim() && !params.title.trim()) {
    throw new Error('Please enter a title or message for the broadcast.');
  }
  const notifId = sanitizeDocId(
    `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'notif'
  );
  const safeAdmin = (params.adminEmail || auth.currentUser?.email || SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const cleanTargets =
    params.targetType === 'targeted'
      ? Array.from(
          new Set(
            params.targetUsers
              .map((u) => u.trim().toLowerCase())
              .filter((u) => u.length >= 3)
          )
        ).slice(0, 100)
      : [];

  await setDoc(doc(db, 'notifications', notifId), {
    notifId,
    format: params.format,
    title: params.title.trim().slice(0, 140),
    message: params.message.trim().slice(0, 1200),
    imageUrl: params.imageUrl.trim(),
    imageStoragePath: params.imageStoragePath.trim().slice(0, 320),
    targetType: params.targetType,
    targetUsers: cleanTargets,
    active: true,
    createdBy: safeAdmin,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    adminEmail: safeAdmin,
    actionType: 'SEND_BROADCAST',
    targetId: notifId,
    details: `Published ${params.format} pop-up (${params.targetType === 'all' ? 'All Users' : `${cleanTargets.length} targeted user(s)`}): ${params.title.trim() || params.message.trim().slice(0, 80) || 'Image Banner'}`,
  });
}

export async function toggleBroadcastNotification(params: {
  notif: BroadcastNotificationRecord;
  adminEmail: string;
}): Promise<void> {
  const nextActive = !params.notif.active;
  await updateDoc(doc(db, 'notifications', params.notif.notifId), {
    active: nextActive,
    updatedAt: serverTimestamp(),
  });
  await writeAuditLog({
    adminEmail: params.adminEmail,
    actionType: 'TOGGLE_BROADCAST',
    targetId: params.notif.notifId,
    details: `${nextActive ? 'Activated' : 'Paused'} pop-up "${params.notif.title || params.notif.notifId}"`,
  });
}

export async function deleteBroadcastNotification(params: {
  notif: BroadcastNotificationRecord;
  adminEmail: string;
}): Promise<void> {
  await deleteDoc(doc(db, 'notifications', params.notif.notifId));
  await writeAuditLog({
    adminEmail: params.adminEmail,
    actionType: 'DELETE_BROADCAST',
    targetId: params.notif.notifId,
    details: `Deleted broadcast pop-up "${params.notif.title || params.notif.notifId}"`,
  });
}

// ============================================================================
// 6. Bulk User Status Management (Firestore + Backend + Audit Log)
// ============================================================================
export async function bulkUpdateUsersStatus(params: {
  users: Array<{ id: string; name: string; email: string; phone: string }>;
  nextStatus: 'Active' | 'Suspended';
  adminEmail: string;
  adminUid?: string;
}): Promise<number> {
  let updatedCount = 0;
  for (const user of params.users) {
    try {
      await apiFetch('/api/admin/agents/update', {
        method: 'POST',
        body: JSON.stringify({
          agentId: user.id,
          agentName: user.name,
          agentEmail: user.email,
          agentPhone: user.phone,
          status: params.nextStatus,
        }),
      }).catch(() => null);

      if (auth.currentUser && user.id) {
        const userRef = doc(db, 'users', user.id);
        const snap = await getDoc(userRef).catch(() => null);
        if (snap && snap.exists()) {
          await updateDoc(userRef, {
            status: params.nextStatus === 'Suspended' ? 'suspended' : 'active',
            updatedAt: serverTimestamp(),
          });
        }
      }
      updatedCount += 1;
    } catch (err) {
      console.warn('[BulkUsers] Failed updating user:', user.id, err);
    }
  }

  await writeAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    actionType: params.nextStatus === 'Suspended' ? 'BULK_SUSPEND' : 'BULK_ACTIVATE',
    targetId: `${updatedCount}_users`,
    details: `${params.nextStatus === 'Suspended' ? 'Suspended' : 'Activated'} ${updatedCount} user(s): ${params.users
      .slice(0, 5)
      .map((u) => u.email || u.id)
      .join(', ')}${params.users.length > 5 ? ` (+${params.users.length - 5} more)` : ''}`,
  });

  return updatedCount;
}

// ============================================================================
// 7. Super Admin Permanent User Deletion (Single & Bulk)
// ============================================================================
export interface DeletableUserTarget {
  id: string;
  name: string;
  email: string;
  role?: string;
}

export function isProtectedSuperAdminUser(
  user: Pick<DeletableUserTarget, 'id' | 'email' | 'role'>,
  currentAdminUid?: string
): boolean {
  const emailLower = String(user.email || '').trim().toLowerCase();
  const roleLower = String(user.role || '').trim().toLowerCase();
  if (emailLower === SUPER_ADMIN_EMAIL || roleLower === 'super_admin') {
    return true;
  }
  if (currentAdminUid && user.id === currentAdminUid) {
    return true;
  }
  return false;
}

export async function deleteUsersBySuperAdmin(params: {
  users: DeletableUserTarget[];
  adminEmail: string;
  adminUid?: string;
}): Promise<{ deletedIds: string[]; skippedProtected: number }> {
  const targets = params.users.filter(
    (u) => !isProtectedSuperAdminUser(u, params.adminUid)
  );
  const skippedProtected = params.users.length - targets.length;

  if (targets.length === 0) {
    throw new Error('Cannot delete the Super Admin account or your own active session.');
  }

  const deletedIds: string[] = [];

  for (const target of targets) {
    const uid = String(target.id || '').trim();
    const emailLower = String(target.email || '').trim().toLowerCase();

    if (auth.currentUser && uid) {
      // 1. Delete users/{uid} from Firestore (fallback to status: 'deleted' if needed)
      const userRef = doc(db, 'users', uid);
      try {
        await deleteDoc(userRef);
      } catch (err) {
        console.warn('[DeleteUser] deleteDoc(users) fallback:', uid, err);
        try {
          await updateDoc(userRef, {
            status: 'deleted',
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-blocking fallback
        }
      }

      // 2. Clean up linked portalAccounts/{uid} if present
      try {
        await deleteDoc(doc(db, 'portalAccounts', uid));
      } catch {
        // Ignore if doc does not exist
      }

      // 3. Clean up any matching admins/{uid} or admins/adm_<email> doc
      try {
        await deleteDoc(doc(db, 'admins', uid));
      } catch {
        // Ignore if not an admin
      }
      if (emailLower) {
        try {
          const emailKey = `adm_${emailLower.replace(/[^a-z0-9]/g, '_').slice(0, 60)}`;
          await deleteDoc(doc(db, 'admins', emailKey));
        } catch {
          // Ignore if not present
        }
      }
    }

    deletedIds.push(uid);
  }

  // 4. Call secure backend Super Admin endpoint to purge portal store, revoke active sessions, & block re-login
  try {
    const res = await apiFetch('/api/admin/users/delete', {
      method: 'POST',
      body: JSON.stringify({
        users: targets.map((t) => ({
          id: t.id,
          email: t.email,
          name: t.name,
        })),
      }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      console.warn('[DeleteUser] Backend purge returned non-OK:', errData.error || res.status);
    }
  } catch (err) {
    console.warn('[DeleteUser] Backend purge error:', err);
  }

  // 5. Log immutable audit trail entry
  const isBulk = targets.length > 1;
  await writeAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    actionType: isBulk ? 'BULK_DELETE_USERS' : 'DELETE_USER',
    targetId: isBulk ? `${targets.length}_users` : targets[0].email || targets[0].id,
    details: isBulk
      ? `Deleted ${targets.length} user(s): ${targets
          .slice(0, 5)
          .map((u) => u.email || u.id)
          .join(', ')}${targets.length > 5 ? ` (+${targets.length - 5} more)` : ''}`
      : `Deleted user ${targets[0].name} (${targets[0].email || targets[0].id})`,
  });

  return { deletedIds, skippedProtected };
}


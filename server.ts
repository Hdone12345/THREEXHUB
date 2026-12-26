import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  callBigisubApi,
  getBigisubConfig,
  getEffectiveVtuEndpoints,
  getVtuApiToken,
  getVtuBaseUrl,
  getVtuPersistedSnapshot,
  hydrateVtuState,
  registerVtuRoutes,
  type VtuOrderRecord,
  type VtuPersistedConfig,
} from './server/vtuService.js';
import { registerOptionalVtuWebhookRoute } from './server/vtuWebhook.js';
import { BIGISUB_NETWORK_ID, type DataNetworkId } from './lib/dataPlansCatalog.js';
import {
  VERIFYPLATFORM_BASE_URL,
  VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG,
  VERIFYPLATFORM_BVN_SLIP_MAP,
  extractRetrievedBvnFromPayload,
  isValidBvnNumber,
  isValidNigerianPhone,
  isValidNinNumber,
  normalizeBvnNumber,
  normalizeBvnSlipType,
  normalizeNigerianPhone,
  normalizeNinNumber,
  normalizeNinSlipType,
  resolveVerifyPlatformBvnEndpoint,
  resolveVerifyPlatformBvnRetrievalEndpoint,
  resolveVerifyPlatformNinEndpoint,
  type AuthenticBvnSlipType,
} from './lib/verifyplatformConfig.js';
import { get3XHubErrorMessage, type HubErrorServiceType } from './lib/hubErrors.js';
import {
  checkChatRateLimit,
  run3XHubGeminiChat,
  type ClientChatHistoryItem,
} from './server/geminiChat.js';
import {
  checkRecoveryRequestRateLimit,
  decryptVaultSecret,
  encryptVaultSecret,
  generateRandomAdminUsername,
  generateRandomPassword,
  generateRandomPin,
  sanitizeDigits,
  type ProvisionedStaffAdminRecord,
  type UserRecoveryRequestRecord,
  type UserRecoveryType,
  type UserRecoveryVaultEntry,
} from './server/adminRecoveryVault.js';

type CloudAuthModule = typeof import('./src/services/cloudAuth.js');
let cloudAuthModulePromise: Promise<CloudAuthModule> | null = null;
function loadCloudAuth(): Promise<CloudAuthModule> {
  if (!cloudAuthModulePromise) {
    cloudAuthModulePromise = import('./src/services/cloudAuth.js');
  }
  return cloudAuthModulePromise;
}

type CloudWalletModule = typeof import('./src/services/cloudWallet.js');
let cloudWalletModulePromise: Promise<CloudWalletModule> | null = null;
function loadCloudWallet(): Promise<CloudWalletModule> {
  if (!cloudWalletModulePromise) {
    cloudWalletModulePromise = import('./src/services/cloudWallet.js');
  }
  return cloudWalletModulePromise;
}

type CloudProfileModule = typeof import('./src/services/cloudProfile.js');
let cloudProfileModulePromise: Promise<CloudProfileModule> | null = null;

type ServerCloudRecordsModule = typeof import('./src/services/serverCloudRecords.js');
let serverCloudRecordsModulePromise: Promise<ServerCloudRecordsModule> | null = null;
function loadServerCloudRecords(): Promise<ServerCloudRecordsModule> {
  if (!serverCloudRecordsModulePromise) {
    serverCloudRecordsModulePromise = import('./src/services/serverCloudRecords.js');
  }
  return serverCloudRecordsModulePromise;
}

function resolveRequestCloudUid(
  req: Request,
  authUser: { id: string; username?: string; email: string }
): string {
  const headerVal = String(req.headers['x-cloud-uid'] || '').trim();
  if (headerVal.length >= 3 && headerVal.length <= 128 && /^[a-zA-Z0-9_.@\-]+$/.test(headerVal)) {
    return headerVal;
  }
  return authUser.username || authUser.email || authUser.id;
}

async function enforceServerServiceAccess(
  req: Request,
  res: Response,
  serviceIds: string[]
): Promise<boolean> {
  const typedReq = req as Request & {
    authUser?: { id?: string; username?: string; email?: string } | null;
    isPortalAdmin?: boolean;
  };
  if (typedReq.isPortalAdmin) return true;
  const authUser = typedReq.authUser;
  try {
    const cloudRecords = await loadServerCloudRecords();
    for (const sid of serviceIds) {
      if (!sid) continue;
      const result = await cloudRecords.checkServerServiceAccess(sid, {
        uid: authUser?.id || null,
        altIds: [authUser?.username || null],
        email: authUser?.email || null,
        isAdmin: Boolean(typedReq.isPortalAdmin),
      });
      if (!result.allowed) {
        res.status(403).json({
          error: result.message,
          serviceStatus: result.status,
          serviceId: sid,
        });
        return false;
      }
    }
  } catch (err) {
    console.warn('[ServiceAccess] Backend guard check skipped:', err);
  }
  return true;
}
function loadCloudProfile(): Promise<CloudProfileModule> {
  if (!cloudProfileModulePromise) {
    cloudProfileModulePromise = import('./src/services/cloudProfile.js');
  }
  return cloudProfileModulePromise;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IS_COMPILED_SERVER = path.basename(__dirname) === 'dist-server';
const PROJECT_ROOT = IS_COMPILED_SERVER ? path.resolve(__dirname, '..') : __dirname;

const app = express();
app.set('trust proxy', 1);
// Bigisub Webhooks v2.2.0 require exact raw request bytes BEFORE any JSON parsing
app.use(
  '/api/vtu/webhook',
  express.raw({
    type: '*/*',
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(
  ['/api/portal/requests', '/api/identity/verify', '/api/vtu/order'],
  express.json({
    limit: '6mb',
  })
);
app.use(
  express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

// ============================================================================
// Secure Role-Based Admin Authentication (Super Admin & Admin 1)
// ============================================================================
type AdminRole = 'super_admin' | 'admin_1';

const DEFAULT_SUPER_ADMIN_EMAIL = 'harunaishaq2456@gmail.com';
const DEFAULT_SUPER_ADMIN_USERNAME = 'Abba3times';
const DEFAULT_ADMIN_1_EMAIL = 'abba3timescyberguru@gmail.com';
const DEFAULT_ADMIN_1_USERNAME = 'Admin1';

const SUPER_ADMIN_PERMISSIONS = [
  'overview',
  'identity_queue',
  'cac_agents',
  'users',
  'pricing',
  'paystack_settings',
  'announcements',
] as const;

const ADMIN_1_PERMISSIONS = [
  'overview',
  'identity_queue',
  'cac_agents',
  'announcements',
] as const;

interface ClaimedAdminRecord {
  email: string;
  username: string;
  passwordHash: { salt: string; hash: string };
}

interface PersistedAdminProfile {
  role: AdminRole;
  email: string;
  username: string;
  name: string;
  passwordHash?: { salt: string; hash: string };
  updatedAt: string;
  updatedAtMs: number;
}

interface VerifiedAdminSession {
  userId?: string;
  email: string;
  username: string;
  name?: string;
  role: AdminRole;
  permissions: readonly string[];
  exp: number;
  profileUpdatedAtMs?: number;
}

type AdminAuthedRequest = Request & { adminSession?: VerifiedAdminSession };

let claimedAdmin: ClaimedAdminRecord | null = null;
const revokedAdminTokens = new Set<string>();
const adminAuthRateLimit = new Map<string, { count: number; resetAt: number }>();
const fallbackAdminSigningKey = crypto.randomBytes(32).toString('hex');

const adminProfiles: Record<AdminRole, PersistedAdminProfile> = {
  super_admin: {
    role: 'super_admin',
    email:
      process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() ||
      process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
      DEFAULT_SUPER_ADMIN_EMAIL,
    username:
      process.env.SUPER_ADMIN_USERNAME?.trim().replace(/^@+/, '') ||
      process.env.ADMIN_USERNAME?.trim().replace(/^@+/, '') ||
      DEFAULT_SUPER_ADMIN_USERNAME,
    name: 'Super Admin',
    updatedAt: new Date(0).toISOString(),
    updatedAtMs: 0,
  },
  admin_1: {
    role: 'admin_1',
    email: process.env.ADMIN_1_EMAIL?.trim().toLowerCase() || DEFAULT_ADMIN_1_EMAIL,
    username: process.env.ADMIN_1_USERNAME?.trim().replace(/^@+/, '') || DEFAULT_ADMIN_1_USERNAME,
    name: 'Admin 1',
    updatedAt: new Date(0).toISOString(),
    updatedAtMs: 0,
  },
};

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function checkAdminAuthRateLimit(clientIp: string): boolean {
  const now = Date.now();
  const entry = adminAuthRateLimit.get(clientIp);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 20) {
      return false;
    }
    entry.count += 1;
    return true;
  }
  adminAuthRateLimit.set(clientIp, { count: 1, resetAt: now + 15 * 60 * 1000 });
  return true;
}

function getSuperAdminEmail(): string {
  return (
    adminProfiles.super_admin.email?.trim().toLowerCase() ||
    process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() ||
    process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
    DEFAULT_SUPER_ADMIN_EMAIL
  );
}

function getSuperAdminUsername(): string {
  const configured =
    adminProfiles.super_admin.username?.trim().replace(/^@+/, '') ||
    process.env.SUPER_ADMIN_USERNAME?.trim().replace(/^@+/, '') ||
    process.env.ADMIN_USERNAME?.trim().replace(/^@+/, '');
  return configured || DEFAULT_SUPER_ADMIN_USERNAME;
}

function getPermissionsForRole(role: AdminRole): readonly string[] {
  return role === 'super_admin' ? SUPER_ADMIN_PERMISSIONS : ADMIN_1_PERMISSIONS;
}

function getAdminProfileByRole(role: AdminRole): PersistedAdminProfile {
  return adminProfiles[role];
}

function resolveAdminRoleByEmail(
  rawEmail: string
): { email: string; username: string; name: string; role: AdminRole; permissions: readonly string[] } | null {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) return null;

  const superProfile = adminProfiles.super_admin;
  const envSuperEmail =
    process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() ||
    process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
    DEFAULT_SUPER_ADMIN_EMAIL;
  if (
    normalized === superProfile.email.toLowerCase() ||
    (superProfile.updatedAtMs === 0 && normalized === envSuperEmail) ||
    (claimedAdmin && normalized === claimedAdmin.email.toLowerCase())
  ) {
    return {
      email: superProfile.email.toLowerCase(),
      username: superProfile.username,
      name: superProfile.name || superProfile.username || 'Super Admin',
      role: 'super_admin',
      permissions: SUPER_ADMIN_PERMISSIONS,
    };
  }

  const admin1Profile = adminProfiles.admin_1;
  const envAdmin1Email = process.env.ADMIN_1_EMAIL?.trim().toLowerCase() || DEFAULT_ADMIN_1_EMAIL;
  if (
    normalized === admin1Profile.email.toLowerCase() ||
    (admin1Profile.updatedAtMs === 0 && normalized === envAdmin1Email)
  ) {
    return {
      email: admin1Profile.email.toLowerCase(),
      username: admin1Profile.username,
      name: admin1Profile.name || admin1Profile.username || 'Admin 1',
      role: 'admin_1',
      permissions: ADMIN_1_PERMISSIONS,
    };
  }

  const provisionedStaff = provisionedStaffAdmins.get(normalized);
  if (provisionedStaff) {
    return {
      email: provisionedStaff.email,
      username: provisionedStaff.username,
      name: provisionedStaff.displayName || provisionedStaff.username || 'Staff Admin',
      role: 'admin_1',
      permissions:
        provisionedStaff.permissions.length > 0
          ? provisionedStaff.permissions
          : ADMIN_1_PERMISSIONS,
    };
  }

  return null;
}

function isPrimaryAdminProfileEmail(rawEmail: string): boolean {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) return false;
  const superProfile = adminProfiles.super_admin;
  const admin1Profile = adminProfiles.admin_1;
  const envSuperEmail =
    process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() ||
    process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
    DEFAULT_SUPER_ADMIN_EMAIL;
  const envAdmin1Email = process.env.ADMIN_1_EMAIL?.trim().toLowerCase() || DEFAULT_ADMIN_1_EMAIL;
  return (
    normalized === superProfile.email.toLowerCase() ||
    (superProfile.updatedAtMs === 0 && normalized === envSuperEmail) ||
    Boolean(claimedAdmin && normalized === claimedAdmin.email.toLowerCase()) ||
    normalized === admin1Profile.email.toLowerCase() ||
    (admin1Profile.updatedAtMs === 0 && normalized === envAdmin1Email)
  );
}

function findProvisionedStaffByIdentifier(rawIdentifier: string): ProvisionedStaffAdminRecord | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return null;
  const lowered = trimmed.toLowerCase();
  const handle = trimmed.replace(/^@+/, '').toLowerCase();
  for (const staff of provisionedStaffAdmins.values()) {
    if (
      staff.email.toLowerCase() === lowered ||
      (handle && staff.username.trim().replace(/^@+/, '').toLowerCase() === handle)
    ) {
      return staff;
    }
  }
  return null;
}

function resolveAdminProfileByIdentifier(rawIdentifier: string): PersistedAdminProfile | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return null;
  for (const role of ['super_admin', 'admin_1'] as const) {
    const profile = adminProfiles[role];
    if (matchesAdminIdentifier(trimmed, profile.email, profile.username)) {
      return profile;
    }
  }
  return null;
}

function matchesAdminIdentifier(
  rawIdentifier: string,
  expectedEmail: string,
  expectedUsername: string
): boolean {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return false;
  const lowered = trimmed.toLowerCase();
  if (lowered === expectedEmail.trim().toLowerCase()) {
    return true;
  }
  const normalizedHandle = trimmed.replace(/^@+/, '').toLowerCase();
  const expectedHandle = expectedUsername.trim().replace(/^@+/, '').toLowerCase();
  return Boolean(normalizedHandle && expectedHandle && normalizedHandle === expectedHandle);
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { salt: usedSalt, hash: derived };
}

function verifyPassword(password: string, record: { salt: string; hash: string }): boolean {
  const derived = crypto.scryptSync(password, record.salt, 64);
  const expected = Buffer.from(record.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

function verifyEnvPasscode(input: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured) return false;
  const inputHash = crypto.createHash('sha256').update(input).digest();
  const expectedHash = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(inputHash, expectedHash);
}

function getUnifiedSessionSecret(): string {
  return (
    process.env.USER_SESSION_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.PAYSTACK_SECRET_KEY?.trim() ||
    process.env.ADMIN_PASSCODE?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    fallbackAdminSigningKey
  );
}

function getAdminSigningKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`3xhub-admin-session-v2:${getUnifiedSessionSecret()}`)
    .digest();
}

function verifyAdminSessionToken(token: string): VerifiedAdminSession | null {
  if (!token || revokedAdminTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAdminSigningKey())
    .update(payloadB64)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      email?: string;
      username?: string;
      role?: string;
      exp?: number;
    };
    if (
      !parsed ||
      typeof parsed.email !== 'string' ||
      typeof parsed.username !== 'string' ||
      (parsed.role !== 'super_admin' && parsed.role !== 'admin_1') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const role: AdminRole = parsed.role;
    return {
      email: parsed.email,
      username: parsed.username,
      role,
      permissions: getPermissionsForRole(role),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const response = await fetch(FIREBASE_CERTS_URL);
  if (!response.ok) {
    throw new Error('Unable to load Firebase verification certificates.');
  }
  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  exp: number;
} | null> {
  if (!idToken || revokedAdminTokens.has(idToken)) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return null;
    }

    let certs = await fetchFirebasePublicCerts(false);
    let certPem = certs[header.kid];
    if (!certPem) {
      certs = await fetchFirebasePublicCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const isValidSig = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      certPem,
      Buffer.from(sigB64, 'base64url')
    );
    if (!isValidSig) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    const projectId = firebaseConfig.projectId;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300
    ) {
      return null;
    }

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
      emailVerified: payload.email_verified === true,
      name: typeof payload.name === 'string' ? payload.name.trim() : '',
      exp: payload.exp * 1000,
    };
  } catch {
    return null;
  }
}

function hydrateAdminProfileFromVerifiedClaim(
  role: AdminRole,
  email: string,
  username: string,
  profileUpdatedAtMs?: number
): PersistedAdminProfile {
  const current = adminProfiles[role];
  if (
    typeof profileUpdatedAtMs === 'number' &&
    profileUpdatedAtMs > current.updatedAtMs &&
    email &&
    username
  ) {
    current.email = email.trim().toLowerCase();
    current.username = username.trim().replace(/^@+/, '');
    current.updatedAtMs = profileUpdatedAtMs;
    current.updatedAt = new Date(profileUpdatedAtMs).toISOString();
    if (role === 'super_admin' && claimedAdmin) {
      claimedAdmin.email = current.email;
      claimedAdmin.username = current.username;
    }
  }
  return current;
}

async function resolveCallerRoleContext(req: Request): Promise<
  | { status: 'unauthenticated' }
  | { status: 'non_admin'; email: string }
  | { status: 'admin'; session: VerifiedAdminSession }
> {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseRequestCookies(req)[USER_SESSION_COOKIE_NAME] || '';
  const allowCookie = Boolean(cookieToken && isCookieMutationAuthorized(req));

  const candidateTokens: string[] = [];
  if (bearerToken) candidateTokens.push(bearerToken);
  if (allowCookie && cookieToken !== bearerToken) candidateTokens.push(cookieToken);

  let foundNonAdminEmail: string | null = null;

  for (const token of candidateTokens) {
    // 1. Unified stateless u1. user/admin session token (signed with USER_SESSION_SECRET)
    const userSession = verifyUserSessionToken(token);
    if (userSession) {
      if (userSession.role === 'super_admin' || userSession.role === 'admin_1') {
        const liveProfile = hydrateAdminProfileFromVerifiedClaim(
          userSession.role,
          userSession.email,
          userSession.username,
          userSession.profileUpdatedAtMs
        );
        return {
          status: 'admin',
          session: {
            userId: userSession.userId,
            email: liveProfile.email,
            username: liveProfile.username,
            name: liveProfile.name || userSession.name,
            role: userSession.role,
            permissions: getPermissionsForRole(userSession.role),
            exp: userSession.expiresAt,
            profileUpdatedAtMs: liveProfile.updatedAtMs,
          },
        };
      }
      const matched = resolveAdminRoleByEmail(userSession.email);
      if (matched) {
        return {
          status: 'admin',
          session: {
            userId: userSession.userId,
            email: matched.email,
            username: matched.username,
            name: matched.name,
            role: matched.role,
            permissions: matched.permissions,
            exp: userSession.expiresAt,
            profileUpdatedAtMs: adminProfiles[matched.role].updatedAtMs,
          },
        };
      }
      foundNonAdminEmail = userSession.email;
      continue;
    }

    // 2. Legacy admin HMAC session token
    const adminHmac = verifyAdminSessionToken(token);
    if (adminHmac) {
      const liveProfile = getAdminProfileByRole(adminHmac.role);
      return {
        status: 'admin',
        session: {
          userId: `admin_${adminHmac.role}`,
          email: liveProfile.email || adminHmac.email,
          username: liveProfile.username || adminHmac.username,
          name: liveProfile.name,
          role: adminHmac.role,
          permissions: getPermissionsForRole(adminHmac.role),
          exp: adminHmac.exp,
          profileUpdatedAtMs: liveProfile.updatedAtMs,
        },
      };
    }

    // 3. Verified Firebase ID token
    if (!token.startsWith('u1.') && token.split('.').length === 3) {
      const fb = await verifyFirebaseIdToken(token);
      if (fb && fb.emailVerified && fb.email) {
        const matched = resolveAdminRoleByEmail(fb.email);
        if (matched) {
          return {
            status: 'admin',
            session: {
              userId: fb.uid,
              email: matched.email,
              username: matched.username,
              name: matched.name,
              role: matched.role,
              permissions: matched.permissions,
              exp: fb.exp,
              profileUpdatedAtMs: adminProfiles[matched.role].updatedAtMs,
            },
          };
        }
        foundNonAdminEmail = fb.email;
      }
    }
  }

  if (foundNonAdminEmail) {
    return { status: 'non_admin', email: foundNonAdminEmail };
  }
  return { status: 'unauthenticated' };
}

async function requireAdminAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const ctx = await resolveCallerRoleContext(req);
  if (ctx.status === 'unauthenticated') {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (ctx.status === 'non_admin') {
    res.status(403).json({ error: 'Forbidden: Administrator privileges are required.' });
    return;
  }
  (req as AdminAuthedRequest).adminSession = ctx.session;
  next();
}

async function requireSuperAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const ctx = await resolveCallerRoleContext(req);
  if (ctx.status === 'unauthenticated') {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (ctx.status === 'non_admin') {
    res.status(403).json({ error: 'Forbidden: Super Admin privileges are required for this action.' });
    return;
  }
  if (ctx.session.role !== 'super_admin') {
    res.status(403).json({
      error: 'Forbidden: Super Admin privileges are required for this action.',
    });
    return;
  }
  (req as AdminAuthedRequest).adminSession = ctx.session;
  next();
}

// ============================================================================
// Secure User Registration, Username Availability & Multi-Identifier Login
// ============================================================================
interface PortalVirtualAccount {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bankAccountName?: string;
}

interface PortalTransactionRecord {
  id: string;
  reference: string;
  type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
  description: string;
  amount: number;
  status: 'PAID' | 'COMPLETED' | 'REFUNDED' | 'FAILED';
  timestamp: string;
}

interface RegisteredUserRecord {
  id: string;
  name: string;
  username: string;
  email: string;
  phone: string;
  normalizedPhone: string;
  passwordHash: { salt: string; hash: string };
  pinHash: { salt: string; hash: string };
  pinSalt?: string;
  cloudPinHash?: string;
  pinTag?: string;
  pinMode?: 'direct' | 'cloud';
  hasTransactionPin?: boolean;
  isVerified: boolean;
  walletBalance: number;
  virtualAccounts: PortalVirtualAccount[];
  transactions: PortalTransactionRecord[];
  createdAt: string;
}

const registeredUsers = new Map<string, RegisteredUserRecord>();
const activeUserSessions = new Map<string, { userId: string; email: string; expiresAt: number }>();
const revokedUserTokens = new Set<string>();
const creditedPaystackReferences = new Set<string>();

const PORTAL_DATA_DIR = path.resolve(PROJECT_ROOT, 'data');
const PORTAL_STATE_FILE = path.join(PORTAL_DATA_DIR, 'portal-state.json');

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'support',
  'system',
  '3xhub',
  'staff',
  'helpdesk',
  'official',
]);

function normalizeUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .slice(0, 32);
}

function isValidUsernameFormat(username: string): boolean {
  return /^[a-zA-Z0-9_]{3,24}$/.test(username);
}

function normalizePhoneNumber(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('234') && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

function isUsernameTaken(username: string, excludeEmail?: string): boolean {
  const normalizedTarget = username.trim().replace(/^@+/, '').toLowerCase();
  if (RESERVED_USERNAMES.has(normalizedTarget)) return true;
  const normalizedExclude = excludeEmail?.trim().toLowerCase();
  for (const role of ['super_admin', 'admin_1'] as const) {
    const profile = adminProfiles[role];
    if (normalizedExclude && profile.email.trim().toLowerCase() === normalizedExclude) continue;
    if (profile.username.trim().toLowerCase() === normalizedTarget) {
      return true;
    }
  }
  for (const staff of provisionedStaffAdmins.values()) {
    if (normalizedExclude && staff.email.toLowerCase() === normalizedExclude) continue;
    if (staff.username.trim().toLowerCase() === normalizedTarget) {
      return true;
    }
  }
  for (const user of registeredUsers.values()) {
    if (normalizedExclude && user.email.toLowerCase() === normalizedExclude) continue;
    if (user.username && user.username.trim().toLowerCase() === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function isPhoneTaken(normalizedPhone: string, excludeEmail?: string): boolean {
  if (!normalizedPhone) return false;
  const normalizedExclude = excludeEmail?.trim().toLowerCase();
  for (const user of registeredUsers.values()) {
    if (normalizedExclude && user.email === normalizedExclude) continue;
    if (user.normalizedPhone === normalizedPhone) {
      return true;
    }
  }
  return false;
}

function findUserByIdentifier(rawIdentifier: string): RegisteredUserRecord | undefined {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return undefined;

  // 1. Email match
  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    return registeredUsers.get(trimmed.toLowerCase());
  }

  // 2. Username match (supports optional leading '@', case-insensitive)
  const candidateUsername = normalizeUsername(trimmed);
  for (const user of registeredUsers.values()) {
    if (user.username && user.username.trim().toLowerCase() === candidateUsername) {
      return user;
    }
  }

  // 3. Phone number match (supports 080..., +234..., 234..., spaces/dashes)
  const candidatePhone = normalizePhoneNumber(trimmed);
  if (candidatePhone.length >= 10) {
    for (const user of registeredUsers.values()) {
      if (user.normalizedPhone === candidatePhone) {
        return user;
      }
    }
  }

  return undefined;
}

const usernameCheckRateLimit = new Map<string, { count: number; resetAt: number }>();
const registerRateLimit = new Map<string, { count: number; resetAt: number }>();

function checkRegisterRateLimit(clientIp: string): boolean {
  const now = Date.now();
  const entry = registerRateLimit.get(clientIp);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 15) {
      return false;
    }
    entry.count += 1;
    return true;
  }
  registerRateLimit.set(clientIp, { count: 1, resetAt: now + 15 * 60 * 1000 });
  return true;
}

const USER_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const loginRateLimit = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(clientIp: string): boolean {
  const now = Date.now();
  const entry = loginRateLimit.get(clientIp);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 25) {
      return false;
    }
    entry.count += 1;
    return true;
  }
  loginRateLimit.set(clientIp, { count: 1, resetAt: now + 15 * 60 * 1000 });
  return true;
}

const USER_SESSION_COOKIE_NAME = '3xhub_session';

interface VerifiedUserSession {
  userId: string;
  email: string;
  name: string;
  username: string;
  phone: string;
  role: 'user' | AdminRole;
  expiresAt: number;
  pinTag?: string;
  pinSalt?: string;
  pinMode?: 'direct' | 'cloud';
  hasTransactionPin?: boolean;
  profileUpdatedAtMs?: number;
}

const pinVerifyRateLimit = new Map<string, { failures: number; resetAt: number }>();
const PIN_MAX_FAILURES = 6;
const PIN_LOCK_WINDOW_MS = 10 * 60 * 1000;

function getUserSigningKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`3xhub-user-session-v1:${getUnifiedSessionSecret()}`)
    .digest();
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function computeDirectPinTag(email: string, pin: string): string {
  return crypto
    .createHmac('sha256', getUserSigningKey())
    .update(`pin:${email.trim().toLowerCase()}:${pin}`)
    .digest('base64url');
}

function computeCloudPinHashNode(pinSalt: string, pin: string): string {
  return crypto.createHash('sha256').update(`3xhub:v1:pin:${pinSalt}:${pin}`).digest('hex');
}

function computeCloudPinTag(email: string, pinSalt: string, cloudPinHash: string): string {
  return crypto
    .createHmac('sha256', getUserSigningKey())
    .update(`cloudpin:${email.trim().toLowerCase()}:${pinSalt}:${cloudPinHash}`)
    .digest('base64url');
}

function userHasTransactionPin(user: RegisteredUserRecord): boolean {
  if (user.hasTransactionPin === false) return false;
  if (user.hasTransactionPin === true) return true;
  if (user.pinTag || user.cloudPinHash) return true;
  return Boolean(user.pinHash?.salt && user.pinHash?.hash);
}

function verifyPinAgainstUserRecord(user: RegisteredUserRecord, candidatePin: string): boolean {
  if (!/^\d{4}$/.test(candidatePin)) return false;
  const email = user.email.trim().toLowerCase();

  if (user.pinMode === 'direct' && user.pinTag) {
    return timingSafeTextEqual(computeDirectPinTag(email, candidatePin), user.pinTag);
  }

  if (user.pinMode === 'cloud' && user.pinSalt) {
    const candidateHash = computeCloudPinHashNode(user.pinSalt, candidatePin);
    if (user.pinTag) {
      return timingSafeTextEqual(
        computeCloudPinTag(email, user.pinSalt, candidateHash),
        user.pinTag
      );
    }
    if (user.cloudPinHash) {
      return timingSafeTextEqual(candidateHash, user.cloudPinHash);
    }
  }

  if (user.cloudPinHash && user.pinSalt) {
    const candidateHash = computeCloudPinHashNode(user.pinSalt, candidatePin);
    return timingSafeTextEqual(candidateHash, user.cloudPinHash);
  }

  if (user.hasTransactionPin !== false && user.pinHash?.salt && user.pinHash?.hash) {
    return verifyPassword(candidatePin, user.pinHash);
  }

  return false;
}

function isPinRateLimited(email: string): boolean {
  const key = email.trim().toLowerCase();
  const entry = pinVerifyRateLimit.get(key);
  if (!entry) return false;
  if (Date.now() >= entry.resetAt) {
    pinVerifyRateLimit.delete(key);
    return false;
  }
  return entry.failures >= PIN_MAX_FAILURES;
}

function recordPinFailure(email: string): number {
  const key = email.trim().toLowerCase();
  const now = Date.now();
  const entry = pinVerifyRateLimit.get(key);
  if (!entry || now >= entry.resetAt) {
    pinVerifyRateLimit.set(key, { failures: 1, resetAt: now + PIN_LOCK_WINDOW_MS });
    return PIN_MAX_FAILURES - 1;
  }
  entry.failures += 1;
  return Math.max(0, PIN_MAX_FAILURES - entry.failures);
}

function clearPinFailures(email: string): void {
  pinVerifyRateLimit.delete(email.trim().toLowerCase());
}

function verifyUserTransactionPin(
  req: Request,
  res: Response,
  authUser: RegisteredUserRecord
): boolean {
  if (!userHasTransactionPin(authUser)) {
    res.status(403).json({
      code: 'PIN_NOT_SET',
      error: 'Please set your 4-digit Transaction PIN first to authorize transactions.',
    });
    return false;
  }

  if (isPinRateLimited(authUser.email)) {
    res.status(429).json({
      code: 'PIN_LOCKED',
      error: 'Too many incorrect PIN attempts. Please wait 10 minutes before trying again.',
    });
    return false;
  }

  const rawPin = String(req.body?.transactionPin ?? req.body?.pin ?? '').trim();
  if (!/^\d{4}$/.test(rawPin)) {
    res.status(400).json({
      code: 'PIN_REQUIRED',
      error: 'Please enter your 4-digit Transaction PIN to authorize this transaction.',
    });
    return false;
  }

  if (!verifyPinAgainstUserRecord(authUser, rawPin)) {
    const remaining = recordPinFailure(authUser.email);
    res.status(403).json({
      code: remaining === 0 ? 'PIN_LOCKED' : 'PIN_INVALID',
      error:
        remaining === 0
          ? 'Too many incorrect PIN attempts. Please wait 10 minutes before trying again.'
          : `Incorrect 4-digit Transaction PIN. (${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining)`,
    });
    return false;
  }

  clearPinFailures(authUser.email);
  return true;
}

function resolveUserSessionRole(email: string): 'user' | AdminRole {
  const matchedAdmin = resolveAdminRoleByEmail(email);
  return matchedAdmin ? matchedAdmin.role : 'user';
}

function parseRequestCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function isCookieMutationAuthorized(req: Request): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const xrw = String(req.headers['x-requested-with'] || '').trim();
  if (xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

function setUserSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(USER_SESSION_TTL_MS / 1000);
  const cookieStr = `${USER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookieStr);
}

function clearUserSessionCookie(res: Response): void {
  const cookieStr = `${USER_SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookieStr);
}

function issueUserSession(
  user: RegisteredUserRecord,
  roleOverride?: 'user' | AdminRole
): string {
  const now = Date.now();
  const expiresAt = now + USER_SESSION_TTL_MS;
  const normalizedEmail = user.email.toLowerCase();
  const role = roleOverride ?? resolveUserSessionRole(normalizedEmail);
  const adminProfile =
    role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
  const effectiveEmail = adminProfile ? adminProfile.email.toLowerCase() : normalizedEmail;
  const effectiveUsername = adminProfile ? adminProfile.username : user.username || '';
  const hasPin = userHasTransactionPin(user);
  const payload: Record<string, unknown> = {
    uid: user.id,
    email: effectiveEmail,
    name: user.name || adminProfile?.name || effectiveUsername || '3X Hub User',
    username: effectiveUsername,
    phone: user.phone || '',
    role,
    hp: hasPin,
    iat: now,
    exp: expiresAt,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  if (adminProfile && adminProfile.updatedAtMs > 0) {
    payload.pver = adminProfile.updatedAtMs;
  }
  if (user.pinTag && user.pinMode) {
    payload.pt = user.pinTag;
    payload.pm = user.pinMode;
    if (user.pinMode === 'cloud' && user.pinSalt) {
      payload.ps = user.pinSalt;
    }
  }
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getUserSigningKey())
    .update(payloadB64)
    .digest('base64url');
  const token = `u1.${payloadB64}.${sig}`;
  activeUserSessions.set(token, {
    userId: user.id,
    email: effectiveEmail,
    expiresAt,
  });
  return token;
}

function verifyUserSessionToken(token: string): VerifiedUserSession | null {
  if (!token || revokedUserTokens.has(token) || revokedAdminTokens.has(token)) return null;
  const now = Date.now();

  if (token.startsWith('u1.')) {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payloadB64, sig] = parts;
    if (!payloadB64 || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', getUserSigningKey())
      .update(payloadB64)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        uid?: string;
        email?: string;
        name?: string;
        username?: string;
        phone?: string;
        role?: string;
        exp?: number;
        pt?: string;
        ps?: string;
        pm?: string;
        hp?: boolean;
        pver?: number;
      };
      const email = typeof parsed.email === 'string' ? parsed.email.trim().toLowerCase() : '';
      if (!email || !email.includes('@') || typeof parsed.exp !== 'number' || parsed.exp <= now) {
        return null;
      }
      const fallbackName = email.split('@')[0] || '3X Hub User';
      const role: 'user' | AdminRole =
        parsed.role === 'super_admin' || parsed.role === 'admin_1'
          ? parsed.role
          : resolveUserSessionRole(email);
      const profileUpdatedAtMs =
        typeof parsed.pver === 'number' && Number.isFinite(parsed.pver) ? parsed.pver : undefined;
      if (role === 'super_admin' || role === 'admin_1') {
        hydrateAdminProfileFromVerifiedClaim(
          role,
          email,
          typeof parsed.username === 'string' ? parsed.username.trim() : '',
          profileUpdatedAtMs
        );
      }
      const liveAdmin = role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
      const pinMode =
        parsed.pm === 'direct' || parsed.pm === 'cloud' ? parsed.pm : undefined;
      return {
        userId: typeof parsed.uid === 'string' && parsed.uid ? parsed.uid : `acc_${email}`,
        email: liveAdmin ? liveAdmin.email.toLowerCase() : email,
        name:
          (typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : '') ||
          liveAdmin?.name ||
          fallbackName,
        username: liveAdmin
          ? liveAdmin.username
          : typeof parsed.username === 'string'
            ? parsed.username.trim()
            : '',
        phone: typeof parsed.phone === 'string' ? parsed.phone.trim() : '',
        role,
        expiresAt: parsed.exp,
        pinTag: typeof parsed.pt === 'string' && parsed.pt ? parsed.pt : undefined,
        pinSalt: typeof parsed.ps === 'string' && parsed.ps ? parsed.ps : undefined,
        pinMode,
        hasTransactionPin:
          typeof parsed.hp === 'boolean' ? parsed.hp : Boolean(parsed.pt && pinMode),
        profileUpdatedAtMs: liveAdmin ? liveAdmin.updatedAtMs : profileUpdatedAtMs,
      };
    } catch {
      return null;
    }
  }

  // Backward-compatible lookup for legacy warm in-memory tokens
  const legacy = activeUserSessions.get(token);
  if (legacy && legacy.expiresAt > now) {
    const existing = registeredUsers.get(legacy.email.toLowerCase());
    if (existing && existing.isVerified) {
      return {
        userId: existing.id,
        email: existing.email.toLowerCase(),
        name: existing.name,
        username: existing.username,
        phone: existing.phone,
        role: resolveUserSessionRole(existing.email),
        expiresAt: legacy.expiresAt,
        pinTag: existing.pinTag,
        pinSalt: existing.pinSalt,
        pinMode: existing.pinMode,
        hasTransactionPin: userHasTransactionPin(existing),
      };
    }
  }

  return null;
}

function ensureAdminRegisteredUserRecord(profile: PersistedAdminProfile): RegisteredUserRecord {
  const normalizedEmail = profile.email.trim().toLowerCase();
  const existing = registeredUsers.get(normalizedEmail);
  if (existing) {
    existing.username = profile.username;
    if (!existing.name) {
      existing.name = profile.name || profile.username;
    }
    return existing;
  }
  const created: RegisteredUserRecord = {
    id: `admin_${profile.role}`,
    name: profile.name || profile.username || '3X Hub Admin',
    username: profile.username,
    email: normalizedEmail,
    phone: '',
    normalizedPhone: '',
    passwordHash: profile.passwordHash || hashPassword(crypto.randomBytes(24).toString('hex')),
    pinHash: hashPassword(crypto.randomBytes(12).toString('hex')),
    hasTransactionPin: false,
    isVerified: true,
    walletBalance: 0,
    virtualAccounts: [],
    transactions: [],
    createdAt: new Date().toISOString(),
  };
  registeredUsers.set(normalizedEmail, created);
  return created;
}

function ensureHydratedUserFromSession(session: VerifiedUserSession): RegisteredUserRecord {
  const normalizedEmail = session.email.toLowerCase();
  const existing = registeredUsers.get(normalizedEmail);
  if (existing) {
    if (session.pinTag && session.pinMode && !existing.pinTag) {
      existing.pinTag = session.pinTag;
      existing.pinMode = session.pinMode;
      existing.pinSalt = session.pinSalt;
      existing.hasTransactionPin = true;
    }
    return existing;
  }

  const hasPin = Boolean(session.pinTag && session.pinMode);
  const hydrated: RegisteredUserRecord = {
    id: session.userId,
    name: session.name,
    username: session.username,
    email: normalizedEmail,
    phone: session.phone,
    normalizedPhone: normalizePhoneNumber(session.phone),
    passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
    pinHash: hashPassword(crypto.randomBytes(12).toString('hex')),
    pinTag: hasPin ? session.pinTag : undefined,
    pinSalt: hasPin ? session.pinSalt : undefined,
    pinMode: hasPin ? session.pinMode : undefined,
    hasTransactionPin: hasPin,
    isVerified: true,
    walletBalance: 0,
    virtualAccounts: [],
    transactions: [],
    createdAt: new Date().toISOString(),
  };
  registeredUsers.set(normalizedEmail, hydrated);
  syncAgentFromUser(hydrated);
  return hydrated;
}

// ============================================================================
// Admin Portal State (Agents, Queue Requests, Pricing, Paystack Logs)
// ============================================================================
interface AgentAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  tier: 'Sub-Agent' | 'API Partner' | 'Standard User';
  walletBalance: number;
  virtualAccount: string;
  status: 'Active' | 'Suspended';
  joinedAt: string;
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
  category: 'NIN_VERIFY' | 'BVN_LOOKUP' | 'NIN_MODIFICATION' | 'BVN_MODIFICATION' | 'CAC_FILING' | 'BVN_ENROLLMENT';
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

const adminAgents: AgentAccount[] = [];
const adminQueue: ServiceQueueItem[] = [];

function formatNowTimestamp(): string {
  return new Date().toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function syncAgentFromUser(user: RegisteredUserRecord): void {
  const existing = adminAgents.find((a) => a.email.toLowerCase() === user.email.toLowerCase());
  const dvaSummary =
    user.virtualAccounts.length > 0
      ? `${user.virtualAccounts[0].accountNumber} (${user.virtualAccounts[0].bankName})`
      : 'Not Assigned Yet';
  if (existing) {
    existing.name = user.name;
    existing.phone = user.phone;
    existing.walletBalance = user.walletBalance;
    existing.virtualAccount = dvaSummary;
  } else {
    adminAgents.unshift({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      tier: 'Standard User',
      walletBalance: user.walletBalance,
      virtualAccount: dvaSummary,
      status: 'Active',
      joinedAt: user.createdAt.slice(0, 10),
    });
  }
}

async function hydrateUserWalletFromCloud(
  user: RegisteredUserRecord,
  includeTransactions = true
): Promise<void> {
  const { getCloudWalletSnapshot } = await loadCloudWallet();
  const snapshot = await getCloudWalletSnapshot(user.id, includeTransactions);
  user.walletBalance = snapshot.walletBalance;
  if (includeTransactions) {
    user.transactions = snapshot.transactions;
  }
  syncAgentFromUser(user);
}

async function debitUserWalletAtomic(params: {
  user: RegisteredUserRecord;
  amountNgn: number;
  reference: string;
  serviceId: string;
  description: string;
  txKind?: 'SERVICE_DEBIT' | 'ADMIN_DEBIT';
  status?: 'PAID' | 'COMPLETED';
  clampToZeroIfAdmin?: boolean;
}): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  walletBalance: number;
  transaction: PortalTransactionRecord | null;
}> {
  const { atomicDebitCloudWallet } = await loadCloudWallet();
  const result = await atomicDebitCloudWallet({
    userId: params.user.id,
    amountNgn: params.amountNgn,
    reference: params.reference,
    serviceId: params.serviceId,
    description: params.description,
    txKind: params.txKind,
    status: params.status,
    clampToZeroIfAdmin: params.clampToZeroIfAdmin,
  });

  if (result.ok || result.code === 'INSUFFICIENT_BALANCE') {
    params.user.walletBalance = result.walletBalance;
  }

  let mappedTx: PortalTransactionRecord | null = null;
  if (result.transaction) {
    mappedTx = {
      id: result.transaction.id,
      reference: result.transaction.reference,
      type: result.transaction.type,
      description: result.transaction.description,
      amount: result.transaction.amount,
      status: result.transaction.status,
      timestamp: result.transaction.timestamp,
    };
    if (!params.user.transactions.some((t) => t.id === mappedTx!.id)) {
      params.user.transactions.unshift(mappedTx);
      if (params.user.transactions.length > 200) {
        params.user.transactions.length = 200;
      }
    }
  }

  syncAgentFromUser(params.user);
  return {
    ok: result.ok,
    code: result.code,
    error: result.error,
    walletBalance: params.user.walletBalance,
    transaction: mappedTx,
  };
}

async function creditUserWalletAtomic(params: {
  user: RegisteredUserRecord;
  amountNgn: number;
  reference: string;
  serviceId: string;
  description: string;
  txKind: 'PAYSTACK_FUNDING' | 'WALLET_REFUND' | 'ADMIN_CREDIT';
  status?: 'PAID' | 'REFUNDED' | 'COMPLETED';
  paystackReference?: string;
  paidAtMs?: number;
}): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  walletBalance: number;
  alreadyProcessed?: boolean;
  skippedPreReset?: boolean;
  transaction: PortalTransactionRecord | null;
}> {
  const { atomicCreditCloudWallet } = await loadCloudWallet();
  const result = await atomicCreditCloudWallet({
    userId: params.user.id,
    amountNgn: params.amountNgn,
    reference: params.reference,
    serviceId: params.serviceId,
    description: params.description,
    txKind: params.txKind,
    status: params.status,
    paystackReference: params.paystackReference,
    paidAtMs: params.paidAtMs,
  });

  if (result.ok) {
    params.user.walletBalance = result.walletBalance;
  }

  let mappedTx: PortalTransactionRecord | null = null;
  if (result.transaction) {
    mappedTx = {
      id: result.transaction.id,
      reference: result.transaction.reference,
      type: result.transaction.type,
      description: result.transaction.description,
      amount: result.transaction.amount,
      status: result.transaction.status,
      timestamp: result.transaction.timestamp,
    };
    if (!params.user.transactions.some((t) => t.id === mappedTx!.id)) {
      params.user.transactions.unshift(mappedTx);
      if (params.user.transactions.length > 200) {
        params.user.transactions.length = 200;
      }
    }
  }

  syncAgentFromUser(params.user);
  return {
    ok: result.ok,
    code: result.code,
    error: result.error,
    walletBalance: params.user.walletBalance,
    alreadyProcessed: result.alreadyProcessed,
    skippedPreReset: result.skippedPreReset,
    transaction: mappedTx,
  };
}

interface PersistedSessionRecord {
  token: string;
  userId: string;
  email: string;
  expiresAt: number;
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

const adminAnnouncements: AdminAnnouncement[] = [];

type NinSlipOptionKey =
  | 'information_slip'
  | 'basic_slip'
  | 'regular_slip'
  | 'standard_slip'
  | 'premium_slip'
  | 'vnin_slip';

interface VerifiedIdentityRecordBiodata {
  nin?: string | null;
  bvn?: string | null;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  middleName: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  stateOfOrigin: string | null;
  address: string | null;
  photo: string | null;
  trackingId: string | null;
  residenceLga: string | null;
  companyName: string | null;
  rcNumber: string | null;
  companyStatus: string | null;
  tinNumber: string | null;
  accountName: string | null;
  bankName: string | null;
  possibleBanks: string[];
  matchScore: string | null;
  livenessStatus: string | null;
}

interface VerifiedIdentityRecord {
  id: string;
  reference: string;
  apiReference?: string | null;
  userId: string;
  userEmail: string;
  agentName: string;
  identityType: LiveIdentityVerifyType;
  method?: 'nin' | 'phone' | 'bvn';
  slipType?: NinSlipOptionKey;
  bvnSlipType?: 'full_details' | 'premium';
  slipLabel: string;
  queryIdentifier: string;
  maskedValue: string;
  fee: number;
  verifiedAt: string;
  verifiedAtMs: number;
  freeUntilMs?: number;
  biodata: VerifiedIdentityRecordBiodata;
  officialPdfBase64?: string | null;
  downloadURL?: string | null;
  pdfUrl?: string | null;
  hasOriginalPdf?: boolean;
}

type VerifyPlatformAsyncJobType =
  | 'bvn_retrieval'
  | 'ipe'
  | 'ipe_modification'
  | 'validation'
  | 'personalization';

interface VerifyPlatformAsyncJob {
  id: string;
  reference: string;
  providerTransactionId: string;
  providerTicketId?: string | null;
  userId: string;
  userEmail: string;
  agentName: string;
  jobType: VerifyPlatformAsyncJobType;
  serviceLabel: string;
  targetSummary: string;
  rawTarget?: string;
  requestType?: string;
  fee: number;
  balanceBefore?: number;
  balanceAfter?: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  statusMessage: string;
  submittedAt: string;
  submittedAtIso?: string;
  updatedAt: string;
  completedAtIso?: string | null;
  resultData?: Record<string, unknown> | null;
  officialPdfBase64?: string | null;
}

const verifiedIdentityRecords: VerifiedIdentityRecord[] = [];
const verifyPlatformAsyncJobs: VerifyPlatformAsyncJob[] = [];
const deletedUserKeys = new Set<string>();
const provisionedStaffAdmins = new Map<string, ProvisionedStaffAdminRecord>();
const userRecoveryVault = new Map<string, UserRecoveryVaultEntry>();
const userRecoveryRequests: UserRecoveryRequestRecord[] = [];

function isProtectedSuperAdminEmail(email?: string | null): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const superEmail = String(adminProfiles?.super_admin?.email || 'harunaishaq2456@gmail.com')
    .trim()
    .toLowerCase();
  return normalized === 'harunaishaq2456@gmail.com' || normalized === superEmail;
}

function isDeletedUserKey(value?: string | null): boolean {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized || isProtectedSuperAdminEmail(normalized)) return false;
  return deletedUserKeys.has(normalized);
}

interface PersistedPortalState {
  users: RegisteredUserRecord[];
  agents: AgentAccount[];
  queue: ServiceQueueItem[];
  pricing: ServicePricingItem[];
  announcements: AdminAnnouncement[];
  verifiedRecords?: VerifiedIdentityRecord[];
  verifyPlatformJobs?: VerifyPlatformAsyncJob[];
  vtuOrders?: VtuOrderRecord[];
  vtuConfig?: VtuPersistedConfig;
  creditedPaystackReferences: string[];
  deletedUserKeys?: string[];
  sessions: PersistedSessionRecord[];
  claimedAdmin?: ClaimedAdminRecord | null;
  adminProfiles?: Partial<Record<AdminRole, PersistedAdminProfile>>;
  provisionedStaffAdmins?: ProvisionedStaffAdminRecord[];
  userRecoveryVault?: UserRecoveryVaultEntry[];
  userRecoveryRequests?: UserRecoveryRequestRecord[];
}

function savePortalState(): void {
  // ZERO CLOUD LOCAL DISK / ZERO /tmp STORAGE:
  // Cloud deployments (Render, Vercel, AWS Lambda, production) wipe local disk on restart/redeploy.
  // All binary files live strictly in Firebase Storage and persistent records live in Firestore.
  if (
    process.env.VERCEL ||
    process.env.RENDER ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NODE_ENV === 'production'
  ) {
    return;
  }
  try {
    fs.mkdirSync(PORTAL_DATA_DIR, { recursive: true, mode: 0o700 });
    const now = Date.now();
    const activeSessions: PersistedSessionRecord[] = [];
    for (const [token, session] of activeUserSessions.entries()) {
      if (session.expiresAt > now) {
        activeSessions.push({
          token,
          userId: session.userId,
          email: session.email,
          expiresAt: session.expiresAt,
        });
      } else {
        activeUserSessions.delete(token);
      }
    }

    const vtuSnapshot = getVtuPersistedSnapshot();
    // STRICT SINGLE-SOURCE-OF-TRUTH RULE: Never persist walletBalance or wallet transactions to local disk JSON;
    // all balances and ledger records live strictly in Cloud Firestore, and all PDFs/images live in Firebase Storage.
    const sanitizedUsersForDisk = Array.from(registeredUsers.values()).map((u) => ({
      ...u,
      walletBalance: 0,
      transactions: [],
    }));
    const sanitizedAgentsForDisk = adminAgents.map((a) => ({
      ...a,
      walletBalance: 0,
    }));
    // Strip heavy binary base64 blobs from local disk state — files belong exclusively in Firebase Storage.
    const sanitizedQueueForDisk = adminQueue.map((item) => ({
      ...item,
      attachments: item.attachments?.map((att) => ({
        label: att.label,
        fileName: att.fileName,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        ...(att.downloadURL ? { downloadURL: att.downloadURL } : {}),
        ...(att.storagePath ? { storagePath: att.storagePath } : {}),
      })),
    }));
    const sanitizedVerifiedRecords = verifiedIdentityRecords.map((rec) => {
      const clone: Record<string, unknown> = { ...rec };
      delete clone.officialPdfBase64;
      delete clone.pdfBase64;
      delete clone.pdf_base64;
      if (clone.biodata && typeof clone.biodata === 'object') {
        const bd = { ...(clone.biodata as Record<string, unknown>) };
        if (typeof bd.photo === 'string' && bd.photo.startsWith('data:')) {
          bd.photo = null;
        }
        clone.biodata = bd;
      }
      return clone as unknown as (typeof verifiedIdentityRecords)[number];
    });
    const sanitizedVerifyJobs = verifyPlatformAsyncJobs.slice(0, 1000).map((job) => {
      const clone: Record<string, unknown> = { ...job };
      delete clone.officialPdfBase64;
      delete clone.pdfBase64;
      delete clone.pdf_base64;
      return clone as unknown as (typeof verifyPlatformAsyncJobs)[number];
    });
    const payload: PersistedPortalState = {
      users: sanitizedUsersForDisk,
      agents: sanitizedAgentsForDisk,
      queue: sanitizedQueueForDisk,
      pricing: adminPricing,
      announcements: adminAnnouncements,
      verifiedRecords: sanitizedVerifiedRecords,
      verifyPlatformJobs: sanitizedVerifyJobs,
      vtuOrders: vtuSnapshot.vtuOrders,
      vtuConfig: vtuSnapshot.vtuConfig,
      creditedPaystackReferences: Array.from(creditedPaystackReferences),
      deletedUserKeys: Array.from(deletedUserKeys),
      sessions: activeSessions,
      claimedAdmin,
      adminProfiles,
      provisionedStaffAdmins: Array.from(provisionedStaffAdmins.values()),
      userRecoveryVault: Array.from(userRecoveryVault.values()),
      userRecoveryRequests: userRecoveryRequests.slice(0, 500),
    };
    const tmpFile = `${PORTAL_STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, PORTAL_STATE_FILE);
  } catch (err) {
    console.error('Failed to persist live portal state:', err);
  }
}

function formatPaystackUsernameLabel(username?: string, userName?: string): string {
  const cleanUsername = String(username || '')
    .trim()
    .replace(/^@+/, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 20);
  if (cleanUsername) return cleanUsername;
  const firstWord = String(userName || '').trim().split(/\s+/)[0] || '';
  const cleanName = firstWord
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 20);
  return cleanName || 'USER';
}

function normalizeVirtualAccountName(
  rawAccountName: string | undefined,
  userName?: string,
  username?: string
): string {
  const live = String(rawAccountName || '').trim();
  if (live) return live.toUpperCase();
  const fallbackName = String(userName || username || '3X HUB USER').trim();
  return fallbackName.toUpperCase();
}

function loadPortalState(): void {
  try {
    if (!fs.existsSync(PORTAL_STATE_FILE)) return;
    const raw = fs.readFileSync(PORTAL_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedPortalState>;
    if (Array.isArray(parsed.users)) {
      registeredUsers.clear();
      for (const u of parsed.users) {
        if (u && typeof u.email === 'string') {
          const sanitizedAccounts = Array.isArray(u.virtualAccounts)
            ? u.virtualAccounts.map((acc) => ({
                ...acc,
                accountName: normalizeVirtualAccountName(
                  acc.bankAccountName || acc.accountName,
                  u.name,
                  u.username
                ),
              }))
            : [];
          registeredUsers.set(u.email.toLowerCase(), {
            ...u,
            // Always start in-memory cache at 0; live balance & ledger are strictly fetched from Cloud Firestore
            walletBalance: 0,
            virtualAccounts: sanitizedAccounts,
            transactions: [],
          });
        }
      }
    }
    if (Array.isArray(parsed.agents)) {
      adminAgents.splice(
        0,
        adminAgents.length,
        ...parsed.agents.map((a) => ({
          ...a,
          walletBalance: 0,
        }))
      );
    }
    if (Array.isArray(parsed.queue)) {
      adminQueue.splice(0, adminQueue.length, ...parsed.queue);
    }
    if (Array.isArray(parsed.pricing) && parsed.pricing.length > 0) {
      const defaultsSnapshot = [...adminPricing];
      const existingIds = new Set(parsed.pricing.map((p) => p.id));
      const missingDefaults = defaultsSnapshot.filter((d) => !existingIds.has(d.id));
      adminPricing.splice(0, adminPricing.length, ...parsed.pricing, ...missingDefaults);
    }
    if (Array.isArray(parsed.announcements)) {
      adminAnnouncements.splice(0, adminAnnouncements.length, ...parsed.announcements);
    }
    if (Array.isArray(parsed.verifiedRecords)) {
      const validRecords = parsed.verifiedRecords.filter(
        (rec): rec is VerifiedIdentityRecord =>
          Boolean(
            rec &&
              typeof rec.id === 'string' &&
              typeof rec.reference === 'string' &&
              typeof rec.userEmail === 'string' &&
              rec.biodata &&
              typeof rec.biodata === 'object'
          )
      );
      verifiedIdentityRecords.splice(0, verifiedIdentityRecords.length, ...validRecords);
    }
    if (Array.isArray(parsed.verifyPlatformJobs)) {
      const validJobs = parsed.verifyPlatformJobs.filter(
        (job): job is VerifyPlatformAsyncJob =>
          Boolean(
            job &&
              typeof job.id === 'string' &&
              typeof job.reference === 'string' &&
              typeof job.userEmail === 'string' &&
              typeof job.jobType === 'string'
          )
      );
      verifyPlatformAsyncJobs.splice(0, verifyPlatformAsyncJobs.length, ...validJobs.slice(0, 1000));
    }
    hydrateVtuState(parsed.vtuOrders, parsed.vtuConfig);
    if (Array.isArray(parsed.creditedPaystackReferences)) {
      creditedPaystackReferences.clear();
      for (const ref of parsed.creditedPaystackReferences) {
        if (typeof ref === 'string' && ref) creditedPaystackReferences.add(ref);
      }
    }
    if (Array.isArray(parsed.deletedUserKeys)) {
      deletedUserKeys.clear();
      for (const key of parsed.deletedUserKeys) {
        if (typeof key === 'string' && key.trim() && !isProtectedSuperAdminEmail(key)) {
          deletedUserKeys.add(key.trim().toLowerCase());
        }
      }
    }
    if (Array.isArray(parsed.sessions)) {
      activeUserSessions.clear();
      const now = Date.now();
      for (const s of parsed.sessions) {
        if (
          s &&
          typeof s.token === 'string' &&
          typeof s.email === 'string' &&
          typeof s.userId === 'string' &&
          typeof s.expiresAt === 'number' &&
          s.expiresAt > now &&
          registeredUsers.has(s.email.toLowerCase())
        ) {
          activeUserSessions.set(s.token, {
            userId: s.userId,
            email: s.email.toLowerCase(),
            expiresAt: s.expiresAt,
          });
        }
      }
    }
    if (
      parsed.claimedAdmin &&
      typeof parsed.claimedAdmin.email === 'string' &&
      typeof parsed.claimedAdmin.username === 'string' &&
      parsed.claimedAdmin.passwordHash &&
      typeof parsed.claimedAdmin.passwordHash.salt === 'string' &&
      typeof parsed.claimedAdmin.passwordHash.hash === 'string'
    ) {
      claimedAdmin = {
        email: parsed.claimedAdmin.email.trim().toLowerCase(),
        username: parsed.claimedAdmin.username.trim().replace(/^@+/, ''),
        passwordHash: {
          salt: parsed.claimedAdmin.passwordHash.salt,
          hash: parsed.claimedAdmin.passwordHash.hash,
        },
      };
      adminProfiles.super_admin.email = claimedAdmin.email;
      adminProfiles.super_admin.username = claimedAdmin.username;
      adminProfiles.super_admin.passwordHash = claimedAdmin.passwordHash;
    }
    if (parsed.adminProfiles && typeof parsed.adminProfiles === 'object') {
      for (const role of ['super_admin', 'admin_1'] as const) {
        const stored = parsed.adminProfiles[role];
        if (stored && typeof stored.email === 'string' && typeof stored.username === 'string') {
          adminProfiles[role] = {
            role,
            email: stored.email.trim().toLowerCase(),
            username: stored.username.trim().replace(/^@+/, ''),
            name:
              typeof stored.name === 'string' && stored.name.trim()
                ? stored.name.trim()
                : adminProfiles[role].name,
            passwordHash:
              stored.passwordHash &&
              typeof stored.passwordHash.salt === 'string' &&
              typeof stored.passwordHash.hash === 'string'
                ? {
                    salt: stored.passwordHash.salt,
                    hash: stored.passwordHash.hash,
                  }
                : adminProfiles[role].passwordHash,
            updatedAt:
              typeof stored.updatedAt === 'string' ? stored.updatedAt : new Date().toISOString(),
            updatedAtMs:
              typeof stored.updatedAtMs === 'number' && Number.isFinite(stored.updatedAtMs)
                ? stored.updatedAtMs
                : Date.now(),
          };
        }
      }
      if (
        adminProfiles.admin_1.username.trim().toLowerCase() ===
        adminProfiles.super_admin.username.trim().toLowerCase()
      ) {
        adminProfiles.admin_1.username = DEFAULT_ADMIN_1_USERNAME;
      }
      if (claimedAdmin) {
        claimedAdmin.email = adminProfiles.super_admin.email;
        claimedAdmin.username = adminProfiles.super_admin.username;
      }
    }
    if (Array.isArray(parsed.provisionedStaffAdmins)) {
      provisionedStaffAdmins.clear();
      for (const staff of parsed.provisionedStaffAdmins) {
        if (staff && typeof staff.email === 'string' && staff.email.trim()) {
          provisionedStaffAdmins.set(staff.email.trim().toLowerCase(), {
            ...staff,
            email: staff.email.trim().toLowerCase(),
          });
        }
      }
    }
    if (Array.isArray(parsed.userRecoveryVault)) {
      userRecoveryVault.clear();
      for (const entry of parsed.userRecoveryVault) {
        if (entry && typeof entry.email === 'string' && entry.email.trim()) {
          userRecoveryVault.set(entry.email.trim().toLowerCase(), {
            ...entry,
            email: entry.email.trim().toLowerCase(),
          });
        }
      }
    }
    if (Array.isArray(parsed.userRecoveryRequests)) {
      const validReqs = parsed.userRecoveryRequests.filter(
        (r): r is UserRecoveryRequestRecord =>
          Boolean(r && typeof r.id === 'string' && typeof r.reference === 'string')
      );
      userRecoveryRequests.splice(0, userRecoveryRequests.length, ...validReqs.slice(0, 500));
    }
  } catch (err) {
    console.error('Failed to load persisted portal state:', err);
  }
}

const adminPricing: ServicePricingItem[] = [
  // 1. NIN Services (Standard Schedule)
  {
    id: 'prc-1',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'NIN Verification (Premium / Regular / VNIN / Basic Slips)',
    userPrice: 140,
    agentPrice: 140,
    apiCost: 100,
    status: 'Online',
  },
  {
    id: 'vp-nin-standard',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'NIN Standard Slip (_standard)',
    userPrice: 150,
    agentPrice: 140,
    apiCost: 100,
    status: 'Online',
  },
  {
    id: 'vp-nin-demo',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'NIN by Demographic (nin_by_demo)',
    userPrice: 250,
    agentPrice: 220,
    apiCost: 120,
    status: 'Online',
  },
  {
    id: 'vp-personalization',
    category: 'Modification',
    serviceName: 'NIN Personalisation (personalization)',
    userPrice: 300,
    agentPrice: 260,
    apiCost: 140,
    status: 'Online',
  },
  {
    id: 'vp-validation',
    category: 'Modification',
    serviceName: 'NIN Validation (validation)',
    userPrice: 1000,
    agentPrice: 950,
    apiCost: 500,
    status: 'Online',
  },
  {
    id: 'vp-ipe',
    category: 'Modification',
    serviceName: 'IPE Clearance (ipe)',
    userPrice: 800,
    agentPrice: 750,
    apiCost: 500,
    status: 'Online',
  },
  {
    id: 'vp-ipe-mod',
    category: 'Modification',
    serviceName: 'IPE Modification Clearance (ipe_modification)',
    userPrice: 1200,
    agentPrice: 1150,
    apiCost: 700,
    status: 'Online',
  },
  // 2. BVN Services and Status Checks (Editable per BVN Slip Type)
  {
    id: 'vp-bvn-full-details',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'BVN Full details slip (bvn_full_details_slip)',
    userPrice: 140,
    agentPrice: 140,
    apiCost: 80,
    status: 'Online',
  },
  {
    id: 'vp-bvn-premium',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'BVN Premium slip (bvn_premium_slip)',
    userPrice: 140,
    agentPrice: 140,
    apiCost: 80,
    status: 'Online',
  },
  {
    id: 'prc-3',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'BVN Retrieval (Phone + Name - Manual)',
    userPrice: 1000,
    agentPrice: 950,
    apiCost: 550,
    status: 'Online',
  },
  {
    id: 'prc-3b',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'BVN Retrieve — Central Risk (NIN & Personal Details)',
    userPrice: 3000,
    agentPrice: 2800,
    apiCost: 1800,
    status: 'Online',
  },
  // 3. TIN da Haraji (Tax)
  {
    id: 'vp-tin',
    category: 'CAC & Agency',
    serviceName: 'TIN Verification (tin)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-tin-nin',
    category: 'CAC & Agency',
    serviceName: 'Get TIN with NIN (tin_by_nin)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-tin-phone',
    category: 'CAC & Agency',
    serviceName: 'Get TIN with Phone Number (tin_by_phone)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-tin-cac',
    category: 'CAC & Agency',
    serviceName: 'Get TIN with RC Number (tin_by_cac)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-tcc',
    category: 'CAC & Agency',
    serviceName: 'Tax Clearance Certificate (tcc)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-business-tax',
    category: 'CAC & Agency',
    serviceName: 'Business Tax Number (business_tax)',
    userPrice: 700,
    agentPrice: 650,
    apiCost: 270,
    status: 'Online',
  },
  // 4. CAC da Kasuwanci (KYB)
  {
    id: 'vp-scuml',
    category: 'CAC & Agency',
    serviceName: 'SCUML Check (scuml)',
    userPrice: 680,
    agentPrice: 630,
    apiCost: 180,
    status: 'Online',
  },
  {
    id: 'vp-cac-basic',
    category: 'CAC & Agency',
    serviceName: 'CAC Search Basic (cac_basic)',
    userPrice: 400,
    agentPrice: 360,
    apiCost: 230,
    status: 'Online',
  },
  {
    id: 'vp-cac-advance',
    category: 'CAC & Agency',
    serviceName: 'CAC Search with Directors (cac_advance)',
    userPrice: 600,
    agentPrice: 550,
    apiCost: 360,
    status: 'Online',
  },
  {
    id: 'vp-cac-premium',
    category: 'CAC & Agency',
    serviceName: 'CAC Search Premium (cac_premium)',
    userPrice: 2000,
    agentPrice: 1950,
    apiCost: 1350,
    status: 'Online',
  },
  // 5. Takardun Shaida (ID Documents)
  {
    id: 'vp-drivers-license',
    category: 'Identity (NIMC / BVN)',
    serviceName: "Driver's Licence Check (drivers_license)",
    userPrice: 730,
    agentPrice: 680,
    apiCost: 230,
    status: 'Online',
  },
  {
    id: 'vp-passport',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'International Passport Check (passport)',
    userPrice: 500,
    agentPrice: 460,
    apiCost: 270,
    status: 'Online',
  },
  {
    id: 'vp-voters-card',
    category: 'Identity (NIMC / BVN)',
    serviceName: "Voter's Card PVC Check (voters_card)",
    userPrice: 1000,
    agentPrice: 950,
    apiCost: 720,
    status: 'Online',
  },
  // 6. Motoci (Vehicle)
  {
    id: 'vp-plate-number',
    category: 'CAC & Agency',
    serviceName: 'Plate Number Check (plate_number)',
    userPrice: 350,
    agentPrice: 310,
    apiCost: 180,
    status: 'Online',
  },
  {
    id: 'vp-plate-advance',
    category: 'CAC & Agency',
    serviceName: 'Plate Number Check Advanced (plate_advance)',
    userPrice: 400,
    agentPrice: 360,
    apiCost: 230,
    status: 'Online',
  },
  {
    id: 'vp-vin-chassis',
    category: 'CAC & Agency',
    serviceName: 'Chassis (VIN) Check (vin_chassis)',
    userPrice: 400,
    agentPrice: 360,
    apiCost: 230,
    status: 'Online',
  },
  // 7. Asusun Banki da Adireshi (Meter)
  {
    id: 'vp-bank-account',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'Bank Account Name (bank_account)',
    userPrice: 150,
    agentPrice: 130,
    apiCost: 90,
    status: 'Online',
  },
  {
    id: 'vp-bvn-bank-verify',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'BVN + Bank Account Match (bvn_bank_verify)',
    userPrice: 200,
    agentPrice: 170,
    apiCost: 90,
    status: 'Online',
  },
  {
    id: 'vp-bank-account-match',
    category: 'Identity (NIMC / BVN)',
    serviceName: 'Bank Account Name Match (bank_account_match)',
    userPrice: 250,
    agentPrice: 220,
    apiCost: 140,
    status: 'Online',
  },
  {
    id: 'vp-meter-address',
    category: 'CAC & Agency',
    serviceName: 'Address by Meter Number (meter_address)',
    userPrice: 600,
    agentPrice: 550,
    apiCost: 360,
    status: 'Online',
  },
  // Existing Agency & VTU Services
  {
    id: 'prc-4',
    category: 'Modification',
    serviceName: 'NIN Name / Address / Gender / Phone Modification',
    userPrice: 6000,
    agentPrice: 6000,
    apiCost: 3200,
    status: 'Online',
  },
  {
    id: 'prc-4-dob-5yr',
    category: 'Modification',
    serviceName: 'NIN DOB Modification (<5 Years)',
    userPrice: 65000,
    agentPrice: 65000,
    apiCost: 50000,
    status: 'Online',
  },
  {
    id: 'prc-4-dob-10yr',
    category: 'Modification',
    serviceName: 'NIN DOB Modification (5–10 Years)',
    userPrice: 80000,
    agentPrice: 80000,
    apiCost: 65000,
    status: 'Online',
  },
  {
    id: 'prc-5',
    category: 'Modification',
    serviceName: 'BVN Name / DOB / Phone / Address / Gender Modification',
    userPrice: 6000,
    agentPrice: 6000,
    apiCost: 2500,
    status: 'Online',
  },
  {
    id: 'prc-6',
    category: 'VTU Data & Airtime',
    serviceName: 'MTN 1GB SME Data (30 Days)',
    userPrice: 280,
    agentPrice: 260,
    apiCost: 242,
    status: 'Online',
  },
  {
    id: 'prc-7',
    category: 'VTU Data & Airtime',
    serviceName: 'Airtel 1GB Corporate Gifting (30 Days)',
    userPrice: 290,
    agentPrice: 265,
    apiCost: 248,
    status: 'Online',
  },
  {
    id: 'prc-8',
    category: 'VTU Data & Airtime',
    serviceName: 'Glo 1GB Corporate Gifting (30 Days)',
    userPrice: 250,
    agentPrice: 230,
    apiCost: 210,
    status: 'Online',
  },
  {
    id: 'prc-9',
    category: 'CAC & Agency',
    serviceName: 'CAC Business Name Registration (BN)',
    userPrice: 22000,
    agentPrice: 18500,
    apiCost: 15000,
    status: 'Online',
  },
  {
    id: 'prc-10',
    category: 'CAC & Agency',
    serviceName: 'BVN Sub-Agent Enrollment Setup',
    userPrice: 20000,
    agentPrice: 15000,
    apiCost: 10000,
    status: 'Online',
  },
];

// ============================================================================
// User Registration, Username Availability & Multi-ID Login
// ============================================================================
app.get('/api/auth/check-username', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  const now = Date.now();
  const rl = usernameCheckRateLimit.get(clientIp);
  if (rl && now < rl.resetAt) {
    if (rl.count >= 90) {
      res.status(429).json({
        available: false,
        valid: false,
        message: 'Too many checks. Please pause a moment.',
      });
      return;
    }
    rl.count += 1;
  } else {
    usernameCheckRateLimit.set(clientIp, { count: 1, resetAt: now + 60 * 1000 });
  }

  const username = String(req.query?.username || '').trim().replace(/^@+/, '').slice(0, 32);
  if (!username) {
    res.json({
      available: false,
      valid: false,
      username: '',
      message: 'Enter a username (3–24 letters, numbers, or underscore).',
    });
    return;
  }

  if (!isValidUsernameFormat(username)) {
    res.json({
      available: false,
      valid: false,
      username,
      message: 'Use 3–24 characters: letters, numbers, or underscore (_).',
    });
    return;
  }

  if (isUsernameTaken(username)) {
    res.json({
      available: false,
      valid: true,
      username,
      message: `${username} is already taken. Try another.`,
    });
    return;
  }

  try {
    const { checkUsernameAvailabilityCloud } = await loadCloudAuth();
    const cloudResult = await checkUsernameAvailabilityCloud(username);
    res.json(cloudResult);
  } catch (err) {
    console.error('Cloud username availability check error:', err);
    res.status(503).json({
      available: false,
      valid: true,
      error: true,
      username,
      message: 'Unable to verify username right now. Please try again.',
    });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const clientIp = req.ip || 'unknown';
    if (!checkRegisterRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Too many registration attempts. Please wait a few minutes before trying again.',
      });
      return;
    }

    const firstName = String(req.body?.firstName || '').trim().slice(0, 60).toUpperCase();
    const lastName = String(req.body?.lastName || '').trim().slice(0, 60).toUpperCase();
    const username = String(req.body?.username || '').trim().replace(/^@+/, '').slice(0, 32);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    const phone = String(req.body?.phoneNumber || '').replace(/\s+/g, '').trim().slice(0, 20);
    const normalizedPhone = normalizePhoneNumber(phone);
    const password = String(req.body?.password || '');
    const transactionPin = String(req.body?.transactionPin || '').trim();

    if (!firstName) {
      res.status(400).json({ error: 'Please enter your name.' });
      return;
    }
    if (!isValidUsernameFormat(username)) {
      res.status(400).json({
        error: 'Username must be 3–24 characters using only letters, numbers, or underscore (_).',
      });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!/^\+?\d{10,15}$/.test(phone) || normalizedPhone.length < 10) {
      res.status(400).json({ error: 'Please enter a valid phone number (e.g. 08031234567).' });
      return;
    }
    if (password.trim().length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (!/^\d{4}$/.test(transactionPin)) {
      res.status(400).json({ error: 'Please enter a valid 4-digit Transaction PIN.' });
      return;
    }

    const existingUser = registeredUsers.get(email);
    if (existingUser) {
      res.status(409).json({
        error: 'An account with this email already exists. Please log in instead.',
      });
      return;
    }

    if (isUsernameTaken(username, email)) {
      res.status(409).json({
        error: `Username ${username} is already taken. Please choose another username.`,
      });
      return;
    }

    if (isPhoneTaken(normalizedPhone, email)) {
      res.status(409).json({
        error: 'This phone number is already linked to an account. Please log in instead.',
      });
      return;
    }

    const { registerAccountCloud } = await loadCloudAuth();
    const cloudReg = await registerAccountCloud({
      firstName,
      lastName,
      username,
      email,
      phoneNumber: phone,
      password,
      transactionPin,
    });

    if (!cloudReg.ok || !cloudReg.user) {
      res.status(cloudReg.status || 400).json({
        error: cloudReg.error || 'Registration failed. Please try again.',
      });
      return;
    }

    const fullName = cloudReg.user.name.toUpperCase();
    const userRecord: RegisteredUserRecord = {
      id: cloudReg.user.id,
      name: fullName,
      username: cloudReg.user.username || username,
      email,
      phone,
      normalizedPhone,
      passwordHash: hashPassword(password),
      pinHash: hashPassword(transactionPin),
      pinSalt: cloudReg.user.pinSalt,
      cloudPinHash: cloudReg.user.cloudPinHash,
      pinTag: computeDirectPinTag(email, transactionPin),
      pinMode: 'direct',
      hasTransactionPin: true,
      isVerified: true,
      walletBalance: 0,
      virtualAccounts: [],
      transactions: [],
      createdAt: new Date().toISOString(),
    };

    // Strictly initialize brand-new user's Cloud Firestore wallet at ₦0.00
    try {
      const { ensureCloudWalletInitialized } = await loadCloudWallet();
      await ensureCloudWalletInitialized(userRecord.id);
    } catch (walletInitErr) {
      console.error('Failed to initialize ₦0.00 Cloud Firestore wallet on registration:', walletInitErr);
    }

    registeredUsers.set(email, userRecord);
    syncAgentFromUser(userRecord);

    const token = issueUserSession(userRecord);
    savePortalState();
    setUserSessionCookie(res, token);

    res.status(201).json({
      token,
      user: {
        id: userRecord.id,
        name: userRecord.name,
        username: userRecord.username,
        email: userRecord.email,
        phone: userRecord.phone,
        role: resolveUserSessionRole(userRecord.email),
        isVerified: true,
        hasTransactionPin: true,
      },
      message: `Account created! Welcome ${userRecord.name}, opening your dashboard...`,
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Unable to complete registration right now. Please try again.' });
  }
});

function buildPublicUserPayload(user: RegisteredUserRecord, roleOverride?: 'user' | AdminRole) {
  const role = roleOverride ?? resolveUserSessionRole(user.email);
  const adminProfile =
    role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
  return {
    id: user.id,
    name: user.name || adminProfile?.name || user.username || '3X Hub User',
    username: adminProfile ? adminProfile.username : user.username,
    email: adminProfile ? adminProfile.email : user.email,
    phone: user.phone,
    role,
    permissions:
      role === 'super_admin' || role === 'admin_1' ? getPermissionsForRole(role) : undefined,
    isVerified: true,
    hasTransactionPin: userHasTransactionPin(user),
  };
}

app.post('/api/auth/login', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkLoginRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many login attempts. Please wait a few minutes before trying again.',
    });
    return;
  }

  const identifier = String(req.body?.identifier ?? req.body?.email ?? req.body?.username ?? '')
    .trim()
    .slice(0, 160);
  const password = String(req.body?.password || '');

  if (!identifier) {
    res.status(400).json({ error: 'Please enter your username, email, or phone number.' });
    return;
  }
  if (!password.trim()) {
    res.status(400).json({ error: 'Please enter your password.' });
    return;
  }

  if (isDeletedUserKey(identifier)) {
    res.status(403).json({
      error: 'This 3XHUB account has been permanently removed. Please contact support.',
    });
    return;
  }

  // 1. Check local registered user / admin accounts
  const localUser = findUserByIdentifier(identifier);
  if (localUser && (isDeletedUserKey(localUser.email) || isDeletedUserKey(localUser.id))) {
    res.status(403).json({
      error: 'This 3XHUB account has been permanently removed. Please contact support.',
    });
    return;
  }
  if (localUser && verifyPassword(password, localUser.passwordHash)) {
    const role = resolveUserSessionRole(localUser.email);
    if ((role === 'super_admin' || role === 'admin_1') && isPrimaryAdminProfileEmail(localUser.email)) {
      const liveAdmin = getAdminProfileByRole(role);
      localUser.username = liveAdmin.username;
      localUser.email = liveAdmin.email;
    }
    const token = issueUserSession(localUser, role);
    savePortalState();
    setUserSessionCookie(res, token);
    res.json({
      token,
      user: buildPublicUserPayload(localUser, role),
    });
    return;
  }

  // 2. Check persisted admin profiles (Super Admin / Admin 1 passcode or env ADMIN_PASSCODE)
  const matchedAdminProfile = resolveAdminProfileByIdentifier(identifier);
  if (matchedAdminProfile) {
    let adminAuthenticated = false;
    if (
      matchedAdminProfile.passwordHash &&
      verifyPassword(password, matchedAdminProfile.passwordHash)
    ) {
      adminAuthenticated = true;
    } else if (
      matchedAdminProfile.role === 'super_admin' &&
      claimedAdmin &&
      verifyPassword(password, claimedAdmin.passwordHash)
    ) {
      adminAuthenticated = true;
    } else if (
      matchedAdminProfile.role === 'super_admin' &&
      isEnvPasscodeConfigured() &&
      verifyEnvPasscode(password)
    ) {
      adminAuthenticated = true;
    }

    if (adminAuthenticated) {
      const adminRecord = ensureAdminRegisteredUserRecord(matchedAdminProfile);
      const token = issueUserSession(adminRecord, matchedAdminProfile.role);
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        user: buildPublicUserPayload(adminRecord, matchedAdminProfile.role),
      });
      return;
    }
  }

  // 2.5. Check persistent Cloud Firestore Admin Vault (survives container restarts & Vercel cold starts)
  try {
    const { verifyAdminVaultCloud } = await loadCloudAuth();
    const cloudAdmin = await verifyAdminVaultCloud(identifier, password);
    if (cloudAdmin.ok && cloudAdmin.admin) {
      const role = cloudAdmin.admin.role;
      const profile = adminProfiles[role];
      const hashed = hashPassword(password);
      profile.passwordHash = hashed;
      if (!profile.updatedAtMs) {
        profile.email = cloudAdmin.admin.email;
        profile.username = cloudAdmin.admin.username;
        profile.name = cloudAdmin.admin.name;
      }
      if (role === 'super_admin' && !claimedAdmin) {
        claimedAdmin = {
          email: profile.email,
          username: profile.username,
          passwordHash: hashed,
        };
      }
      const adminRecord = ensureAdminRegisteredUserRecord(profile);
      adminRecord.passwordHash = hashed;
      const token = issueUserSession(adminRecord, role);
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        user: buildPublicUserPayload(adminRecord, role),
      });
      return;
    }
  } catch (err) {
    console.warn('Cloud admin vault check skipped:', err);
  }

  // 3. Check Cloud Firestore account vault (works across Vercel serverless cold starts)
  try {
    const { loginAccountCloud } = await loadCloudAuth();
    const cloudLogin = await loginAccountCloud(identifier, password);
    if (cloudLogin.ok && cloudLogin.user) {
      const cu = cloudLogin.user;
      const normalizedEmail = cu.email.toLowerCase();
      const role = resolveUserSessionRole(normalizedEmail);
      const liveAdmin = role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
      const effectiveEmail = liveAdmin ? liveAdmin.email.toLowerCase() : normalizedEmail;
      const effectiveUsername = liveAdmin ? liveAdmin.username : cu.username;
      const cloudHasPin = Boolean(cu.pinSalt && cu.cloudPinHash);
      const cloudPinTag =
        cu.pinSalt && cu.cloudPinHash
          ? computeCloudPinTag(effectiveEmail, cu.pinSalt, cu.cloudPinHash)
          : undefined;
      let hydrated = registeredUsers.get(effectiveEmail);
      if (!hydrated) {
        hydrated = {
          id: cu.id,
          name: cu.name,
          username: effectiveUsername,
          email: effectiveEmail,
          phone: cu.phone,
          normalizedPhone: normalizePhoneNumber(cu.phone),
          passwordHash: hashPassword(password),
          pinHash: hashPassword(crypto.randomBytes(12).toString('hex')),
          pinSalt: cu.pinSalt,
          cloudPinHash: cu.cloudPinHash,
          pinTag: cloudPinTag,
          pinMode: cloudPinTag ? 'cloud' : undefined,
          hasTransactionPin: cloudHasPin,
          isVerified: true,
          walletBalance: 0,
          virtualAccounts: [],
          transactions: [],
          createdAt: new Date().toISOString(),
        };
        registeredUsers.set(effectiveEmail, hydrated);
        syncAgentFromUser(hydrated);
      } else {
        hydrated.username = effectiveUsername;
        if (cloudPinTag && !hydrated.pinTag) {
          hydrated.pinSalt = cu.pinSalt;
          hydrated.cloudPinHash = cu.cloudPinHash;
          hydrated.pinTag = cloudPinTag;
          hydrated.pinMode = 'cloud';
          hydrated.hasTransactionPin = true;
        }
      }
      const token = issueUserSession(hydrated, role);
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        user: buildPublicUserPayload(hydrated, role),
      });
      return;
    }
  } catch (err) {
    console.error('Cloud login fallback error:', err);
  }

  res.status(401).json({
    error: 'Invalid credentials. Check your username, email, phone number, or password.',
  });
});

app.post('/api/auth/refresh', async (req, res) => {
  // Accept valid Authorization Bearer token, valid HttpOnly session cookie, or verified Firebase ID token in body
  let { user } = await resolveAuthenticatedUserAsync(req);

  if (!user) {
    const bodyFbToken = String(req.body?.firebaseIdToken || '').trim();
    if (bodyFbToken && bodyFbToken.split('.').length === 3) {
      const verifiedFb = await verifyFirebaseIdToken(bodyFbToken);
      if (verifiedFb && verifiedFb.email) {
        const normalizedEmail = verifiedFb.email.toLowerCase();
        const role = resolveUserSessionRole(normalizedEmail);
        const liveAdmin = role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
        user = ensureHydratedUserFromSession({
          userId: verifiedFb.uid || `fb_${normalizedEmail}`,
          email: liveAdmin ? liveAdmin.email : normalizedEmail,
          name: liveAdmin?.name || verifiedFb.name || normalizedEmail.split('@')[0] || '3X Hub User',
          username: liveAdmin?.username || '',
          phone: '',
          role,
          expiresAt: Date.now() + USER_SESSION_TTL_MS,
          profileUpdatedAtMs: liveAdmin?.updatedAtMs,
        });
      }
    }
  }

  if (user && (isDeletedUserKey(user.email) || isDeletedUserKey(user.id))) {
    res.status(403).json({
      error: 'This 3XHUB account has been permanently removed. Please contact support.',
    });
    return;
  }

  if (!user || !user.isVerified) {
    res.status(401).json({ error: 'Unable to refresh session. Please sign in.' });
    return;
  }

  const role = resolveUserSessionRole(user.email);
  const freshToken = issueUserSession(user, role);
  savePortalState();
  setUserSessionCookie(res, freshToken);
  res.json({
    token: freshToken,
    user: buildPublicUserPayload(user, role),
  });
});

app.get('/api/auth/me', async (req, res) => {
  const { user } = await resolveAuthenticatedUserAsync(req);
  if (!user || !user.isVerified) {
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  const role = resolveUserSessionRole(user.email);
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseRequestCookies(req)[USER_SESSION_COOKIE_NAME] || '';
  const verifiedBearer = bearerToken.startsWith('u1.') ? verifyUserSessionToken(bearerToken) : null;
  const verifiedCookie = cookieToken.startsWith('u1.') ? verifyUserSessionToken(cookieToken) : null;

  // Re-issue token if admin profile updated since token was issued so cookies stay fresh
  const liveAdmin = role === 'super_admin' || role === 'admin_1' ? getAdminProfileByRole(role) : null;
  const bearerFresh =
    verifiedBearer &&
    (!liveAdmin ||
      (verifiedBearer.email === liveAdmin.email && verifiedBearer.username === liveAdmin.username));
  const cookieFresh =
    verifiedCookie &&
    (!liveAdmin ||
      (verifiedCookie.email === liveAdmin.email && verifiedCookie.username === liveAdmin.username));

  const existingValidU1 = (bearerFresh ? bearerToken : '') || (cookieFresh ? cookieToken : '');
  const activeToken = existingValidU1 || issueUserSession(user, role);
  if (!cookieToken || cookieToken !== activeToken) {
    setUserSessionCookie(res, activeToken);
  }
  res.json({
    token: activeToken,
    user: buildPublicUserPayload(user, role),
  });
});

app.post('/api/auth/pin/set', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser || !authUser.isVerified) {
    res.status(401).json({ error: 'Please sign in with your verified 3X Hub account first.' });
    return;
  }

  const newPin = String(req.body?.newPin ?? '').trim();
  if (!/^\d{4}$/.test(newPin)) {
    res.status(400).json({ error: 'Transaction PIN must be exactly 4 numeric digits.' });
    return;
  }

  const alreadyHasPin = userHasTransactionPin(authUser);
  if (alreadyHasPin) {
    if (isPinRateLimited(authUser.email)) {
      res.status(429).json({
        code: 'PIN_LOCKED',
        error: 'Too many incorrect attempts. Please wait 10 minutes before trying again.',
      });
      return;
    }

    const accountPassword = String(req.body?.accountPassword ?? req.body?.password ?? '');
    const currentPin = String(req.body?.currentPin ?? '').trim();

    if (accountPassword.trim().length > 0) {
      let passwordVerified = verifyPassword(accountPassword, authUser.passwordHash);
      if (!passwordVerified) {
        try {
          const { loginAccountCloud } = await loadCloudAuth();
          const cloudCheck = await loginAccountCloud(
            authUser.email || authUser.username,
            accountPassword
          );
          if (cloudCheck.ok && cloudCheck.user) {
            passwordVerified = true;
            authUser.passwordHash = hashPassword(accountPassword);
          }
        } catch {
          passwordVerified = false;
        }
      }

      if (!passwordVerified) {
        const remaining = recordPinFailure(authUser.email);
        res.status(403).json({
          code: remaining === 0 ? 'PIN_LOCKED' : 'PASSWORD_INVALID',
          error:
            remaining === 0
              ? 'Too many incorrect attempts. Please wait 10 minutes before trying again.'
              : `Incorrect account password. (${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining)`,
        });
        return;
      }
      clearPinFailures(authUser.email);
    } else if (/^\d{4}$/.test(currentPin)) {
      if (!verifyPinAgainstUserRecord(authUser, currentPin)) {
        const remaining = recordPinFailure(authUser.email);
        res.status(403).json({
          code: remaining === 0 ? 'PIN_LOCKED' : 'PIN_INVALID',
          error:
            remaining === 0
              ? 'Too many incorrect attempts. Please wait 10 minutes before trying again.'
              : `Current 4-digit Transaction PIN is incorrect. (${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining)`,
        });
        return;
      }
      clearPinFailures(authUser.email);
    } else {
      res.status(400).json({
        code: 'AUTH_REQUIRED',
        error: 'Please enter your account password (or current 4-digit PIN) to change your Transaction PIN.',
      });
      return;
    }
  }

  authUser.pinHash = hashPassword(newPin);
  authUser.pinTag = computeDirectPinTag(authUser.email, newPin);
  authUser.pinMode = 'direct';
  authUser.pinSalt = undefined;
  authUser.cloudPinHash = undefined;
  authUser.hasTransactionPin = true;

  const freshToken = issueUserSession(authUser);
  savePortalState();
  setUserSessionCookie(res, freshToken);

  res.json({
    ok: true,
    token: freshToken,
    hasTransactionPin: true,
    message: alreadyHasPin
      ? 'Your 4-digit Transaction PIN has been updated.'
      : 'Your 4-digit Transaction PIN has been created.',
  });
});

app.post('/api/auth/logout', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseRequestCookies(req)[USER_SESSION_COOKIE_NAME] || '';
  let changed = false;

  for (const token of [bearerToken, cookieToken]) {
    if (token) {
      revokedUserTokens.add(token);
      revokedAdminTokens.add(token);
      if (activeUserSessions.delete(token)) {
        changed = true;
      }
    }
  }
  if (changed) {
    savePortalState();
  }
  clearUserSessionCookie(res);
  res.json({ ok: true });
});

// ============================================================================
// Admin Auth Endpoints
// ============================================================================
app.get('/api/admin/auth-status', (_req, res) => {
  const envConfigured = isEnvPasscodeConfigured();
  const needsSetup = !envConfigured && claimedAdmin === null;
  res.json({
    needsSetup,
    isConfiguredViaEnv: envConfigured,
  });
});

app.post('/api/admin/firebase-login', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAdminAuthRateLimit(clientIp)) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
    return;
  }

  const idToken = String(req.body?.idToken || '').trim();
  if (!idToken) {
    res.status(400).json({ error: 'Missing Firebase verification token.' });
    return;
  }

  const verified = await verifyFirebaseIdToken(idToken);
  if (!verified || !verified.email) {
    res.status(401).json({ error: 'Invalid or expired Firebase sign-in session. Please try again.' });
    return;
  }

  if (!verified.emailVerified) {
    res.status(403).json({
      code: 'EMAIL_NOT_VERIFIED',
      error: 'Please verify your email address in your inbox, then click Continue.',
    });
    return;
  }

  const matched = resolveAdminRoleByEmail(verified.email);
  if (!matched) {
    res.status(403).json({
      error: 'This account is not authorized for management access.',
    });
    return;
  }

  // Use the verified Firebase ID token directly as the Bearer token so Vercel cold-starts stay 100% verified
  res.json({
    token: idToken,
    email: matched.email,
    username: matched.username,
    role: matched.role,
    permissions: matched.permissions,
  });
});

app.post('/api/admin/bootstrap-claim', (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAdminAuthRateLimit(clientIp)) {
    res.status(429).json({ error: 'Too many admin authentication attempts. Please try again later.' });
    return;
  }

  if (isEnvPasscodeConfigured() || claimedAdmin !== null) {
    res.status(403).json({
      error: 'Admin passcode is already claimed or configured via ADMIN_PASSCODE secret.',
    });
    return;
  }

  const passcode = String(req.body?.passcode || req.body?.password || '').trim();
  const email = String(req.body?.email || getSuperAdminEmail()).trim().toLowerCase().slice(0, 120);
  const username = String(req.body?.username || getSuperAdminUsername())
    .trim()
    .replace(/^@+/, '')
    .slice(0, 32);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    res.status(400).json({ error: 'Username must be 3-24 letters, numbers, or underscores.' });
    return;
  }
  if (passcode.length < 6) {
    res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
    return;
  }

  const hashed = hashPassword(passcode);
  claimedAdmin = {
    email,
    username,
    passwordHash: hashed,
  };
  adminProfiles.super_admin.email = email;
  adminProfiles.super_admin.username = username;
  adminProfiles.super_admin.passwordHash = hashed;
  adminProfiles.super_admin.updatedAt = new Date().toISOString();
  adminProfiles.super_admin.updatedAtMs = Date.now();
  const adminRecord = ensureAdminRegisteredUserRecord(adminProfiles.super_admin);
  const token = issueUserSession(adminRecord, 'super_admin');
  savePortalState();
  setUserSessionCookie(res, token);

  res.json({
    token,
    email: adminProfiles.super_admin.email,
    username: adminProfiles.super_admin.username,
    role: 'super_admin',
    permissions: SUPER_ADMIN_PERMISSIONS,
    message: 'Access claimed and session started.',
  });
});

app.post('/api/admin/login', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAdminAuthRateLimit(clientIp)) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
    return;
  }

  const rawIdentifier = String(req.body?.identifier || req.body?.email || req.body?.username || '')
    .trim()
    .slice(0, 120);
  const passcode = String(req.body?.passcode || req.body?.password || '').trim();

  if (!rawIdentifier) {
    res.status(400).json({ error: 'Please enter your email or username.' });
    return;
  }
  if (!passcode) {
    res.status(400).json({ error: 'Please enter your passcode.' });
    return;
  }

  const matchedAdmin = resolveAdminProfileByIdentifier(rawIdentifier);
  if (matchedAdmin) {
    let authenticated = false;
    if (matchedAdmin.passwordHash && verifyPassword(passcode, matchedAdmin.passwordHash)) {
      authenticated = true;
    } else if (
      matchedAdmin.role === 'super_admin' &&
      claimedAdmin &&
      verifyPassword(passcode, claimedAdmin.passwordHash)
    ) {
      authenticated = true;
    } else if (
      matchedAdmin.role === 'super_admin' &&
      isEnvPasscodeConfigured() &&
      verifyEnvPasscode(passcode)
    ) {
      authenticated = true;
    }

    if (authenticated) {
      const adminRecord = ensureAdminRegisteredUserRecord(matchedAdmin);
      const token = issueUserSession(adminRecord, matchedAdmin.role);
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        email: matchedAdmin.email,
        username: matchedAdmin.username,
        role: matchedAdmin.role,
        permissions: getPermissionsForRole(matchedAdmin.role),
      });
      return;
    }
  }

  // Check dynamically provisioned Staff Admins (created by Super Admin with random username & password)
  const matchedStaff = findProvisionedStaffByIdentifier(rawIdentifier);
  if (matchedStaff && !isDeletedUserKey(matchedStaff.email)) {
    const staffUserRec = registeredUsers.get(matchedStaff.email.toLowerCase());
    if (staffUserRec && verifyPassword(passcode, staffUserRec.passwordHash)) {
      const token = issueUserSession(staffUserRec, 'admin_1');
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        email: matchedStaff.email,
        username: matchedStaff.username,
        role: 'admin_1',
        permissions:
          matchedStaff.permissions.length > 0 ? matchedStaff.permissions : ADMIN_1_PERMISSIONS,
      });
      return;
    }
  }

  try {
    const { verifyAdminVaultCloud } = await loadCloudAuth();
    const cloudAdmin = await verifyAdminVaultCloud(rawIdentifier, passcode);
    if (cloudAdmin.ok && cloudAdmin.admin) {
      const role = cloudAdmin.admin.role;
      const profile = adminProfiles[role];
      const hashed = hashPassword(passcode);
      profile.passwordHash = hashed;
      if (!profile.updatedAtMs) {
        profile.email = cloudAdmin.admin.email;
        profile.username = cloudAdmin.admin.username;
        profile.name = cloudAdmin.admin.name;
      }
      const adminRecord = ensureAdminRegisteredUserRecord(profile);
      adminRecord.passwordHash = hashed;
      const token = issueUserSession(adminRecord, role);
      savePortalState();
      setUserSessionCookie(res, token);
      res.json({
        token,
        email: profile.email,
        username: profile.username,
        role,
        permissions: getPermissionsForRole(role),
      });
      return;
    }
  } catch (err) {
    console.warn('Cloud admin vault login fallback error:', err);
  }

  res.status(401).json({ error: 'Invalid credentials.' });
});

app.post('/api/admin/passcode/update', requireSuperAdminAuth, (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAdminAuthRateLimit(clientIp)) {
    res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
    return;
  }

  const newPasscode = String(req.body?.newPasscode || '').trim();
  const confirmPasscode = String(req.body?.confirmPasscode || '').trim();

  if (newPasscode.length < 6 || newPasscode.length > 128) {
    res.status(400).json({ error: 'New passcode must be between 6 and 128 characters.' });
    return;
  }
  if (confirmPasscode && newPasscode !== confirmPasscode) {
    res.status(400).json({ error: 'Passcodes do not match.' });
    return;
  }

  const session = (req as AdminAuthedRequest).adminSession!;
  const hashed = hashPassword(newPasscode);
  const currentEmail = adminProfiles.super_admin.email || session.email || getSuperAdminEmail();
  const currentUsername =
    adminProfiles.super_admin.username || session.username || getSuperAdminUsername();

  claimedAdmin = {
    email: currentEmail,
    username: currentUsername,
    passwordHash: hashed,
  };
  adminProfiles.super_admin.passwordHash = hashed;
  adminProfiles.super_admin.updatedAt = new Date().toISOString();
  adminProfiles.super_admin.updatedAtMs = Date.now();
  const existingRecord = registeredUsers.get(currentEmail.toLowerCase());
  if (existingRecord) {
    existingRecord.passwordHash = hashed;
  }
  savePortalState();

  res.json({
    ok: true,
    message: 'Super Admin Owner Passcode updated successfully.',
  });
});

app.get('/api/admin/me', requireAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const liveProfile = getAdminProfileByRole(session.role);
  res.json({
    profile: {
      id: session.userId || `admin_${session.role}`,
      role: session.role,
      name: liveProfile.name,
      username: liveProfile.username,
      email: liveProfile.email,
      permissions: getPermissionsForRole(session.role),
      updatedAt: liveProfile.updatedAt,
    },
  });
});

async function handleAdminProfileUpdate(req: Request, res: Response): Promise<void> {
  const session = (req as AdminAuthedRequest).adminSession!;
  const role = session.role;
  const currentProfile = getAdminProfileByRole(role);

  const rawUsername = String(req.body?.username ?? '').trim().replace(/^@+/, '');
  const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();

  if (!rawUsername) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername)) {
    res.status(400).json({
      error: 'Username must be 3–24 characters using only letters, numbers, or underscores (_).',
    });
    return;
  }
  if (!rawEmail) {
    res.status(400).json({ error: 'Email address is required.' });
    return;
  }
  if (rawEmail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const normalizedNewUsername = rawUsername.toLowerCase();
  const currentEmailLower = currentProfile.email.trim().toLowerCase();
  const currentUsernameLower = currentProfile.username.trim().toLowerCase();
  const usernameChanged = normalizedNewUsername !== currentUsernameLower;
  const emailChanged = rawEmail !== currentEmailLower;

  // 1. Check duplicate against the OTHER admin role profile
  const otherRole: AdminRole = role === 'super_admin' ? 'admin_1' : 'super_admin';
  const otherAdmin = adminProfiles[otherRole];
  if (otherAdmin.username.trim().toLowerCase() === normalizedNewUsername) {
    res.status(409).json({
      error: `Username @${rawUsername} is already in use by another administrator account.`,
    });
    return;
  }
  if (otherAdmin.email.trim().toLowerCase() === rawEmail) {
    res.status(409).json({
      error: 'This email address is already in use by another administrator account.',
    });
    return;
  }

  // 2. Check duplicate against all registered local accounts (excluding current admin's own account)
  const currentRegistered =
    registeredUsers.get(currentEmailLower) ||
    Array.from(registeredUsers.values()).find(
      (u) => u.id === session.userId || u.username.trim().toLowerCase() === currentUsernameLower
    );

  for (const user of registeredUsers.values()) {
    const isSameAccount =
      (currentRegistered && user.id === currentRegistered.id) ||
      user.email.trim().toLowerCase() === currentEmailLower;
    if (isSameAccount) continue;

    if (user.username && user.username.trim().toLowerCase() === normalizedNewUsername) {
      res.status(409).json({
        error: `Username @${rawUsername} is already taken by another account.`,
      });
      return;
    }
    if (user.email.trim().toLowerCase() === rawEmail) {
      res.status(409).json({
        error: 'This email address is already registered to another account.',
      });
      return;
    }
  }

  // 3. Check reserved system usernames if changed
  if (usernameChanged && RESERVED_USERNAMES.has(normalizedNewUsername)) {
    res.status(400).json({
      error: `Username @${rawUsername} is reserved and cannot be used.`,
    });
    return;
  }

  // 4. Check Firestore global account index for duplicates on changed fields
  try {
    const { checkEmailAvailabilityCloud, isUsernameOwnedByAnotherCloud } = await loadCloudAuth();
    const excludeAccountId = currentRegistered?.id;
    if (usernameChanged) {
      const takenInCloud = await isUsernameOwnedByAnotherCloud(
        normalizedNewUsername,
        excludeAccountId
      );
      if (takenInCloud) {
        res.status(409).json({
          error: `Username @${rawUsername} is already taken by another account.`,
        });
        return;
      }
    }
    if (emailChanged) {
      const emailCheck = await checkEmailAvailabilityCloud(rawEmail, excludeAccountId);
      if (!emailCheck.available) {
        res.status(409).json({
          error: 'This email address is already linked to another account.',
        });
        return;
      }
    }
  } catch (err) {
    console.warn('Cloud duplicate verification skipped due to network error:', err);
  }

  // 5. Persist updates atomically to adminProfiles, claimedAdmin, registeredUsers, adminAgents, and disk
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  currentProfile.username = rawUsername;
  currentProfile.email = rawEmail;
  currentProfile.updatedAt = nowIso;
  currentProfile.updatedAtMs = nowMs;

  if (role === 'super_admin' && claimedAdmin) {
    claimedAdmin.username = rawUsername;
    claimedAdmin.email = rawEmail;
  }

  let updatedUserRecord: RegisteredUserRecord;
  if (currentRegistered) {
    if (emailChanged) {
      registeredUsers.delete(currentRegistered.email.trim().toLowerCase());
    }
    currentRegistered.username = rawUsername;
    currentRegistered.email = rawEmail;
    registeredUsers.set(rawEmail, currentRegistered);
    updatedUserRecord = currentRegistered;

    const matchingAgent = adminAgents.find(
      (a) => a.id === currentRegistered.id || a.email.trim().toLowerCase() === currentEmailLower
    );
    if (matchingAgent) {
      matchingAgent.email = rawEmail;
    }
  } else {
    updatedUserRecord = ensureAdminRegisteredUserRecord(currentProfile);
  }

  // Re-issue unified signed session token + HttpOnly cookie containing updated username & email
  const freshToken = issueUserSession(updatedUserRecord, role);
  savePortalState();
  setUserSessionCookie(res, freshToken);

  res.json({
    ok: true,
    token: freshToken,
    profile: {
      id: updatedUserRecord.id,
      role,
      name: currentProfile.name,
      username: currentProfile.username,
      email: currentProfile.email,
      permissions: getPermissionsForRole(role),
      updatedAt: currentProfile.updatedAt,
    },
    user: buildPublicUserPayload(updatedUserRecord, role),
    message: 'Admin username and email updated successfully.',
  });
}

app.patch('/api/admin/profile', requireAdminAuth, (req, res) => {
  void handleAdminProfileUpdate(req, res);
});
app.put('/api/admin/profile', requireAdminAuth, (req, res) => {
  void handleAdminProfileUpdate(req, res);
});
app.post('/api/admin/profile', requireAdminAuth, (req, res) => {
  void handleAdminProfileUpdate(req, res);
});

app.post('/api/admin/logout', requireAdminAuth, (req, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseRequestCookies(req)[USER_SESSION_COOKIE_NAME] || '';
  let changed = false;
  for (const token of [bearerToken, cookieToken]) {
    if (token) {
      revokedAdminTokens.add(token);
      revokedUserTokens.add(token);
      if (activeUserSessions.delete(token)) {
        changed = true;
      }
    }
  }
  if (revokedAdminTokens.size > 500) {
    revokedAdminTokens.clear();
  }
  if (changed) {
    savePortalState();
  }
  clearUserSessionCookie(res);
  res.json({ ok: true });
});

// ============================================================================
// Protected Admin Management Endpoints (Server-Side Role Enforcement)
// ============================================================================
app.get('/api/admin/overview', requireAdminAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = (req as AdminAuthedRequest).adminSession!;
  const liveProfile = getAdminProfileByRole(session.role);
  const isSuperAdmin = session.role === 'super_admin';

  if (!isSuperAdmin) {
    res.json({
      role: session.role,
      email: liveProfile.email,
      username: liveProfile.username,
      permissions: session.permissions,
      agents: [],
      totalAgentsCount: adminAgents.length,
      queue: adminQueue,
      pricing: [],
      announcements: adminAnnouncements,
      paystackStatus: null,
    });
    return;
  }

  // Always hydrate live agent wallet balances directly from Cloud Firestore (Single Source of Truth)
  try {
    const { getCloudWalletSnapshot } = await loadCloudWallet();
    await Promise.all(
      adminAgents.map(async (agent) => {
        try {
          const snap = await getCloudWalletSnapshot(agent.id, false);
          agent.walletBalance = snap.walletBalance;
          const userRec = registeredUsers.get(agent.email.toLowerCase());
          if (userRec) {
            userRec.walletBalance = snap.walletBalance;
          }
        } catch {
          // Retain safe 0 if unreachable
        }
      })
    );
  } catch (err) {
    console.warn('Admin overview cloud wallet hydration warning:', err);
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim() || '';
  const hasPaystackKey = Boolean(paystackSecret);
  const paystackMode = paystackSecret.includes('_live_') ? 'live' : 'test';

  res.json({
    role: session.role,
    email: liveProfile.email,
    username: liveProfile.username,
    permissions: session.permissions,
    agents: adminAgents,
    totalAgentsCount: adminAgents.length,
    queue: adminQueue,
    pricing: adminPricing,
    announcements: adminAnnouncements,
    paystackStatus: {
      configured: hasPaystackKey,
      mode: hasPaystackKey ? paystackMode : 'unconfigured',
      keyType: paystackSecret.startsWith('rk_')
        ? 'Restricted Live/Test Key (rk_*)'
        : paystackSecret.startsWith('sk_')
          ? 'Standard Secret Key (sk_*)'
          : 'Not Configured',
    },
  });
});

app.post('/api/admin/agents/fund', requireSuperAdminAuth, async (req, res) => {
  const agentId = String(req.body?.agentId || '').trim();
  const amount = Number(req.body?.amount);
  const action = req.body?.action === 'debit' ? 'debit' : 'credit';

  if (!Number.isFinite(amount) || amount <= 0 || amount > 50000000) {
    res.status(400).json({ error: 'Enter a valid amount between ₦1 and ₦50,000,000.' });
    return;
  }

  let agent = adminAgents.find((a) => a.id === agentId);
  if (!agent) {
    const reqEmail = String(req.body?.agentEmail || '').trim().toLowerCase();
    const reqName = String(req.body?.agentName || '').trim();
    const reqPhone = String(req.body?.agentPhone || '').trim();
    if (/^[a-zA-Z0-9_-]{3,128}$/.test(agentId) && reqEmail) {
      agent = {
        id: agentId,
        name: reqName || reqEmail.split('@')[0] || '3X Hub User',
        email: reqEmail,
        phone: reqPhone || '—',
        tier: 'Standard User',
        walletBalance: 0,
        virtualAccount: '—',
        status: 'Active',
        joinedAt: new Date().toLocaleDateString(),
      };
      adminAgents.unshift(agent);
    } else {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
  }

  const targetUser: RegisteredUserRecord =
    registeredUsers.get(agent.email.toLowerCase()) || {
      id: agent.id,
      name: agent.name,
      username: '',
      email: agent.email.toLowerCase(),
      phone: agent.phone,
      normalizedPhone: normalizePhoneNumber(agent.phone),
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      pinHash: hashPassword(crypto.randomBytes(12).toString('hex')),
      hasTransactionPin: false,
      isVerified: true,
      walletBalance: 0,
      virtualAccounts: [],
      transactions: [],
      createdAt: new Date().toISOString(),
    };

  const ref = `A3-ADM-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  if (action === 'debit') {
    const debitRes = await debitUserWalletAtomic({
      user: targetUser,
      amountNgn: amount,
      reference: ref,
      serviceId: 'admin_manual_debit',
      description: 'Admin Wallet Debit',
      txKind: 'ADMIN_DEBIT',
      status: 'COMPLETED',
      clampToZeroIfAdmin: true,
    });
    if (!debitRes.ok) {
      res.status(500).json({ error: debitRes.error || 'Failed to debit wallet in Cloud Firestore.' });
      return;
    }
    agent.walletBalance = debitRes.walletBalance;
  } else {
    const creditRes = await creditUserWalletAtomic({
      user: targetUser,
      amountNgn: amount,
      reference: ref,
      serviceId: 'admin_manual_credit',
      description: 'Admin Wallet Credit',
      txKind: 'ADMIN_CREDIT',
      status: 'PAID',
    });
    if (!creditRes.ok) {
      res.status(500).json({ error: creditRes.error || 'Failed to credit wallet in Cloud Firestore.' });
      return;
    }
    agent.walletBalance = creditRes.walletBalance;
  }

  savePortalState();
  res.json({ agent });
});

app.post('/api/admin/wallets/reset-all', requireSuperAdminAuth, async (req, res) => {
  try {
    const { resetAllCloudWalletsToZero } = await loadCloudWallet();
    const knownUserIds = new Set<string>();
    for (const user of registeredUsers.values()) {
      if (user.id) knownUserIds.add(user.id);
    }
    for (const agent of adminAgents) {
      if (agent.id) knownUserIds.add(agent.id);
    }
    const extraIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    for (const id of extraIds) {
      if (typeof id === 'string' && id.trim().length >= 3) {
        knownUserIds.add(id.trim());
      }
    }

    const result = await resetAllCloudWalletsToZero(Array.from(knownUserIds));

    // Zero all in-memory user & agent balances immediately and clear cached Paystack sync memory
    for (const user of registeredUsers.values()) {
      user.walletBalance = 0;
      user.transactions = [];
    }
    for (const agent of adminAgents) {
      agent.walletBalance = 0;
    }
    creditedPaystackReferences.clear();
    savePortalState();

    res.json({
      ok: true,
      resetEpoch: result.resetEpoch,
      resetAtMs: result.resetAtMs,
      resetRef: result.resetRef,
      walletsZeroed: result.walletsZeroed,
      agents: adminAgents,
      message: `All user wallets have been permanently reset to ₦0.00 in Cloud Firestore (Epoch #${result.resetEpoch}).`,
    });
  } catch (err) {
    console.error('Admin reset all wallets error:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to reset wallets in Cloud Firestore right now. Please try again.',
    });
  }
});

app.post('/api/admin/agents/update', requireSuperAdminAuth, (req, res) => {
  const agentId = String(req.body?.agentId || '').trim();
  const status = req.body?.status as 'Active' | 'Suspended' | undefined;
  const tier = req.body?.tier as 'Sub-Agent' | 'API Partner' | 'Standard User' | undefined;

  let agent = adminAgents.find((a) => a.id === agentId);
  if (!agent) {
    const reqEmail = String(req.body?.agentEmail || '').trim().toLowerCase();
    const reqName = String(req.body?.agentName || '').trim();
    const reqPhone = String(req.body?.agentPhone || '').trim();
    if (/^[a-zA-Z0-9_-]{3,128}$/.test(agentId) && reqEmail) {
      agent = {
        id: agentId,
        name: reqName || reqEmail.split('@')[0] || '3X Hub User',
        email: reqEmail,
        phone: reqPhone || '—',
        tier: 'Standard User',
        walletBalance: 0,
        virtualAccount: '—',
        status: 'Active',
        joinedAt: new Date().toLocaleDateString(),
      };
      adminAgents.unshift(agent);
    } else {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
  }

  if (status && (status === 'Active' || status === 'Suspended')) {
    agent.status = status;
  }
  if (tier && ['Sub-Agent', 'API Partner', 'Standard User'].includes(tier)) {
    agent.tier = tier;
  }

  savePortalState();
  res.json({ agent });
});

app.post('/api/admin/users/delete', requireSuperAdminAuth, (req, res) => {
  const rawUsers = Array.isArray(req.body?.users)
    ? req.body.users
    : req.body?.userId || req.body?.email
      ? [{ id: req.body.userId, email: req.body.email, name: req.body.name }]
      : [];

  if (rawUsers.length === 0) {
    res.status(400).json({ ok: false, error: 'At least one target user is required.' });
    return;
  }

  const deletedIds: string[] = [];
  const deletedEmails: string[] = [];

  for (const item of rawUsers.slice(0, 100)) {
    const id = String(item?.id || '').trim();
    const email = String(item?.email || '').trim().toLowerCase();

    if (isProtectedSuperAdminEmail(email)) {
      continue;
    }

    // 1. Remove from registeredUsers map
    if (email && registeredUsers.has(email)) {
      registeredUsers.delete(email);
    }
    if (id) {
      for (const [key, rec] of registeredUsers.entries()) {
        if (rec.id === id && !isProtectedSuperAdminEmail(rec.email)) {
          deletedUserKeys.add(rec.email.toLowerCase());
          registeredUsers.delete(key);
        }
      }
    }

    // 2. Remove from adminAgents list
    for (let i = adminAgents.length - 1; i >= 0; i -= 1) {
      const a = adminAgents[i];
      const matchesId = Boolean(id && a.id === id);
      const matchesEmail = Boolean(email && a.email.toLowerCase() === email);
      if ((matchesId || matchesEmail) && !isProtectedSuperAdminEmail(a.email)) {
        adminAgents.splice(i, 1);
      }
    }

    // 3. Revoke all active sessions for this user immediately
    for (const [tok, sess] of activeUserSessions.entries()) {
      const matchesId = Boolean(id && sess.userId === id);
      const matchesEmail = Boolean(email && sess.email.toLowerCase() === email);
      if ((matchesId || matchesEmail) && !isProtectedSuperAdminEmail(sess.email)) {
        activeUserSessions.delete(tok);
      }
    }

    // 4. Add identifiers to deletedUserKeys blocklist so re-login/refresh is denied immediately
    if (email) {
      deletedUserKeys.add(email);
      deletedEmails.push(email);
    }
    if (id) {
      deletedUserKeys.add(id.toLowerCase());
      deletedIds.push(id);
    }
  }

  if (deletedIds.length === 0 && deletedEmails.length === 0) {
    res.status(403).json({
      ok: false,
      error: 'Super Admin account cannot be deleted.',
    });
    return;
  }

  savePortalState();
  res.json({
    ok: true,
    deletedCount: Math.max(deletedIds.length, deletedEmails.length),
    deletedIds,
  });
});

app.post('/api/admin/requests/update', requireAdminAuth, async (req, res) => {
  const requestId = String(req.body?.requestId || '').trim();
  const status = req.body?.status as 'Pending' | 'Processing' | 'Approved' | 'Rejected';

  if (!['Pending', 'Processing', 'Approved', 'Rejected'].includes(status)) {
    res.status(400).json({ error: 'Invalid status value.' });
    return;
  }

  const item = adminQueue.find((q) => q.id === requestId);
  if (!item) {
    res.status(404).json({ error: 'Queue request not found.' });
    return;
  }

  const previousStatus = item.status;
  item.status = status;

  // Automatically refund the user's Cloud Firestore wallet if a pending/processing request is rejected
  if (status === 'Rejected' && previousStatus !== 'Rejected' && item.fee > 0) {
    const userRecord = registeredUsers.get(item.agentEmail.toLowerCase());
    if (userRecord) {
      await creditUserWalletAtomic({
        user: userRecord,
        amountNgn: item.fee,
        reference: `RFND-${item.reference}`,
        serviceId: 'agency_request_refund',
        description: `Refund: ${item.serviceTitle} (${item.reference})`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
    }
  }

  savePortalState();
  res.json({ item });
});

app.post('/api/admin/pricing/update', requireSuperAdminAuth, (req, res) => {
  const priceId = String(req.body?.priceId || '').trim();
  const userPrice = Number(req.body?.userPrice);
  const agentPrice = Number(req.body?.agentPrice);
  const apiCost = Number(req.body?.apiCost);
  const status = req.body?.status === 'Maintenance' ? 'Maintenance' : 'Online';

  const item = adminPricing.find((p) => p.id === priceId);
  if (!item) {
    res.status(404).json({ error: 'Pricing item not found.' });
    return;
  }

  if (Number.isFinite(userPrice) && userPrice >= 0) {
    item.userPrice = userPrice;
  }
  if (Number.isFinite(agentPrice) && agentPrice >= 0) {
    item.agentPrice = agentPrice;
  }
  if (Number.isFinite(apiCost) && apiCost >= 0) {
    item.apiCost = apiCost;
  }
  item.status = status;

  savePortalState();
  res.json({ item });
});

// ============================================================================
// Super Admin-Only Profit, Outflow & Revenue Analytics
// ============================================================================
function resolvePricingApiCostForService(
  serviceHint: string,
  revenueAmount: number
): { cost: number; matchedPricingId: string | null } {
  const hint = String(serviceHint || '').toLowerCase();
  const findCost = (id: string): { cost: number; matchedPricingId: string } | null => {
    const found = adminPricing.find((p) => p.id === id);
    return found ? { cost: Math.max(0, Number(found.apiCost) || 0), matchedPricingId: found.id } : null;
  };

  if (hint.includes('bvn_full') || hint.includes('full details')) {
    const m = findCost('vp-bvn-full-details');
    if (m) return m;
  }
  if (hint.includes('bvn_premium') || (hint.includes('bvn') && hint.includes('premium'))) {
    const m = findCost('vp-bvn-premium');
    if (m) return m;
  }
  if (hint.includes('central_risk') || hint.includes('central risk')) {
    const m = findCost('prc-3b');
    if (m) return m;
  }
  if (hint.includes('bvn_retriev') || hint.includes('bvn retrieval')) {
    const m = findCost('prc-3');
    if (m) return m;
  }
  if (hint.includes('bvn_mod') || (hint.includes('bvn') && hint.includes('modif'))) {
    const m = findCost('prc-5');
    if (m) return m;
  }
  if (hint.includes('bvn_onboard') || hint.includes('bvn_enroll') || hint.includes('bvn licence')) {
    const m = findCost('prc-10');
    if (m) return m;
  }
  if (hint.includes('ipe_mod')) {
    const m = findCost('vp-ipe-mod');
    if (m) return m;
  }
  if (hint.includes('ipe')) {
    const m = findCost('vp-ipe');
    if (m) return m;
  }
  if (hint.includes('validation')) {
    const m = findCost('vp-validation');
    if (m) return m;
  }
  if (hint.includes('personaliz') || hint.includes('personalis')) {
    const m = findCost('vp-personalization');
    if (m) return m;
  }
  if (hint.includes('demo')) {
    const m = findCost('vp-nin-demo');
    if (m) return m;
  }
  if (hint.includes('nin_mod') || (hint.includes('nin') && hint.includes('modif'))) {
    if (hint.includes('5–10') || hint.includes('5-10') || hint.includes('dob_10yr')) {
      const m10 = findCost('prc-4-dob-10yr');
      if (m10) return m10;
    }
    if (hint.includes('<5') || hint.includes('dob_5yr')) {
      const m5 = findCost('prc-4-dob-5yr');
      if (m5) return m5;
    }
    const m = findCost('prc-4');
    if (m) return m;
  }
  if (hint.includes('nin_standard') || (hint.includes('nin') && hint.includes('standard'))) {
    const m = findCost('vp-nin-standard');
    if (m) return m;
  }
  if (hint.includes('nin') || hint.includes('vnin')) {
    const m = findCost('prc-1');
    if (m) return m;
  }
  if (hint.includes('bvn')) {
    const m = findCost('vp-bvn-full-details');
    if (m) return m;
  }
  if (hint.includes('cac_premium')) {
    const m = findCost('vp-cac-premium');
    if (m) return m;
  }
  if (hint.includes('cac_advance')) {
    const m = findCost('vp-cac-advance');
    if (m) return m;
  }
  if (hint.includes('cac_basic')) {
    const m = findCost('vp-cac-basic');
    if (m) return m;
  }
  if (hint.includes('cac')) {
    const m = findCost('prc-9');
    if (m) return m;
  }
  if (hint.includes('scuml')) {
    const m = findCost('vp-scuml');
    if (m) return m;
  }
  if (hint.includes('tin') || hint.includes('tcc')) {
    const m = findCost('vp-tin');
    if (m) return m;
  }
  if (hint.includes('driver')) {
    const m = findCost('vp-drivers-license');
    if (m) return m;
  }
  if (hint.includes('passport')) {
    const m = findCost('vp-passport');
    if (m) return m;
  }
  if (hint.includes('voter') || hint.includes('pvc')) {
    const m = findCost('vp-voters-card');
    if (m) return m;
  }
  if (hint.includes('plate_advance')) {
    const m = findCost('vp-plate-advance');
    if (m) return m;
  }
  if (hint.includes('plate')) {
    const m = findCost('vp-plate-number');
    if (m) return m;
  }
  if (hint.includes('chassis') || hint.includes('vin')) {
    const m = findCost('vp-vin-chassis');
    if (m) return m;
  }
  if (hint.includes('meter')) {
    const m = findCost('vp-meter-address');
    if (m) return m;
  }
  if (hint.includes('bank') || hint.includes('nuban')) {
    const m = findCost('vp-bank-account');
    if (m) return m;
  }

  // Fallback conservative 65% cost ratio when no explicit catalog row exists
  const fallbackCost = Math.round(Math.max(0, revenueAmount) * 0.65 * 100) / 100;
  return { cost: Math.min(revenueAmount, fallbackCost), matchedPricingId: null };
}

app.get('/api/admin/profit-analytics', requireSuperAdminAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  interface ProfitLedgerEntry {
    id: string;
    reference: string;
    source: 'vtu' | 'identity' | 'async_job' | 'manual_queue';
    category: 'VTU & Bills' | 'NIN & Identity' | 'BVN Services' | 'CAC & Agency';
    serviceName: string;
    userName: string;
    userEmail: string;
    revenue: number; // What the user paid
    outflow: number; // What went out (provider/API cost or refund)
    profit: number; // Net profit (revenue - outflow)
    status: 'completed' | 'pending' | 'refunded';
    createdAtMs: number;
  }

  const byRef = new Map<string, ProfitLedgerEntry>();
  const addEntry = (entry: ProfitLedgerEntry) => {
    const key = entry.reference ? entry.reference.trim().toUpperCase() : entry.id;
    if (!byRef.has(key)) {
      byRef.set(key, entry);
    }
  };

  // 1. VTU & Bills Orders (exact providerCost & profit tracked per order)
  const vtuSnap = getVtuPersistedSnapshot();
  for (const order of vtuSnap.vtuOrders || []) {
    const isRefunded = order.status === 'failed' || Boolean(order.refunded);
    const isCompleted = order.status === 'success' && !isRefunded;
    const revenue = isCompleted ? Math.max(0, Number(order.amountCharged) || 0) : 0;
    const providerCost = isCompleted ? Math.max(0, Number(order.providerCost) || 0) : 0;
    const profit = isCompleted
      ? Math.round(
          (typeof order.profit === 'number' && Number.isFinite(order.profit)
            ? order.profit
            : revenue - providerCost) * 100
        ) / 100
      : 0;
    const createdAtMs =
      typeof order.createdAtMs === 'number' && Number.isFinite(order.createdAtMs)
        ? order.createdAtMs
        : Date.parse(order.createdAt || '') || Date.now();

    addEntry({
      id: `vtu_${order.id}`,
      reference: order.reference || order.id,
      source: 'vtu',
      category: 'VTU & Bills',
      serviceName: `${order.serviceLabel || order.serviceType}${order.planLabel ? ` · ${order.planLabel}` : ''}`,
      userName: order.userName || '3XHUB User',
      userEmail: order.userEmail || '',
      revenue,
      outflow: isRefunded ? Math.max(0, Number(order.amountCharged) || 0) : providerCost,
      profit,
      status: isRefunded ? 'refunded' : isCompleted ? 'completed' : 'pending',
      createdAtMs,
    });
  }

  // 2. Verified Identity Records (NIN / BVN / Lookups)
  for (const rec of verifiedIdentityRecords) {
    const fee = Math.max(0, Number(rec.fee) || 0);
    const hint = `${rec.identityType || ''} ${rec.slipType || ''} ${rec.slipLabel || ''}`;
    const { cost } = resolvePricingApiCostForService(hint, fee);
    const safeCost = Math.min(fee, cost);
    const isBvn = String(rec.identityType || '').toUpperCase().includes('BVN');
    const isCacOrAgency =
      hint.toLowerCase().includes('cac') ||
      hint.toLowerCase().includes('tin') ||
      hint.toLowerCase().includes('scuml') ||
      hint.toLowerCase().includes('plate') ||
      hint.toLowerCase().includes('meter');
    addEntry({
      id: `idv_${rec.id}`,
      reference: rec.reference || rec.id,
      source: 'identity',
      category: isCacOrAgency ? 'CAC & Agency' : isBvn ? 'BVN Services' : 'NIN & Identity',
      serviceName: rec.slipLabel || rec.identityType || 'Identity Verification',
      userName: rec.agentName || '3XHUB User',
      userEmail: rec.userEmail || '',
      revenue: fee,
      outflow: safeCost,
      profit: Math.round((fee - safeCost) * 100) / 100,
      status: 'completed',
      createdAtMs:
        typeof rec.verifiedAtMs === 'number' && Number.isFinite(rec.verifiedAtMs)
          ? rec.verifiedAtMs
          : Date.parse(rec.verifiedAt || '') || Date.now(),
    });
  }

  // 3. Async Verification Jobs (BVN Retrieval, IPE, Validation, Personalization)
  for (const job of verifyPlatformAsyncJobs) {
    const fee = Math.max(0, Number(job.fee) || 0);
    const isFailed = job.status === 'failed';
    const hint = `${job.jobType || ''} ${job.serviceLabel || ''}`;
    const { cost } = resolvePricingApiCostForService(hint, fee);
    const safeCost = isFailed ? fee : Math.min(fee, cost);
    const isBvn = job.jobType === 'bvn_retrieval' || hint.toLowerCase().includes('bvn');
    const parsedMs =
      Date.parse(job.submittedAtIso || '') || Date.parse(job.submittedAt || '') || Date.now();

    addEntry({
      id: `async_${job.id}`,
      reference: job.reference || job.id,
      source: 'async_job',
      category: isBvn ? 'BVN Services' : 'NIN & Identity',
      serviceName: job.serviceLabel || job.jobType,
      userName: job.agentName || '3XHUB User',
      userEmail: job.userEmail || '',
      revenue: isFailed ? 0 : fee,
      outflow: safeCost,
      profit: isFailed ? 0 : Math.round((fee - safeCost) * 100) / 100,
      status: isFailed ? 'refunded' : job.status === 'completed' ? 'completed' : 'pending',
      createdAtMs: parsedMs,
    });
  }

  // 4. Manual Agency Service Queue (CAC, Modifications, BVN Onboarding, etc.)
  for (const q of adminQueue) {
    const fee = Math.max(0, Number(q.fee) || 0);
    const isRejected = q.status === 'Rejected';
    const hint = `${q.category || ''} ${q.serviceTitle || ''}`;
    const { cost } = resolvePricingApiCostForService(hint, fee);
    const safeCost = isRejected ? fee : Math.min(fee, cost);
    const category: ProfitLedgerEntry['category'] =
      q.category === 'CAC_FILING'
        ? 'CAC & Agency'
        : q.category === 'BVN_LOOKUP' ||
            q.category === 'BVN_MODIFICATION' ||
            q.category === 'BVN_ENROLLMENT'
          ? 'BVN Services'
          : 'NIN & Identity';
    const parsedMs = Date.parse(q.submittedAt || '') || Date.now();

    addEntry({
      id: `queue_${q.id}`,
      reference: q.reference || q.id,
      source: 'manual_queue',
      category,
      serviceName: q.serviceTitle || q.category,
      userName: q.agentName || '3XHUB User',
      userEmail: q.agentEmail || '',
      revenue: isRejected ? 0 : fee,
      outflow: safeCost,
      profit: isRejected ? 0 : Math.round((fee - safeCost) * 100) / 100,
      status: isRejected ? 'refunded' : q.status === 'Approved' ? 'completed' : 'pending',
      createdAtMs: parsedMs,
    });
  }

  const entries = Array.from(byRef.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  res.json({
    ok: true,
    generatedAtMs: Date.now(),
    entries,
    pricingCatalog: adminPricing.map((p) => ({
      id: p.id,
      category: p.category,
      serviceName: p.serviceName,
      userPrice: p.userPrice,
      agentPrice: p.agentPrice,
      apiCost: p.apiCost,
      status: p.status,
    })),
  });
});

// ============================================================================
// 3XHUB Gemini AI Support Chatbot Endpoint (Server-Side @google/genai)
// ============================================================================
app.post('/api/chat', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientIp = req.ip || 'unknown';
  if (!checkChatRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many chat messages. Please wait a minute and try again.',
    });
    return;
  }

  const message = String(req.body?.message || '').trim();
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
  const currentPage =
    typeof req.body?.currentPage === 'string' ? req.body.currentPage.slice(0, 80) : undefined;
  const userName =
    typeof req.body?.userName === 'string' ? req.body.userName.slice(0, 80) : undefined;
  const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
  const history: ClientChatHistoryItem[] = rawHistory
    .filter(
      (item: unknown): item is { role: 'user' | 'assistant'; text: string } =>
        Boolean(
          item &&
            typeof item === 'object' &&
            ((item as { role?: unknown }).role === 'user' ||
              (item as { role?: unknown }).role === 'assistant') &&
            typeof (item as { text?: unknown }).text === 'string'
        )
    )
    .slice(-14);

  if (!message) {
    res.status(400).json({ error: 'Please type a message to ask 3XHUB Assistant.' });
    return;
  }
  if (message.length > 2000) {
    res.status(400).json({ error: 'Message is too long (maximum 2,000 characters).' });
    return;
  }

  try {
    const publicPricing = adminPricing.map((p) => ({
      category: p.category,
      serviceName: p.serviceName,
      userPrice: p.userPrice,
      agentPrice: p.agentPrice,
      status: p.status,
    }));

    const result = await run3XHubGeminiChat({
      message,
      sessionId,
      history,
      pricing: publicPricing,
      currentPage,
      userName,
    });

    res.json({
      ok: true,
      reply: result.reply,
      sessionId: result.sessionId,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const status = Number((err as { status?: number })?.status || 0);
    console.error('[3XHUB AI Chat Error]:', errMsg);

    if (errMsg === 'GEMINI_API_KEY_MISSING' || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(errMsg)) {
      res.status(503).json({
        error:
          '3XHUB AI Assistant is currently unavailable because the AI key is not configured or needs verification in Settings > Secrets. Please contact 3XHUB Support on 07053929006.',
      });
      return;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(errMsg)) {
      res.status(429).json({
        error:
          '3XHUB AI Assistant is experiencing high traffic right now. Please try again in a few moments.',
      });
      return;
    }
    res.status(500).json({
      error:
        '3XHUB AI Assistant could not answer right now. Please try again or reach support on WhatsApp: 07053929006.',
    });
  }
});

// ============================================================================
// Super Admin Staff Credential Provisioning & Encrypted Review Vault
// ============================================================================
function buildAdminCredentialShareMessage(params: {
  displayName: string;
  username: string;
  email: string;
  password?: string | null;
  transactionPin?: string | null;
  roleLabel?: string;
}): string {
  const lines = [
    `3XHUB ${params.roleLabel || 'Admin'} Login Credentials`,
    `Name: ${params.displayName}`,
    `Username: @${params.username}`,
    `Email: ${params.email}`,
  ];
  if (params.password) lines.push(`Password: ${params.password}`);
  if (params.transactionPin) lines.push(`Transaction PIN: ${params.transactionPin}`);
  lines.push('Keep these details confidential and sign in on 3XHUB.');
  return lines.join('\n');
}

app.post('/api/admin/staff/generate-preview', requireSuperAdminAuth, (req, res) => {
  const displayName = String(req.body?.displayName || '').trim().slice(0, 80);
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const username = generateRandomAdminUsername(displayName, email, (cand) =>
    isUsernameTaken(cand, email || undefined)
  );
  const password = generateRandomPassword(12);
  const transactionPin = generateRandomPin();
  res.json({
    ok: true,
    username,
    password,
    transactionPin,
  });
});

app.post('/api/admin/staff/provision', requireSuperAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const rawUid = String(req.body?.uid || '').trim().slice(0, 128);
  const displayName =
    String(req.body?.displayName || '').trim().slice(0, 120) ||
    (email.includes('@') ? email.split('@')[0] : 'Staff Admin');
  const phone = String(req.body?.phone || '').replace(/\s+/g, '').trim().slice(0, 20);
  const role: 'admin' | 'admin_1' = req.body?.role === 'admin_1' ? 'admin_1' : 'admin';
  const permissions: string[] = Array.isArray(req.body?.permissions)
    ? req.body.permissions
        .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
        .slice(0, 20)
    : ['manage_users', 'review_queue', 'broadcasts', 'view_audit_logs'];

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid Admin email address.' });
    return;
  }
  if (isProtectedSuperAdminEmail(email)) {
    res.status(400).json({ error: 'Primary Super Admin cannot be overwritten via staff provisioning.' });
    return;
  }

  let username = normalizeUsername(req.body?.username || '');
  if (!username || !isValidUsernameFormat(username) || isUsernameTaken(username, email)) {
    username = generateRandomAdminUsername(displayName, email, (cand) =>
      isUsernameTaken(cand, email)
    );
  }

  const rawPassword = String(req.body?.password || '').trim();
  const finalPassword =
    rawPassword.length >= 6 && rawPassword.length <= 128
      ? rawPassword
      : generateRandomPassword(12);

  const rawPin = sanitizeDigits(req.body?.transactionPin, 4);
  const finalPin = /^\d{4}$/.test(rawPin) ? rawPin : generateRandomPin();

  const secretKey = getUnifiedSessionSecret();
  const nowIso = new Date().toISOString();
  const existingStaff = provisionedStaffAdmins.get(email);
  const existingUser = registeredUsers.get(email);
  const userId =
    rawUid ||
    existingUser?.id ||
    existingStaff?.uid ||
    `acc_${crypto.randomBytes(16).toString('hex')}`;

  const passwordHash = hashPassword(finalPassword);
  const pinHash = hashPassword(finalPin);
  const pinTag = computeDirectPinTag(email, finalPin);

  if (existingUser) {
    existingUser.name = displayName;
    existingUser.username = username;
    if (phone) {
      existingUser.phone = phone;
      existingUser.normalizedPhone = normalizePhoneNumber(phone);
    }
    existingUser.passwordHash = passwordHash;
    existingUser.pinHash = pinHash;
    existingUser.pinTag = pinTag;
    existingUser.pinMode = 'direct';
    existingUser.hasTransactionPin = true;
    existingUser.isVerified = true;
    syncAgentFromUser(existingUser);
  } else {
    const newUser: RegisteredUserRecord = {
      id: userId,
      name: displayName,
      username,
      email,
      phone,
      normalizedPhone: normalizePhoneNumber(phone),
      passwordHash,
      pinHash,
      pinTag,
      pinMode: 'direct',
      hasTransactionPin: true,
      isVerified: true,
      walletBalance: 0,
      virtualAccounts: [],
      transactions: [],
      createdAt: nowIso,
    };
    registeredUsers.set(email, newUser);
    syncAgentFromUser(newUser);
  }

  // Ensure account is not blocked in deletedUserKeys
  deletedUserKeys.delete(email);
  deletedUserKeys.delete(userId.toLowerCase());

  const staffRecord: ProvisionedStaffAdminRecord = {
    adminId: existingStaff?.adminId || rawUid || `adm_${email.replace(/[^a-z0-9]/g, '_')}`,
    uid: userId,
    email,
    username,
    displayName,
    phone: phone || existingStaff?.phone || existingUser?.phone || '',
    role,
    permissions,
    issuedPasswordEnc: encryptVaultSecret(finalPassword, secretKey),
    issuedPinEnc: encryptVaultSecret(finalPin, secretKey),
    passwordUpdatedAt: nowIso,
    pinUpdatedAt: nowIso,
    createdBy: session.email,
    createdAt: existingStaff?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  provisionedStaffAdmins.set(email, staffRecord);
  savePortalState();

  res.json({
    ok: true,
    staff: {
      adminId: staffRecord.adminId,
      uid: staffRecord.uid,
      email: staffRecord.email,
      username: staffRecord.username,
      displayName: staffRecord.displayName,
      phone: staffRecord.phone,
      role: staffRecord.role,
      permissions: staffRecord.permissions,
      passwordUpdatedAt: staffRecord.passwordUpdatedAt,
      pinUpdatedAt: staffRecord.pinUpdatedAt,
    },
    credentials: {
      username,
      email,
      password: finalPassword,
      transactionPin: finalPin,
      shareMessage: buildAdminCredentialShareMessage({
        displayName,
        username,
        email,
        password: finalPassword,
        transactionPin: finalPin,
        roleLabel: role === 'admin_1' ? 'Admin 1' : 'Staff Admin',
      }),
    },
  });
});

app.get('/api/admin/staff/credentials', requireSuperAdminAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secretKey = getUnifiedSessionSecret();
  const list = Array.from(provisionedStaffAdmins.values()).map((staff) => {
    const decryptedPassword = decryptVaultSecret(staff.issuedPasswordEnc, secretKey);
    const decryptedPin = decryptVaultSecret(staff.issuedPinEnc, secretKey);
    return {
      adminId: staff.adminId,
      uid: staff.uid,
      email: staff.email,
      username: staff.username,
      displayName: staff.displayName,
      phone: staff.phone,
      role: staff.role,
      permissions: staff.permissions,
      password: decryptedPassword,
      transactionPin: decryptedPin,
      passwordUpdatedAt: staff.passwordUpdatedAt,
      pinUpdatedAt: staff.pinUpdatedAt,
      createdAt: staff.createdAt,
      updatedAt: staff.updatedAt,
      shareMessage: buildAdminCredentialShareMessage({
        displayName: staff.displayName,
        username: staff.username,
        email: staff.email,
        password: decryptedPassword,
        transactionPin: decryptedPin,
        roleLabel: staff.role === 'admin_1' ? 'Admin 1' : 'Staff Admin',
      }),
    };
  });
  res.json({ ok: true, items: list });
});

app.post('/api/admin/staff/reset-credentials', requireSuperAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  if (!email || !email.includes('@')) {
    res.status(400).json({ error: 'Valid admin email is required.' });
    return;
  }
  if (isProtectedSuperAdminEmail(email)) {
    res.status(400).json({ error: 'Use Super Admin Passcode settings for primary Super Admin.' });
    return;
  }

  const resetPassword = Boolean(req.body?.resetPassword);
  const resetPin = Boolean(req.body?.resetPin);
  const regenerateUsername = Boolean(req.body?.regenerateUsername);
  const customPassword = String(req.body?.customPassword || '').trim();
  const customPin = sanitizeDigits(req.body?.customPin, 4);
  const customUsername = normalizeUsername(req.body?.customUsername || '');

  if (!resetPassword && !resetPin && !regenerateUsername) {
    res.status(400).json({ error: 'Select password, transaction PIN, or username to update.' });
    return;
  }

  const secretKey = getUnifiedSessionSecret();
  const nowIso = new Date().toISOString();
  let staff = provisionedStaffAdmins.get(email);
  let userRec = registeredUsers.get(email);
  const fallbackName =
    String(req.body?.displayName || '').trim() ||
    staff?.displayName ||
    userRec?.name ||
    email.split('@')[0];
  const fallbackUid =
    String(req.body?.uid || '').trim() ||
    staff?.uid ||
    userRec?.id ||
    `acc_${crypto.randomBytes(16).toString('hex')}`;

  let nextUsername = staff?.username || userRec?.username || '';
  if (regenerateUsername || !nextUsername) {
    if (customUsername && isValidUsernameFormat(customUsername) && !isUsernameTaken(customUsername, email)) {
      nextUsername = customUsername;
    } else {
      nextUsername = generateRandomAdminUsername(fallbackName, email, (cand) =>
        isUsernameTaken(cand, email)
      );
    }
  }

  if (!userRec) {
    userRec = {
      id: fallbackUid,
      name: fallbackName,
      username: nextUsername,
      email,
      phone: String(req.body?.phone || '').trim(),
      normalizedPhone: normalizePhoneNumber(req.body?.phone || ''),
      passwordHash: hashPassword(generateRandomPassword(12)),
      pinHash: hashPassword(generateRandomPin()),
      hasTransactionPin: false,
      isVerified: true,
      walletBalance: 0,
      virtualAccounts: [],
      transactions: [],
      createdAt: nowIso,
    };
    registeredUsers.set(email, userRec);
  }
  userRec.username = nextUsername;

  if (!staff) {
    staff = {
      adminId: fallbackUid,
      uid: userRec.id,
      email,
      username: nextUsername,
      displayName: fallbackName,
      phone: userRec.phone || '',
      role: req.body?.role === 'admin_1' ? 'admin_1' : 'admin',
      permissions: Array.isArray(req.body?.permissions)
        ? req.body.permissions.filter((p: unknown): p is string => typeof p === 'string')
        : ['manage_users', 'review_queue', 'broadcasts', 'view_audit_logs'],
      passwordUpdatedAt: nowIso,
      createdBy: session.email,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }
  staff.username = nextUsername;

  let nextPassword = decryptVaultSecret(staff.issuedPasswordEnc, secretKey);
  if (resetPassword) {
    nextPassword =
      customPassword.length >= 6 && customPassword.length <= 128
        ? customPassword
        : generateRandomPassword(12);
    userRec.passwordHash = hashPassword(nextPassword);
    staff.issuedPasswordEnc = encryptVaultSecret(nextPassword, secretKey);
    staff.passwordUpdatedAt = nowIso;
  }

  let nextPin = decryptVaultSecret(staff.issuedPinEnc, secretKey);
  if (resetPin) {
    nextPin = /^\d{4}$/.test(customPin) ? customPin : generateRandomPin();
    userRec.pinHash = hashPassword(nextPin);
    userRec.pinTag = computeDirectPinTag(email, nextPin);
    userRec.pinMode = 'direct';
    userRec.hasTransactionPin = true;
    staff.issuedPinEnc = encryptVaultSecret(nextPin, secretKey);
    staff.pinUpdatedAt = nowIso;
  }

  staff.updatedAt = nowIso;
  provisionedStaffAdmins.set(email, staff);
  syncAgentFromUser(userRec);
  savePortalState();

  res.json({
    ok: true,
    credentials: {
      adminId: staff.adminId,
      uid: staff.uid,
      email: staff.email,
      username: staff.username,
      displayName: staff.displayName,
      phone: staff.phone,
      role: staff.role,
      password: nextPassword,
      transactionPin: nextPin,
      passwordUpdatedAt: staff.passwordUpdatedAt,
      pinUpdatedAt: staff.pinUpdatedAt,
      shareMessage: buildAdminCredentialShareMessage({
        displayName: staff.displayName,
        username: staff.username,
        email: staff.email,
        password: nextPassword,
        transactionPin: nextPin,
        roleLabel: staff.role === 'admin_1' ? 'Admin 1' : 'Staff Admin',
      }),
    },
  });
});

app.post('/api/admin/staff/revoke', requireSuperAdminAuth, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email || isProtectedSuperAdminEmail(email)) {
    res.status(400).json({ error: 'Cannot revoke primary Super Admin.' });
    return;
  }
  const removed = provisionedStaffAdmins.delete(email);
  if (removed) {
    savePortalState();
  }
  res.json({ ok: true, removed });
});

// ============================================================================
// User Account Recovery & Details Review (Account Number, NIN, PIN & Password Reset)
// ============================================================================
function extractUserIdentitySignals(email: string, userId?: string) {
  const lowerEmail = email.trim().toLowerCase();
  const cleanUid = (userId || '').trim();
  const userRec =
    (lowerEmail ? registeredUsers.get(lowerEmail) : undefined) ||
    Array.from(registeredUsers.values()).find((u) => cleanUid && u.id === cleanUid);
  const agentRec =
    adminAgents.find((a) => lowerEmail && a.email.toLowerCase() === lowerEmail) ||
    adminAgents.find((a) => cleanUid && a.id === cleanUid);
  const vault = lowerEmail ? userRecoveryVault.get(lowerEmail) : undefined;

  const accountNumbers: Array<{ accountNumber: string; bankName: string; accountName: string }> = [];
  const seenAcc = new Set<string>();
  const pushAcc = (accNum: string, bankName: string, accountName: string) => {
    const clean = sanitizeDigits(accNum, 10);
    if (clean.length === 10 && !seenAcc.has(clean)) {
      seenAcc.add(clean);
      accountNumbers.push({ accountNumber: clean, bankName: bankName || 'Virtual Account', accountName: accountName || '' });
    }
  };
  if (userRec?.virtualAccounts) {
    for (const acc of userRec.virtualAccounts) {
      pushAcc(acc.accountNumber, acc.bankName, acc.accountName);
    }
  }
  if (agentRec?.virtualAccount) {
    const m = agentRec.virtualAccount.match(/(\d{10})/);
    if (m) {
      const bankMatch = agentRec.virtualAccount.match(/\(([^)]+)\)/);
      pushAcc(m[1], bankMatch?.[1] || 'Virtual Account', agentRec.name);
    }
  }
  if (vault?.verifiedAccountNumber) {
    pushAcc(vault.verifiedAccountNumber, 'Verified Account', userRec?.name || agentRec?.name || '');
  }

  const ninRecords: Array<{ nin: string; source: string; fullName?: string; timestamp?: string }> = [];
  const seenNin = new Set<string>();
  const pushNin = (raw: unknown, source: string, fullName?: string, timestamp?: string) => {
    const clean = sanitizeDigits(raw, 11);
    if (clean.length === 11 && !seenNin.has(clean)) {
      seenNin.add(clean);
      ninRecords.push({ nin: clean, source, fullName, timestamp });
    }
  };

  const bvnRecords: Array<{ bvn: string; source: string; fullName?: string; timestamp?: string }> = [];
  const seenBvn = new Set<string>();
  const pushBvn = (raw: unknown, source: string, fullName?: string, timestamp?: string) => {
    const clean = sanitizeDigits(raw, 11);
    if (clean.length === 11 && !seenBvn.has(clean)) {
      seenBvn.add(clean);
      bvnRecords.push({ bvn: clean, source, fullName, timestamp });
    }
  };

  if (vault?.verifiedNin) {
    pushNin(vault.verifiedNin, 'Admin Verified Profile', userRec?.name || agentRec?.name, vault.updatedAt);
  }
  if (vault?.verifiedBvn) {
    pushBvn(vault.verifiedBvn, 'Admin Verified Profile', userRec?.name || agentRec?.name, vault.updatedAt);
  }

  for (const rec of verifiedIdentityRecords) {
    const matchesUser =
      (lowerEmail && rec.userEmail?.toLowerCase() === lowerEmail) ||
      (cleanUid && rec.userId === cleanUid);
    if (!matchesUser) continue;
    const bd = rec.biodata;
    const fullName =
      bd?.fullName ||
      [bd?.firstName, bd?.middleName, bd?.lastName].filter(Boolean).join(' ') ||
      undefined;
    const idTypeUpper = String(rec.identityType || '').toUpperCase();
    const isNinType = idTypeUpper.includes('NIN') || rec.method === 'nin';
    const isBvnType = idTypeUpper.includes('BVN') || rec.method === 'bvn';
    if (isNinType || bd?.nin) {
      pushNin(
        bd?.nin || (isNinType ? rec.queryIdentifier : ''),
        `Verified ${rec.slipLabel || rec.identityType} (${rec.reference})`,
        fullName,
        rec.verifiedAt
      );
    }
    if (isBvnType || bd?.bvn) {
      pushBvn(
        bd?.bvn || (isBvnType ? rec.queryIdentifier : ''),
        `Verified ${rec.slipLabel || rec.identityType} (${rec.reference})`,
        fullName,
        rec.verifiedAt
      );
    }
  }

  for (const q of adminQueue) {
    if (!lowerEmail || q.agentEmail?.toLowerCase() !== lowerEmail) continue;
    const digits11 = sanitizeDigits(q.targetIdentity, 11);
    if (digits11.length === 11) {
      if (q.category.includes('NIN')) {
        pushNin(digits11, `Order ${q.reference} (${q.serviceTitle})`, q.agentName, q.submittedAt);
      } else if (q.category.includes('BVN')) {
        pushBvn(digits11, `Order ${q.reference} (${q.serviceTitle})`, q.agentName, q.submittedAt);
      }
    }
  }

  return { userRec, agentRec, vault, accountNumbers, ninRecords, bvnRecords };
}

function findUserForRecoveryRequest(reqItem: UserRecoveryRequestRecord): {
  email: string;
  userId: string;
  name: string;
  username: string;
  phone: string;
  status: string;
  walletBalance: number;
} | null {
  const cleanId = reqItem.submittedIdentifier.trim().toLowerCase();
  const cleanHandle = cleanId.replace(/^@+/, '');
  const cleanPhone = normalizePhoneNumber(reqItem.submittedIdentifier);
  const cleanAcc = sanitizeDigits(reqItem.submittedAccountNumber, 10);
  const cleanNin = sanitizeDigits(reqItem.submittedNin, 11);

  for (const user of registeredUsers.values()) {
    const emailMatch = cleanId && user.email.toLowerCase() === cleanId;
    const userMatch = cleanHandle && user.username.toLowerCase() === cleanHandle;
    const phoneMatch = cleanPhone.length >= 10 && user.normalizedPhone === cleanPhone;
    const accMatch =
      cleanAcc.length === 10 &&
      user.virtualAccounts.some((a) => sanitizeDigits(a.accountNumber, 10) === cleanAcc);
    if (emailMatch || userMatch || phoneMatch || accMatch) {
      const agent = adminAgents.find((a) => a.email.toLowerCase() === user.email.toLowerCase());
      return {
        email: user.email,
        userId: user.id,
        name: user.name,
        username: user.username,
        phone: user.phone,
        status: agent?.status || 'Active',
        walletBalance: agent?.walletBalance ?? user.walletBalance ?? 0,
      };
    }
  }

  for (const agent of adminAgents) {
    const emailMatch = cleanId && agent.email.toLowerCase() === cleanId;
    const phoneMatch =
      cleanPhone.length >= 10 && normalizePhoneNumber(agent.phone) === cleanPhone;
    const accMatch =
      cleanAcc.length === 10 && sanitizeDigits(agent.virtualAccount, 10) === cleanAcc;
    if (emailMatch || phoneMatch || accMatch) {
      return {
        email: agent.email,
        userId: agent.id,
        name: agent.name,
        username: '',
        phone: agent.phone,
        status: agent.status,
        walletBalance: agent.walletBalance,
      };
    }
  }

  if (cleanNin.length === 11) {
    for (const [emailKey, v] of userRecoveryVault.entries()) {
      if (v.verifiedNin === cleanNin) {
        const user = registeredUsers.get(emailKey);
        const agent = adminAgents.find((a) => a.email.toLowerCase() === emailKey);
        return {
          email: emailKey,
          userId: user?.id || agent?.id || v.userId || '',
          name: user?.name || agent?.name || emailKey,
          username: user?.username || v.username || '',
          phone: user?.phone || agent?.phone || '',
          status: agent?.status || 'Active',
          walletBalance: agent?.walletBalance ?? user?.walletBalance ?? 0,
        };
      }
    }
    const verMatch = verifiedIdentityRecords.find((r) => {
      const ninCandidate = r.biodata?.nin || (String(r.identityType || '').toLowerCase().includes('nin') ? r.queryIdentifier : '');
      return sanitizeDigits(ninCandidate, 11) === cleanNin;
    });
    if (verMatch?.userEmail) {
      const lower = verMatch.userEmail.toLowerCase();
      const user = registeredUsers.get(lower);
      const agent = adminAgents.find((a) => a.email.toLowerCase() === lower);
      return {
        email: lower,
        userId: user?.id || agent?.id || verMatch.userId || '',
        name: user?.name || agent?.name || verMatch.userEmail,
        username: user?.username || '',
        phone: user?.phone || agent?.phone || '',
        status: agent?.status || 'Active',
        walletBalance: agent?.walletBalance ?? user?.walletBalance ?? 0,
      };
    }
  }

  return null;
}

app.post('/api/auth/recovery-request', (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkRecoveryRequestRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many recovery requests submitted. Please wait 15 minutes before trying again.',
    });
    return;
  }

  const rawType = String(req.body?.recoveryType || 'forgot_details').trim();
  const recoveryType: UserRecoveryType =
    rawType === 'reset_pin' || rawType === 'forgot_password' || rawType === 'forgot_details'
      ? rawType
      : 'forgot_details';
  const submittedIdentifier = String(req.body?.identifier || '').trim().slice(0, 160);
  const submittedAccountNumber = sanitizeDigits(req.body?.accountNumber, 10);
  const submittedNin = sanitizeDigits(req.body?.nin, 11);
  const note = String(req.body?.note || '').trim().slice(0, 400);

  if (!submittedIdentifier && !submittedAccountNumber && !submittedNin) {
    res.status(400).json({
      error: 'Please enter your email/phone/username, Account Number, or NIN so Admin can locate your account.',
    });
    return;
  }
  if (submittedAccountNumber && submittedAccountNumber.length !== 10) {
    res.status(400).json({ error: 'Account Number must be exactly 10 digits.' });
    return;
  }
  if (submittedNin && submittedNin.length !== 11) {
    res.status(400).json({ error: 'NIN must be exactly 11 digits.' });
    return;
  }

  const nowMs = Date.now();
  const reference = `REC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const record: UserRecoveryRequestRecord = {
    id: `rec_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
    reference,
    recoveryType,
    submittedIdentifier,
    submittedAccountNumber,
    submittedNin,
    note,
    status: 'Pending',
    adminNote: '',
    createdAt: new Date(nowMs).toISOString(),
    createdAtMs: nowMs,
  };
  userRecoveryRequests.unshift(record);
  if (userRecoveryRequests.length > 500) {
    userRecoveryRequests.splice(500);
  }
  savePortalState();

  res.status(201).json({
    ok: true,
    reference,
    message:
      'Your recovery request has been sent to 3XHUB Admin for identity verification. You can also message Support on 07053929006 with your reference.',
  });
});

app.get('/api/admin/recovery-requests', requireAdminAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const enriched = userRecoveryRequests.map((item) => {
    const matched = findUserForRecoveryRequest(item);
    const signals = matched ? extractUserIdentitySignals(matched.email, matched.userId) : null;
    const storedAccountNumbers = signals ? signals.accountNumbers.map((a) => a.accountNumber) : [];
    const storedNins = signals ? signals.ninRecords.map((n) => n.nin) : [];

    const accountNumberMatch = !item.submittedAccountNumber
      ? 'not_provided'
      : storedAccountNumbers.length === 0
        ? 'not_on_file'
        : storedAccountNumbers.includes(item.submittedAccountNumber)
          ? 'match'
          : 'mismatch';

    const ninMatch = !item.submittedNin
      ? 'not_provided'
      : storedNins.length === 0
        ? 'not_on_file'
        : storedNins.includes(item.submittedNin)
          ? 'match'
          : 'mismatch';

    return {
      ...item,
      matchedUser: matched,
      storedAccountNumbers,
      storedNins,
      accountNumberMatch,
      ninMatch,
    };
  });
  res.json({ ok: true, items: enriched });
});

app.post('/api/admin/recovery-requests/resolve', requireAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const requestId = String(req.body?.requestId || '').trim();
  const nextStatus = req.body?.status === 'Rejected' ? 'Rejected' : 'Resolved';
  const adminNote = String(req.body?.adminNote || '').trim().slice(0, 400);

  const target = userRecoveryRequests.find((r) => r.id === requestId || r.reference === requestId);
  if (!target) {
    res.status(404).json({ error: 'Recovery request not found.' });
    return;
  }
  target.status = nextStatus;
  target.adminNote = adminNote;
  target.resolvedBy = session.email;
  target.resolvedAt = new Date().toISOString();
  savePortalState();

  res.json({ ok: true, item: target });
});

app.get('/api/admin/users/recovery-profile', requireAdminAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = (req as AdminAuthedRequest).adminSession!;
  const isSuper = session.role === 'super_admin';
  const emailParam = String(req.query?.email || '').trim().toLowerCase();
  const userIdParam = String(req.query?.userId || '').trim();
  const searchQuery = String(req.query?.q || '').trim().toLowerCase();

  let targetEmail = emailParam;
  let targetUid = userIdParam;

  if (!targetEmail && searchQuery) {
    const cleanAcc = sanitizeDigits(searchQuery, 10);
    const cleanNin = sanitizeDigits(searchQuery, 11);
    const cleanHandle = searchQuery.replace(/^@+/, '');
    for (const u of registeredUsers.values()) {
      if (
        u.email.toLowerCase() === searchQuery ||
        u.username.toLowerCase() === cleanHandle ||
        (cleanAcc.length === 10 &&
          u.virtualAccounts.some((a) => sanitizeDigits(a.accountNumber, 10) === cleanAcc))
      ) {
        targetEmail = u.email.toLowerCase();
        targetUid = u.id;
        break;
      }
    }
    if (!targetEmail && cleanNin.length === 11) {
      const ver = verifiedIdentityRecords.find((r) => {
        const ninCandidate = r.biodata?.nin || (String(r.identityType || '').toLowerCase().includes('nin') ? r.queryIdentifier : '');
        return sanitizeDigits(ninCandidate, 11) === cleanNin;
      });
      if (ver?.userEmail) {
        targetEmail = ver.userEmail.toLowerCase();
        targetUid = ver.userId || '';
      }
    }
  }

  const { userRec, agentRec, vault, accountNumbers, ninRecords, bvnRecords } =
    extractUserIdentitySignals(targetEmail, targetUid);

  // Security safeguard: never decrypt or return plain-text user passwords or PINs to the Admin UI.
  const issuedPassword: string | null = null;
  const issuedPin: string | null = null;

  const relatedRequests = userRecoveryRequests
    .filter((r) => {
      const idLow = r.submittedIdentifier.toLowerCase();
      if (targetEmail && idLow === targetEmail) return true;
      if (userRec?.username && idLow.replace(/^@+/, '') === userRec.username.toLowerCase()) return true;
      if (
        r.submittedAccountNumber &&
        accountNumbers.some((a) => a.accountNumber === r.submittedAccountNumber)
      ) {
        return true;
      }
      if (r.submittedNin && ninRecords.some((n) => n.nin === r.submittedNin)) return true;
      return false;
    })
    .slice(0, 15);

  const resolvedEmail = userRec?.email || agentRec?.email || targetEmail;
  const resolvedUsername = userRec?.username || vault?.username || '';
  const resolvedName = userRec?.name || agentRec?.name || resolvedEmail || '3XHUB User';
  const resolvedPhone = userRec?.phone || agentRec?.phone || '';

  res.json({
    ok: true,
    profile: {
      id: userRec?.id || agentRec?.id || targetUid,
      name: resolvedName,
      username: resolvedUsername,
      email: resolvedEmail,
      phone: resolvedPhone,
      status: agentRec?.status || 'Active',
      walletBalance: agentRec?.walletBalance ?? userRec?.walletBalance ?? 0,
      joinedAt: agentRec?.joinedAt || userRec?.createdAt?.slice(0, 10) || '—',
      hasTransactionPin: userRec ? userHasTransactionPin(userRec) : false,
      virtualAccounts: accountNumbers,
      ninRecords,
      bvnRecords,
      lastPasswordResetAt: vault?.lastPasswordResetAt || null,
      lastPinResetAt: vault?.lastPinResetAt || null,
      lastResetBy: vault?.lastResetBy || null,
      issuedPassword,
      issuedPin,
      relatedRequests,
    },
  });
});

app.post('/api/admin/users/reset-pin-flag', requireAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const canManage =
    session.role === 'super_admin' ||
    session.permissions.includes('manage_users') ||
    session.permissions.includes('all');
  if (!canManage) {
    res.status(403).json({ error: 'You do not have permission to reset user transaction PIN flags.' });
    return;
  }

  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const userId = String(req.body?.userId || '').trim().slice(0, 128);
  const recoveryRequestId = String(req.body?.recoveryRequestId || '').trim();
  const adminNote = String(req.body?.adminNote || '').trim().slice(0, 400);

  if ((!email || !email.includes('@')) && !userId) {
    res.status(400).json({ error: 'User email or UID is required.' });
    return;
  }
  if (email && isProtectedSuperAdminEmail(email) && session.role !== 'super_admin') {
    res.status(403).json({ error: 'Cannot reset Super Admin PIN.' });
    return;
  }

  const nowIso = new Date().toISOString();
  let userRec = email ? registeredUsers.get(email) : undefined;
  if (!userRec && userId) {
    for (const u of registeredUsers.values()) {
      if (u.id === userId) {
        userRec = u;
        break;
      }
    }
  }

  if (userRec) {
    // Clear existing hashed PIN and flag so the user must create a fresh PIN securely on next use
    userRec.pinHash = hashPassword(crypto.randomBytes(24).toString('hex'));
    delete userRec.pinTag;
    delete userRec.pinMode;
    userRec.hasTransactionPin = false;
    syncAgentFromUser(userRec);
  }

  const targetEmail = (userRec?.email || email || '').toLowerCase();
  if (targetEmail) {
    const existingVault = userRecoveryVault.get(targetEmail);
    if (existingVault) {
      delete existingVault.issuedPinEnc;
      existingVault.lastPinResetAt = nowIso;
      existingVault.lastResetBy = session.email;
      existingVault.updatedAt = nowIso;
      userRecoveryVault.set(targetEmail, existingVault);
    }
  }

  if (recoveryRequestId) {
    const reqItem = userRecoveryRequests.find(
      (r) => r.id === recoveryRequestId || r.reference === recoveryRequestId
    );
    if (reqItem) {
      reqItem.status = 'Resolved';
      reqItem.adminNote =
        adminNote || 'Transaction PIN flag reset securely; user will set a new PIN on next use.';
      reqItem.resolvedBy = session.email;
      reqItem.resolvedAt = nowIso;
    }
  }

  savePortalState();
  res.json({
    ok: true,
    email: targetEmail,
    userId: userRec?.id || userId,
    hasTransactionPin: false,
    resetAt: nowIso,
  });
});

app.post('/api/admin/users/reset-credentials', requireAdminAuth, (req, res) => {
  const session = (req as AdminAuthedRequest).adminSession!;
  const canManage =
    session.role === 'super_admin' ||
    session.permissions.includes('manage_users') ||
    session.permissions.includes('all');
  if (!canManage) {
    res.status(403).json({ error: 'You do not have permission to reset user credentials.' });
    return;
  }

  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const userId = String(req.body?.userId || '').trim().slice(0, 128);
  const displayName = String(req.body?.name || '').trim().slice(0, 120);
  const phone = String(req.body?.phone || '').replace(/\s+/g, '').trim().slice(0, 20);
  const providedUsername = normalizeUsername(req.body?.username || '');
  const verifiedNin = sanitizeDigits(req.body?.verifiedNin, 11);
  const verifiedAccountNumber = sanitizeDigits(req.body?.verifiedAccountNumber, 10);
  const resetPin = Boolean(req.body?.resetPin);
  const resetPassword = Boolean(req.body?.resetPassword);
  const recoveryRequestId = String(req.body?.recoveryRequestId || '').trim();
  const adminNote = String(req.body?.adminNote || '').trim().slice(0, 400);

  if (!email || !email.includes('@')) {
    res.status(400).json({ error: 'Valid user email is required.' });
    return;
  }
  if (isProtectedSuperAdminEmail(email) && session.role !== 'super_admin') {
    res.status(403).json({ error: 'Cannot modify Super Admin credentials.' });
    return;
  }
  if (verifiedNin && verifiedNin.length !== 11) {
    res.status(400).json({ error: 'NIN must be 11 digits.' });
    return;
  }
  if (verifiedAccountNumber && verifiedAccountNumber.length !== 10) {
    res.status(400).json({ error: 'Account Number must be 10 digits.' });
    return;
  }
  if (!resetPin && !resetPassword && !verifiedNin && !verifiedAccountNumber) {
    res.status(400).json({ error: 'Choose PIN reset flag, Password reset email, or Identity verification update.' });
    return;
  }

  const nowIso = new Date().toISOString();
  let userRec = registeredUsers.get(email);
  if (!userRec) {
    const resolvedUsername =
      providedUsername && isValidUsernameFormat(providedUsername) && !isUsernameTaken(providedUsername, email)
        ? providedUsername
        : generateRandomAdminUsername(displayName || email.split('@')[0], email, (c) =>
            isUsernameTaken(c, email)
          ).replace(/^adm_/, 'usr_');
    userRec = {
      id: userId || `acc_${crypto.randomBytes(16).toString('hex')}`,
      name: (displayName || email.split('@')[0]).toUpperCase(),
      username: resolvedUsername,
      email,
      phone,
      normalizedPhone: normalizePhoneNumber(phone),
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      pinHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      hasTransactionPin: false,
      isVerified: true,
      walletBalance: 0,
      virtualAccounts: verifiedAccountNumber
        ? [
            {
              bankCode: '3XHUB',
              bankName: 'Virtual Account',
              accountNumber: verifiedAccountNumber,
              accountName: (displayName || email.split('@')[0]).toUpperCase(),
            },
          ]
        : [],
      transactions: [],
      createdAt: nowIso,
    };
    registeredUsers.set(email, userRec);
  } else {
    if (displayName && !userRec.name) userRec.name = displayName.toUpperCase();
    if (phone && !userRec.phone) {
      userRec.phone = phone;
      userRec.normalizedPhone = normalizePhoneNumber(phone);
    }
    if (
      verifiedAccountNumber &&
      !userRec.virtualAccounts.some((a) => sanitizeDigits(a.accountNumber, 10) === verifiedAccountNumber)
    ) {
      userRec.virtualAccounts.unshift({
        bankCode: '3XHUB',
        bankName: 'Verified Account',
        accountNumber: verifiedAccountNumber,
        accountName: userRec.name,
      });
    }
  }

  const existingVault = userRecoveryVault.get(email) || {
    email,
    userId: userRec.id,
    username: userRec.username,
    updatedAt: nowIso,
  };

  // Never store, generate, or return plain-text passwords or PINs.
  delete existingVault.issuedPinEnc;
  delete existingVault.issuedPasswordEnc;

  if (resetPin) {
    userRec.pinHash = hashPassword(crypto.randomBytes(24).toString('hex'));
    delete userRec.pinTag;
    delete userRec.pinMode;
    userRec.hasTransactionPin = false;
    existingVault.lastPinResetAt = nowIso;
    existingVault.lastResetBy = session.email;
  }

  if (resetPassword) {
    existingVault.lastPasswordResetAt = nowIso;
    existingVault.lastResetBy = session.email;
  }

  if (verifiedNin) existingVault.verifiedNin = verifiedNin;
  if (verifiedAccountNumber) existingVault.verifiedAccountNumber = verifiedAccountNumber;
  existingVault.userId = userRec.id;
  existingVault.username = userRec.username;
  existingVault.updatedAt = nowIso;
  userRecoveryVault.set(email, existingVault);
  syncAgentFromUser(userRec);

  if (recoveryRequestId) {
    const reqItem = userRecoveryRequests.find(
      (r) => r.id === recoveryRequestId || r.reference === recoveryRequestId
    );
    if (reqItem) {
      reqItem.status = 'Resolved';
      reqItem.adminNote =
        adminNote ||
        `Verified & processed${resetPin ? ' Transaction PIN reset flag' : ''}${resetPin && resetPassword ? ' +' : ''}${resetPassword ? ' Password reset email' : ''}.`;
      reqItem.resolvedBy = session.email;
      reqItem.resolvedAt = nowIso;
    }
  }

  savePortalState();

  const primaryAcc = userRec.virtualAccounts[0]?.accountNumber || existingVault.verifiedAccountNumber || '';
  res.json({
    ok: true,
    email: userRec.email,
    userId: userRec.id,
    username: userRec.username,
    name: userRec.name,
    phone: userRec.phone,
    accountNumber: primaryAcc,
    verifiedNin: existingVault.verifiedNin || '',
    hasTransactionPin: userHasTransactionPin(userRec),
    newPassword: null,
    newTransactionPin: null,
    latestIssuedPassword: null,
    latestIssuedPin: null,
    shareMessage: '',
  });
});

// ============================================================================
// Live Admin Announcements (10s Ad Box + Marquee Feed)
// ============================================================================
app.get('/api/announcements/active', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  const activeList = adminAnnouncements
    .filter((a) => a.active)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, 10)
    .map((a) => ({
      id: a.id,
      title: a.title,
      message: a.message,
      tone: a.tone,
      durationSeconds: a.durationSeconds,
      createdAt: a.createdAt,
      createdAtMs: a.createdAtMs,
    }));
  res.json({ announcements: activeList });
});

app.post('/api/admin/announcements', requireAdminAuth, (req, res) => {
  const rawTitle = String(req.body?.title || '').trim();
  const rawMessage = String(req.body?.message || '').trim();
  const rawTone = String(req.body?.tone || 'info').trim();
  const rawDuration = Number(req.body?.durationSeconds);

  if (!rawMessage || rawMessage.length < 3) {
    res.status(400).json({ error: 'Enter an announcement message (at least 3 characters).' });
    return;
  }

  const title = (rawTitle || '3X Hub Announcement').slice(0, 120);
  const message = rawMessage.slice(0, 600);
  const tone: 'info' | 'promo' | 'alert' =
    rawTone === 'promo' || rawTone === 'alert' ? rawTone : 'info';
  const durationSeconds =
    Number.isFinite(rawDuration) && rawDuration >= 5 && rawDuration <= 30
      ? Math.round(rawDuration)
      : 10;

  const announcement: AdminAnnouncement = {
    id: `ann_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    title,
    message,
    tone,
    durationSeconds,
    active: true,
    createdAt: formatNowTimestamp(),
    createdAtMs: Date.now(),
  };

  adminAnnouncements.unshift(announcement);
  if (adminAnnouncements.length > 30) {
    adminAnnouncements.length = 30;
  }
  savePortalState();
  res.json({ ok: true, announcement, announcements: adminAnnouncements });
});

app.post('/api/admin/announcements/toggle', requireAdminAuth, (req, res) => {
  const id = String(req.body?.id || '').trim();
  const target = adminAnnouncements.find((a) => a.id === id);
  if (!target) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  target.active = !target.active;
  savePortalState();
  res.json({ ok: true, announcement: target, announcements: adminAnnouncements });
});

app.delete('/api/admin/announcements', requireAdminAuth, (_req, res) => {
  adminAnnouncements.splice(0, adminAnnouncements.length);
  savePortalState();
  res.json({ ok: true, announcements: adminAnnouncements });
});

app.delete('/api/admin/announcements/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params?.id || '').trim();
  const idx = adminAnnouncements.findIndex((a) => a.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  adminAnnouncements.splice(idx, 1);
  savePortalState();
  res.json({ ok: true, announcements: adminAnnouncements });
});

// ============================================================================
// Authenticated User Helper & Live Portal Account Endpoint
// ============================================================================
async function verifyAnyPortalToken(token: string): Promise<{
  user: RegisteredUserRecord | null;
  isAdmin: boolean;
}> {
  if (!token) {
    return { user: null, isAdmin: false };
  }

  // 1. Stateless HMAC-signed 3X Hub user session token (survives Vercel cold starts & restarts)
  const verifiedUserSession = verifyUserSessionToken(token);
  if (verifiedUserSession) {
    const hydrated = ensureHydratedUserFromSession(verifiedUserSession);
    if (hydrated.isVerified) {
      return {
        user: hydrated,
        isAdmin: verifiedUserSession.role === 'super_admin' || verifiedUserSession.role === 'admin_1',
      };
    }
  }

  // 2. Signed Admin session token
  const adminSession = verifyAdminSessionToken(token);
  if (adminSession) {
    const adminUser =
      registeredUsers.get(adminSession.email.toLowerCase()) ||
      ensureHydratedUserFromSession({
        userId: `admin_${adminSession.email.toLowerCase()}`,
        email: adminSession.email.toLowerCase(),
        name: adminSession.username || '3X Hub Admin',
        username: adminSession.username || '',
        phone: '',
        role: adminSession.role,
        expiresAt: adminSession.exp,
      });
    return { user: adminUser, isAdmin: true };
  }

  // 3. Verified Firebase ID token (JWT with 3 segments, not prefixed with u1.)
  if (!token.startsWith('u1.') && token.split('.').length === 3) {
    const verifiedFb = await verifyFirebaseIdToken(token);
    if (verifiedFb && verifiedFb.email) {
      const normalizedEmail = verifiedFb.email.toLowerCase();
      const role = resolveUserSessionRole(normalizedEmail);
      const hydrated = ensureHydratedUserFromSession({
        userId: verifiedFb.uid || `fb_${normalizedEmail}`,
        email: normalizedEmail,
        name: normalizedEmail.split('@')[0] || '3X Hub User',
        username: '',
        phone: '',
        role,
        expiresAt: Date.now() + 1000 * 60 * 60,
      });
      return { user: hydrated, isAdmin: role !== 'user' };
    }
  }

  return { user: null, isAdmin: false };
}

async function resolveAuthenticatedUserAsync(req: Request): Promise<{
  user: RegisteredUserRecord | null;
  isAdmin: boolean;
}> {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearerToken) {
    const fromBearer = await verifyAnyPortalToken(bearerToken);
    if (fromBearer.user || fromBearer.isAdmin) {
      return fromBearer;
    }
  }

  // Fallback to HttpOnly session cookie (with CSRF header/origin check on state-changing requests)
  const cookieToken = parseRequestCookies(req)[USER_SESSION_COOKIE_NAME] || '';
  if (cookieToken && isCookieMutationAuthorized(req)) {
    const fromCookie = await verifyAnyPortalToken(cookieToken);
    if (fromCookie.user || fromCookie.isAdmin) {
      return fromCookie;
    }
  }

  return { user: null, isAdmin: false };
}

async function requireVerifiedPortalAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const { user, isAdmin } = await resolveAuthenticatedUserAsync(req);
  if (!user && !isAdmin) {
    res.status(401).json({ error: 'Please sign in with a verified 3X Hub account to continue.' });
    return;
  }
  (req as Request & { authUser?: RegisteredUserRecord | null; isPortalAdmin?: boolean }).authUser = user;
  (req as Request & { authUser?: RegisteredUserRecord | null; isPortalAdmin?: boolean }).isPortalAdmin = isAdmin;
  next();
}

// ============================================================================
// Unified Idempotent Paystack Wallet Credit & Live Reconciliation Helpers
// ============================================================================
const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const lastPaystackSyncAt = new Map<string, number>();
const PAYSTACK_AUTO_SYNC_COOLDOWN_MS = 15_000;

function getPaystackSecretKey(): string | null {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function formatPaystackTimestamp(rawIso?: string): string {
  if (rawIso) {
    const parsed = new Date(rawIso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return formatNowTimestamp();
}

function formatPaystackDepositLabel(rawChannel?: string, source?: string): {
  paymentMethod: string;
  description: string;
} {
  const normalizedChannel = String(rawChannel || 'checkout').trim().toLowerCase();
  if (normalizedChannel === 'dedicated_nuban' || normalizedChannel === 'bank_transfer') {
    return {
      paymentMethod: 'PAYSTACK_DEDICATED_NUBAN',
      description: 'Paystack Dedicated Account Transfer',
    };
  }
  const upperChannel = normalizedChannel.toUpperCase();
  const paymentMethod = `PAYSTACK_${upperChannel}`;
  const prefix = source === 'webhook' ? 'Paystack Wallet Deposit' : 'Paystack Checkout Deposit';
  return {
    paymentMethod,
    description: `${prefix} (${upperChannel})`,
  };
}

const WALLET_FUNDING_FEE_RATE = 0.01; // 1% out of 100% charged on every wallet funding transaction

async function creditUserWalletIdempotent(params: {
  userRecord: RegisteredUserRecord;
  reference: string;
  amountKobo: number;
  channel?: string;
  paidAt?: string;
  source: 'webhook' | 'verify' | 'sync';
}): Promise<{
  credited: boolean;
  alreadyCredited: boolean;
  grossAmountNgn: number;
  feeNgn: number;
  amountNgn: number;
  walletBalance: number;
  paymentMethod: string;
  transaction: PortalTransactionRecord | null;
}> {
  const { userRecord, channel, paidAt, source } = params;
  const cleanRef = String(params.reference || '').trim();
  const grossAmountNgn = Math.round(Number(params.amountKobo || 0)) / 100;
  const feeNgn = Math.round(grossAmountNgn * WALLET_FUNDING_FEE_RATE * 100) / 100;
  const netAmountNgn = Math.round((grossAmountNgn - feeNgn) * 100) / 100;
  const { paymentMethod, description } = formatPaystackDepositLabel(channel, source);

  if (!cleanRef || !Number.isFinite(grossAmountNgn) || grossAmountNgn <= 0 || netAmountNgn <= 0) {
    return {
      credited: false,
      alreadyCredited: false,
      grossAmountNgn: 0,
      feeNgn: 0,
      amountNgn: 0,
      walletBalance: userRecord.walletBalance,
      paymentMethod,
      transaction: null,
    };
  }

  const parsedPaidAtMs = paidAt ? Date.parse(paidAt) : NaN;
  const paidAtMs = Number.isFinite(parsedPaidAtMs) ? parsedPaidAtMs : undefined;

  const formattedFee = feeNgn.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formattedGross = grossAmountNgn.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  // Atomic idempotent Cloud Firestore credit with permanent `paystackCredits/{refHash}` lock & reset cutoff
  const cloudRes = await creditUserWalletAtomic({
    user: userRecord,
    amountNgn: netAmountNgn,
    reference: cleanRef,
    serviceId: 'paystack_wallet',
    description: `${description} · 1% fee (₦${formattedFee} of ₦${formattedGross})`,
    txKind: 'PAYSTACK_FUNDING',
    status: 'PAID',
    paystackReference: cleanRef,
    paidAtMs,
  });

  if (cloudRes.alreadyProcessed || cloudRes.skippedPreReset) {
    creditedPaystackReferences.add(cleanRef);
    return {
      credited: false,
      alreadyCredited: true,
      grossAmountNgn,
      feeNgn,
      amountNgn: cloudRes.transaction?.amount ?? netAmountNgn,
      walletBalance: cloudRes.walletBalance,
      paymentMethod,
      transaction: cloudRes.transaction,
    };
  }

  if (!cloudRes.ok) {
    return {
      credited: false,
      alreadyCredited: false,
      grossAmountNgn,
      feeNgn,
      amountNgn: 0,
      walletBalance: userRecord.walletBalance,
      paymentMethod,
      transaction: null,
    };
  }

  creditedPaystackReferences.add(cleanRef);
  savePortalState();

  return {
    credited: true,
    alreadyCredited: false,
    grossAmountNgn,
    feeNgn,
    amountNgn: netAmountNgn,
    walletBalance: cloudRes.walletBalance,
    paymentMethod,
    transaction: cloudRes.transaction,
  };
}

function findUserForPaystackEvent(params: {
  userId?: string;
  email?: string;
  accountNumber?: string;
  customerName?: string;
}): RegisteredUserRecord | null {
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanAcc = String(params.accountNumber || '').replace(/\D/g, '').trim();

  // 1. Match by metadata.userId
  if (cleanUserId) {
    for (const user of registeredUsers.values()) {
      if (user.id === cleanUserId) {
        return user;
      }
    }
  }

  // 2. Match by customer.email
  if (cleanEmail) {
    const byEmail = registeredUsers.get(cleanEmail);
    if (byEmail) {
      return byEmail;
    }
  }

  // 3. Match by stored Dedicated Virtual Account number
  if (cleanAcc) {
    for (const user of registeredUsers.values()) {
      if (user.virtualAccounts.some((acc) => acc.accountNumber.replace(/\D/g, '') === cleanAcc)) {
        return user;
      }
    }
    const matchingAgent = adminAgents.find(
      (a) => a.virtualAccount && a.virtualAccount.replace(/\D/g, '') === cleanAcc
    );
    if (matchingAgent) {
      const byAgentEmail = registeredUsers.get(matchingAgent.email.toLowerCase());
      if (byAgentEmail) return byAgentEmail;
    }
  }

  // 4. Cold-start hydration fallback so serverless webhooks never drop a confirmed deposit
  if (cleanEmail && cleanEmail.includes('@')) {
    return ensureHydratedUserFromSession({
      userId: cleanUserId || `acc_${cleanEmail}`,
      email: cleanEmail,
      name: params.customerName?.trim() || cleanEmail.split('@')[0] || '3X Hub User',
      username: '',
      phone: '',
      role: resolveUserSessionRole(cleanEmail),
      expiresAt: Date.now() + USER_SESSION_TTL_MS,
    });
  }

  return null;
}

async function reconcileUserWithPaystack(
  authUser: RegisteredUserRecord,
  force = false
): Promise<{
  synced: boolean;
  newlyCreditedCount: number;
  newlyCreditedAmount: number;
}> {
  const secretKey = getPaystackSecretKey();
  if (!secretKey || !authUser.email) {
    return { synced: false, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
  }

  const emailKey = authUser.email.trim().toLowerCase();
  const now = Date.now();
  const lastSync = lastPaystackSyncAt.get(emailKey) || 0;
  if (!force && now - lastSync < PAYSTACK_AUTO_SYNC_COOLDOWN_MS) {
    return { synced: false, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
  }
  lastPaystackSyncAt.set(emailKey, now);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);

  let newlyCreditedCount = 0;
  let newlyCreditedAmount = 0;

  try {
    // 1. Look up Paystack customer by email to retrieve customer.id & assigned DVA(s)
    const custRes = await fetch(
      `${PAYSTACK_BASE_URL}/customer/${encodeURIComponent(emailKey)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: controller.signal,
      }
    );

    if (!custRes.ok) {
      return { synced: true, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
    }

    const custJson = (await custRes.json().catch(() => ({}))) as {
      status?: boolean;
      data?: {
        id?: number;
        customer_code?: string;
        first_name?: string;
        last_name?: string;
        dedicated_account?: {
          bank?: { name?: string; slug?: string };
          account_name?: string;
          account_number?: string;
          active?: boolean;
        } | null;
        dedicated_accounts?: Array<{
          bank?: { name?: string; slug?: string };
          account_name?: string;
          account_number?: string;
          active?: boolean;
        }>;
      };
    };

    const customerData = custJson?.data;
    if (!custJson?.status || !customerData?.id) {
      return { synced: true, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
    }

    // Never overwrite the Paystack Customer's legal name with USERNAME/3XHUB —
    // keep the real KYC/DVA name so the dashboard matches what banks show on transfer.

    // Restore or update the user's single Dedicated Virtual Account (one account, one bank)
    let paystackDvas = [
      ...(Array.isArray(customerData.dedicated_accounts) ? customerData.dedicated_accounts : []),
      ...(customerData.dedicated_account ? [customerData.dedicated_account] : []),
    ];

    // If customer payload did not include live DVA account_name, query Paystack's /dedicated_account endpoint directly
    const hasLiveBankAccountName = paystackDvas.some(
      (d) => String(d?.account_number || '').trim() && String(d?.account_name || '').trim()
    );
    if (!hasLiveBankAccountName) {
      const listDvaRes = await fetch(
        `${PAYSTACK_BASE_URL}/dedicated_account?customer=${encodeURIComponent(String(customerData.id))}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${secretKey}` },
          signal: controller.signal,
        }
      ).catch(() => null);
      if (listDvaRes?.ok) {
        const listDvaJson = (await listDvaRes.json().catch(() => ({}))) as {
          status?: boolean;
          data?: Array<{
            bank?: { name?: string; slug?: string };
            account_name?: string;
            account_number?: string;
            active?: boolean;
          }>;
        };
        if (listDvaJson?.status && Array.isArray(listDvaJson.data) && listDvaJson.data.length > 0) {
          paystackDvas = [...listDvaJson.data, ...paystackDvas];
        }
      }
    }

    let dvaChanged = false;
    if (authUser.virtualAccounts.length > 1) {
      authUser.virtualAccounts = [authUser.virtualAccounts[0]];
      dvaChanged = true;
    }
    for (const dva of paystackDvas) {
      const accNum = String(dva?.account_number || '').trim();
      if (!accNum) continue;
      const liveBankName = String(dva.account_name || '').trim() || undefined;
      const formattedName = normalizeVirtualAccountName(
        liveBankName,
        authUser.name,
        authUser.username
      );
      if (authUser.virtualAccounts.length === 0) {
        authUser.virtualAccounts = [
          {
            bankCode: String(dva.bank?.slug || 'titan-paystack'),
            bankName: String(dva.bank?.name || 'Paystack-Titan'),
            accountNumber: accNum,
            accountName: formattedName,
            ...(liveBankName ? { bankAccountName: liveBankName } : {}),
          },
        ];
        dvaChanged = true;
        break;
      }
      const primary = authUser.virtualAccounts[0];
      if (primary.accountNumber === accNum) {
        if (
          primary.accountName !== formattedName ||
          (liveBankName && primary.bankAccountName !== liveBankName)
        ) {
          authUser.virtualAccounts[0] = {
            ...primary,
            accountName: formattedName,
            ...(liveBankName ? { bankAccountName: liveBankName } : {}),
          };
          dvaChanged = true;
        }
        break;
      }
    }
    if (dvaChanged) {
      syncAgentFromUser(authUser);
      savePortalState();
    }

    // 2. Fetch confirmed successful Paystack transactions (both Checkout & DVA transfers)
    const txRes = await fetch(
      `${PAYSTACK_BASE_URL}/transaction?customer=${encodeURIComponent(String(customerData.id))}&status=success&perPage=50`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: controller.signal,
      }
    );

    if (!txRes.ok) {
      return { synced: true, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
    }

    const txJson = (await txRes.json().catch(() => ({}))) as {
      status?: boolean;
      data?: Array<{
        status?: string;
        reference?: string;
        amount?: number;
        channel?: string;
        paid_at?: string;
      }>;
    };

    const confirmedTxs = Array.isArray(txJson?.data) ? txJson.data : [];
    // Credit oldest first so newest transaction stays at the top of userRecord.transactions
    const orderedTxs = [...confirmedTxs].reverse();
    for (const tx of orderedTxs) {
      if (tx?.status !== 'success' || !tx.reference || !tx.amount) continue;
      const result = await creditUserWalletIdempotent({
        userRecord: authUser,
        reference: tx.reference,
        amountKobo: Number(tx.amount),
        channel: tx.channel,
        paidAt: tx.paid_at,
        source: 'sync',
      });
      if (result.credited) {
        newlyCreditedCount += 1;
        newlyCreditedAmount = Math.round((newlyCreditedAmount + result.amountNgn) * 100) / 100;
      }
    }

    return { synced: true, newlyCreditedCount, newlyCreditedAmount };
  } catch {
    return { synced: false, newlyCreditedCount: 0, newlyCreditedAmount: 0 };
  } finally {
    clearTimeout(timeoutId);
  }
}

app.get('/api/portal/account', requireVerifiedPortalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.json({
      walletBalance: 0,
      virtualAccounts: [],
      transactions: [],
      pricing: adminPricing,
    });
    return;
  }

  // Always fetch live wallet balance & ledger directly from Cloud Firestore first (Single Source of Truth)
  try {
    await hydrateUserWalletFromCloud(authUser, true);
  } catch (err) {
    console.error('Failed to hydrate live wallet from Cloud Firestore:', err);
  }

  const missingLiveBankName =
    authUser.virtualAccounts.length > 0 && !authUser.virtualAccounts[0]?.bankAccountName;
  const forceSync =
    String(req.query?.sync || '') === '1' ||
    String(req.query?.sync || '') === 'true' ||
    missingLiveBankName;
  const syncResult = await reconcileUserWithPaystack(authUser, forceSync);

  // Re-fetch live snapshot if any new Paystack credit was committed
  if (syncResult.newlyCreditedCount > 0) {
    try {
      await hydrateUserWalletFromCloud(authUser, true);
    } catch {
      // Keep latest atomic balance already applied
    }
  }

  // Hydrate persistent cloud profile (name, gender, DOB, state, LGA, Firebase Storage passport URL)
  let cloudProfile: {
    fullName: string;
    gender: '' | 'Male' | 'Female';
    dateOfBirth: string;
    state: string;
    lga: string;
    passportUrl: string;
    passportStoragePath: string;
    updatedAt?: string;
  } | null = null;
  try {
    const { getCloudUserProfile } = await loadCloudProfile();
    const fetched = await getCloudUserProfile(authUser.id);
    if (fetched) {
      cloudProfile = fetched;
      if (fetched.fullName && fetched.fullName !== authUser.name) {
        authUser.name = fetched.fullName;
        syncAgentFromUser(authUser);
      }
    }
  } catch (err) {
    console.warn('Could not load cloud profile for account:', err);
  }

  res.json({
    user: {
      id: authUser.id,
      name: cloudProfile?.fullName || authUser.name,
      username: authUser.username,
      email: authUser.email,
      phone: authUser.phone,
      hasTransactionPin: userHasTransactionPin(authUser),
      gender: cloudProfile?.gender || '',
      dateOfBirth: cloudProfile?.dateOfBirth || '',
      state: cloudProfile?.state || '',
      lga: cloudProfile?.lga || '',
      passportUrl: cloudProfile?.passportUrl || '',
      passportStoragePath: cloudProfile?.passportStoragePath || '',
    },
    walletBalance: authUser.walletBalance,
    virtualAccounts: authUser.virtualAccounts.map((acc) => ({
      ...acc,
      accountName: normalizeVirtualAccountName(
        acc.bankAccountName || acc.accountName,
        authUser.name,
        authUser.username
      ),
    })),
    transactions: authUser.transactions,
    pricing: adminPricing,
    sync: syncResult,
  });
});

app.put('/api/portal/profile', requireVerifiedPortalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ ok: false, error: 'Please sign in to update your profile.' });
    return;
  }

  const rawFullName = String(req.body?.fullName || req.body?.name || '').trim().slice(0, 120);
  if (rawFullName.length < 2) {
    res.status(400).json({ ok: false, error: 'Please enter your full name (at least 2 characters).' });
    return;
  }

  const rawGender = String(req.body?.gender || '').trim();
  const gender: '' | 'Male' | 'Female' =
    rawGender === 'Male' || rawGender === 'Female' ? rawGender : '';

  const rawDob = String(req.body?.dateOfBirth || '').trim();
  if (rawDob && !/^\d{4}-\d{2}-\d{2}$/.test(rawDob)) {
    res.status(400).json({ ok: false, error: 'Date of birth must be in YYYY-MM-DD format.' });
    return;
  }

  const state = String(req.body?.state || '').trim().slice(0, 64);
  const lga = String(req.body?.lga || '').trim().slice(0, 80);
  const rawPassportUrl = String(req.body?.passportUrl || '').trim();
  const rawPassportStoragePath = String(req.body?.passportStoragePath || '').trim();

  if (
    rawPassportUrl &&
    !/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//.test(rawPassportUrl)
  ) {
    res.status(400).json({
      ok: false,
      error: 'Passport photo must be uploaded to Firebase Storage.',
    });
    return;
  }

  try {
    const { saveCloudUserProfile } = await loadCloudProfile();
    const saved = await saveCloudUserProfile(authUser.id, {
      fullName: rawFullName,
      gender,
      dateOfBirth: rawDob,
      state,
      lga,
      passportUrl: rawPassportUrl,
      passportStoragePath: rawPassportUrl ? rawPassportStoragePath : '',
    });

    authUser.name = saved.fullName;
    syncAgentFromUser(authUser);
    savePortalState();

    res.json({
      ok: true,
      profile: saved,
      user: {
        id: authUser.id,
        name: saved.fullName,
        username: authUser.username,
        email: authUser.email,
        phone: authUser.phone,
        hasTransactionPin: userHasTransactionPin(authUser),
        gender: saved.gender,
        dateOfBirth: saved.dateOfBirth,
        state: saved.state,
        lga: saved.lga,
        passportUrl: saved.passportUrl,
        passportStoragePath: saved.passportStoragePath,
      },
    });
  } catch (err) {
    console.error('Failed to save user profile to Cloud Firestore:', err);
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to save profile settings. Please try again.',
    });
  }
});

app.post('/api/paystack/sync', requireVerifiedPortalAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to refresh your wallet balance.' });
    return;
  }

  try {
    await hydrateUserWalletFromCloud(authUser, true);
  } catch (err) {
    console.error('Failed to hydrate wallet before Paystack sync:', err);
  }

  const syncResult = await reconcileUserWithPaystack(authUser, true);
  try {
    await hydrateUserWalletFromCloud(authUser, true);
  } catch {
    // Keep latest atomic balance already applied
  }

  res.json({
    ok: true,
    walletBalance: authUser.walletBalance,
    virtualAccounts: authUser.virtualAccounts.map((acc) => ({
      ...acc,
      accountName: normalizeVirtualAccountName(
        acc.bankAccountName || acc.accountName,
        authUser.name,
        authUser.username
      ),
    })),
    transactions: authUser.transactions,
    newlyCreditedCount: syncResult.newlyCreditedCount,
    newlyCreditedAmount: syncResult.newlyCreditedAmount,
    message:
      syncResult.newlyCreditedCount > 0
        ? `₦${syncResult.newlyCreditedAmount.toLocaleString()} credited to your wallet!`
        : 'Wallet balance is up to date.',
  });
});

// ============================================================================
// Live Paystack Payment Gateway & Dedicated Virtual Account Endpoints
// ============================================================================
app.get('/api/paystack/status', (_req, res) => {
  const secretKey = getPaystackSecretKey();
  const configured = Boolean(secretKey);
  const environment = secretKey
    ? secretKey.includes('_live_')
      ? 'live'
      : 'test'
    : 'unconfigured';

  res.json({
    provider: 'Paystack',
    configured,
    environment,
    keyType: secretKey
      ? secretKey.startsWith('rk_')
        ? 'Restricted Key'
        : 'Secret Key'
      : 'Not Configured',
  });
});

app.post('/api/paystack/init-payment', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    const rawAmount = Number(req.body?.amount);
    const customerName = authUser?.name || String(req.body?.customerName || '3X Hub User').trim().slice(0, 100);
    const customerEmail = authUser?.email || String(req.body?.customerEmail || '').trim().toLowerCase().slice(0, 120);

    if (!Number.isFinite(rawAmount) || rawAmount < 500 || rawAmount > 10000000) {
      res.status(400).json({ error: 'Amount must be between ₦500 and ₦10,000,000.' });
      return;
    }

    if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      res.status(400).json({ error: 'A valid customer email is required.' });
      return;
    }

    const secretKey = getPaystackSecretKey();
    if (!secretKey) {
      res.status(503).json({
        error: 'Live Paystack gateway is not configured yet. Please add PAYSTACK_SECRET_KEY in Settings → Secrets.',
      });
      return;
    }

    const reference = `A3-PSTK-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const rawOrigin = String(req.headers.origin || '').trim();
    const rawReferer = String(req.headers.referer || '').trim();
    const envAppUrl = process.env.APP_URL?.trim() || '';
    let callbackUrl: string | undefined;
    const candidateBase = rawOrigin || rawReferer || envAppUrl;
    if (candidateBase) {
      try {
        const parsedBase = new URL(candidateBase);
        const isSafeOrigin =
          parsedBase.protocol === 'https:' ||
          (parsedBase.protocol === 'http:' &&
            (parsedBase.hostname === 'localhost' || parsedBase.hostname === '127.0.0.1'));
        if (isSafeOrigin) {
          callbackUrl = `${parsedBase.origin}/dashboard`;
        }
      } catch {
        callbackUrl = undefined;
      }
    }

    const usernameLabel = formatPaystackUsernameLabel(authUser?.username, customerName);
    const primaryDva = authUser?.virtualAccounts?.[0];
    const formattedAccountName = (
      primaryDva?.bankAccountName ||
      primaryDva?.accountName ||
      customerName
    )
      .trim()
      .toUpperCase();

    const response = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: customerEmail,
        amount: Math.round(rawAmount * 100), // Paystack expects kobo
        reference,
        currency: 'NGN',
        channels: ['card', 'bank', 'ussd', 'bank_transfer'],
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        metadata: {
          userId: authUser?.id || '',
          username: authUser?.username || usernameLabel,
          email: customerEmail,
          customerName,
          accountName: formattedAccountName,
          portal: '3X Hub',
          custom_fields: [
            {
              display_name: 'Account Name',
              variable_name: 'account_name',
              value: formattedAccountName,
            },
            {
              display_name: 'Username',
              variable_name: 'username',
              value: usernameLabel,
            },
          ],
        },
      }),
    });

    const data = (await response.json()) as {
      status?: boolean;
      message?: string;
      data?: {
        authorization_url?: string;
        access_code?: string;
        reference?: string;
      };
    };

    if (response.ok && data?.status && data.data?.authorization_url) {
      let authUrl: string | null = null;
      try {
        const parsedAuthUrl = new URL(data.data.authorization_url);
        if (
          parsedAuthUrl.protocol === 'https:' &&
          (parsedAuthUrl.hostname === 'checkout.paystack.com' ||
            parsedAuthUrl.hostname.endsWith('.paystack.com'))
        ) {
          authUrl = parsedAuthUrl.toString();
        }
      } catch {
        authUrl = null;
      }

      if (!authUrl) {
        res.status(502).json({
          error: 'Paystack returned an invalid checkout URL. Please try again.',
        });
        return;
      }

      res.json({
        mode: secretKey.includes('_live_') ? 'live_api' : 'test_api',
        reference: data.data.reference || reference,
        accessCode: data.data.access_code || null,
        authorizationUrl: authUrl,
        amount: rawAmount,
        accountName: formattedAccountName,
      });
      return;
    }

    res.status(502).json({
      error: data?.message || 'Paystack rejected transaction initialization. Verify PAYSTACK_SECRET_KEY permissions.',
    });
  } catch (err) {
    console.error('Paystack init-payment error:', err);
    res.status(500).json({ error: 'Unable to initialize live Paystack transaction.' });
  }
});

const handlePaystackVerifyTransaction = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    const reference = String(
      req.query?.reference ?? req.query?.trxref ?? req.body?.reference ?? ''
    ).trim();

    if (!reference || !/^[A-Za-z0-9_-]{6,80}$/.test(reference)) {
      res.status(400).json({ error: 'A valid Paystack transaction reference is required.' });
      return;
    }

    const secretKey = getPaystackSecretKey();
    if (!secretKey) {
      res.status(503).json({
        verified: false,
        error: 'Live Paystack gateway is not configured yet. Please add PAYSTACK_SECRET_KEY in Settings → Secrets.',
      });
      return;
    }

    const response = await fetch(
      `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${secretKey}`,
        },
      }
    );

    const data = (await response.json()) as {
      status?: boolean;
      message?: string;
      data?: {
        status?: string;
        amount?: number;
        reference?: string;
        channel?: string;
        paid_at?: string;
        customer?: { email?: string };
        metadata?: { userId?: string; email?: string };
      };
    };

    if (!response.ok || !data?.status || !data.data) {
      res.status(400).json({
        verified: false,
        error: data?.message || 'Transaction not yet confirmed on Paystack.',
      });
      return;
    }

    const isPaid = data.data.status === 'success';
    if (!isPaid) {
      res.status(400).json({
        verified: false,
        paymentStatus: (data.data.status || 'pending').toUpperCase(),
        error: `Paystack transaction status is "${data.data.status || 'pending'}". Please complete payment on Paystack first.`,
      });
      return;
    }

    const paystackEmail = String(
      data.data.customer?.email || data.data.metadata?.email || ''
    )
      .trim()
      .toLowerCase();
    const metaUserId = String(data.data.metadata?.userId || '').trim();
    if (authUser) {
      const emailMatches = !paystackEmail || paystackEmail === authUser.email.toLowerCase();
      const userIdMatches = Boolean(metaUserId && metaUserId === authUser.id);
      if (!emailMatches && !userIdMatches) {
        res.status(403).json({
          verified: false,
          error: 'This payment reference belongs to a different account.',
        });
        return;
      }
    }

    const verifiedRef = data.data.reference || reference;
    const rawChannel = String(data.data.channel || 'checkout').trim().toUpperCase();

    let creditResult: Awaited<ReturnType<typeof creditUserWalletIdempotent>> | null = null;
    if (authUser) {
      creditResult = await creditUserWalletIdempotent({
        userRecord: authUser,
        reference: verifiedRef,
        amountKobo: Number(data.data.amount || 0),
        channel: data.data.channel,
        paidAt: data.data.paid_at,
        source: 'verify',
      });
    }

    const grossAmount =
      creditResult?.grossAmountNgn ?? Math.round(Number(data.data.amount || 0)) / 100;
    const fundingFee =
      creditResult?.feeNgn ?? Math.round(grossAmount * WALLET_FUNDING_FEE_RATE * 100) / 100;
    const amountPaid =
      creditResult?.amountNgn ?? Math.round((grossAmount - fundingFee) * 100) / 100;
    const paymentMethod = creditResult?.paymentMethod || `PAYSTACK_${rawChannel}`;

    res.json({
      verified: true,
      alreadyCredited: creditResult?.alreadyCredited ?? false,
      paymentStatus: 'SUCCESS',
      grossAmount,
      fundingFee,
      feePercent: 1,
      amountPaid,
      reference: verifiedRef,
      paymentMethod,
      channel: rawChannel,
      paidOn: data.data.paid_at || new Date().toISOString(),
      customerName: authUser?.name || '3X Hub User',
      customerEmail: authUser?.email || paystackEmail || '',
      walletBalance: authUser?.walletBalance ?? 0,
      transaction: creditResult?.transaction ?? null,
    });
  } catch (err) {
    console.error('Paystack verify error:', err);
    res.status(500).json({ error: 'Unable to verify Paystack transaction.' });
  }
};

app.get('/api/paystack/verify', requireVerifiedPortalAuth, handlePaystackVerifyTransaction);
app.post('/api/paystack/verify', requireVerifiedPortalAuth, handlePaystackVerifyTransaction);
app.post('/api/paystack/verify-payment', requireVerifiedPortalAuth, handlePaystackVerifyTransaction);

const handleDedicatedVirtualAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;

    // Enforce strictly one dedicated bank account per user (one account, one bank)
    if (authUser && authUser.virtualAccounts.length > 0) {
      const primaryAccount = authUser.virtualAccounts[0];
      if (authUser.virtualAccounts.length > 1) {
        authUser.virtualAccounts = [primaryAccount];
        syncAgentFromUser(authUser);
        savePortalState();
      }
      res.status(409).json({
        alreadyExists: true,
        error:
          'You have already generated your dedicated bank account. Only one bank account is allowed per user.',
        accounts: [primaryAccount],
      });
      return;
    }

    const customerName = authUser?.name || String(req.body?.customerName || '').trim().slice(0, 100);
    const customerEmail = authUser?.email || String(req.body?.customerEmail || '').trim().toLowerCase().slice(0, 120);
    const kycType = String(req.body?.kycType || '').trim().toLowerCase();
    const kycNumber = String(req.body?.kycNumber || '').replace(/\s+/g, '').trim();

    if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      res.status(400).json({ error: 'A valid user email is required.' });
      return;
    }

    if (kycType !== 'bvn' && kycType !== 'nin') {
      res.status(400).json({ error: 'Please choose BVN or NIN to generate your virtual account number.' });
      return;
    }

    if (!/^\d{11}$/.test(kycNumber)) {
      res.status(400).json({
        error: `Please enter a valid 11-digit ${kycType.toUpperCase()} number to generate your account number.`,
      });
      return;
    }

    const secretKey = getPaystackSecretKey();
    if (!secretKey) {
      res.status(503).json({
        error: 'Live Paystack gateway is not configured yet. Add PAYSTACK_SECRET_KEY in Settings → Secrets to assign Dedicated Virtual Accounts.',
      });
      return;
    }

    const nameParts = customerName.split(/\s+/).filter(Boolean);
    const legalFirstName = nameParts[0] || '3X';
    const legalLastName = nameParts.slice(1).join(' ') || nameParts[0] || 'Hub';
    const legalFullName = `${legalFirstName} ${legalLastName}`.trim().toUpperCase();
    const maskedKyc = `${kycNumber.slice(0, 3)}*****${kycNumber.slice(-3)}`;

    const customerRes = await fetch(`${PAYSTACK_BASE_URL}/customer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: customerEmail,
        first_name: legalFirstName,
        last_name: legalLastName,
        ...(authUser?.phone ? { phone: authUser.phone } : {}),
        metadata: {
          userId: authUser?.id || '',
          username: authUser?.username || '',
          full_name: legalFullName,
          kyc_type: kycType.toUpperCase(),
          kyc_masked: maskedKyc,
        },
      }),
    });

    const customerJson = (await customerRes.json()) as {
      status?: boolean;
      message?: string;
      data?: { customer_code?: string };
    };

    const customerCode = customerJson?.data?.customer_code;
    if (!customerRes.ok || !customerCode) {
      res.status(502).json({
        error: customerJson?.message || 'Unable to register customer profile on Paystack.',
      });
      return;
    }

    // Keep Paystack customer record synced with the user's real legal full name (not username/3XHUB)
    await fetch(`${PAYSTACK_BASE_URL}/customer/${encodeURIComponent(customerCode)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        first_name: legalFirstName,
        last_name: legalLastName,
        ...(authUser?.phone ? { phone: authUser.phone } : {}),
        metadata: {
          userId: authUser?.id || '',
          username: authUser?.username || '',
          full_name: legalFullName,
          kyc_type: kycType.toUpperCase(),
          kyc_masked: maskedKyc,
        },
      }),
    }).catch(() => null);

    // Submit BVN customer identification to Paystack when supported on the merchant account
    if (kycType === 'bvn') {
      await fetch(
        `${PAYSTACK_BASE_URL}/customer/${encodeURIComponent(customerCode)}/identification`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            country: 'NG',
            type: 'bvn',
            value: kycNumber,
            first_name: legalFirstName,
            last_name: legalLastName,
          }),
        }
      ).catch(() => null);
    }

    const dvaRes = await fetch(`${PAYSTACK_BASE_URL}/dedicated_account`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customer: customerCode,
        preferred_bank: 'titan-paystack',
        first_name: legalFirstName,
        last_name: legalLastName,
        ...(authUser?.phone ? { phone: authUser.phone } : {}),
      }),
    });

    const dvaJson = (await dvaRes.json()) as {
      status?: boolean;
      message?: string;
      data?: {
        bank?: { name?: string; id?: number; slug?: string };
        account_name?: string;
        account_number?: string;
      };
    };

    if (!dvaRes.ok || !dvaJson?.status || !dvaJson.data?.account_number) {
      res.status(502).json({
        error:
          dvaJson?.message ||
          'Paystack did not return a Dedicated Virtual Account. Ensure Dedicated Virtual Accounts are enabled on your live Paystack merchant dashboard.',
      });
      return;
    }

    const liveBankAccountName = String(dvaJson.data.account_name || '').trim() || undefined;
    const resolvedDisplayName = (liveBankAccountName || legalFullName).toUpperCase();
    const account: PortalVirtualAccount = {
      bankCode: String(dvaJson.data.bank?.slug || 'titan-paystack'),
      bankName: dvaJson.data.bank?.name || 'Paystack-Titan',
      accountNumber: dvaJson.data.account_number,
      accountName: resolvedDisplayName,
      ...(liveBankAccountName ? { bankAccountName: liveBankAccountName } : {}),
    };

    if (authUser) {
      authUser.virtualAccounts = [account];
      syncAgentFromUser(authUser);
      savePortalState();
    }

    res.json({
      mode: secretKey.includes('_live_') ? 'live_api' : 'test_api',
      customerCode,
      kycType: kycType.toUpperCase(),
      kycMasked: maskedKyc,
      accounts: [account],
    });
  } catch (err) {
    console.error('Paystack dedicated-account error:', err);
    res.status(500).json({ error: 'Unable to fetch live Paystack dedicated virtual account.' });
  }
};

app.post('/api/paystack/dedicated-account', requireVerifiedPortalAuth, handleDedicatedVirtualAccount);
app.post('/api/virtual-account', requireVerifiedPortalAuth, handleDedicatedVirtualAccount);

app.post('/api/paystack/webhook', async (req, res) => {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    res.status(503).json({ error: 'Paystack webhook secret is not configured.' });
    return;
  }

  const signature = String(req.headers['x-paystack-signature'] || '').trim();
  const capturedRaw = (req as Request & { rawBody?: Buffer }).rawBody;
  const rawBody =
    capturedRaw ||
    (Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : req.body && typeof req.body === 'object'
          ? Buffer.from(JSON.stringify(req.body), 'utf8')
          : null);

  if (!signature || !rawBody) {
    res.status(401).json({ error: 'Missing Paystack webhook signature.' });
    return;
  }

  const expectedSignature = crypto
    .createHmac('sha512', secretKey)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSignature, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
    return;
  }

  const event = req.body as {
    event?: string;
    data?: {
      status?: string;
      reference?: string;
      amount?: number;
      channel?: string;
      paid_at?: string;
      customer?: {
        email?: string;
        first_name?: string;
        last_name?: string;
        metadata?: { userId?: string };
      };
      metadata?: {
        userId?: string;
        email?: string;
        customerName?: string;
        receiver_account_number?: string;
      };
      authorization?: {
        channel?: string;
        receiver_bank_account_number?: string;
        account_number?: string;
      };
    };
  };

  let processed = false;
  let alreadyCredited = false;

  if (
    event?.event === 'charge.success' &&
    event.data &&
    (!event.data.status || event.data.status === 'success') &&
    Number(event.data.amount) > 0
  ) {
    const ref = String(event.data.reference || '').trim();
    const userId = event.data.metadata?.userId || event.data.customer?.metadata?.userId || '';
    const email = event.data.customer?.email || event.data.metadata?.email || '';
    const accountNumber =
      event.data.authorization?.receiver_bank_account_number ||
      event.data.metadata?.receiver_account_number ||
      event.data.authorization?.account_number ||
      '';
    const customerName =
      event.data.metadata?.customerName ||
      [event.data.customer?.first_name, event.data.customer?.last_name].filter(Boolean).join(' ');

    const matchedUser = findUserForPaystackEvent({
      userId,
      email,
      accountNumber,
      customerName,
    });

    if (matchedUser && ref) {
      const creditResult = await creditUserWalletIdempotent({
        userRecord: matchedUser,
        reference: ref,
        amountKobo: Number(event.data.amount),
        channel: event.data.channel || event.data.authorization?.channel || 'bank_transfer',
        paidAt: event.data.paid_at,
        source: 'webhook',
      });
      processed = creditResult.credited;
      alreadyCredited = creditResult.alreadyCredited;
    } else if (userId && ref) {
      // Cold-start serverless webhook fallback: credit directly in Cloud Firestore by userId!
      const grossAmountNgn = Math.round(Number(event.data.amount || 0)) / 100;
      const feeNgn = Math.round(grossAmountNgn * WALLET_FUNDING_FEE_RATE * 100) / 100;
      const netAmountNgn = Math.round((grossAmountNgn - feeNgn) * 100) / 100;
      if (netAmountNgn > 0) {
        const { atomicCreditCloudWallet } = await loadCloudWallet();
        const parsedPaidAtMs = event.data.paid_at ? Date.parse(event.data.paid_at) : NaN;
        const { description } = formatPaystackDepositLabel(
          event.data.channel || event.data.authorization?.channel || 'bank_transfer',
          'webhook'
        );
        const cloudRes = await atomicCreditCloudWallet({
          userId,
          amountNgn: netAmountNgn,
          reference: ref,
          serviceId: 'paystack_wallet',
          description: `${description} · 1% fee`,
          txKind: 'PAYSTACK_FUNDING',
          status: 'PAID',
          paystackReference: ref,
          paidAtMs: Number.isFinite(parsedPaidAtMs) ? parsedPaidAtMs : undefined,
        });
        processed = cloudRes.ok && !cloudRes.alreadyProcessed && !cloudRes.skippedPreReset;
        alreadyCredited = Boolean(cloudRes.alreadyProcessed || cloudRes.skippedPreReset);
      }
    }
  }

  res.status(200).json({ received: true, processed, alreadyCredited });
});

// ============================================================================
// NIN / BVN Identity Verification API Proxy (Backend-Only Secret Key)
// ============================================================================
const identityVerifyRateLimit = new Map<string, { count: number; resetAt: number }>();
const VERIFYPLATFORM_HOURLY_LIMIT = 60;
const VERIFYPLATFORM_STATUS_HOURLY_LIMIT = 300;
const VERIFYPLATFORM_RATE_WINDOW_MS = 60 * 60 * 1000;
const verifyPlatformCallTimestamps: number[] = [];
const verifyPlatformStatusCallTimestamps: number[] = [];

function pruneTimestamps(list: number[], now = Date.now()): void {
  const cutoff = now - VERIFYPLATFORM_RATE_WINDOW_MS;
  while (list.length > 0 && list[0] < cutoff) {
    list.shift();
  }
}

function recordVerifyPlatformCall(isStatusEndpoint = false): void {
  const now = Date.now();
  const target = isStatusEndpoint ? verifyPlatformStatusCallTimestamps : verifyPlatformCallTimestamps;
  pruneTimestamps(target, now);
  target.push(now);
}

function getVerifyPlatformRateLimitStatus(isStatusEndpoint = false): {
  limit: number;
  used: number;
  remaining: number;
  resetInSeconds: number;
} {
  const now = Date.now();
  const target = isStatusEndpoint ? verifyPlatformStatusCallTimestamps : verifyPlatformCallTimestamps;
  const limit = isStatusEndpoint ? VERIFYPLATFORM_STATUS_HOURLY_LIMIT : VERIFYPLATFORM_HOURLY_LIMIT;
  pruneTimestamps(target, now);
  const used = target.length;
  const remaining = Math.max(0, limit - used);
  const oldest = target[0];
  const resetInSeconds =
    oldest !== undefined ? Math.max(1, Math.ceil((oldest + VERIFYPLATFORM_RATE_WINDOW_MS - now) / 1000)) : 0;
  return {
    limit,
    used,
    remaining,
    resetInSeconds,
  };
}

function checkIdentityRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = identityVerifyRateLimit.get(key);
  if (entry && now < entry.resetAt) {
    if (entry.count >= VERIFYPLATFORM_HOURLY_LIMIT) return false;
    entry.count += 1;
    return true;
  }
  identityVerifyRateLimit.set(key, { count: 1, resetAt: now + VERIFYPLATFORM_RATE_WINDOW_MS });
  return true;
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // Block private & link-local IPv4 ranges (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16)
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match172 = /^172\.(\d+)\./.exec(host);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  return false;
}

type LiveIdentityVerifyType =
  | 'nin'
  | 'bvn'
  | 'nin_validation'
  | 'bvn_retrieve'
  | 'cac_basic'
  | 'cac_premium'
  | 'kyb_tin'
  | 'nuban_resolve'
  | 'nuban_banks'
  | 'face_match'
  | 'liveness';

interface LumiIdWebhookEventLog {
  id: string;
  event: string;
  reference: string;
  status: string;
  receivedAt: string;
}

const lumiIdWebhookLogs: LumiIdWebhookEventLog[] = [];

function getVerifyPlatformApiKey(): string {
  return process.env.VERIFYPLATFORM_API_KEY?.trim() || '';
}

function getIdentitySecretKey(): string {
  return (
    process.env.LUMIID_API_KEY?.trim() ||
    process.env.IDENTITY_API_SECRET_KEY?.trim() ||
    ''
  );
}

function getDynamicSellingPrice(pricingId: string, fallbackFee: number): number {
  const found = adminPricing.find((p) => p.id === pricingId);
  if (found && Number.isFinite(found.userPrice) && found.userPrice >= 0) {
    return Math.round(found.userPrice);
  }
  return fallbackFee;
}

const SENSITIVE_DEBUG_KEY_RE = /(api_?key|secret|token|password|passwd|authorization|cookie|private_?key)/i;

function sanitizePdfBase64(raw: unknown, requirePdfHeader = false): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return null;

  // Strip single or duplicate/stacked data URI prefixes cleanly (e.g. data:application/pdf;base64,data:application/pdf;base64,...)
  let hadPdfDataPrefix = false;
  while (/^data:[^;,]+(?:;[^;,]+)*;base64,/i.test(cleaned)) {
    if (/^data:application\/pdf/i.test(cleaned)) {
      hadPdfDataPrefix = true;
    }
    cleaned = cleaned.replace(/^data:[^;,]+(?:;[^;,]+)*;base64,/i, '').trim();
  }

  // Handle PHP JSON-escaped slashes, whitespace, and URL-safe base64 variants
  cleaned = cleaned
    .replace(/\\\//g, '/')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  if (cleaned.length < 64 || cleaned.length > 15_000_000) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) return null;
  const mod = cleaned.length % 4;
  if (mod === 2) cleaned += '==';
  else if (mod === 3) cleaned += '=';
  else if (mod === 1) return null;

  if (requirePdfHeader && !hadPdfDataPrefix) {
    try {
      const head = Buffer.from(cleaned.slice(0, 256), 'base64');
      if (!head.includes(Buffer.from('%PDF-'))) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return cleaned;
}

function sanitizeExternalPdfUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\\\//g, '/');
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // Upgrade http -> https strictly for allowlisted Verifyplatform PDF hosts
    if (
      parsed.protocol === 'http:' &&
      (host === 'verifyplatform.com' || host.endsWith('.verifyplatform.com'))
    ) {
      parsed.protocol = 'https:';
    }
    if (parsed.protocol !== 'https:') return null;
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function isAllowlistedVerifyPlatformPdfUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return host === 'verifyplatform.com' || host.endsWith('.verifyplatform.com');
  } catch {
    return false;
  }
}

async function maybeFetchPdfBase64FromAllowlistedUrl(pdfUrl: string | null): Promise<string | null> {
  if (!pdfUrl || !isAllowlistedVerifyPlatformPdfUrl(pdfUrl)) return null;
  let fetchUrl = pdfUrl;
  try {
    const parsed = new URL(pdfUrl);
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
      fetchUrl = parsed.toString();
    }
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(fetchUrl, {
      method: 'GET',
      headers: { Accept: 'application/pdf,application/octet-stream,*/*' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 64 || buf.length > 15_000_000) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('pdf') && !buf.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
      return null;
    }
    return sanitizePdfBase64(buf.toString('base64'), false);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ExtractedVerifyPlatformSlip {
  pdfBase64: string | null;
  pdfUrl: string | null;
  detectedField: string | null;
  topLevelKeys: string[];
  responseKeys: string[];
}

function collectSanitizedResponseKeys(payload: Record<string, unknown>): {
  topLevelKeys: string[];
  responseKeys: string[];
} {
  const topLevelKeys = Object.keys(payload).filter((k) => !SENSITIVE_DEBUG_KEY_RE.test(k));
  const responseKeys = [...topLevelKeys];
  for (const nestedKey of ['data', 'result', 'user_data', 'response', 'slip_data']) {
    const nested = payload[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      for (const childKey of Object.keys(nested as Record<string, unknown>)) {
        if (!SENSITIVE_DEBUG_KEY_RE.test(childKey)) {
          responseKeys.push(`${nestedKey}.${childKey}`);
        }
      }
    }
  }
  return {
    topLevelKeys: topLevelKeys.slice(0, 40),
    responseKeys: responseKeys.slice(0, 80),
  };
}

function extractSlipFromVerifyPlatformResponse(
  payload: Record<string, unknown>
): ExtractedVerifyPlatformSlip {
  const asObj = (val: unknown): Record<string, unknown> | null =>
    val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;

  const nestedData = asObj(payload.data);
  const nestedResult = asObj(payload.result);
  const nestedUser = asObj(payload.user_data);
  const nestedResponse = asObj(payload.response);
  const nestedSlipData = asObj(payload.slip_data);

  const { topLevelKeys, responseKeys } = collectSanitizedResponseKeys(payload);

  const namedBase64Candidates: Array<{ path: string; value: unknown; strictHeader: boolean }> = [
    { path: 'pdf_base64', value: payload.pdf_base64, strictHeader: false },
    { path: 'pdfBase64', value: payload.pdfBase64, strictHeader: false },
    { path: 'slip_base64', value: payload.slip_base64, strictHeader: false },
    { path: 'slipBase64', value: payload.slipBase64, strictHeader: false },
    { path: 'slip_pdf', value: payload.slip_pdf, strictHeader: false },
    { path: 'slipPdf', value: payload.slipPdf, strictHeader: false },
    { path: 'pdf', value: payload.pdf, strictHeader: false },
    { path: 'slip', value: payload.slip, strictHeader: true },
    { path: 'document_base64', value: payload.document_base64, strictHeader: false },
    { path: 'file_base64', value: payload.file_base64, strictHeader: false },
    { path: 'bvn_slip', value: payload.bvn_slip, strictHeader: true },
    { path: 'bvn_pdf', value: payload.bvn_pdf, strictHeader: false },
    { path: 'report_pdf', value: payload.report_pdf, strictHeader: false },
    { path: 'pdf_report', value: payload.pdf_report, strictHeader: false },
    { path: 'document', value: payload.document, strictHeader: true },
    { path: 'file', value: payload.file, strictHeader: true },
    { path: 'data.pdf_base64', value: nestedData?.pdf_base64, strictHeader: false },
    { path: 'data.pdfBase64', value: nestedData?.pdfBase64, strictHeader: false },
    { path: 'data.slip_base64', value: nestedData?.slip_base64, strictHeader: false },
    { path: 'data.slipBase64', value: nestedData?.slipBase64, strictHeader: false },
    { path: 'data.slip_pdf', value: nestedData?.slip_pdf, strictHeader: false },
    { path: 'data.slipPdf', value: nestedData?.slipPdf, strictHeader: false },
    { path: 'data.bvn_slip', value: nestedData?.bvn_slip, strictHeader: true },
    { path: 'data.bvn_pdf', value: nestedData?.bvn_pdf, strictHeader: false },
    { path: 'data.report_pdf', value: nestedData?.report_pdf, strictHeader: false },
    { path: 'data.pdf', value: nestedData?.pdf, strictHeader: false },
    { path: 'data.slip', value: nestedData?.slip, strictHeader: true },
    { path: 'data.document', value: nestedData?.document, strictHeader: true },
    { path: 'data.file', value: nestedData?.file, strictHeader: true },
    { path: 'data.file_base64', value: nestedData?.file_base64, strictHeader: false },
    { path: 'result.pdf_base64', value: nestedResult?.pdf_base64, strictHeader: false },
    { path: 'result.pdfBase64', value: nestedResult?.pdfBase64, strictHeader: false },
    { path: 'result.slip_base64', value: nestedResult?.slip_base64, strictHeader: false },
    { path: 'result.slip_pdf', value: nestedResult?.slip_pdf, strictHeader: false },
    { path: 'result.bvn_slip', value: nestedResult?.bvn_slip, strictHeader: true },
    { path: 'result.report_pdf', value: nestedResult?.report_pdf, strictHeader: false },
    { path: 'result.pdf', value: nestedResult?.pdf, strictHeader: false },
    { path: 'result.slip', value: nestedResult?.slip, strictHeader: true },
    { path: 'user_data.pdf_base64', value: nestedUser?.pdf_base64, strictHeader: false },
    { path: 'user_data.pdfBase64', value: nestedUser?.pdfBase64, strictHeader: false },
    { path: 'user_data.slip_base64', value: nestedUser?.slip_base64, strictHeader: false },
    { path: 'user_data.pdf', value: nestedUser?.pdf, strictHeader: false },
    { path: 'user_data.slip', value: nestedUser?.slip, strictHeader: true },
    { path: 'response.pdf_base64', value: nestedResponse?.pdf_base64, strictHeader: false },
    { path: 'response.pdfBase64', value: nestedResponse?.pdfBase64, strictHeader: false },
    { path: 'response.slip_base64', value: nestedResponse?.slip_base64, strictHeader: false },
    { path: 'response.pdf', value: nestedResponse?.pdf, strictHeader: false },
    { path: 'response.slip', value: nestedResponse?.slip, strictHeader: true },
    { path: 'slip_data.pdf_base64', value: nestedSlipData?.pdf_base64, strictHeader: false },
    { path: 'slip_data.pdf', value: nestedSlipData?.pdf, strictHeader: false },
    { path: 'slip_data.slip', value: nestedSlipData?.slip, strictHeader: true },
  ];

  const namedUrlCandidates: Array<{ path: string; value: unknown }> = [
    { path: 'pdf_url', value: payload.pdf_url },
    { path: 'pdfUrl', value: payload.pdfUrl },
    { path: 'slip_url', value: payload.slip_url },
    { path: 'slipUrl', value: payload.slipUrl },
    { path: 'bvn_slip_url', value: payload.bvn_slip_url },
    { path: 'report_url', value: payload.report_url },
    { path: 'download_url', value: payload.download_url },
    { path: 'downloadUrl', value: payload.downloadUrl },
    { path: 'file_url', value: payload.file_url },
    { path: 'fileUrl', value: payload.fileUrl },
    { path: 'pdf', value: payload.pdf },
    { path: 'slip', value: payload.slip },
    { path: 'document', value: payload.document },
    { path: 'data.pdf_url', value: nestedData?.pdf_url },
    { path: 'data.pdfUrl', value: nestedData?.pdfUrl },
    { path: 'data.slip_url', value: nestedData?.slip_url },
    { path: 'data.slipUrl', value: nestedData?.slipUrl },
    { path: 'data.bvn_slip_url', value: nestedData?.bvn_slip_url },
    { path: 'data.report_url', value: nestedData?.report_url },
    { path: 'data.download_url', value: nestedData?.download_url },
    { path: 'data.pdf', value: nestedData?.pdf },
    { path: 'data.slip', value: nestedData?.slip },
    { path: 'result.pdf_url', value: nestedResult?.pdf_url },
    { path: 'result.pdfUrl', value: nestedResult?.pdfUrl },
    { path: 'result.slip_url', value: nestedResult?.slip_url },
    { path: 'result.report_url', value: nestedResult?.report_url },
    { path: 'result.download_url', value: nestedResult?.download_url },
    { path: 'result.pdf', value: nestedResult?.pdf },
    { path: 'result.slip', value: nestedResult?.slip },
    { path: 'user_data.pdf_url', value: nestedUser?.pdf_url },
    { path: 'user_data.slip_url', value: nestedUser?.slip_url },
    { path: 'response.pdf_url', value: nestedResponse?.pdf_url },
    { path: 'slip_data.pdf_url', value: nestedSlipData?.pdf_url },
  ];

  let pdfBase64: string | null = null;
  let pdfUrl: string | null = null;
  let detectedField: string | null = null;

  for (const candidate of namedBase64Candidates) {
    const clean = sanitizePdfBase64(candidate.value, candidate.strictHeader);
    if (clean) {
      pdfBase64 = clean;
      detectedField = candidate.path;
      break;
    }
  }

  for (const candidate of namedUrlCandidates) {
    const cleanUrl = sanitizeExternalPdfUrl(candidate.value);
    if (cleanUrl) {
      pdfUrl = cleanUrl;
      if (!detectedField) detectedField = candidate.path;
      break;
    }
  }

  // Deep fallback scan (up to depth 3) for any unexpected key containing a PDF magic base64 string (JVBERi / data:application/pdf)
  if (!pdfBase64) {
    const scanForPdf = (node: unknown, prefix: string, depth: number): { value: string; path: string } | null => {
      if (depth > 3 || !node || typeof node !== 'object' || Array.isArray(node)) return null;
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        if (SENSITIVE_DEBUG_KEY_RE.test(key)) continue;
        if (/^(photo|image|avatar|passport|signature|portrait|selfie)$/i.test(key)) continue;
        const nextPath = prefix ? `${prefix}.${key}` : key;
        if (typeof val === 'string') {
          const clean = sanitizePdfBase64(val, true);
          if (clean) return { value: clean, path: nextPath };
        } else if (val && typeof val === 'object' && !Array.isArray(val)) {
          const nestedHit = scanForPdf(val, nextPath, depth + 1);
          if (nestedHit) return nestedHit;
        }
      }
      return null;
    };
    const deepHit = scanForPdf(payload, '', 0);
    if (deepHit) {
      pdfBase64 = deepHit.value;
      detectedField = deepHit.path;
    }
  }

  return {
    pdfBase64,
    pdfUrl,
    detectedField,
    topLevelKeys,
    responseKeys,
  };
}

function extractPdfBase64FromResponse(payload: Record<string, unknown>): string | null {
  return extractSlipFromVerifyPlatformResponse(payload).pdfBase64;
}

function extractSanitizedUserDataMap(payload: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const sources: Array<Record<string, unknown>> = [];
  for (const key of ['user_data', 'data', 'result']) {
    const candidate = payload[key];
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      sources.push(candidate as Record<string, unknown>);
    }
  }
  sources.push(payload);

  const skipKeys = new Set([
    'status',
    'success',
    'message',
    'error',
    'detail',
    'response_code',
    'refunded',
    'pdf_base64',
    'pdfBase64',
    'slip_base64',
    'slipBase64',
    'slip_pdf',
    'slipPdf',
    'pdf',
    'slip',
    'pdf_url',
    'pdfUrl',
    'slip_url',
    'slipUrl',
    'photo',
    'image',
    'avatar',
    'passport',
    'signature',
    'user_data',
    'data',
    'result',
    'response',
  ]);

  for (const src of sources) {
    for (const [k, v] of Object.entries(src)) {
      if (skipKeys.has(k) || SENSITIVE_DEBUG_KEY_RE.test(k)) continue;
      if (v === null || v === undefined) continue;
      if (typeof v === 'object') continue;
      const strVal = String(v).trim();
      if (!strVal || strVal.length > 320) continue;
      if (/^data:|^JVBERi|^\/9j\/|^iVBORw0KGgo/i.test(strVal)) continue;
      if (!(k in out)) {
        out[k] = strVal;
      }
      if (Object.keys(out).length >= 30) return out;
    }
  }
  return out;
}

function isVerifyPlatformCallSuccessful(
  vpResult: { ok: boolean; httpStatus: number },
  vpJson: Record<string, unknown>,
  slipInfo: ExtractedVerifyPlatformSlip
): boolean {
  if (!vpResult.ok) return false;
  if (vpJson.success === false || vpJson.refunded === true) return false;

  const vpStatus = String(vpJson.status ?? '').trim().toLowerCase();
  if (['error', 'failed', 'fail', 'false', 'declined', 'rejected'].includes(vpStatus)) {
    return false;
  }

  const vpCode = String(vpJson.response_code ?? '').trim().toLowerCase();
  const hasSlip = Boolean(slipInfo.pdfBase64 || slipInfo.pdfUrl);
  if (vpCode && !['00', '0', '200', '201', 'success'].includes(vpCode) && !hasSlip) {
    return false;
  }

  if (
    vpJson.status === true ||
    vpJson.success === true ||
    ['success', 'ok', 'true', 'completed', 'verified'].includes(vpStatus)
  ) {
    return true;
  }

  if (hasSlip) return true;

  // Fallback for HTTP 200 JSON responses that omit `status` but carry `user_data` / `data` / `result`
  if (
    vpResult.httpStatus === 200 &&
    !vpJson.error &&
    ((vpJson.user_data && typeof vpJson.user_data === 'object') ||
      (vpJson.data && typeof vpJson.data === 'object') ||
      (vpJson.result && typeof vpJson.result === 'object'))
  ) {
    return true;
  }

  return false;
}

function sanitizeProviderTextForClient(input: unknown): string {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/https?:\/\/(?:www\.)?[a-z0-9.-]*verifyplatform\.com[^\s"'<>]*/gi, '')
    .replace(/VERIFYPLATFORM_API_KEY|LUMIID_API_KEY/gi, '3X Hub Gateway Key')
    .replace(/verify\s*platform(?:\.[a-z]{2,6})?/gi, '3X Hub')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeProviderUrlForClient(rawUrl: unknown): string {
  const url = String(rawUrl ?? '').trim();
  if (!url) return '';
  if (/verifyplatform\.com/i.test(url)) return '';
  return url;
}

function sanitizeProviderPayloadForClient(
  value: unknown,
  opts?: { transactionId?: string; reference?: string },
  depth = 0
): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return sanitizeProviderTextForClient(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeProviderPayloadForClient(item, opts, depth + 1));
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if ((k === 'download_url' || k === 'file_url' || k === 'pdf_url' || k === 'url') && typeof v === 'string') {
        if (/verifyplatform\.com/i.test(v)) {
          // Rewrite upstream download_url into our white-labeled authenticated backend proxy URL
          try {
            const parsed = new URL(v);
            const txId = parsed.searchParams.get('transaction_id') || opts?.transactionId || '';
            const field = parsed.searchParams.get('field') || String(rec.field || rec.key || rec.name || '');
            const ref = opts?.reference || parsed.searchParams.get('reference') || '';
            const qs = new URLSearchParams();
            if (txId) qs.set('transaction_id', txId);
            if (field) qs.set('field', field);
            if (ref) qs.set('reference', ref);
            out[k] = `/api/verify/file?${qs.toString()}`;
          } catch {
            out[k] = '';
          }
          continue;
        }
      }
      out[k] = sanitizeProviderPayloadForClient(v, opts, depth + 1);
    }
    return out;
  }
  return value;
}

function mapLookupResponseCodeTo3XHub(code: string, fallbackRaw?: string): {
  title: string;
  message: string;
  httpStatus: number;
} {
  switch (String(code || '').trim()) {
    case '00':
      return {
        title: 'Verification Successful',
        message: 'Record verified successfully via 3X Hub.',
        httpStatus: 200,
      };
    case '01':
      return {
        title: 'No Record Found',
        message: 'No matching record was found for the details entered.',
        httpStatus: 200,
      };
    case '02':
      return {
        title: 'Request Could Not Be Completed',
        message: 'This 3X Hub lookup could not be completed and your wallet balance has been restored.',
        httpStatus: 502,
      };
    case '03':
      return {
        title: 'Service Temporarily Unavailable',
        message: 'This 3X Hub lookup service is currently switched off. No charge was deducted.',
        httpStatus: 503,
      };
    case '04':
      return {
        title: 'Service Temporarily Unavailable',
        message: '3X Hub Verification Service is temporarily unavailable. Please try again shortly.',
        httpStatus: 503,
      };
    case '05':
      return {
        title: 'Invalid Details Provided',
        message: sanitizeProviderTextForClient(fallbackRaw) || 'Invalid field value provided. Please check your input and try again.',
        httpStatus: 400,
      };
    case '06':
      return {
        title: 'Service Temporarily Unavailable',
        message: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
        httpStatus: 503,
      };
    case '07':
      return {
        title: 'Rate Limit Reached',
        message: '3X Hub hourly verification limit (60/hour) reached. Please wait a few minutes and try again.',
        httpStatus: 429,
      };
    case '08':
      return {
        title: 'Duplicate Request In Progress',
        message: 'A duplicate verification request for these details is already in progress. Please wait a moment.',
        httpStatus: 409,
      };
    case '09':
      return {
        title: 'Service Temporarily Unavailable',
        message: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
        httpStatus: 502,
      };
    default: {
      const cleaned = sanitizeProviderTextForClient(fallbackRaw);
      return {
        title: 'Verification Unavailable',
        message: cleaned || '3X Hub Verification Service is temporarily unavailable. Please try again later.',
        httpStatus: 502,
      };
    }
  }
}

async function callVerifyPlatform(
  endpointFile: string,
  payload: Record<string, unknown>,
  timeoutMs = 25000
): Promise<{
  ok: boolean;
  httpStatus: number;
  json: Record<string, unknown>;
  requestUrl: string;
  rawBody?: string;
  timedOut?: boolean;
  networkError?: boolean;
  retryAfterSeconds?: number;
}> {
  const apiKey = getVerifyPlatformApiKey().trim();
  const requestUrl = `${VERIFYPLATFORM_BASE_URL}/${endpointFile}`;
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 503,
      requestUrl,
      rawBody: '3X Hub verification gateway key is not configured.',
      json: {
        status: 'error',
        message: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
      },
    };
  }
  if (!/^[a-z0-9_]+\.php$/i.test(endpointFile)) {
    return {
      ok: false,
      httpStatus: 400,
      requestUrl,
      rawBody: 'Invalid 3X Hub verification endpoint.',
      json: { status: 'error', message: 'Invalid 3X Hub verification endpoint.' },
    };
  }

  // Respect Verifyplatform hourly limits: 60/hour for submissions, 300/hour for *_status.php checks
  const isCatalogListCall = endpointFile === 'lookup.php' && payload.service === 'list';
  const isStatusCheckCall = /_status\.php$/i.test(endpointFile);
  if (!isCatalogListCall) {
    const quota = getVerifyPlatformRateLimitStatus(isStatusCheckCall);
    if (quota.remaining <= 0) {
      return {
        ok: false,
        httpStatus: 429,
        requestUrl,
        retryAfterSeconds: quota.resetInSeconds || 60,
        json: {
          status: 'error',
          message: `3X Hub hourly verification rate limit (${quota.limit}/hour) reached. Please wait ${Math.max(1, Math.ceil((quota.resetInSeconds || 60) / 60))} minute(s) before continuing.`,
        },
      };
    }
    recordVerifyPlatformCall(isStatusCheckCall);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(requestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, application/pdf',
      },
      body: JSON.stringify({
        api_key: apiKey,
        ...payload,
      }),
      signal: controller.signal,
    });
    const retryAfterHeader = res.headers.get('retry-after');
    const parsedRetryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterSeconds =
      Number.isFinite(parsedRetryAfter) && parsedRetryAfter > 0
        ? Math.min(3600, Math.ceil(parsedRetryAfter))
        : res.status === 429
          ? 60
          : res.status === 503
            ? 15
            : undefined;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawBuf = Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
    let json: Record<string, unknown> = {};
    let rawBodySnippet: string | undefined;

    // Handle raw binary PDF responses directly if Verifyplatform streams application/pdf
    if (
      res.ok &&
      rawBuf.length >= 64 &&
      (contentType.includes('application/pdf') ||
        rawBuf.subarray(0, 8).toString('latin1').startsWith('%PDF-'))
    ) {
      json = {
        status: 'success',
        pdf_base64: rawBuf.toString('base64'),
        message: 'Verification completed successfully.',
      };
      rawBodySnippet = `[binary application/pdf ${rawBuf.length} bytes]`;
    } else if (rawBuf.length > 0) {
      const rawText = rawBuf.toString('utf8');
      rawBodySnippet = rawText.slice(0, 1500);
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          json = parsed as Record<string, unknown>;
        } else {
          json = { message: String(parsed) };
        }
      } catch {
        const snippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
        json = {
          status: 'error',
          message: snippet || `3X Hub verification returned non-JSON HTTP ${res.status} response.`,
        };
      }
    }
    const respStatus = String(json.status ?? '').trim().toLowerCase();
    const isExplicitErr =
      !res.ok ||
      json.success === false ||
      ['error', 'failed', 'fail', 'false', 'declined', 'rejected'].includes(respStatus);
    if (isExplicitErr) {
      const exactErr =
        String(json.message || json.error || json.detail || '').trim() ||
        `HTTP ${res.status} (status="${respStatus || 'empty'}")`;
      const isExpectedLookupMiss =
        (res.status >= 400 &&
          res.status < 500 &&
          res.status !== 401 &&
          res.status !== 403 &&
          res.status !== 429) ||
        /record\s*not\s*found|does\s*not\s*exist|no\s*(matching\s*)?record|not\s*found|invalid\s*(nin|bvn|phone)/i.test(
          exactErr
        );
      if (isExpectedLookupMiss) {
        console.warn(
          `[Verifyplatform Lookup Miss] endpoint=${endpointFile} http=${res.status} status=${respStatus || 'none'} message=${exactErr}`
        );
      } else {
        console.error(
          `[Verifyplatform ERROR] endpoint=${endpointFile} http=${res.status} status=${respStatus || 'none'} message=${exactErr}`
        );
      }
    }
    return {
      ok: res.ok,
      httpStatus: res.status,
      json,
      requestUrl,
      rawBody: rawBodySnippet,
      retryAfterSeconds,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      console.error(`[Verifyplatform ERROR] endpoint=${endpointFile} timed out after ${timeoutMs}ms`);
      return {
        ok: false,
        httpStatus: 504,
        requestUrl,
        rawBody: `Request timed out after ${timeoutMs}ms`,
        json: { status: 'error', message: '3X Hub verification request timed out.' },
        timedOut: true,
      };
    }
    const errMsg = err instanceof Error ? err.message : 'Network error';
    console.error(`[Verifyplatform ERROR] endpoint=${endpointFile} network failure: ${errMsg}`);
    return {
      ok: false,
      httpStatus: 502,
      requestUrl,
      rawBody: errMsg,
      json: { status: 'error', message: `Unable to reach 3X Hub verification service right now (${errMsg}).` },
      networkError: true,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function getLumiIdWebhookSecret(): string {
  return process.env.LUMIID_WEBHOOK_SECRET?.trim() || '';
}

function resolveIdentityEndpoint(
  type: LiveIdentityVerifyType,
  method?: 'nin' | 'phone' | 'bvn',
  slipType?: NinSlipOptionKey
): {
  url?: string;
  isLumiId?: boolean;
  error?: string;
} {
  const lumiBase = process.env.LUMIID_API_BASE_URL?.trim() || '';
  const genericBase = process.env.IDENTITY_API_BASE_URL?.trim() || '';
  const hasLumiKey = Boolean(process.env.LUMIID_API_KEY?.trim());
  const rawBaseUrl = hasLumiKey
    ? lumiBase || 'https://api.lumiid.com'
    : lumiBase || genericBase || 'https://api.lumiid.com';

  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBaseUrl);
  } catch {
    return { error: 'LUMIID_API_BASE_URL / IDENTITY_API_BASE_URL is not a valid HTTPS URL.' };
  }

  if (parsedBase.protocol !== 'https:' || isBlockedHost(parsedBase.hostname)) {
    return { error: 'Identity provider base URL must be a public HTTPS endpoint.' };
  }

  const isLumiId = parsedBase.hostname.toLowerCase().includes('lumiid.com');
  const isPremiumNin = slipType === 'premium_slip' || slipType === 'standard_slip';

  let rawPath = '/v1/ng/nin-basic/';
  if (type === 'nin' || type === 'nin_validation') {
    if (method === 'phone') {
      rawPath =
        process.env.IDENTITY_NIN_PHONE_PATH?.trim() ||
        process.env.IDENTITY_NIN_PATH?.trim() ||
        '/v1/ng/nin-basic/';
    } else if (type === 'nin' && isPremiumNin) {
      rawPath =
        process.env.IDENTITY_NIN_PREMIUM_PATH?.trim() ||
        (isLumiId ? '/v1/ng/nin-premium/' : process.env.IDENTITY_NIN_PATH?.trim() || '/v1/ng/nin-premium/');
    } else {
      rawPath = process.env.IDENTITY_NIN_PATH?.trim() || '/v1/ng/nin-basic/';
    }
  } else if (type === 'bvn' || type === 'bvn_retrieve') {
    rawPath =
      method === 'phone'
        ? process.env.IDENTITY_BVN_PHONE_PATH?.trim() ||
          process.env.IDENTITY_BVN_PATH?.trim() ||
          '/v1/ng/bvn-basic/'
        : process.env.IDENTITY_BVN_PATH?.trim() || '/v1/ng/bvn-basic/';
  } else if (type === 'cac_basic') {
    rawPath = process.env.LUMIID_CAC_BASIC_PATH?.trim() || '/v1/ng/cac-basic/';
  } else if (type === 'cac_premium') {
    rawPath = process.env.LUMIID_CAC_PREMIUM_PATH?.trim() || '/v1/ng/cac-premium/';
  } else if (type === 'kyb_tin') {
    rawPath = process.env.LUMIID_TIN_PATH?.trim() || '/v1/ng/tin/';
  } else if (type === 'nuban_resolve') {
    rawPath = process.env.LUMIID_NUBAN_PATH?.trim() || '/v1/ng/nuban/';
  } else if (type === 'nuban_banks') {
    rawPath = process.env.LUMIID_NUBAN_BANKS_PATH?.trim() || '/v1/ng/nuban/possible-banks/';
  } else if (type === 'face_match') {
    rawPath = process.env.LUMIID_FACE_MATCH_PATH?.trim() || '/v1/ml/face-match/verify/';
  } else if (type === 'liveness') {
    rawPath = process.env.LUMIID_LIVENESS_PATH?.trim() || '/v1/ml/liveness/verify/';
  }

  if (!/^\/[a-zA-Z0-9/_\-.]{1,120}$/.test(rawPath) || rawPath.includes('..')) {
    return { error: 'Invalid identity provider endpoint path configuration.' };
  }

  const basePath = parsedBase.pathname.replace(/\/+$/, '');
  const fullUrl = `${parsedBase.origin}${basePath}${rawPath}`;
  return { url: fullUrl, isLumiId };
}

function sanitizeBase64Photo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2_000_000) return null;

  // Preserve valid HTTPS image URLs (e.g. Firebase Storage download URLs or direct HTTPS portraits)
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' && parsed.hostname.length >= 3 && trimmed.length <= 2048) {
        return parsed.toString();
      }
    } catch {
      return null;
    }
    return null;
  }

  const dataUrlMatch = /^data:image\/(jpeg|jpg|png|webp)(?:;[^,]*)?;base64,(.+)$/is.exec(trimmed);
  if (dataUrlMatch) {
    const mime = dataUrlMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : dataUrlMatch[1].toLowerCase();
    const cleanedBody = dataUrlMatch[2]
      .replace(/\\\//g, '/')
      .replace(/\s+/g, '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    if (cleanedBody.length < 64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedBody)) return null;
    const mod = cleanedBody.length % 4;
    const padded = mod === 2 ? `${cleanedBody}==` : mod === 3 ? `${cleanedBody}=` : cleanedBody;
    return `data:image/${mime};base64,${padded}`;
  }

  const compact = trimmed
    .replace(/\\\//g, '/')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (compact.length >= 64 && /^[A-Za-z0-9+/=]+$/.test(compact)) {
    const mod = compact.length % 4;
    const padded = mod === 2 ? `${compact}==` : mod === 3 ? `${compact}=` : compact;
    const prefix = padded.startsWith('iVBOR')
      ? 'png'
      : padded.startsWith('UklGR')
        ? 'webp'
        : 'jpeg';
    return `data:image/${prefix};base64,${padded}`;
  }
  return null;
}

function validateBiometricImageInput(
  raw: unknown,
  label: string
): { ok: true; base64Raw: string; dataUrl: string } | { ok: false; error: string } {
  const rawStr =
    typeof raw === 'string'
      ? raw.trim()
      : raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).dataUrl === 'string'
        ? String((raw as Record<string, unknown>).dataUrl).trim()
        : '';
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(rawStr);
  if (!match) {
    return { ok: false, error: `Please upload a valid ${label} (JPG, PNG, or WEBP).` };
  }
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length < 32 || buf.length > 2 * 1024 * 1024) {
    return { ok: false, error: `${label} must be smaller than 2MB.` };
  }
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp =
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) {
    return { ok: false, error: `${label} failed image verification. Upload a real photo.` };
  }
  return { ok: true, base64Raw: match[2], dataUrl: rawStr };
}

function isNonPlaceholderValue(val: string): boolean {
  const lower = val.trim().toLowerCase();
  return (
    lower.length > 0 &&
    lower !== 'n/a' &&
    lower !== 'na' &&
    lower !== 'none' &&
    lower !== 'null' &&
    lower !== 'undefined' &&
    lower !== 'not provided' &&
    lower !== '-'
  );
}

function isEnvelopeStatusWord(val: string): boolean {
  const lower = val.trim().toLowerCase();
  return ['success', 'ok', 'true', 'error', 'failed', 'verified', 'completed', 'pending'].includes(lower);
}

function extractBiodataRecord(
  payload: unknown,
  sourceMode: 'auto' | 'verifyplatform_slip' | 'verifyplatform_lookup' = 'auto'
): VerifiedIdentityRecordBiodata {
  const root = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const rootData =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : null;
  const rootUserData =
    root.user_data && typeof root.user_data === 'object' && !Array.isArray(root.user_data)
      ? (root.user_data as Record<string, unknown>)
      : rootData?.user_data && typeof rootData.user_data === 'object' && !Array.isArray(rootData.user_data)
        ? (rootData.user_data as Record<string, unknown>)
        : null;

  let d: Record<string, unknown>;
  if (sourceMode === 'verifyplatform_slip') {
    // Slip endpoints (NIN by NIN, NIN by Phone, NIN by Demo, BVN Slip, Personalisation) return biodata inside user_data
    d = rootUserData || rootData || root;
  } else if (sourceMode === 'verifyplatform_lookup') {
    // lookup.php endpoints return record fields inside data
    d = rootData || rootUserData || root;
  } else {
    d =
      rootUserData ||
      rootData ||
      (root.nin_data && typeof root.nin_data === 'object' ? (root.nin_data as Record<string, unknown>) : null) ||
      (root.bvn_data && typeof root.bvn_data === 'object' ? (root.bvn_data as Record<string, unknown>) : null) ||
      (root.entity && typeof root.entity === 'object' ? (root.entity as Record<string, unknown>) : null) ||
      root;
  }

  const pickNestedStr = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = d[k];
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (isNonPlaceholderValue(trimmed)) return trimmed.slice(0, 220);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        return String(v);
      }
    }
    return null;
  };

  const pickStr = (...keys: string[]): string | null => {
    const fromNested = pickNestedStr(...keys);
    if (fromNested) return fromNested;
    // Also inspect root.data (e.g. personalization_status.php returns data.nin & data.tracking_id alongside data.user_data)
    if (rootData && d !== rootData) {
      for (const k of keys) {
        if (k === 'status' || k === 'message' || k === 'response_code') continue;
        const v = rootData[k];
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if (isNonPlaceholderValue(trimmed)) return trimmed.slice(0, 220);
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          return String(v);
        }
      }
    }
    if (d !== root) {
      for (const k of keys) {
        // Never allow envelope fields like root.status / root.message to leak into biodata
        if (k === 'status' || k === 'message' || k === 'response_code') continue;
        const v = root[k];
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if (isNonPlaceholderValue(trimmed)) return trimmed.slice(0, 220);
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          return String(v);
        }
      }
    }
    return null;
  };

  const firstName = pickStr('first_name', 'firstName', 'firstname');
  const middleName = pickStr('middle_name', 'middleName', 'middlename');
  const lastName = pickStr('last_name', 'lastName', 'lastname', 'surname');
  const combined =
    [firstName, middleName, lastName]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim() || null;

  const companyName = pickStr(
    'company_name',
    'companyName',
    'business_name',
    'businessName',
    'taxpayer_name',
    'organization_name',
    'entity_name'
  );
  const accountName = pickStr('account_name', 'accountName', 'account_holder_name', 'customer_name');
  const explicitFullName = pickStr('full_name', 'fullName', 'name');
  // Prefer clean combined first_name + middle_name + last_name for person records so extra spaces are trimmed
  const fullName =
    sourceMode === 'verifyplatform_slip'
      ? combined || explicitFullName || companyName || accountName
      : combined || explicitFullName || companyName || accountName;

  const nin = pickStr('nin', 'nin_number', 'national_identity_number');
  const bvn = pickStr('bvn', 'bvn_number');

  const photoKeys = [
    'photo',
    'image',
    'base64Image',
    'base64_image',
    'portrait',
    'picture',
    'passport',
    'passport_photo',
    'avatar',
    'photo_url',
    'image_url',
    'face_image',
  ];
  const photoSources: Array<Record<string, unknown>> = [];
  photoSources.push(d);
  if (rootUserData && !photoSources.includes(rootUserData)) photoSources.push(rootUserData);
  if (rootData && !photoSources.includes(rootData)) photoSources.push(rootData);
  if (!photoSources.includes(root)) photoSources.push(root);

  let photo: string | null = null;
  for (const srcObj of photoSources) {
    for (const key of photoKeys) {
      const candidate = sanitizeBase64Photo(srcObj[key]);
      if (candidate) {
        photo = candidate;
        break;
      }
    }
    if (photo) break;
  }

  const rawBanks = Array.isArray(d.banks)
    ? d.banks
    : Array.isArray(d.possible_banks)
      ? d.possible_banks
      : Array.isArray(root.data)
        ? root.data
        : [];
  const possibleBanks: string[] = [];
  for (const item of rawBanks.slice(0, 12)) {
    if (typeof item === 'string' && item.trim()) {
      possibleBanks.push(item.trim().slice(0, 80));
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const bName = String(obj.bank_name || obj.bankName || obj.name || '').trim();
      const bCode = String(obj.bank_code || obj.bankCode || obj.code || '').trim();
      if (bName) possibleBanks.push(bCode ? `${bName} (${bCode})` : bName);
    }
  }

  const rawScore = d.confidence ?? d.similarity ?? d.score ?? d.match_score ?? root.confidence;
  let matchScore: string | null = null;
  if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    const pct = rawScore <= 1 ? Math.round(rawScore * 1000) / 10 : Math.round(rawScore * 10) / 10;
    matchScore = `${pct}%`;
  } else if (typeof rawScore === 'string' && isNonPlaceholderValue(rawScore)) {
    matchScore = rawScore.trim().slice(0, 40);
  }

  const rawLiveness =
    d.liveness_status ?? d.liveness ?? d.is_live ?? d.decision ?? d.verdict ?? root.decision;
  const livenessStatus =
    typeof rawLiveness === 'boolean'
      ? rawLiveness
        ? 'LIVE HUMAN CONFIRMED'
        : 'SPOOF / NOT LIVE'
      : typeof rawLiveness === 'string' && isNonPlaceholderValue(rawLiveness)
        ? rawLiveness.trim().toUpperCase().slice(0, 60)
        : null;

  // NEVER map top-level API envelope `status: "success"` into companyStatus
  let companyStatus: string | null = null;
  if (sourceMode !== 'verifyplatform_slip') {
    const explicitCompanyStatus = pickNestedStr(
      'company_status',
      'companyStatus',
      'entity_status',
      'cac_status',
      'classification'
    );
    if (explicitCompanyStatus && !isEnvelopeStatusWord(explicitCompanyStatus)) {
      companyStatus = explicitCompanyStatus;
    } else if (d !== root) {
      const nestedStatus = pickNestedStr('status');
      if (nestedStatus && !isEnvelopeStatusWord(nestedStatus)) {
        companyStatus = nestedStatus;
      }
    }
  }

  return {
    nin,
    bvn,
    fullName,
    firstName,
    lastName,
    middleName,
    dateOfBirth: pickStr('date_of_birth', 'dateOfBirth', 'birthdate', 'dob', 'registration_date'),
    gender: pickStr('gender', 'sex'),
    phoneNumber: pickStr('phone_number', 'phoneNumber', 'phone', 'telephoneno', 'mobile', 'phone_no'),
    stateOfOrigin: pickStr('state_of_origin', 'stateOfOrigin', 'birthstate', 'state', 'residence_state'),
    address: pickStr(
      'address',
      'residentialAddress',
      'residential_address',
      'residence_address',
      'residence_AdressLine1',
      'residence_address_line1',
      'company_address',
      'registered_address',
      'customer_address'
    ),
    photo,
    trackingId: pickStr('tracking_id', 'trackingId', 'centralID', 'central_id') || nin || bvn,
    residenceLga: pickStr('residence_lga', 'residenceLga', 'lga', 'origin_lga'),
    companyName,
    rcNumber: pickStr('rc_number', 'rcNumber', 'registration_number'),
    companyStatus,
    tinNumber: pickStr('tin', 'tin_number', 'tax_id', 'jtb_tin', 'firs_tin'),
    accountName,
    bankName: pickStr('bank_name', 'bankName'),
    possibleBanks,
    matchScore,
    livenessStatus,
  };
}

/**
 * Extracts the exact embedded passport/portrait JPEG photo directly from an official NIN/BVN PDF buffer.
 */
function extractPortraitPhotoFromPdfBuffer(buf: Buffer): string | null {
  try {
    const latin = buf.toString('latin1');
    const dictRegex = /<<(?:[^<>]|<<[^<>]*>>)*\/Subtype\s*\/Image(?:[^<>]|<<[^<>]*>>)*>>/g;
    const candidates: Array<{ score: number; dataUrl: string }> = [];
    let match: RegExpExecArray | null;

    while ((match = dictRegex.exec(latin)) !== null) {
      const dict = match[0];
      if (!/\/Filter\s*(?:\[[^\]]*)?\/DCTDecode\b/.test(dict) && !/\/DCTDecode\b/.test(dict)) continue;

      const wMatch = dict.match(/\/Width\s+(\d+)/);
      const hMatch = dict.match(/\/Height\s+(\d+)/);
      // Avoid matching indirect object references like "/Length 14 0 R"
      const lenMatch = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R\b)/);
      const width = wMatch ? Number(wMatch[1]) : 0;
      const height = hMatch ? Number(hMatch[1]) : 0;
      const declaredLen = lenMatch ? Number(lenMatch[1]) : 0;

      // Locate JPEG SOI (FF D8 FF) shortly after this dictionary's "stream" keyword
      const searchStart = match.index + dict.length;
      const streamIdx = latin.indexOf('stream', searchStart);
      if (streamIdx === -1 || streamIdx - searchStart > 220) continue;

      const soiIdx = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), streamIdx);
      if (soiIdx === -1 || soiIdx - streamIdx > 32) continue;

      let jpegBuf: Buffer | null = null;
      if (declaredLen > 500 && soiIdx + declaredLen <= buf.length) {
        const sliced = buf.subarray(soiIdx, soiIdx + declaredLen);
        const eoiInSlice = sliced.lastIndexOf(Buffer.from([0xff, 0xd9]));
        jpegBuf = eoiInSlice > 100 ? sliced.subarray(0, eoiInSlice + 2) : sliced;
      } else {
        const eoiIdx = buf.indexOf(Buffer.from([0xff, 0xd9]), soiIdx + 100);
        if (eoiIdx !== -1 && eoiIdx - soiIdx < 500_000) {
          jpegBuf = buf.subarray(soiIdx, eoiIdx + 2);
        }
      }

      if (!jpegBuf || jpegBuf.length < 1000 || jpegBuf.length > 500_000) continue;

      // Score portrait photos highest (e.g. 350x466 NIN passport portrait)
      let score = 10;
      if (width >= 80 && height >= 80 && width <= 1200 && height <= 1600) {
        score += 30;
        const ratio = width / height;
        if (ratio >= 0.55 && ratio <= 1.05) {
          score += 50; // Classic vertical passport portrait
        } else if (ratio > 1.05 && ratio <= 1.3) {
          score += 20;
        }
      }
      candidates.push({
        score,
        dataUrl: `data:image/jpeg;base64,${jpegBuf.toString('base64')}`,
      });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      return candidates[0].dataUrl;
    }

    // Fallback: first valid JPEG embedded in the PDF between 1.5KB and 400KB
    const soiFallback = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
    if (soiFallback !== -1) {
      const eoiFallback = buf.indexOf(Buffer.from([0xff, 0xd9]), soiFallback + 100);
      if (eoiFallback !== -1) {
        const len = eoiFallback - soiFallback + 2;
        if (len >= 1500 && len <= 400_000) {
          return `data:image/jpeg;base64,${buf.subarray(soiFallback, eoiFallback + 2).toString('base64')}`;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Enriches biodata with the exact portrait photo, full name, NIN, phone number, DOB, and gender
 * directly from the official Verifyplatform PDF so search results ALWAYS show the exact person & photo.
 */
async function enrichBiodataFromOfficialPdf(
  biodata: VerifiedIdentityRecordBiodata,
  officialPdfBase64: string | null | undefined
): Promise<VerifiedIdentityRecordBiodata> {
  if (!officialPdfBase64 || typeof officialPdfBase64 !== 'string') {
    return biodata;
  }

  try {
    const cleanedB64 = officialPdfBase64
      .replace(/^data:application\/pdf;base64,/i, '')
      .replace(/\s+/g, '');
    if (!cleanedB64 || cleanedB64.length < 100) return biodata;
    const buf = Buffer.from(cleanedB64, 'base64');

    // 1. Always extract the exact portrait photo from the PDF if missing
    if (!biodata.photo) {
      const extractedPhoto = extractPortraitPhotoFromPdfBuffer(buf);
      if (extractedPhoto) {
        biodata.photo = extractedPhoto;
      }
    }

    // 2. Extract exact text fields (Name, NIN, Phone, DOB, Gender) from the PDF if any key field is missing
    if (!biodata.fullName || !biodata.nin || !biodata.phoneNumber || !biodata.dateOfBirth || !biodata.gender) {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buf),
        useWorkerFetch: false,
        verbosity: 0,
      });
      const doc = await loadingTask.promise;
      try {
        const tokens: string[] = [];
        const maxPages = Math.min(doc.numPages, 2);
        for (let p = 1; p <= maxPages; p += 1) {
          const page = await doc.getPage(p);
          const tc = await page.getTextContent();
          for (const item of tc.items) {
            if ('str' in item && typeof item.str === 'string') {
              const t = item.str.trim();
              if (t) tokens.push(t);
            }
          }
        }

        if (tokens.length > 0) {
          const joinedAll = tokens.join(' ');

          // Extract 11-digit NIN (including spaced format like "8 1 7 3 1 9 3 9 9 8 6")
          if (!biodata.nin) {
            const spacedNinMatch = joinedAll.match(/(?:\d\s*){11}/);
            if (spacedNinMatch) {
              const digitsOnly = spacedNinMatch[0].replace(/\D/g, '');
              if (digitsOnly.length === 11 && !digitsOnly.startsWith('0')) {
                biodata.nin = digitsOnly;
              }
            }
          }

          // Extract Phone Number (e.g., 080..., 070..., 090..., 081..., 091..., +234...)
          if (!biodata.phoneNumber) {
            const phoneMatch = joinedAll.match(/(?:\+?234|0)[789][01]\d{8}\b/);
            if (phoneMatch) {
              biodata.phoneNumber = phoneMatch[0];
            }
          }

          // Extract DOB (e.g., "05 AUG 2002", "1998-05-12", "05/08/2002") — prefer earlier year over issue date
          if (!biodata.dateOfBirth) {
            const dateMatches = joinedAll.match(
              /\b(?:\d{1,2}\s+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})\b/gi
            );
            if (dateMatches && dateMatches.length > 0) {
              const sortedDates = [...dateMatches].sort((a, b) => {
                const ya = Number((a.match(/\d{4}/) || ['9999'])[0]);
                const yb = Number((b.match(/\d{4}/) || ['9999'])[0]);
                return ya - yb;
              });
              biodata.dateOfBirth = sortedDates[0].toUpperCase();
            }
          }

          // Extract Gender
          if (!biodata.gender) {
            const genderTok = tokens.find((t) => /^(?:M|F|MALE|FEMALE)$/i.test(t));
            if (genderTok) {
              biodata.gender = genderTok.toUpperCase();
            }
          }

          // Extract Exact Full Name
          if (!biodata.fullName) {
            const findAfterLabel = (labelRegex: RegExp): string | null => {
              const idx = tokens.findIndex((t) => labelRegex.test(t));
              if (idx >= 0 && idx + 1 < tokens.length) {
                const candidate = tokens[idx + 1].trim();
                if (/^[A-Za-z][A-Za-z\s'-]{1,40}$/.test(candidate)) {
                  return candidate;
                }
              }
              return null;
            };

            const labeledSurname = findAfterLabel(/^(?:SURNAME|LAST\s*NAME)/i);
            const labeledGiven = findAfterLabel(/^(?:GIVEN\s*NAMES?|FIRST\s*NAME)/i);
            const labeledMiddle = findAfterLabel(/^MIDDLE\s*NAME/i);

            if (labeledSurname || labeledGiven) {
              const parts = [labeledGiven, labeledMiddle, labeledSurname].filter(Boolean) as string[];
              biodata.firstName = biodata.firstName || labeledGiven || null;
              biodata.middleName = biodata.middleName || labeledMiddle || null;
              biodata.lastName = biodata.lastName || labeledSurname || null;
              biodata.fullName = parts.join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
            } else {
              // Official NIMC Digital NIN Premium Slip layout:
              // [0] = SURNAME (e.g. "ISHAQ"), [1] = GIVEN NAMES (e.g. "HARUNA"), [2] = DOB ("05 AUG 2002"), [3] = SEX ("M")
              const ignoreWords = new Set([
                'FEDERAL',
                'REPUBLIC',
                'NIGERIA',
                'DIGITAL',
                'NIN',
                'SLIP',
                'SURNAME',
                'GIVEN',
                'NAMES',
                'DATE',
                'BIRTH',
                'SEX',
                'ISSUE',
                'NGA',
                'MALE',
                'FEMALE',
                'M',
                'F',
                'JAN',
                'FEB',
                'MAR',
                'APR',
                'MAY',
                'JUN',
                'JUL',
                'AUG',
                'SEP',
                'OCT',
                'NOV',
                'DEC',
              ]);
              const nameTokens: string[] = [];
              for (const tok of tokens) {
                // Stop collecting name lines once we hit a date or gender or long digit block
                if (
                  /\d{4}/.test(tok) ||
                  /^\d+$/.test(tok) ||
                  /^(?:M|F|MALE|FEMALE)$/i.test(tok)
                ) {
                  if (nameTokens.length > 0) break;
                  continue;
                }
                if (/^[A-Za-z][A-Za-z\s'-]{1,40}$/.test(tok)) {
                  const upper = tok.toUpperCase();
                  if (!ignoreWords.has(upper) && !upper.includes('REPUBLIC') && !upper.includes('IDENTITY')) {
                    nameTokens.push(upper);
                    if (nameTokens.length >= 2) break;
                  }
                }
              }

              if (nameTokens.length >= 2) {
                // On NIMC Digital Slip, line 0 is Surname and line 1 is Given Names
                const surname = nameTokens[0];
                const givenNames = nameTokens[1];
                biodata.lastName = biodata.lastName || surname;
                biodata.firstName = biodata.firstName || givenNames;
                biodata.fullName = `${givenNames} ${surname}`.replace(/\s+/g, ' ').trim();
              } else if (nameTokens.length === 1) {
                biodata.fullName = nameTokens[0];
              }
            }
          }
        }
      } finally {
        await doc.cleanup().catch(() => null);
      }
    }
  } catch (err) {
    console.warn('Official PDF biodata enrichment skipped:', err instanceof Error ? err.message : err);
  }

  return biodata;
}

async function backfillVerifiedRecordsFromPdfs(): Promise<void> {
  let updatedCount = 0;
  for (const rec of verifiedIdentityRecords) {
    if (!rec.officialPdfBase64) continue;
    const needsPhoto = !rec.biodata?.photo;
    const needsName = !rec.biodata?.fullName;
    if (!needsPhoto && !needsName) continue;

    const beforePhoto = rec.biodata.photo;
    const beforeName = rec.biodata.fullName;
    await enrichBiodataFromOfficialPdf(rec.biodata, rec.officialPdfBase64);
    if (rec.biodata.photo !== beforePhoto || rec.biodata.fullName !== beforeName) {
      if (rec.biodata.nin && (!rec.queryIdentifier || rec.queryIdentifier.includes('*'))) {
        rec.queryIdentifier = rec.biodata.nin;
        rec.maskedValue = rec.biodata.nin;
      }
      updatedCount += 1;
    }
  }
  if (updatedCount > 0) {
    savePortalState();
    console.log(`Backfilled exact name & portrait photo for ${updatedCount} verified PDF record(s).`);
  }
}

function verifyLumiIdWebhookSignature(
  rawBody: Buffer,
  headerValue: string,
  webhookSecret: string
): boolean {
  const cleanedHeader = headerValue.trim();
  if (!cleanedHeader || !webhookSecret) return false;

  const secretCandidates = [webhookSecret];
  if (webhookSecret.startsWith('whsec_')) {
    const stripped = webhookSecret.slice('whsec_'.length);
    if (stripped) secretCandidates.push(stripped);
  }

  // Extract signatures from either plain hex/base64 or structured `t=...,v1=...` / `v1,...` headers
  const providedTokens: string[] = [];
  let timestampPrefix: string | null = null;
  if (cleanedHeader.includes('=')) {
    for (const part of cleanedHeader.split(/[,;\s]+/)) {
      const [k, v] = part.split('=');
      if (k === 't' && v) timestampPrefix = v.trim();
      if ((k === 'v1' || k === 'sha256' || k === 'sig') && v) providedTokens.push(v.trim());
    }
  } else {
    for (const part of cleanedHeader.split(/\s+/)) {
      const token = part.includes(',') ? part.split(',')[1] : part;
      if (token) providedTokens.push(token.trim());
    }
  }
  if (providedTokens.length === 0) providedTokens.push(cleanedHeader);

  const payloadsToSign: Array<Buffer | string> = [rawBody];
  if (timestampPrefix) {
    payloadsToSign.push(`${timestampPrefix}.${rawBody.toString('utf8')}`);
  }

  for (const secret of secretCandidates) {
    for (const payload of payloadsToSign) {
      const hexDigest = crypto.createHmac('sha256', secret).update(payload).digest('hex');
      const b64Digest = crypto.createHmac('sha256', secret).update(payload).digest('base64');

      for (const provided of providedTokens) {
        for (const expected of [hexDigest, b64Digest]) {
          const a = Buffer.from(provided, 'utf8');
          const b = Buffer.from(expected, 'utf8');
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

app.post('/api/lumiid/webhook', (req, res) => {
  const webhookSecret = getLumiIdWebhookSecret();
  if (!webhookSecret) {
    res.status(503).json({
      error: 'LUMIID_WEBHOOK_SECRET is not configured in server environment.',
    });
    return;
  }

  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || rawBody.length === 0) {
    res.status(400).json({ error: 'Empty webhook payload.' });
    return;
  }

  const signatureHeader = String(
    req.headers['x-lumi-signature'] ||
      req.headers['x-lumiid-signature'] ||
      req.headers['x-lumi-webhook-signature'] ||
      req.headers['webhook-signature'] ||
      ''
  ).trim();

  if (!signatureHeader) {
    res.status(401).json({ error: 'Missing LumiID webhook signature header.' });
    return;
  }

  if (!verifyLumiIdWebhookSignature(rawBody, signatureHeader, webhookSecret)) {
    res.status(401).json({ error: 'Invalid LumiID webhook signature.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const eventType = String(body.event || body.type || body.verification_type || 'verification.updated')
    .trim()
    .slice(0, 80);
  const reference = String(
    body.reference ||
      body.id ||
      (body.data && typeof body.data === 'object'
        ? (body.data as Record<string, unknown>).reference || (body.data as Record<string, unknown>).id
        : '') ||
      `LUMI-${Date.now()}`
  )
    .trim()
    .slice(0, 80);
  const status = String(
    body.status ||
      (body.data && typeof body.data === 'object'
        ? (body.data as Record<string, unknown>).status
        : '') ||
      'verified'
  )
    .trim()
    .slice(0, 40);

  lumiIdWebhookLogs.unshift({
    id: `wh_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    event: eventType,
    reference,
    status,
    receivedAt: formatNowTimestamp(),
  });
  if (lumiIdWebhookLogs.length > 50) {
    lumiIdWebhookLogs.length = 50;
  }

  res.status(200).json({ received: true, verified: true, event: eventType, reference });
});

app.get('/api/identity/status', (_req, res) => {
  const verifyPlatformKey = getVerifyPlatformApiKey();
  const lumiSecretKey = getIdentitySecretKey();
  const webhookConfigured = Boolean(getLumiIdWebhookSecret());
  const baseUrl =
    process.env.LUMIID_API_BASE_URL?.trim() ||
    process.env.IDENTITY_API_BASE_URL?.trim() ||
    'https://api.lumiid.com';
  const verifyplatformConfigured = Boolean(verifyPlatformKey);
  const lumiiidConfigured = Boolean(lumiSecretKey);
  const configured = verifyplatformConfigured || lumiiidConfigured;

  res.json({
    configured,
    verifyplatformConfigured,
    lumiidConfigured: lumiiidConfigured,
    webhookConfigured,
    baseUrlConfigured: verifyplatformConfigured || Boolean(baseUrl),
    provider: verifyplatformConfigured
      ? '3X Hub'
      : baseUrl.toLowerCase().includes('lumiid.com')
        ? 'LumiID'
        : 'Custom Identity API',
    webhookPath: '/api/lumiid/webhook',
    recentWebhookCount: lumiIdWebhookLogs.length,
    services: [
      'NIN Verification Slips (Premium, Standard, Regular, VNIN, Basic)',
      'NIN by Phone & Demographic Search',
      'BVN Verification Slips & BVN Retrieval',
      'IPE Clearance & IPE Modification Clearance',
      'NIN Validation & NIN Personalisation',
      'TIN, CAC, SCUML, ID Docs, Vehicle, Bank & Meter Lookups (20 Services)',
    ],
    ready: configured,
    environment: verifyplatformConfigured
      ? 'live'
      : lumiSecretKey.includes('_live_')
        ? 'live'
        : lumiSecretKey.includes('_test_')
          ? 'test'
          : configured
            ? 'configured'
            : 'unconfigured',
  });
});

const IDENTITY_SERVICE_FEES: Record<
  LiveIdentityVerifyType,
  { fee: number; label: string; category: ServiceQueueItem['category'] }
> = {
  nin: { fee: 140, label: 'NIN Verification', category: 'NIN_VERIFY' },
  nin_validation: { fee: 1000, label: 'NIN Validation', category: 'NIN_VERIFY' },
  bvn: { fee: 140, label: 'BVN Verification', category: 'BVN_LOOKUP' },
  bvn_retrieve: { fee: 1000, label: 'BVN Search with Phone Number', category: 'BVN_LOOKUP' },
  cac_basic: { fee: 400, label: 'KYB CAC Basic Verification', category: 'CAC_FILING' },
  cac_premium: { fee: 2000, label: 'KYB CAC Premium Verification', category: 'CAC_FILING' },
  kyb_tin: { fee: 500, label: 'KYB TIN Verification', category: 'CAC_FILING' },
  nuban_resolve: { fee: 150, label: 'NUBAN Account Resolve', category: 'BVN_LOOKUP' },
  nuban_banks: { fee: 150, label: 'NUBAN Possible Banks', category: 'BVN_LOOKUP' },
  face_match: { fee: 350, label: 'Biometrics Face Match', category: 'NIN_VERIFY' },
  liveness: { fee: 300, label: 'Biometrics Liveness Detection', category: 'NIN_VERIFY' },
};

const NIN_SLIP_OPTIONS: Record<NinSlipOptionKey, { fee: number; label: string }> = {
  information_slip: { fee: 140, label: 'Information Slip' },
  basic_slip: { fee: 140, label: 'Basic Slip' },
  regular_slip: { fee: 140, label: 'Regular Slip' },
  standard_slip: { fee: 150, label: 'Standard Slip' },
  premium_slip: { fee: 140, label: 'Premium Slip' },
  vnin_slip: { fee: 140, label: 'VNIN Slip' },
};

const SLIP_FREE_RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 1 week (7 days) free re-download

function getRecordRecoveryState(rec: VerifiedIdentityRecord, includeAdminFields: boolean) {
  const baseMs = typeof rec.verifiedAtMs === 'number' && Number.isFinite(rec.verifiedAtMs)
    ? rec.verifiedAtMs
    : Date.now();
  const freeUntilMs =
    typeof rec.freeUntilMs === 'number' && Number.isFinite(rec.freeUntilMs)
      ? rec.freeUntilMs
      : baseMs + SLIP_FREE_RECOVERY_WINDOW_MS;
  const remainingMs = Math.max(0, freeUntilMs - Date.now());
  const requiresPaymentToDownload = !includeAdminFields && remainingMs <= 0;
  const recoveryFee =
    typeof rec.fee === 'number' && Number.isFinite(rec.fee) && rec.fee > 0
      ? Math.round(rec.fee)
      : 140;
  return {
    freeUntilMs,
    freeRemainingMs: remainingMs,
    requiresPaymentToDownload,
    recoveryFee,
  };
}

function toPublicVerifiedRecord(
  rec: VerifiedIdentityRecord,
  includeAdminFields: boolean
): Record<string, unknown> {
  const access = getRecordRecoveryState(rec, includeAdminFields);

  // Always return the person's exact portrait photo, full name, NIN/BVN, and phone number in search
  // results (even if the record is 100 years old or past the 7-day free download window), while
  // strictly withholding the downloadable officialPdfBase64 after 7 days until wallet payment is made.
  const publicBiodata = {
    ...rec.biodata,
  };

  const permanentPdfUrl = rec.downloadURL || rec.pdfUrl || null;

  return {
    id: rec.id,
    reference: rec.reference,
    apiReference: rec.apiReference || rec.reference,
    identityType: rec.identityType,
    method: rec.method,
    slipType: rec.slipType,
    ...(rec.bvnSlipType ? { bvnSlipType: rec.bvnSlipType } : {}),
    slipLabel: rec.slipLabel,
    maskedValue: rec.maskedValue,
    fee: rec.fee,
    recoveryFee: access.recoveryFee,
    verifiedAt: rec.verifiedAt,
    verifiedAtMs: rec.verifiedAtMs,
    freeUntilMs: access.freeUntilMs,
    freeRemainingMs: access.freeRemainingMs,
    requiresPaymentToDownload: access.requiresPaymentToDownload,
    hasOfficialPdf: Boolean(rec.hasOriginalPdf || rec.officialPdfBase64 || permanentPdfUrl),
    hasOriginalPdf: Boolean(rec.hasOriginalPdf || rec.officialPdfBase64 || permanentPdfUrl),
    agentName: rec.agentName,
    ...(includeAdminFields ? { agentEmail: rec.userEmail } : {}),
    biodata: publicBiodata,
    ...(!access.requiresPaymentToDownload && rec.downloadURL
      ? { downloadURL: rec.downloadURL }
      : {}),
    ...(!access.requiresPaymentToDownload && permanentPdfUrl
      ? { pdfUrl: permanentPdfUrl }
      : {}),
    ...(!access.requiresPaymentToDownload && rec.officialPdfBase64
      ? { officialPdfBase64: rec.officialPdfBase64 }
      : {}),
  };
}

function normalizePhoneDigitsForSearch(raw: string): string[] {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set<string>([digits]);
  if (digits.startsWith('234') && digits.length >= 13) {
    variants.add(`0${digits.slice(3)}`);
    variants.add(digits.slice(3));
  } else if (digits.startsWith('0') && digits.length === 11) {
    variants.add(`234${digits.slice(1)}`);
    variants.add(digits.slice(1));
  } else if (digits.length === 10) {
    variants.add(`0${digits}`);
    variants.add(`234${digits}`);
  }
  return Array.from(variants);
}

function searchVerifiedRecordsList(
  records: VerifiedIdentityRecord[],
  rawQuery: string,
  includeAdminFields: boolean,
  maxResults: number
): VerifiedIdentityRecord[] {
  const cleaned = rawQuery.trim().slice(0, 120);
  if (!cleaned) {
    return records.slice(0, maxResults);
  }
  const needle = cleaned.toLowerCase();
  const compactNeedle = needle.replace(/[\s\-_]+/g, '');
  const queryTokens = needle
    .split(/[\s,._\-/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const digitsVariants = normalizePhoneDigitsForSearch(cleaned);

  const scoredMatches: Array<{ rec: VerifiedIdentityRecord; score: number }> = [];
  for (const rec of records) {
    const nameFields = [
      rec.biodata.fullName,
      rec.biodata.firstName,
      rec.biodata.middleName,
      rec.biodata.lastName,
      rec.biodata.companyName,
      rec.biodata.accountName,
    ]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ')
      .toLowerCase();

    const textHaystack = [
      nameFields,
      rec.reference,
      rec.maskedValue,
      rec.queryIdentifier,
      rec.slipLabel,
      rec.biodata.nin,
      rec.biodata.bvn,
      rec.biodata.phoneNumber,
      rec.biodata.trackingId,
      rec.biodata.rcNumber,
      rec.biodata.tinNumber,
      rec.biodata.bankName,
      ...(includeAdminFields ? [rec.agentName, rec.userEmail] : []),
    ]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ')
      .toLowerCase();

    const compactHaystack = textHaystack.replace(/[\s\-_]+/g, '');
    const recordDigitFields = [
      rec.queryIdentifier,
      rec.biodata.nin,
      rec.biodata.bvn,
      rec.biodata.phoneNumber,
      rec.biodata.trackingId,
      rec.biodata.rcNumber,
      rec.biodata.tinNumber,
    ]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .flatMap((v) => normalizePhoneDigitsForSearch(v));
    const digitsHaystack = recordDigitFields.join(' ');

    const exactNinOrPhoneHit =
      digitsVariants.length > 0 &&
      digitsVariants.some((dv) => dv.length >= 7 && recordDigitFields.includes(dv));

    const exactNameHit =
      queryTokens.length > 0 &&
      queryTokens.every((tok) => nameFields.includes(tok));

    const allTokensHit =
      queryTokens.length > 0 &&
      queryTokens.every((tok) => textHaystack.includes(tok));

    const partialDigitHit =
      digitsVariants.length > 0 &&
      digitsVariants.some((dv) => dv.length >= 4 && digitsHaystack.includes(dv));

    const isHit =
      exactNinOrPhoneHit ||
      exactNameHit ||
      allTokensHit ||
      textHaystack.includes(needle) ||
      (compactNeedle.length >= 2 && compactHaystack.includes(compactNeedle)) ||
      partialDigitHit;

    if (isHit) {
      let score = 10;
      if (exactNinOrPhoneHit) score += 100;
      if (exactNameHit) score += 80;
      if (allTokensHit) score += 40;
      if (rec.biodata.photo) score += 10;
      scoredMatches.push({ rec, score });
    }
  }

  scoredMatches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.rec.verifiedAtMs || 0) - (a.rec.verifiedAtMs || 0);
  });

  return scoredMatches.slice(0, maxResults).map((m) => m.rec);
}

app.get('/api/identity/records/search', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to search your verified records.' });
    return;
  }

  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const userEmailLower = authUser.email.toLowerCase();
  const ownedRecords = verifiedIdentityRecords.filter(
    (rec) => rec.userEmail.toLowerCase() === userEmailLower || rec.userId === authUser.id
  );
  const matched = searchVerifiedRecordsList(ownedRecords, rawQuery, false, 100);
  const publicRecords = matched.map((r) => toPublicVerifiedRecord(r, false)) as Array<
    Record<string, unknown> & { reference: string; verifiedAtMs?: number; downloadURL?: string | null }
  >;

  // Stateless cold-start hydration: merge permanent Firestore verification records with full biodata & original portrait photos
  try {
    const cloudUid = resolveRequestCloudUid(req, authUser);
    const { listServerUserVerifications, backfillVerificationPhotoAndBiodataServerFirst } =
      await loadServerCloudRecords();
    const cloudDocs = await listServerUserVerifications(cloudUid);

    // Bounded one-time lazy backfill for older records that have a Firebase Storage PDF but missing photo/details
    const backfillCandidates = cloudDocs
      .filter(
        (cd) =>
          !cd.photoDownloadURL &&
          cd.downloadURL &&
          /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(cd.downloadURL)
      )
      .slice(0, 6);

    if (backfillCandidates.length > 0) {
      await Promise.allSettled(
        backfillCandidates.map(async (cd) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          try {
            const pdfRes = await fetch(cd.downloadURL, { signal: controller.signal });
            if (!pdfRes.ok) return;
            const arrBuf = await pdfRes.arrayBuffer();
            if (arrBuf.byteLength < 100 || arrBuf.byteLength > 25 * 1024 * 1024) return;
            const pdfB64 = Buffer.from(arrBuf).toString('base64');
            const extracted: VerifiedIdentityRecordBiodata = {
              nin: cd.nin,
              bvn: cd.bvn,
              fullName: cd.fullName,
              firstName: cd.firstName,
              lastName: cd.lastName,
              middleName: cd.middleName,
              dateOfBirth: cd.dateOfBirth,
              gender: cd.gender,
              phoneNumber: cd.phoneNumber,
              stateOfOrigin: cd.stateOfOrigin,
              address: cd.address,
              residenceLga: cd.residenceLga,
              trackingId: cd.trackingId,
              photo: null,
              companyName: null,
              rcNumber: null,
              companyStatus: null,
              tinNumber: null,
              accountName: null,
              bankName: null,
              possibleBanks: [],
              matchScore: null,
              livenessStatus: null,
            };
            await enrichBiodataFromOfficialPdf(extracted, pdfB64);
            const bf = await backfillVerificationPhotoAndBiodataServerFirst({
              docId: cd.docId,
              userId: cd.userId || cloudUid,
              reference: cd.reference,
              photoBase64: extracted.photo,
              fullName: extracted.fullName,
              firstName: extracted.firstName,
              lastName: extracted.lastName,
              middleName: extracted.middleName,
              dateOfBirth: extracted.dateOfBirth,
              gender: extracted.gender,
              phoneNumber: extracted.phoneNumber,
              stateOfOrigin: extracted.stateOfOrigin,
              address: extracted.address,
              residenceLga: extracted.residenceLga,
              trackingId: extracted.trackingId,
              nin: extracted.nin,
              bvn: extracted.bvn,
            });
            if (bf.photoDownloadURL) {
              cd.photoDownloadURL = bf.photoDownloadURL;
            } else if (extracted.photo) {
              // Keep the extracted portrait data URL in the response so the UI immediately displays
              // the verified person's face and can persist it via the authenticated client session.
              cd.photoDownloadURL = extracted.photo;
            }
            if (extracted.fullName && !cd.fullName) cd.fullName = extracted.fullName;
            if (extracted.firstName && !cd.firstName) cd.firstName = extracted.firstName;
            if (extracted.lastName && !cd.lastName) cd.lastName = extracted.lastName;
            if (extracted.dateOfBirth && !cd.dateOfBirth) cd.dateOfBirth = extracted.dateOfBirth;
            if (extracted.gender && !cd.gender) cd.gender = extracted.gender;
            if (extracted.phoneNumber && !cd.phoneNumber) cd.phoneNumber = extracted.phoneNumber;
            if (extracted.nin && !cd.nin) cd.nin = extracted.nin;
          } catch {
            // Non-fatal backfill skip
          } finally {
            clearTimeout(timer);
          }
        })
      );
    }

    const byRef = new Map<string, Record<string, unknown>>();
    for (const rec of publicRecords) {
      byRef.set(String(rec.reference || ''), rec);
    }
    const qLower = rawQuery.toLowerCase();
    for (const cd of cloudDocs) {
      const existing = byRef.get(cd.reference);
      if (existing) {
        const cdPdfUrl = cd.pdfUrl || cd.downloadURL || '';
        if (!existing.downloadURL && cdPdfUrl) {
          existing.downloadURL = cdPdfUrl;
          existing.pdfUrl = cdPdfUrl;
          existing.hasOfficialPdf = true;
          existing.hasOriginalPdf = true;
        }
        if (!existing.apiReference && cd.apiReference) {
          existing.apiReference = cd.apiReference;
        }
        if (existing.biodata && typeof existing.biodata === 'object') {
          const bd = existing.biodata as Record<string, unknown>;
          if (!bd.photo && (cd.photoUrl || cd.photoDownloadURL)) bd.photo = cd.photoUrl || cd.photoDownloadURL;
          if (!bd.fullName && cd.fullName) bd.fullName = cd.fullName;
          if (!bd.firstName && cd.firstName) bd.firstName = cd.firstName;
          if (!bd.lastName && cd.lastName) bd.lastName = cd.lastName;
          if (!bd.middleName && cd.middleName) bd.middleName = cd.middleName;
          if (!bd.dateOfBirth && cd.dateOfBirth) bd.dateOfBirth = cd.dateOfBirth;
          if (!bd.gender && cd.gender) bd.gender = cd.gender;
          if (!bd.phoneNumber && cd.phoneNumber) bd.phoneNumber = cd.phoneNumber;
          if (!bd.stateOfOrigin && cd.stateOfOrigin) bd.stateOfOrigin = cd.stateOfOrigin;
          if (!bd.address && cd.address) bd.address = cd.address;
          if (!bd.residenceLga && cd.residenceLga) bd.residenceLga = cd.residenceLga;
          if (!bd.nin && cd.nin) bd.nin = cd.nin;
          if (!bd.bvn && cd.bvn) bd.bvn = cd.bvn;
        }
      } else {
        const isBvn =
          cd.type === 'BVN_FULL_DETAILS' ||
          cd.type === 'BVN_PREMIUM' ||
          Boolean(cd.bvn && !cd.nin);
        const cdPdfUrl = cd.pdfUrl || cd.downloadURL || '';
        const cdPhotoUrl = cd.photoUrl || cd.photoDownloadURL || '';
        const mapped: Record<string, unknown> = {
          id: cd.docId,
          reference: cd.reference,
          apiReference: cd.apiReference || cd.reference,
          identityType: isBvn ? 'bvn' : 'nin',
          method: cd.method || (isBvn ? 'bvn' : 'nin'),
          slipType: cd.slipType || undefined,
          ...(isBvn ? { bvnSlipType: normalizeBvnSlipType(cd.slipType || cd.label || (cd.type === 'BVN_PREMIUM' ? 'premium' : 'full_details')) } : {}),
          slipLabel: cd.label,
          maskedValue: cd.bvn || cd.nin || cd.reference,
          fee: 0,
          recoveryFee: 140,
          verifiedAt: new Date(cd.createdAtMs).toLocaleString(),
          verifiedAtMs: cd.createdAtMs,
          freeUntilMs: cd.createdAtMs + 7 * 24 * 60 * 60 * 1000,
          freeRemainingMs: Math.max(0, cd.createdAtMs + 7 * 24 * 60 * 60 * 1000 - Date.now()),
          requiresPaymentToDownload: false,
          hasOfficialPdf: Boolean(cd.hasOriginalPdf || cdPdfUrl),
          hasOriginalPdf: Boolean(cd.hasOriginalPdf || cdPdfUrl),
          downloadURL: cdPdfUrl || null,
          pdfUrl: cdPdfUrl || null,
          photoUrl: cdPhotoUrl || null,
          photo: cdPhotoUrl || null,
          agentName: authUser.name,
          biodata: {
            nin: cd.nin,
            bvn: cd.bvn,
            fullName: cd.fullName || cd.label,
            firstName: cd.firstName,
            lastName: cd.lastName,
            middleName: cd.middleName,
            dateOfBirth: cd.dateOfBirth,
            gender: cd.gender,
            phoneNumber: cd.phoneNumber,
            stateOfOrigin: cd.stateOfOrigin,
            address: cd.address,
            residenceLga: cd.residenceLga,
            photo: cd.photoDownloadURL || null,
            photoUrl: cd.photoDownloadURL || null,
            trackingId: cd.trackingId || cd.reference,
          },
          officialPdfBase64: null,
        };
        const hay = [cd.reference, cd.nin, cd.bvn, cd.fullName, cd.phoneNumber, cd.label]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!qLower || hay.includes(qLower)) {
          byRef.set(cd.reference, mapped);
        }
      }
    }
    const merged = Array.from(byRef.values()).sort(
      (a, b) => Number(b.verifiedAtMs || 0) - Number(a.verifiedAtMs || 0)
    );
    res.json({
      query: rawQuery,
      total: merged.length,
      totalStored: Math.max(ownedRecords.length, cloudDocs.length, merged.length),
      matched: merged.length > 0,
      records: merged,
    });
    return;
  } catch (err) {
    console.warn('[RecordsSearch] Firestore hydration skipped:', err instanceof Error ? err.message : err);
  }

  res.json({
    query: rawQuery,
    total: publicRecords.length,
    totalStored: ownedRecords.length,
    matched: publicRecords.length > 0,
    records: publicRecords,
  });
});

// Authenticated, SSRF-safe proxy strictly allowlisted to Firebase Storage PDF URLs so browser pdfjs-dist
// can reliably extract verified portrait photos even when Firebase Storage bucket CORS isn't configured.
app.get('/api/identity/records/pdf-proxy', requireVerifiedPortalAuth, async (req, res) => {

  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (
    !rawUrl ||
    rawUrl.length > 2048 ||
    !/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(rawUrl)
  ) {
    res.status(400).json({ error: 'Invalid Firebase Storage URL.' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const upstream = await fetch(rawUrl, { signal: controller.signal });
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: 'Unable to fetch cloud PDF.' });
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength < 100 || buf.byteLength > 25 * 1024 * 1024) {
      res.status(422).json({ error: 'Invalid PDF size.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buf);
  } catch {
    res.status(502).json({ error: 'Failed to proxy cloud PDF.' });
  } finally {
    clearTimeout(timer);
  }
});

// Authenticated, SSRF-safe download proxy strictly allowlisted to Firebase Storage URLs so Admins
// and Users can always trigger a reliable direct file download (images, PDFs, documents) regardless of bucket CORS.
app.get('/api/storage/download-proxy', requireVerifiedPortalAuth, async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const rawFileName = typeof req.query.filename === 'string' ? req.query.filename.trim() : 'document';
  if (
    !rawUrl ||
    rawUrl.length > 2048 ||
    !/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(rawUrl)
  ) {
    res.status(400).json({ error: 'Invalid Firebase Storage URL.' });
    return;
  }

  const safeFileName = rawFileName.replace(/[^\w.\-() ]+/g, '_').slice(0, 120) || 'document';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch(rawUrl, { signal: controller.signal });
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: 'Unable to fetch cloud file.' });
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength < 1 || buf.byteLength > 25 * 1024 * 1024) {
      res.status(422).json({ error: 'Invalid cloud file size.' });
      return;
    }
    const upstreamType = (upstream.headers.get('content-type') || 'application/octet-stream')
      .split(';')[0]
      .trim();
    const safeContentType =
      /^(application\/pdf|image\/(?:jpeg|jpg|png|webp|gif|bmp)|application\/octet-stream)$/i.test(
        upstreamType
      )
        ? upstreamType
        : 'application/octet-stream';
    res.setHeader('Content-Type', safeContentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buf);
  } catch {
    res.status(502).json({ error: 'Failed to download cloud file.' });
  } finally {
    clearTimeout(timer);
  }
});

app.get('/api/identity/records/:id/pdf', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to access this verification slip.' });
    return;
  }

  const rawIdOrRef = String(req.params?.id || '').trim();
  if (!rawIdOrRef || rawIdOrRef.length > 140 || !/^[a-zA-Z0-9_.\-]+$/.test(rawIdOrRef)) {
    res.status(400).json({ error: 'Invalid record identifier.' });
    return;
  }

  const isStaff = Boolean(
    (req as Request & { isPortalAdmin?: boolean }).isPortalAdmin ||
      resolveAdminRoleByEmail(authUser.email)
  );
  const userEmailLower = authUser.email.toLowerCase();
  const cloudUid = resolveRequestCloudUid(req, authUser);

  const memRec = verifiedIdentityRecords.find(
    (item) =>
      (item.id === rawIdOrRef || item.reference === rawIdOrRef) &&
      (isStaff || item.userEmail.toLowerCase() === userEmailLower || item.userId === authUser.id)
  );

  let downloadURL = memRec?.downloadURL || '';
  let pdfUrl = memRec?.pdfUrl || '';
  let pdfBase64 = memRec?.officialPdfBase64 || null;
  let refForFilename = memRec?.reference || rawIdOrRef;

  if (memRec) {
    const access = getRecordRecoveryState(memRec, isStaff);
    if (access.requiresPaymentToDownload) {
      res.status(402).json({
        error: `This slip is older than 7 days. Please unlock it for ₦${access.recoveryFee.toLocaleString()} to download the official PDF.`,
        requiredFee: access.recoveryFee,
      });
      return;
    }
  }

  // Hydrate missing downloadURL or cold-start record directly from Firestore
  let cloudDocVerifiedOwner = Boolean(memRec);
  if (!pdfBase64 && (!downloadURL || !memRec)) {
    try {
      const { getServerVerificationDocByIdOrRef } = await loadServerCloudRecords();
      const cloudDoc = await getServerVerificationDocByIdOrRef(memRec?.reference || rawIdOrRef);
      if (cloudDoc) {
        const safeDocOwner = String(cloudDoc.userId || '').trim().toLowerCase();
        const matchesOwner =
          isStaff ||
          Boolean(memRec) ||
          safeDocOwner === String(cloudUid || '').trim().toLowerCase() ||
          safeDocOwner === String(authUser.id || '').trim().toLowerCase() ||
          safeDocOwner === String(authUser.username || '').trim().toLowerCase() ||
          safeDocOwner === userEmailLower.replace(/[^a-zA-Z0-9_.\-]/g, '_');
        if (!matchesOwner) {
          res.status(403).json({ error: 'You do not have permission to access this slip.' });
          return;
        }
        cloudDocVerifiedOwner = true;
        const resolvedCloudPdf = cloudDoc.pdfUrl || cloudDoc.downloadURL || '';
        if (!downloadURL && resolvedCloudPdf) {
          downloadURL = resolvedCloudPdf;
          if (memRec) {
            memRec.downloadURL = resolvedCloudPdf;
          }
        }
        if (cloudDoc.reference) refForFilename = cloudDoc.reference;
      }
    } catch {
      // Non-fatal Firestore lookup fallback
    }
  }

  if (!cloudDocVerifiedOwner) {
    res.status(404).json({ error: 'Verification slip record not found.' });
    return;
  }

  const sendOfficialPdf = (buf: Buffer, source: string) => {
    const safeFile = refForFilename.replace(/[^a-zA-Z0-9_\-]+/g, '_').slice(0, 64) || 'SLIP';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="3XHUB_Slip_${safeFile}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-3XHUB-PDF-Source', source);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buf);
  };

  // Priority 1: In-memory authentic original PDF bytes
  if (pdfBase64) {
    const cleaned = sanitizePdfBase64(pdfBase64, false);
    if (cleaned) {
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.byteLength >= 100 && buf.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
        sendOfficialPdf(buf, 'official');
        return;
      }
    }
  }

  // Priority 2: Permanent Firebase Storage PDF URL (SSRF-allowlisted)
  if (
    downloadURL &&
    /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(downloadURL)
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const upstream = await fetch(downloadURL, { signal: controller.signal });
      if (upstream.ok) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.byteLength >= 100 && buf.byteLength <= 25 * 1024 * 1024) {
          sendOfficialPdf(buf, 'official');
          return;
        }
      }
    } catch {
      // Fall through to allowlisted upstream pdfUrl
    } finally {
      clearTimeout(timer);
    }
  }

  // Priority 3: Allowlisted upstream PDF URL (never exposed to client directly)
  if (pdfUrl && isAllowlistedVerifyPlatformPdfUrl(pdfUrl)) {
    const fetchedB64 = await maybeFetchPdfBase64FromAllowlistedUrl(pdfUrl);
    if (fetchedB64) {
      if (memRec) {
        memRec.officialPdfBase64 = fetchedB64;
      }
      const buf = Buffer.from(fetchedB64, 'base64');
      sendOfficialPdf(buf, 'official');
      return;
    }
  }

  res.status(404).json({ error: 'Original verification PDF is not available for this record.' });
});

app.post('/api/identity/records/:id/refetch-pdf', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to recover this 3XHUB verification slip.' });
    return;
  }

  const rawIdOrRef = String(req.params?.id || '').trim();
  if (!rawIdOrRef || rawIdOrRef.length > 140 || !/^[a-zA-Z0-9_.\-]+$/.test(rawIdOrRef)) {
    res.status(400).json({ error: 'Invalid record identifier.' });
    return;
  }

  const isStaff = Boolean(
    (req as Request & { isPortalAdmin?: boolean }).isPortalAdmin ||
      resolveAdminRoleByEmail(authUser.email)
  );
  const userEmailLower = authUser.email.toLowerCase();
  const cloudUid = resolveRequestCloudUid(req, authUser);

  const memRec = verifiedIdentityRecords.find(
    (item) =>
      (item.id === rawIdOrRef || item.reference === rawIdOrRef) &&
      (isStaff || item.userEmail.toLowerCase() === userEmailLower || item.userId === authUser.id)
  );

  if (memRec) {
    const access = getRecordRecoveryState(memRec, isStaff);
    if (access.requiresPaymentToDownload) {
      res.status(402).json({
        error: `This slip is older than 7 days. Please unlock it for ₦${access.recoveryFee.toLocaleString()} to recover the official PDF.`,
        requiredFee: access.recoveryFee,
      });
      return;
    }
  }

  const { getServerVerificationDocByIdOrRef, persistRecoveredVerificationAssetsServerFirst } =
    await loadServerCloudRecords();
  let cloudDoc = null;
  try {
    cloudDoc = await getServerVerificationDocByIdOrRef(memRec?.reference || rawIdOrRef);
  } catch {
    cloudDoc = null;
  }

  if (cloudDoc && !memRec) {
    const safeDocOwner = String(cloudDoc.userId || '').trim().toLowerCase();
    const matchesOwner =
      isStaff ||
      safeDocOwner === String(cloudUid || '').trim().toLowerCase() ||
      safeDocOwner === String(authUser.id || '').trim().toLowerCase() ||
      safeDocOwner === String(authUser.username || '').trim().toLowerCase() ||
      safeDocOwner === userEmailLower.replace(/[^a-zA-Z0-9_.\-]/g, '_');
    if (!matchesOwner) {
      res.status(403).json({ error: 'You do not have permission to recover this 3XHUB slip.' });
      return;
    }
  }

  if (!memRec && !cloudDoc) {
    res.status(404).json({ error: '3XHUB verification record not found.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const forceRefetch = body.forceRefetch === true;
  const bodyStr = (key: string): string => (typeof body[key] === 'string' ? (body[key] as string).trim() : '');

  const refForCloud = memRec?.reference || cloudDoc?.reference || bodyStr('reference') || rawIdOrRef;
  const docIdForCloud = cloudDoc?.docId || `ver_${refForCloud.replace(/[^a-zA-Z0-9_.\-]/g, '_')}`;
  const ownerUidForCloud = cloudDoc?.userId || cloudUid;
  const savedMethod = memRec?.method || cloudDoc?.method || bodyStr('method') || 'nin';
  const rawIdentityHint = String(
    memRec?.identityType ||
      (cloudDoc?.type?.startsWith('BVN') ? 'bvn' : '') ||
      bodyStr('identityType') ||
      (cloudDoc?.bvn && !cloudDoc?.nin ? 'bvn' : '') ||
      (cloudDoc?.label?.toLowerCase().includes('bvn') ? 'bvn' : '') ||
      'nin'
  ).toLowerCase();
  const isBvnRecord = rawIdentityHint === 'bvn' || rawIdentityHint === 'bvn_retrieve';
  const isNinRecord = !isBvnRecord && (rawIdentityHint === 'nin' || rawIdentityHint === 'nin_validation');

  const resolvedBvnSlipType: 'full_details' | 'premium' = normalizeBvnSlipType(
    memRec?.bvnSlipType ||
      bodyStr('bvnSlipType') ||
      (isBvnRecord ? cloudDoc?.slipType || memRec?.slipLabel || cloudDoc?.label || bodyStr('slipLabel') : '') ||
      (cloudDoc?.type === 'BVN_PREMIUM' ? 'premium' : 'full_details')
  );
  const resolvedNinSlipType = normalizeNinSlipType(
    memRec?.slipType || bodyStr('slipType') || (!isBvnRecord ? cloudDoc?.slipType : '') || 'premium_slip'
  );
  const savedSlipType = isBvnRecord ? resolvedBvnSlipType : resolvedNinSlipType;

  const savedNin = String(
    memRec?.biodata?.nin ||
      cloudDoc?.nin ||
      bodyStr('nin') ||
      (isNinRecord && savedMethod === 'nin' ? memRec?.queryIdentifier || '' : '')
  ).replace(/\D/g, '');
  const savedBvn = String(
    memRec?.biodata?.bvn ||
      cloudDoc?.bvn ||
      bodyStr('bvn') ||
      (isBvnRecord ? memRec?.queryIdentifier || '' : '')
  ).replace(/\D/g, '');
  const savedPhone = String(
    memRec?.biodata?.phoneNumber ||
      cloudDoc?.phoneNumber ||
      bodyStr('phoneNumber') ||
      bodyStr('phone') ||
      (isNinRecord && savedMethod === 'phone' ? memRec?.queryIdentifier || '' : '')
  ).replace(/\D/g, '');

  const cloudTypeTag: 'BVN_FULL_DETAILS' | 'BVN_PREMIUM' | 'NIN_PREMIUM' | 'VERIFICATION' = isBvnRecord
    ? resolvedBvnSlipType === 'premium' || cloudDoc?.type === 'BVN_PREMIUM'
      ? 'BVN_PREMIUM'
      : 'BVN_FULL_DETAILS'
    : isNinRecord
      ? 'NIN_PREMIUM'
      : 'VERIFICATION';

  const safePdfFileName = `3XHUB_Slip_${refForCloud.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

  // Priority A: Existing exact PDF in memory, Firebase Storage (verified reachable), or allowlisted upstream URL
  let existingPdfB64 = memRec?.officialPdfBase64
    ? sanitizePdfBase64(memRec.officialPdfBase64, false)
    : null;
  let existingDownloadUrl = memRec?.downloadURL || cloudDoc?.pdfUrl || cloudDoc?.downloadURL || '';
  const existingUpstreamUrl = memRec?.pdfUrl || '';
  let existingPhoto = memRec?.biodata?.photo || cloudDoc?.photoUrl || cloudDoc?.photoDownloadURL || null;
  let deadUrlDetected = false;

  if (!existingPdfB64 && existingDownloadUrl && /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(existingDownloadUrl)) {
    if (forceRefetch) {
      deadUrlDetected = true;
    } else {
      const probeCtrl = new AbortController();
      const probeTimer = setTimeout(() => probeCtrl.abort(), 5000);
      try {
        const probeRes = await fetch(existingDownloadUrl, { method: 'HEAD', signal: probeCtrl.signal });
        if (!probeRes.ok) {
          console.warn(`[Refetch PDF] Stored Firebase Storage URL returned HTTP ${probeRes.status}; falling through to upstream refetch (${refForCloud})`);
          deadUrlDetected = true;
          existingDownloadUrl = '';
        }
      } catch {
        // Proceed with returning stored URL only if not forced; network hiccup on HEAD shouldn't trigger unnecessary API billing
      } finally {
        clearTimeout(probeTimer);
      }
    }
  }

  if (!existingPdfB64 && !existingDownloadUrl && existingUpstreamUrl && isAllowlistedVerifyPlatformPdfUrl(existingUpstreamUrl)) {
    existingPdfB64 = await maybeFetchPdfBase64FromAllowlistedUrl(existingUpstreamUrl);
  }

  if (!forceRefetch && (existingDownloadUrl || existingPdfB64)) {
    let persisted = {
      downloadURL: existingDownloadUrl,
      storagePath: cloudDoc?.storagePath || '',
      photoDownloadURL: existingPhoto || '',
    };

    if ((!existingDownloadUrl && existingPdfB64) || (!cloudDoc?.photoDownloadURL && existingPhoto)) {
      const saved = await persistRecoveredVerificationAssetsServerFirst({
        docId: docIdForCloud,
        userId: ownerUidForCloud,
        reference: refForCloud,
        apiReference: memRec?.apiReference || cloudDoc?.apiReference || refForCloud,
        pdfBase64: existingPdfB64,
        photoBase64: existingPhoto,
        fileName: safePdfFileName,
        type: cloudTypeTag,
        label: memRec?.slipLabel || cloudDoc?.label || `Verified Slip (${refForCloud})`,
        fullName: memRec?.biodata?.fullName || cloudDoc?.fullName || null,
        firstName: memRec?.biodata?.firstName || cloudDoc?.firstName || null,
        lastName: memRec?.biodata?.lastName || cloudDoc?.lastName || null,
        middleName: memRec?.biodata?.middleName || cloudDoc?.middleName || null,
        dateOfBirth: memRec?.biodata?.dateOfBirth || cloudDoc?.dateOfBirth || null,
        gender: memRec?.biodata?.gender || cloudDoc?.gender || null,
        phoneNumber: savedPhone || null,
        stateOfOrigin: memRec?.biodata?.stateOfOrigin || cloudDoc?.stateOfOrigin || null,
        address: memRec?.biodata?.address || cloudDoc?.address || null,
        residenceLga: memRec?.biodata?.residenceLga || cloudDoc?.residenceLga || null,
        trackingId: memRec?.biodata?.trackingId || cloudDoc?.trackingId || null,
        nin: savedNin || null,
        bvn: savedBvn || null,
        slipType: savedSlipType,
        method: savedMethod,
      });
      if (saved.downloadURL) persisted.downloadURL = saved.downloadURL;
      if (saved.storagePath) persisted.storagePath = saved.storagePath;
      if (saved.photoDownloadURL) persisted.photoDownloadURL = saved.photoDownloadURL;
    }

    if (memRec) {
      if (persisted.downloadURL) {
        memRec.downloadURL = persisted.downloadURL;
        memRec.hasOriginalPdf = true;
      }
      if (existingPdfB64 && !memRec.officialPdfBase64) memRec.officialPdfBase64 = existingPdfB64;
      if (persisted.photoDownloadURL && !memRec.biodata.photo) {
        memRec.biodata.photo = persisted.photoDownloadURL;
      }
      savePortalState();
    }

    res.json({
      ok: true,
      recoveredFrom: 'archive',
      apiReference: memRec?.apiReference || cloudDoc?.apiReference || refForCloud,
      downloadURL: persisted.downloadURL || null,
      pdfUrl: persisted.downloadURL || null,
      storagePath: persisted.storagePath || null,
      photoDownloadURL: persisted.photoDownloadURL || existingPhoto || null,
      photoUrl: persisted.photoDownloadURL || existingPhoto || null,
      hasOfficialPdf: true,
      hasOriginalPdf: true,
      ...(existingPdfB64 ? { officialPdfBase64: existingPdfB64 } : {}),
      biodata: memRec?.biodata || {
        fullName: cloudDoc?.fullName || null,
        firstName: cloudDoc?.firstName || null,
        lastName: cloudDoc?.lastName || null,
        middleName: cloudDoc?.middleName || null,
        dateOfBirth: cloudDoc?.dateOfBirth || null,
        gender: cloudDoc?.gender || null,
        phoneNumber: cloudDoc?.phoneNumber || null,
        nin: cloudDoc?.nin || null,
        bvn: cloudDoc?.bvn || null,
        photo: persisted.photoDownloadURL || existingPhoto || null,
      },
      record: memRec ? toPublicVerifiedRecord(memRec, isStaff) : null,
    });
    return;
  }

  // Priority B: Re-fetch the EXACT original PDF slip from upstream gateway using saved NIN/BVN/Phone/Demo details
  const candidateCalls: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];

  if (isNinRecord) {
    if (savedNin.length === 11) {
      candidateCalls.push({
        endpoint: resolveVerifyPlatformNinEndpoint(resolvedNinSlipType, 'nin', process.env),
        payload: { nin: savedNin },
      });
    }
    if (savedPhone.length >= 10 && savedPhone.length <= 14) {
      const normalizedPhone =
        savedPhone.startsWith('234') && savedPhone.length >= 13
          ? `0${savedPhone.slice(3)}`
          : savedPhone;
      candidateCalls.push({
        endpoint: resolveVerifyPlatformNinEndpoint(resolvedNinSlipType, 'phone', process.env),
        payload: { nin: normalizedPhone },
      });
    }
    if (candidateCalls.length === 0) {
      const first = (memRec?.biodata?.firstName || cloudDoc?.firstName || bodyStr('firstName')).trim();
      const last = (memRec?.biodata?.lastName || cloudDoc?.lastName || bodyStr('lastName')).trim();
      const dob = (memRec?.biodata?.dateOfBirth || cloudDoc?.dateOfBirth || bodyStr('dateOfBirth')).trim();
      const gender = (memRec?.biodata?.gender || cloudDoc?.gender || bodyStr('gender')).trim().toLowerCase();
      if (first && last && dob) {
        const normalizedGender = gender.startsWith('f') ? 'female' : 'male';
        candidateCalls.push({
          endpoint: 'nin_by_demo.php',
          payload: {
            first_name: first,
            last_name: last,
            gender: normalizedGender,
            date_of_birth: dob,
            dob,
          },
        });
      }
    }
  } else if (isBvnRecord && savedBvn.length === 11) {
    const primaryBvnEndpoint = resolveVerifyPlatformBvnEndpoint(resolvedBvnSlipType, process.env);
    const altBvnSlip: 'full_details' | 'premium' =
      resolvedBvnSlipType === 'premium' ? 'full_details' : 'premium';
    const altBvnEndpoint = resolveVerifyPlatformBvnEndpoint(altBvnSlip, process.env);
    candidateCalls.push({ endpoint: primaryBvnEndpoint, payload: { bvn: savedBvn } });
    if (altBvnEndpoint && altBvnEndpoint !== primaryBvnEndpoint) {
      candidateCalls.push({ endpoint: altBvnEndpoint, payload: { bvn: savedBvn } });
    }
  }

  if (candidateCalls.length === 0) {
    res.status(404).json({
      ok: false,
      error:
        '3XHUB could not recover the original PDF because this older record is missing the NIN/BVN number needed to re-fetch it.',
    });
    return;
  }

  try {
    let vpJson: Record<string, unknown> = {};
    let extractedSlip: ReturnType<typeof extractSlipFromVerifyPlatformResponse> | null = null;
    let officialPdfBase64: string | null = null;
    let usedEndpoint = '';
    let lastFailureStatus = 0;

    for (const candidate of candidateCalls) {
      usedEndpoint = candidate.endpoint;
      const vpResult = await callVerifyPlatform(candidate.endpoint, candidate.payload, 28000);
      lastFailureStatus = vpResult.httpStatus;
      const currentJson = vpResult.json;
      const currentSlip = extractSlipFromVerifyPlatformResponse(currentJson);
      const vpSucceeded = isVerifyPlatformCallSuccessful(vpResult, currentJson, currentSlip);

      if (!vpSucceeded) {
        const sanitizedSnippet = String(vpResult.rawBody || '')
          .replace(/api_key[^"&\s]*/gi, 'api_key=[REDACTED]')
          .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]')
          .replace(/token=[^"&\s]*/gi, 'token=[REDACTED]')
          .slice(0, 320);
        console.warn('[Refetch PDF Upstream Failure]', {
          ref: refForCloud,
          endpoint: candidate.endpoint,
          httpStatus: vpResult.httpStatus,
          timedOut: Boolean(vpResult.timedOut),
          networkError: Boolean(vpResult.networkError),
          rawMessage: currentJson.message || currentJson.error || currentJson.detail || null,
          rawBody: sanitizedSnippet,
        });
        if (vpResult.httpStatus === 401 || vpResult.httpStatus === 403 || vpResult.httpStatus === 429) {
          break;
        }
        continue;
      }

      let candidatePdf = currentSlip.pdfBase64;
      if (!candidatePdf && currentSlip.pdfUrl) {
        candidatePdf = await maybeFetchPdfBase64FromAllowlistedUrl(currentSlip.pdfUrl);
      }

      if (candidatePdf) {
        vpJson = currentJson;
        extractedSlip = currentSlip;
        officialPdfBase64 = candidatePdf;
        break;
      }

      console.warn('[Refetch PDF Missing PDF Payload]', {
        ref: refForCloud,
        endpoint: candidate.endpoint,
        topLevelKeys: currentSlip.topLevelKeys,
        responseKeys: currentSlip.responseKeys,
      });
    }

    if (!officialPdfBase64 || !extractedSlip) {
      res.status(lastFailureStatus === 429 ? 429 : 502).json({
        ok: false,
        error:
          lastFailureStatus === 429
            ? '3XHUB verification gateway is temporarily busy. Please wait briefly and tap Recover Official PDF again.'
            : '3XHUB could not retrieve the original PDF slip right now. Please try again in a moment.',
      });
      return;
    }

    const upstreamApiRef =
      String(vpJson.reference || vpJson.transaction_id || vpJson.ref || '').trim().slice(0, 120) ||
      memRec?.apiReference ||
      cloudDoc?.apiReference ||
      refForCloud;

    const parsedBiodata = extractBiodataRecord(vpJson, 'verifyplatform_slip');
    try {
      await enrichBiodataFromOfficialPdf(parsedBiodata, officialPdfBase64);
    } catch {
      // Non-fatal
    }

    const savedAssets = await persistRecoveredVerificationAssetsServerFirst({
      docId: docIdForCloud,
      userId: ownerUidForCloud,
      reference: refForCloud,
      apiReference: upstreamApiRef,
      pdfBase64: officialPdfBase64,
      photoBase64: parsedBiodata.photo || existingPhoto || null,
      fileName: safePdfFileName,
      type: cloudTypeTag,
      label: memRec?.slipLabel || cloudDoc?.label || `Verified Slip (${refForCloud})`,
      fullName: parsedBiodata.fullName || memRec?.biodata?.fullName || cloudDoc?.fullName || null,
      firstName: parsedBiodata.firstName || memRec?.biodata?.firstName || cloudDoc?.firstName || null,
      lastName: parsedBiodata.lastName || memRec?.biodata?.lastName || cloudDoc?.lastName || null,
      middleName: parsedBiodata.middleName || memRec?.biodata?.middleName || cloudDoc?.middleName || null,
      dateOfBirth: parsedBiodata.dateOfBirth || memRec?.biodata?.dateOfBirth || cloudDoc?.dateOfBirth || null,
      gender: parsedBiodata.gender || memRec?.biodata?.gender || cloudDoc?.gender || null,
      phoneNumber: parsedBiodata.phoneNumber || savedPhone || null,
      stateOfOrigin: parsedBiodata.stateOfOrigin || memRec?.biodata?.stateOfOrigin || cloudDoc?.stateOfOrigin || null,
      address: parsedBiodata.address || memRec?.biodata?.address || cloudDoc?.address || null,
      residenceLga: parsedBiodata.residenceLga || memRec?.biodata?.residenceLga || cloudDoc?.residenceLga || null,
      trackingId: parsedBiodata.trackingId || memRec?.biodata?.trackingId || cloudDoc?.trackingId || null,
      nin: parsedBiodata.nin || savedNin || null,
      bvn: parsedBiodata.bvn || savedBvn || null,
      slipType: savedSlipType,
      method: savedMethod,
      forceUploadPdf: deadUrlDetected,
    });

    const finalPhoto = savedAssets.photoDownloadURL || parsedBiodata.photo || existingPhoto || null;
    if (finalPhoto) parsedBiodata.photo = finalPhoto;

    if (memRec) {
      memRec.officialPdfBase64 = officialPdfBase64;
      memRec.hasOriginalPdf = true;
      memRec.apiReference = upstreamApiRef;
      if (isBvnRecord) memRec.bvnSlipType = resolvedBvnSlipType;
      if (savedAssets.downloadURL) {
        memRec.downloadURL = savedAssets.downloadURL;
        memRec.pdfUrl = savedAssets.downloadURL;
      } else if (extractedSlip.pdfUrl) {
        memRec.pdfUrl = extractedSlip.pdfUrl;
      }
      memRec.biodata = {
        ...memRec.biodata,
        ...Object.fromEntries(
          Object.entries(parsedBiodata).filter(([, val]) => val !== null && val !== undefined && val !== '')
        ),
        ...(finalPhoto ? { photo: finalPhoto } : {}),
      };
      savePortalState();
    }

    res.json({
      ok: true,
      recoveredFrom: 'refetch',
      endpointUsed: '3XHUB',
      apiReference: upstreamApiRef,
      downloadURL: savedAssets.downloadURL || null,
      pdfUrl: savedAssets.downloadURL || null,
      storagePath: savedAssets.storagePath || null,
      photoDownloadURL: finalPhoto,
      photoUrl: finalPhoto,
      hasOfficialPdf: true,
      hasOriginalPdf: true,
      officialPdfBase64,
      biodata: memRec?.biodata || parsedBiodata,
      record: memRec ? toPublicVerifiedRecord(memRec, isStaff) : null,
    });
  } catch (err) {
    console.warn('[Refetch PDF] Recovery error:', err instanceof Error ? err.message : err);
    res.status(502).json({
      ok: false,
      error: '3XHUB encountered a temporary connection issue while recovering the official PDF slip.',
    });
  }
});

app.post('/api/identity/records/:id/unlock', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to unlock and download this slip.' });
    return;
  }

  const recordId = String(req.params?.id || '').trim();
  const userEmailLower = authUser.email.toLowerCase();
  const rec = verifiedIdentityRecords.find(
    (item) =>
      (item.id === recordId || item.reference === recordId) &&
      (item.userEmail.toLowerCase() === userEmailLower || item.userId === authUser.id)
  );

  if (!rec) {
    res.status(404).json({ error: 'Verified slip record not found in your account.' });
    return;
  }

  if (!rec.downloadURL) {
    try {
      const { getServerVerificationDocByIdOrRef } = await loadServerCloudRecords();
      const cloudDoc = await getServerVerificationDocByIdOrRef(rec.reference);
      if (cloudDoc?.downloadURL) {
        rec.downloadURL = cloudDoc.downloadURL;
      }
    } catch {
      // non-fatal
    }
  }

  const access = getRecordRecoveryState(rec, false);
  if (!access.requiresPaymentToDownload) {
    try {
      await hydrateUserWalletFromCloud(authUser, false);
    } catch {
      // ignore read glitch for free unlock
    }
    res.json({
      ok: true,
      charged: false,
      amountCharged: 0,
      walletBalance: authUser.walletBalance,
      record: toPublicVerifiedRecord(rec, false),
    });
    return;
  }

  const recoveryFee = access.recoveryFee;
  const unlockRef = `A3-REC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const debitRes = await debitUserWalletAtomic({
    user: authUser,
    amountNgn: recoveryFee,
    reference: unlockRef,
    serviceId: 'slip_recovery_unlock',
    description: `Slip Recovery Re-Download · ${rec.slipLabel} (${rec.maskedValue})`,
    status: 'COMPLETED',
  });
  if (!debitRes.ok || !debitRes.transaction) {
    res.status(402).json({
      ok: false,
      error:
        debitRes.error ||
        `Insufficient wallet balance. You need ₦${recoveryFee.toLocaleString()} in your wallet to unlock and download this expired slip (Available: ₦${debitRes.walletBalance.toLocaleString()}).`,
      requiredFee: recoveryFee,
      walletBalance: debitRes.walletBalance,
    });
    return;
  }
  const debitTx = debitRes.transaction;

  // Unlock for a fresh 7-day (1 week) free window from now
  rec.freeUntilMs = Date.now() + SLIP_FREE_RECOVERY_WINDOW_MS;
  savePortalState();

  res.json({
    ok: true,
    charged: true,
    amountCharged: recoveryFee,
    reference: unlockRef,
    walletBalance: authUser.walletBalance,
    transaction: debitTx,
    record: toPublicVerifiedRecord(rec, false),
  });
});

app.get('/api/admin/identity/records/search', requireAdminAuth, async (req, res) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const matched = searchVerifiedRecordsList(verifiedIdentityRecords, rawQuery, true, 150);
  const publicRecords = matched.map((r) => toPublicVerifiedRecord(r, true)) as Array<
    Record<string, unknown> & { reference: string; verifiedAtMs?: number; downloadURL?: string | null }
  >;

  try {
    const { listAllServerVerificationsForAdmin, backfillVerificationPhotoAndBiodataServerFirst } =
      await loadServerCloudRecords();
    const cloudDocs = await listAllServerVerificationsForAdmin(60);

    const adminBackfillCandidates = cloudDocs
      .filter(
        (cd) =>
          !cd.photoDownloadURL &&
          cd.downloadURL &&
          /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(cd.downloadURL)
      )
      .slice(0, 6);

    if (adminBackfillCandidates.length > 0) {
      await Promise.allSettled(
        adminBackfillCandidates.map(async (cd) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          try {
            const pdfRes = await fetch(cd.downloadURL, { signal: controller.signal });
            if (!pdfRes.ok) return;
            const arrBuf = await pdfRes.arrayBuffer();
            if (arrBuf.byteLength < 100 || arrBuf.byteLength > 25 * 1024 * 1024) return;
            const pdfB64 = Buffer.from(arrBuf).toString('base64');
            const extracted: VerifiedIdentityRecordBiodata = {
              nin: cd.nin,
              bvn: cd.bvn,
              fullName: cd.fullName,
              firstName: cd.firstName,
              lastName: cd.lastName,
              middleName: cd.middleName,
              dateOfBirth: cd.dateOfBirth,
              gender: cd.gender,
              phoneNumber: cd.phoneNumber,
              stateOfOrigin: cd.stateOfOrigin,
              address: cd.address,
              residenceLga: cd.residenceLga,
              trackingId: cd.trackingId,
              photo: null,
              companyName: null,
              rcNumber: null,
              companyStatus: null,
              tinNumber: null,
              accountName: null,
              bankName: null,
              possibleBanks: [],
              matchScore: null,
              livenessStatus: null,
            };
            await enrichBiodataFromOfficialPdf(extracted, pdfB64);
            const bf = await backfillVerificationPhotoAndBiodataServerFirst({
              docId: cd.docId,
              userId: cd.userId,
              reference: cd.reference,
              photoBase64: extracted.photo,
              fullName: extracted.fullName,
              firstName: extracted.firstName,
              lastName: extracted.lastName,
              middleName: extracted.middleName,
              dateOfBirth: extracted.dateOfBirth,
              gender: extracted.gender,
              phoneNumber: extracted.phoneNumber,
              stateOfOrigin: extracted.stateOfOrigin,
              address: extracted.address,
              residenceLga: extracted.residenceLga,
              trackingId: extracted.trackingId,
              nin: extracted.nin,
              bvn: extracted.bvn,
            });
            if (bf.photoDownloadURL) {
              cd.photoDownloadURL = bf.photoDownloadURL;
            } else if (extracted.photo) {
              cd.photoDownloadURL = extracted.photo;
            }
            if (extracted.fullName && !cd.fullName) cd.fullName = extracted.fullName;
            if (extracted.dateOfBirth && !cd.dateOfBirth) cd.dateOfBirth = extracted.dateOfBirth;
            if (extracted.gender && !cd.gender) cd.gender = extracted.gender;
            if (extracted.phoneNumber && !cd.phoneNumber) cd.phoneNumber = extracted.phoneNumber;
            if (extracted.nin && !cd.nin) cd.nin = extracted.nin;
          } catch {
            // Non-fatal
          } finally {
            clearTimeout(timer);
          }
        })
      );
    }

    const byRef = new Map<string, Record<string, unknown>>();
    for (const rec of publicRecords) {
      byRef.set(String(rec.reference || ''), rec);
    }
    const qLower = rawQuery.toLowerCase();
    for (const cd of cloudDocs) {
      const existing = byRef.get(cd.reference);
      if (existing) {
        const cdPdfUrl = cd.pdfUrl || cd.downloadURL || '';
        if (!existing.downloadURL && cdPdfUrl) {
          existing.downloadURL = cdPdfUrl;
          existing.pdfUrl = cdPdfUrl;
          existing.hasOfficialPdf = true;
          existing.hasOriginalPdf = true;
        }
        if (!existing.apiReference && cd.apiReference) {
          existing.apiReference = cd.apiReference;
        }
        if (existing.biodata && typeof existing.biodata === 'object') {
          const bd = existing.biodata as Record<string, unknown>;
          if (!bd.photo && (cd.photoUrl || cd.photoDownloadURL)) bd.photo = cd.photoUrl || cd.photoDownloadURL;
          if (!bd.fullName && cd.fullName) bd.fullName = cd.fullName;
          if (!bd.dateOfBirth && cd.dateOfBirth) bd.dateOfBirth = cd.dateOfBirth;
          if (!bd.gender && cd.gender) bd.gender = cd.gender;
          if (!bd.phoneNumber && cd.phoneNumber) bd.phoneNumber = cd.phoneNumber;
          if (!bd.stateOfOrigin && cd.stateOfOrigin) bd.stateOfOrigin = cd.stateOfOrigin;
          if (!bd.address && cd.address) bd.address = cd.address;
        }
      } else {
        const isBvn =
          cd.type === 'BVN_FULL_DETAILS' ||
          cd.type === 'BVN_PREMIUM' ||
          Boolean(cd.bvn && !cd.nin);
        const cdPdfUrl = cd.pdfUrl || cd.downloadURL || '';
        const cdPhotoUrl = cd.photoUrl || cd.photoDownloadURL || '';
        const mapped: Record<string, unknown> = {
          id: cd.docId,
          reference: cd.reference,
          apiReference: cd.apiReference || cd.reference,
          identityType: isBvn ? 'bvn' : 'nin',
          method: cd.method || (isBvn ? 'bvn' : 'nin'),
          slipType: cd.slipType || undefined,
          ...(isBvn ? { bvnSlipType: normalizeBvnSlipType(cd.slipType || cd.label || (cd.type === 'BVN_PREMIUM' ? 'premium' : 'full_details')) } : {}),
          slipLabel: cd.label,
          maskedValue: cd.bvn || cd.nin || cd.reference,
          fee: 0,
          recoveryFee: 140,
          verifiedAt: new Date(cd.createdAtMs).toLocaleString(),
          verifiedAtMs: cd.createdAtMs,
          freeUntilMs: cd.createdAtMs + 7 * 24 * 60 * 60 * 1000,
          freeRemainingMs: Math.max(0, cd.createdAtMs + 7 * 24 * 60 * 60 * 1000 - Date.now()),
          requiresPaymentToDownload: false,
          hasOfficialPdf: Boolean(cd.hasOriginalPdf || cdPdfUrl),
          hasOriginalPdf: Boolean(cd.hasOriginalPdf || cdPdfUrl),
          downloadURL: cdPdfUrl || null,
          pdfUrl: cdPdfUrl || null,
          photoUrl: cdPhotoUrl || null,
          photo: cdPhotoUrl || null,
          agentName: cd.userId,
          biodata: {
            nin: cd.nin,
            bvn: cd.bvn,
            fullName: cd.fullName || cd.label,
            firstName: cd.firstName,
            lastName: cd.lastName,
            middleName: cd.middleName,
            dateOfBirth: cd.dateOfBirth,
            gender: cd.gender,
            phoneNumber: cd.phoneNumber,
            stateOfOrigin: cd.stateOfOrigin,
            address: cd.address,
            residenceLga: cd.residenceLga,
            photo: cd.photoDownloadURL || null,
            photoUrl: cd.photoDownloadURL || null,
            trackingId: cd.trackingId || cd.reference,
          },
          officialPdfBase64: null,
        };
        const hay = [cd.reference, cd.nin, cd.bvn, cd.fullName, cd.phoneNumber, cd.userId, cd.label]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!qLower || hay.includes(qLower)) {
          byRef.set(cd.reference, mapped);
        }
      }
    }
    const merged = Array.from(byRef.values()).sort(
      (a, b) => Number(b.verifiedAtMs || 0) - Number(a.verifiedAtMs || 0)
    );
    res.json({
      query: rawQuery,
      total: merged.length,
      totalStored: Math.max(verifiedIdentityRecords.length, cloudDocs.length, merged.length),
      matched: merged.length > 0,
      records: merged,
    });
    return;
  } catch (err) {
    console.warn('[AdminRecordsSearch] Firestore hydration skipped:', err instanceof Error ? err.message : err);
  }

  res.json({
    query: rawQuery,
    total: publicRecords.length,
    totalStored: verifiedIdentityRecords.length,
    matched: publicRecords.length > 0,
    records: publicRecords,
  });
});

app.post('/api/identity/verify', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    const clientIp = req.ip || 'unknown';
    if (!checkIdentityRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Too many verification requests. Please wait a few minutes and try again.',
      });
      return;
    }

    const rawType = String(req.body?.type || '').trim();
    if (!(rawType in IDENTITY_SERVICE_FEES)) {
      res.status(400).json({ error: 'Unsupported identity verification type.' });
      return;
    }
    const verifyType = rawType as LiveIdentityVerifyType;
    const rawMethodCheck = String(req.body?.method || '').trim().toLowerCase();
    const mappedServiceIds: string[] = [];
    if (rawType === 'nin') {
      mappedServiceIds.push('nin');
      if (rawMethodCheck === 'phone') mappedServiceIds.push('phone');
    } else if (rawType === 'bvn') {
      mappedServiceIds.push('bvn');
    } else if (rawType === 'cac' || rawType === 'kyb_cac') {
      mappedServiceIds.push('kyb_cac');
    } else if (rawType === 'tin' || rawType === 'kyb_tin') {
      mappedServiceIds.push('kyb_tin');
    } else if (rawType === 'nuban') {
      mappedServiceIds.push('nuban_verify');
    } else if (rawType === 'biometrics' || rawType === 'liveness' || rawType === 'face') {
      mappedServiceIds.push('biometrics_verify');
    } else {
      mappedServiceIds.push(rawType);
    }
    if (!(await enforceServerServiceAccess(req, res, mappedServiceIds))) return;

    const serviceMeta = IDENTITY_SERVICE_FEES[verifyType];
    let rawValue = String(req.body?.value || '').replace(/\s+/g, '').trim();

    let verifyMethod: 'nin' | 'phone' | 'bvn' | undefined;
    let ninSlipType: keyof typeof NIN_SLIP_OPTIONS | undefined;
    let bvnSlipType: AuthenticBvnSlipType | undefined;
    let effectiveFee = serviceMeta.fee;
    let effectiveLabel = serviceMeta.label;
    let displayTarget = rawValue;
    let requestPayload: Record<string, unknown> = {};

    if (verifyType === 'nin') {
      const rawMethod = String(req.body?.method || '').trim().toLowerCase();
      if (rawMethod !== 'nin' && rawMethod !== 'phone') {
        res.status(400).json({ error: 'Please select a verification method (NIN or Phone).' });
        return;
      }
      verifyMethod = rawMethod;

      const rawSlip = String(req.body?.slipType || 'premium_slip').trim().toLowerCase();
      if (!(rawSlip in NIN_SLIP_OPTIONS)) {
        res.status(400).json({
          error:
            'Unsupported slip type. Choose Basic slip, Regular slip, Standard slip, Premium slip, or VNIN slip.',
        });
        return;
      }
      ninSlipType = normalizeNinSlipType(rawSlip);
      const slipMeta = NIN_SLIP_OPTIONS[ninSlipType];
      effectiveFee = slipMeta.fee;
      effectiveLabel = `NIN Verification (${slipMeta.label} · ${verifyMethod === 'phone' ? 'Phone' : 'NIN'})`;

      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({
          error:
            'Please acknowledge that you have obtained consent from the data subject before verifying.',
        });
        return;
      }

      if (verifyMethod === 'phone') {
        const cleanedPhone = normalizeNigerianPhone(req.body?.value);
        if (!isValidNigerianPhone(cleanedPhone)) {
          res.status(400).json({
            error:
              'Please enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678).',
          });
          return;
        }
        rawValue = cleanedPhone;
        displayTarget = cleanedPhone;
        requestPayload = {
          nin: cleanedPhone,
          phone: cleanedPhone,
          phone_number: cleanedPhone,
          phoneNumber: cleanedPhone,
          id_number: cleanedPhone,
          method: 'phone',
          slipType: ninSlipType,
        };
      } else {
        const cleanedNin = normalizeNinNumber(req.body?.value);
        if (!isValidNinNumber(cleanedNin)) {
          res.status(400).json({ error: 'Please enter a valid 11-digit NIN number.' });
          return;
        }
        rawValue = cleanedNin;
        displayTarget = cleanedNin;
        requestPayload = {
          id_number: cleanedNin,
          nin: cleanedNin,
          number: cleanedNin,
          method: 'nin',
          slipType: ninSlipType,
        };
      }
    } else if (verifyType === 'bvn') {
      const rawMethod = String(req.body?.method || 'bvn').trim().toLowerCase();
      if (rawMethod && rawMethod !== 'bvn') {
        res.status(400).json({
          error: 'BVN Verification supports 11-digit BVN Number only.',
        });
        return;
      }
      verifyMethod = 'bvn';
      bvnSlipType = normalizeBvnSlipType(req.body?.bvnSlipType || req.body?.slipType || 'full_details');
      const bvnSlipMeta = VERIFYPLATFORM_BVN_SLIP_MAP[bvnSlipType];
      effectiveFee = getDynamicSellingPrice(bvnSlipMeta.pricingId, bvnSlipMeta.defaultFee);
      effectiveLabel = `BVN Verification (${bvnSlipMeta.label})`;

      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({
          error:
            'Please acknowledge that you have obtained consent from the data subject before verifying.',
        });
        return;
      }

      const cleanedBvn = normalizeBvnNumber(req.body?.value);
      if (!isValidBvnNumber(cleanedBvn)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit BVN number.' });
        return;
      }
      rawValue = cleanedBvn;
      displayTarget = cleanedBvn;
      requestPayload = {
        id_number: cleanedBvn,
        bvn: cleanedBvn,
        number: cleanedBvn,
        method: 'bvn',
        bvnSlipType,
      };
    } else if (verifyType === 'bvn_retrieve') {
      if (!/^\+?\d{10,15}$/.test(rawValue)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit phone number for BVN retrieval.' });
        return;
      }
      requestPayload = { phone: rawValue, phone_number: rawValue, phoneNumber: rawValue };
    } else if (verifyType === 'nin_validation') {
      if (!/^\d{11}$/.test(rawValue)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit NIN number.' });
        return;
      }
      requestPayload = { id_number: rawValue, nin: rawValue, number: rawValue };
    } else if (verifyType === 'cac_basic' || verifyType === 'cac_premium') {
      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({ error: 'Please confirm authorization before running KYB verification.' });
        return;
      }
      const rcNumber = String(req.body?.rcNumber || rawValue).trim().toUpperCase().slice(0, 40);
      const businessName = String(req.body?.businessName || '').trim().slice(0, 140);
      if (rcNumber.length < 3 || !/^[A-Z0-9-]+$/.test(rcNumber)) {
        res.status(400).json({ error: 'Please enter a valid CAC RC / BN / IT registration number.' });
        return;
      }
      displayTarget = rcNumber;
      requestPayload = {
        rc_number: rcNumber,
        id_number: rcNumber,
        ...(businessName ? { business_name: businessName, company_name: businessName } : {}),
      };
    } else if (verifyType === 'kyb_tin') {
      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({ error: 'Please confirm authorization before running TIN verification.' });
        return;
      }
      const tinNumber = String(req.body?.tinNumber || rawValue).trim().slice(0, 40);
      if (tinNumber.length < 6 || !/^[0-9-]+$/.test(tinNumber)) {
        res.status(400).json({ error: 'Please enter a valid Tax Identification Number (TIN).' });
        return;
      }
      displayTarget = tinNumber;
      requestPayload = { tin: tinNumber, id_number: tinNumber, number: tinNumber };
    } else if (verifyType === 'nuban_resolve' || verifyType === 'nuban_banks') {
      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({ error: 'Please confirm authorization before running NUBAN verification.' });
        return;
      }
      const accountNumber = String(req.body?.accountNumber || rawValue).replace(/\D/g, '').trim();
      const bankCode = String(req.body?.bankCode || '').replace(/\D/g, '').trim();
      if (!/^\d{10}$/.test(accountNumber)) {
        res.status(400).json({ error: 'Please enter a valid 10-digit NUBAN account number.' });
        return;
      }
      if (verifyType === 'nuban_resolve' && !/^\d{3,6}$/.test(bankCode)) {
        res.status(400).json({ error: 'Please select a valid Nigerian bank.' });
        return;
      }
      displayTarget = verifyType === 'nuban_resolve' ? `${accountNumber} (${bankCode})` : accountNumber;
      requestPayload =
        verifyType === 'nuban_resolve'
          ? { account_number: accountNumber, bank_code: bankCode }
          : { account_number: accountNumber };
    } else if (verifyType === 'face_match') {
      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({ error: 'Please confirm biometric consent before running Face Match.' });
        return;
      }
      const selfieCheck = validateBiometricImageInput(req.body?.selfiePhoto, 'Live Selfie Photo');
      if (!selfieCheck.ok) {
        res.status(400).json({ error: selfieCheck.error });
        return;
      }
      const refCheck = validateBiometricImageInput(req.body?.referencePhoto, 'ID / Target Portrait Photo');
      if (!refCheck.ok) {
        res.status(400).json({ error: refCheck.error });
        return;
      }
      displayTarget = '1:1 Facial Match';
      requestPayload = {
        image_1: selfieCheck.base64Raw,
        image_2: refCheck.base64Raw,
        selfie_image: selfieCheck.base64Raw,
        target_image: refCheck.base64Raw,
      };
    } else if (verifyType === 'liveness') {
      if (req.body?.consentAcknowledged !== true) {
        res.status(400).json({ error: 'Please confirm biometric consent before running Liveness Detection.' });
        return;
      }
      const selfieCheck = validateBiometricImageInput(req.body?.selfiePhoto, 'Live Face Selfie');
      if (!selfieCheck.ok) {
        res.status(400).json({ error: selfieCheck.error });
        return;
      }
      displayTarget = 'Passive Liveness Check';
      requestPayload = {
        image: selfieCheck.base64Raw,
        selfie_image: selfieCheck.base64Raw,
      };
    }

    if (!authUser) {
      res.status(401).json({
        verified: false,
        error: 'Please sign in with your verified 3X Hub account to verify identities.',
      });
      return;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) {
      return;
    }

    const reference = `A3-ID-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const maskedValue =
      displayTarget.length >= 8 && /^\d+$/.test(displayTarget)
        ? `${displayTarget.slice(0, 3)}*****${displayTarget.slice(-3)}`
        : displayTarget;

    // Atomically verify & debit user wallet in Cloud Firestore to prevent concurrent double-spend races,
    // with guaranteed atomic refund on any configuration error, API failure, or timeout.
    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: `identity_${verifyType}`,
      description: `${effectiveLabel} (${maskedValue})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        verified: false,
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    let refunded = false;
    const refundWalletOnFailure = async (
      httpStatus: number,
      reason: string,
      extraMeta?: Record<string, unknown>
    ): Promise<void> => {
      if (!refunded) {
        refunded = true;
        debitTx.status = 'FAILED';
        const refundRes = await creditUserWalletAtomic({
          user: authUser,
          amountNgn: effectiveFee,
          reference: `${reference}-RF`,
          serviceId: `identity_${verifyType}_refund`,
          description: `Auto-Refund: ${effectiveLabel} (${maskedValue})`,
          txKind: 'WALLET_REFUND',
          status: 'REFUNDED',
        });
        const refundTx = refundRes.transaction;
        savePortalState();

        const brandedErr = get3XHubErrorMessage(reason, 'verification', effectiveFee);
        res.status(httpStatus).json({
          verified: false,
          refunded: true,
          refundedAmount: effectiveFee,
          errorTitle: brandedErr.title,
          errorKind: brandedErr.kind,
          reference,
          walletBalance: authUser.walletBalance,
          transactions: refundTx ? [refundTx, debitTx] : [debitTx],
          rateLimit: getVerifyPlatformRateLimitStatus(),
          ...(extraMeta || {}),
          error: brandedErr.message,
        });
      }
    };

    const verifyPlatformKey = getVerifyPlatformApiKey();
    const lumiSecretKey = getIdentitySecretKey();

    // Route supported verification services directly to Verifyplatform when VERIFYPLATFORM_API_KEY is configured
    const canRouteToVerifyPlatform =
      Boolean(verifyPlatformKey) &&
      (verifyType === 'nin' ||
        (verifyType === 'bvn' && verifyMethod === 'bvn') ||
        verifyType === 'cac_basic' ||
        verifyType === 'cac_premium' ||
        verifyType === 'kyb_tin' ||
        verifyType === 'nuban_resolve');

    if (canRouteToVerifyPlatform) {
      let vpEndpoint = 'nin_by_nin.php';
      let vpPayload: Record<string, unknown> = {};

      if (verifyType === 'nin' && (verifyMethod === 'nin' || verifyMethod === 'phone')) {
        const resolvedSlip = normalizeNinSlipType(ninSlipType);
        vpEndpoint = resolveVerifyPlatformNinEndpoint(resolvedSlip, verifyMethod, process.env);
        // CRITICAL: Verifyplatform expects `{ api_key, nin: cleaned11DigitValue }` for BOTH NIN and Phone endpoints
        vpPayload = { nin: rawValue };
      } else if (verifyType === 'bvn') {
        const resolvedBvnSlip = bvnSlipType || normalizeBvnSlipType(req.body?.bvnSlipType);
        vpEndpoint = resolveVerifyPlatformBvnEndpoint(resolvedBvnSlip, process.env);
        vpPayload = { bvn: rawValue };
      } else if (verifyType === 'cac_basic' || verifyType === 'cac_premium') {
        vpEndpoint = 'lookup.php';
        const rawRc = String(req.body?.rcNumber || rawValue).trim().toUpperCase();
        const detectedType = rawRc.startsWith('BN')
          ? 'BN'
          : rawRc.startsWith('IT')
            ? 'IT'
            : rawRc.startsWith('LLP')
              ? 'LLP'
              : rawRc.startsWith('LP')
                ? 'LP'
                : String(req.body?.companyType || 'RC').trim().toUpperCase();
        vpPayload = {
          service: verifyType,
          rc_number: rawRc.replace(/^(RC|BN|IT|LLP|LP)[\s-]*/i, '').replace(/\D/g, '') || rawRc,
          company_type: ['RC', 'BN', 'IT', 'LP', 'LLP'].includes(detectedType) ? detectedType : 'RC',
        };
      } else if (verifyType === 'kyb_tin') {
        vpEndpoint = 'lookup.php';
        vpPayload = {
          service: 'tin',
          number: String(req.body?.tinNumber || rawValue).trim(),
        };
      } else if (verifyType === 'nuban_resolve') {
        vpEndpoint = 'lookup.php';
        vpPayload = {
          service: 'bank_account',
          number: String(req.body?.accountNumber || rawValue).replace(/\D/g, ''),
          bank_code: String(req.body?.bankCode || '').replace(/\D/g, ''),
        };
      }

      const vpResult = await callVerifyPlatform(vpEndpoint, vpPayload, 28000);
      const vpJson = vpResult.json;
      const vpStatus = String(vpJson.status ?? '').trim().toLowerCase();
      const isLookupEndpoint = vpEndpoint === 'lookup.php';
      const extractedSlip = isLookupEndpoint
        ? {
            pdfBase64: null,
            pdfUrl: null,
            detectedField: null,
            ...collectSanitizedResponseKeys(vpJson),
          }
        : extractSlipFromVerifyPlatformResponse(vpJson);
      const vpSucceeded = isVerifyPlatformCallSuccessful(vpResult, vpJson, extractedSlip);

      if (!vpSucceeded) {
        const rawProviderMsg = String(vpJson.message || vpJson.error || vpJson.detail || '').trim();
        const isNotFoundResponse =
          vpResult.httpStatus === 404 ||
          /record\s*not\s*found|does\s*not\s*exist|no\s*(matching\s*)?record|not\s*found/i.test(
            rawProviderMsg
          );
        const isClientLookupRejection =
          isNotFoundResponse ||
          (vpResult.httpStatus >= 400 &&
            vpResult.httpStatus < 500 &&
            vpResult.httpStatus !== 401 &&
            vpResult.httpStatus !== 403 &&
            vpResult.httpStatus !== 429);
        const mappedStatus = vpResult.timedOut
          ? 504
          : vpResult.httpStatus === 429
            ? 429
            : vpResult.httpStatus === 503
              ? 503
              : isNotFoundResponse
                ? 404
                : isClientLookupRejection
                  ? 400
                  : 502;
        const providerMsg =
          rawProviderMsg ||
          (vpResult.timedOut
            ? '3X Hub verification request timed out.'
            : mappedStatus === 429
              ? '3X Hub verification rate limit reached (60 requests/hour). Please wait briefly and resume.'
              : mappedStatus === 503
                ? '3X Hub verification service is temporarily unavailable (HTTP 503). Please retry shortly.'
                : `3X Hub verification returned HTTP ${vpResult.httpStatus} (status: ${vpStatus || 'unknown'}).`);
        if (isClientLookupRejection) {
          console.warn(
            `[NIN/Identity Lookup Miss] endpoint=${vpEndpoint} method=${verifyMethod || verifyType} http=${mappedStatus} message=${providerMsg}`
          );
        } else {
          console.error(
            `[NIN/Identity Verify Failed] endpoint=${vpEndpoint} method=${verifyMethod || verifyType} error=${providerMsg}`
          );
        }
        await refundWalletOnFailure(mappedStatus, providerMsg, {
          notFound: isNotFoundResponse,
          rateLimited: mappedStatus === 429,
          serviceUnavailable: mappedStatus === 503,
          ...(vpResult.retryAfterSeconds ? { retryAfterSeconds: vpResult.retryAfterSeconds } : {}),
        });
        return;
      }

      // If Verifyplatform returned an allowlisted Verifyplatform PDF URL without base64, try a non-blocking fetch
      let officialPdfBase64 = extractedSlip.pdfBase64;
      const officialPdfUrl = extractedSlip.pdfUrl;
      if (!officialPdfBase64 && officialPdfUrl) {
        officialPdfBase64 = await maybeFetchPdfBase64FromAllowlistedUrl(officialPdfUrl);
      }

      const rawUserData = extractSanitizedUserDataMap(vpJson);
      const slipMissingOnPaidSuccess =
        (verifyType === 'nin' || verifyType === 'bvn') && !officialPdfBase64 && !officialPdfUrl;

      // Debug safety net: if Verifyplatform succeeded (and billed the API wallet) without a PDF field,
      // NEVER block or discard user_data — log top-level JSON keys cleanly (no API key) and return user_data immediately!
      if (slipMissingOnPaidSuccess) {
        console.warn(
          `[Verifyplatform Slip Missing Debug] type=${verifyType} endpoint=${vpEndpoint} method=${verifyMethod || verifyType} topLevelKeys=${JSON.stringify(extractedSlip.topLevelKeys)} responseKeys=${JSON.stringify(extractedSlip.responseKeys)}`
        );
      }

      const biodata = extractBiodataRecord(
        vpJson,
        isLookupEndpoint ? 'verifyplatform_lookup' : 'verifyplatform_slip'
      );
      if (verifyType === 'nin' && !biodata.nin && verifyMethod === 'nin' && /^\d{11}$/.test(rawValue)) {
        biodata.nin = rawValue;
      }
      if (verifyType === 'nin' && !biodata.phoneNumber && verifyMethod === 'phone' && /^0\d{10}$/.test(rawValue)) {
        biodata.phoneNumber = rawValue;
      }
      if (verifyType === 'bvn' && !biodata.bvn && /^\d{11}$/.test(rawValue)) {
        biodata.bvn = rawValue;
      }
      if (officialPdfBase64) {
        try {
          await enrichBiodataFromOfficialPdf(biodata, officialPdfBase64);
        } catch (enrichErr) {
          console.warn('[Verifyplatform PDF Enrichment Skipped]', enrichErr instanceof Error ? enrichErr.message : enrichErr);
        }
      }
      const verifiedAt = formatNowTimestamp();
      const slipLabelResolved =
        verifyType === 'bvn' && bvnSlipType
          ? VERIFYPLATFORM_BVN_SLIP_MAP[bvnSlipType].label
          : ninSlipType
            ? NIN_SLIP_OPTIONS[ninSlipType].label
            : effectiveLabel;
      const bvnVerificationType =
        verifyType === 'bvn' && bvnSlipType
          ? VERIFYPLATFORM_BVN_SLIP_MAP[bvnSlipType].firestoreType
          : undefined;
      const resolvedIdentifier =
        verifyType === 'nin'
          ? biodata.nin || displayTarget
          : verifyType === 'bvn'
            ? biodata.bvn || displayTarget
            : displayTarget;
      const resolvedMaskedDisplay =
        verifyType === 'nin' && biodata.nin
          ? biodata.nin
          : verifyType === 'bvn' && biodata.bvn
            ? biodata.bvn
            : maskedValue;

      const upstreamApiReference =
        String(vpJson.reference || vpJson.transaction_id || vpJson.ref || '').trim().slice(0, 120) ||
        reference;

      const storedRecord: VerifiedIdentityRecord = {
        id: `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        reference,
        apiReference: upstreamApiReference,
        userId: authUser.id,
        userEmail: authUser.email,
        agentName: authUser.name,
        identityType: verifyType,
        method: verifyMethod,
        slipType: ninSlipType,
        bvnSlipType: verifyType === 'bvn' ? bvnSlipType : undefined,
        slipLabel: slipLabelResolved,
        queryIdentifier: resolvedIdentifier,
        maskedValue: resolvedMaskedDisplay,
        fee: effectiveFee,
        verifiedAt,
        verifiedAtMs: Date.now(),
        biodata,
        officialPdfBase64,
        hasOriginalPdf: Boolean(officialPdfBase64 || officialPdfUrl),
      };
      verifiedIdentityRecords.unshift(storedRecord);

      adminQueue.unshift({
        id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        reference,
        agentName: authUser.name,
        agentEmail: authUser.email,
        category: serviceMeta.category,
        serviceTitle: effectiveLabel,
        targetIdentity: resolvedMaskedDisplay,
        details: biodata.fullName
          ? `3X Hub live verified: ${biodata.fullName}`
          : '3X Hub live API verified',
        fee: effectiveFee,
        status: 'Approved',
        submittedAt: verifiedAt,
      });
      syncAgentFromUser(authUser);
      savePortalState();

      // Server-First Atomic Save: Upload EXACT original PDF bytes to Firebase Storage & persist record to Firestore BEFORE responding
      let cloudRecord: {
        docId: string;
        downloadURL: string;
        pdfUrl: string;
        storagePath: string;
        fileName: string;
        hasOriginalPdf: boolean;
      } | null = null;
      try {
        const { persistVerificationSlipServerFirst } = await loadServerCloudRecords();
        const ninRecordTypeMap: Record<string, 'NIN_BASIC' | 'NIN_REGULAR' | 'NIN_STANDARD' | 'NIN_PREMIUM' | 'NIN_VNIN'> = {
          basic_slip: 'NIN_BASIC',
          regular_slip: 'NIN_REGULAR',
          standard_slip: 'NIN_STANDARD',
          premium_slip: 'NIN_PREMIUM',
          vnin_slip: 'NIN_VNIN',
        };
        const resolvedServerType =
          verifyType === 'bvn'
            ? bvnVerificationType || 'BVN_FULL_DETAILS'
            : verifyType === 'nin'
              ? ninRecordTypeMap[ninSlipType || 'premium_slip'] || 'NIN_PREMIUM'
              : 'VERIFICATION';
        const subjectLabel =
          biodata.fullName ||
          biodata.companyName ||
          biodata.accountName ||
          resolvedMaskedDisplay ||
          reference;
        const savedCloud = await persistVerificationSlipServerFirst({
          userId: resolveRequestCloudUid(req, authUser),
          reference,
          apiReference: upstreamApiReference,
          pdfBase64: officialPdfBase64,
          photoBase64: biodata.photo || null,
          fileName: `3XHUB_Slip_${reference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
          label: `${slipLabelResolved} · ${subjectLabel}`,
          type: resolvedServerType,
          bvn: verifyType === 'bvn' ? biodata.bvn || rawValue : biodata.bvn || null,
          nin: verifyType === 'nin' ? biodata.nin || (verifyMethod === 'nin' ? rawValue : null) : biodata.nin || null,
          fullName: biodata.fullName || biodata.companyName || biodata.accountName || null,
          firstName: biodata.firstName || null,
          lastName: biodata.lastName || null,
          middleName: biodata.middleName || null,
          dateOfBirth: biodata.dateOfBirth || null,
          gender: biodata.gender || null,
          phoneNumber: biodata.phoneNumber || null,
          stateOfOrigin: biodata.stateOfOrigin || null,
          address: biodata.address || null,
          residenceLga: biodata.residenceLga || null,
          trackingId: biodata.trackingId || null,
          slipType: verifyType === 'bvn' ? bvnSlipType || null : ninSlipType || verifyType,
          method: verifyMethod || verifyType,
          amount: effectiveFee,
        });
        if (savedCloud.photoDownloadURL) {
          biodata.photo = savedCloud.photoDownloadURL;
        }
        if (savedCloud.ok) {
          cloudRecord = {
            docId: savedCloud.docId,
            downloadURL: savedCloud.downloadURL,
            pdfUrl: savedCloud.pdfUrl || savedCloud.downloadURL,
            storagePath: savedCloud.storagePath,
            fileName: savedCloud.fileName,
            hasOriginalPdf: Boolean(savedCloud.downloadURL),
          };
          if (savedCloud.downloadURL) {
            storedRecord.downloadURL = savedCloud.downloadURL;
            storedRecord.pdfUrl = savedCloud.downloadURL;
            storedRecord.hasOriginalPdf = true;
            savePortalState();
          }
        }
      } catch (cloudSaveErr) {
        console.warn('[Identity Verify] Server-first Firebase save warning:', cloudSaveErr instanceof Error ? cloudSaveErr.message : cloudSaveErr);
      }

      if (!storedRecord.pdfUrl && officialPdfUrl) {
        storedRecord.pdfUrl = officialPdfUrl;
      }
      const resolvedPermanentPdfUrl = cloudRecord?.downloadURL || officialPdfUrl || null;
      const publicRecordWithCloud = {
        ...toPublicVerifiedRecord(storedRecord, false),
        apiReference: upstreamApiReference,
        hasOriginalPdf: Boolean(officialPdfBase64 || resolvedPermanentPdfUrl),
        ...(cloudRecord?.downloadURL ? { downloadURL: cloudRecord.downloadURL } : {}),
        ...(resolvedPermanentPdfUrl ? { pdfUrl: resolvedPermanentPdfUrl } : {}),
      };

      res.json({
        verified: true,
        provider: '3X Hub',
        endpoint: vpEndpoint,
        type: verifyType,
        method: verifyMethod,
        slipType: ninSlipType,
        bvnSlipType,
        verificationType: bvnVerificationType,
        slipLabel: slipLabelResolved,
        reference,
        apiReference: upstreamApiReference,
        maskedValue: resolvedMaskedDisplay,
        fee: effectiveFee,
        verifiedAt,
        walletBalance: authUser.walletBalance,
        transaction: debitTx,
        record: publicRecordWithCloud,
        hasOriginalPdf: Boolean(officialPdfBase64 || resolvedPermanentPdfUrl),
        ...(cloudRecord
          ? {
              cloudRecord,
              downloadURL: cloudRecord.downloadURL,
              ...(cloudRecord.downloadURL ? { pdfUrl: cloudRecord.downloadURL } : {}),
            }
          : {}),
        biodata,
        user_data: rawUserData,
        rateLimit: getVerifyPlatformRateLimitStatus(),
        ...(officialPdfBase64
          ? {
              officialPdfBase64,
              pdfBase64: officialPdfBase64,
              pdf_base64: officialPdfBase64,
            }
          : {}),
        ...(officialPdfUrl ? { pdfUrl: officialPdfUrl, pdf_url: officialPdfUrl } : {}),
        ...(extractedSlip.detectedField ? { slipDetectedField: extractedSlip.detectedField } : {}),
        ...(slipMissingOnPaidSuccess
          ? {
              slipMissingWarning: true,
              providerTopLevelKeys: extractedSlip.topLevelKeys,
              providerResponseKeys: extractedSlip.responseKeys,
            }
          : {}),
        message: sanitizeProviderTextForClient(vpJson.message) || 'Verification completed successfully.',
      });
      return;
    }

    if (!lumiSecretKey) {
      await refundWalletOnFailure(
        503,
        '3X Hub Verification Service is temporarily unavailable. Please try again later.'
      );
      return;
    }

    const resolved = resolveIdentityEndpoint(verifyType, verifyMethod, ninSlipType);
    if (!resolved.url) {
      await refundWalletOnFailure(503, resolved.error || 'Identity provider endpoint is misconfigured.');
      return;
    }

    const appId = process.env.IDENTITY_API_APP_ID?.trim();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${lumiSecretKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Idempotency-Key': reference,
    };
    if (appId) {
      headers['app-id'] = appId;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
      const providerRes = await fetch(resolved.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestPayload),
        signal: controller.signal,
      });

      const providerJson = (await providerRes.json().catch(() => ({}))) as {
        status?: boolean | string;
        success?: boolean;
        message?: string;
        detail?: string;
        error?: string;
      };

      const explicitlyFailed =
        providerJson.status === false ||
        providerJson.success === false ||
        providerJson.status === 'error' ||
        providerJson.status === 'failed';

      if (!providerRes.ok || explicitlyFailed) {
        const providerMsg =
          providerJson.message ||
          providerJson.detail ||
          providerJson.error ||
          `Verification provider returned HTTP ${providerRes.status}.`;
        await refundWalletOnFailure(
          providerRes.status === 404 ? 404 : 502,
          `Identity verification failed: ${providerMsg}`
        );
        return;
      }

      const biodata = extractBiodataRecord(providerJson);
      const verifiedAt = formatNowTimestamp();
      const slipLabelResolved = ninSlipType ? NIN_SLIP_OPTIONS[ninSlipType].label : effectiveLabel;

      const storedRecord: VerifiedIdentityRecord = {
        id: `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        reference,
        userId: authUser.id,
        userEmail: authUser.email,
        agentName: authUser.name,
        identityType: verifyType,
        method: verifyMethod,
        slipType: ninSlipType,
        slipLabel: slipLabelResolved,
        queryIdentifier: displayTarget,
        maskedValue,
        fee: effectiveFee,
        verifiedAt,
        verifiedAtMs: Date.now(),
        biodata,
      };
      verifiedIdentityRecords.unshift(storedRecord);

      adminQueue.unshift({
        id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        reference,
        agentName: authUser.name,
        agentEmail: authUser.email,
        category: serviceMeta.category,
        serviceTitle: effectiveLabel,
        targetIdentity: maskedValue,
        details: biodata.fullName
          ? `LumiID live verified: ${biodata.fullName}`
          : biodata.livenessStatus
            ? `LumiID Biometrics: ${biodata.livenessStatus}${biodata.matchScore ? ` (${biodata.matchScore})` : ''}`
            : 'LumiID live API verified',
        fee: effectiveFee,
        status: 'Approved',
        submittedAt: verifiedAt,
      });
      syncAgentFromUser(authUser);
      savePortalState();

      res.json({
        verified: true,
        type: verifyType,
        method: verifyMethod,
        slipType: ninSlipType,
        slipLabel: slipLabelResolved,
        reference,
        maskedValue,
        fee: effectiveFee,
        verifiedAt,
        walletBalance: authUser.walletBalance,
        transaction: debitTx,
        record: toPublicVerifiedRecord(storedRecord, false),
        biodata,
        message: providerJson.message || 'Verification completed successfully.',
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        await refundWalletOnFailure(504, 'Verification request timed out.');
        return;
      }
      await refundWalletOnFailure(502, 'Unable to reach the identity verification provider right now.');
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    console.error('Identity verification error:', err);
    res.status(500).json({ verified: false, error: 'Unable to process identity verification right now.' });
  }
});

// ============================================================================
// Verifyplatform Full 28-Service Live API Suite (Demo NIN, Async & 20 Lookups)
// ============================================================================
interface VerifyPlatformLookupMeta {
  code: string;
  label: string;
  group: 'tin' | 'cac' | 'id' | 'vehicle' | 'bank' | 'meter';
  pricingId: string;
  defaultFee: number;
  apiCost: number;
  category: ServiceQueueItem['category'];
}

const VERIFYPLATFORM_LOOKUP_CATALOG: Record<string, VerifyPlatformLookupMeta> = {
  tin: { code: 'tin', label: 'TIN Verification', group: 'tin', pricingId: 'vp-tin', defaultFee: 500, apiCost: 270, category: 'CAC_FILING' },
  tin_by_nin: { code: 'tin_by_nin', label: 'Get TIN with NIN', group: 'tin', pricingId: 'vp-tin-nin', defaultFee: 500, apiCost: 270, category: 'CAC_FILING' },
  tin_by_phone: { code: 'tin_by_phone', label: 'Get TIN with Phone Number', group: 'tin', pricingId: 'vp-tin-phone', defaultFee: 500, apiCost: 270, category: 'CAC_FILING' },
  tin_by_cac: { code: 'tin_by_cac', label: 'Get TIN with RC Number', group: 'tin', pricingId: 'vp-tin-cac', defaultFee: 500, apiCost: 270, category: 'CAC_FILING' },
  tcc: { code: 'tcc', label: 'Tax Clearance Certificate (TCC)', group: 'tin', pricingId: 'vp-tcc', defaultFee: 500, apiCost: 270, category: 'CAC_FILING' },
  business_tax: { code: 'business_tax', label: 'Business Tax Number', group: 'tin', pricingId: 'vp-business-tax', defaultFee: 700, apiCost: 270, category: 'CAC_FILING' },
  scuml: { code: 'scuml', label: 'SCUML Check', group: 'cac', pricingId: 'vp-scuml', defaultFee: 680, apiCost: 180, category: 'CAC_FILING' },
  cac_basic: { code: 'cac_basic', label: 'CAC Search (Basic)', group: 'cac', pricingId: 'vp-cac-basic', defaultFee: 400, apiCost: 230, category: 'CAC_FILING' },
  cac_advance: { code: 'cac_advance', label: 'CAC Search with Directors', group: 'cac', pricingId: 'vp-cac-advance', defaultFee: 600, apiCost: 360, category: 'CAC_FILING' },
  cac_premium: { code: 'cac_premium', label: 'CAC Search (Premium)', group: 'cac', pricingId: 'vp-cac-premium', defaultFee: 2000, apiCost: 1350, category: 'CAC_FILING' },
  drivers_license: { code: 'drivers_license', label: "Driver's Licence Verification", group: 'id', pricingId: 'vp-drivers-license', defaultFee: 730, apiCost: 230, category: 'NIN_VERIFY' },
  passport: { code: 'passport', label: 'International Passport Verification', group: 'id', pricingId: 'vp-passport', defaultFee: 500, apiCost: 270, category: 'NIN_VERIFY' },
  voters_card: { code: 'voters_card', label: "Voter's Card (PVC) Verification", group: 'id', pricingId: 'vp-voters-card', defaultFee: 1000, apiCost: 720, category: 'NIN_VERIFY' },
  plate_number: { code: 'plate_number', label: 'Plate Number Check', group: 'vehicle', pricingId: 'vp-plate-number', defaultFee: 350, apiCost: 180, category: 'CAC_FILING' },
  plate_advance: { code: 'plate_advance', label: 'Plate Number Check (Advanced)', group: 'vehicle', pricingId: 'vp-plate-advance', defaultFee: 400, apiCost: 230, category: 'CAC_FILING' },
  vin_chassis: { code: 'vin_chassis', label: 'Chassis (VIN) Check', group: 'vehicle', pricingId: 'vp-vin-chassis', defaultFee: 400, apiCost: 230, category: 'CAC_FILING' },
  bank_account: { code: 'bank_account', label: 'Bank Account Name Lookup', group: 'bank', pricingId: 'vp-bank-account', defaultFee: 150, apiCost: 90, category: 'BVN_LOOKUP' },
  bank_account_match: { code: 'bank_account_match', label: 'Bank Account Name Match', group: 'bank', pricingId: 'vp-bank-account-match', defaultFee: 250, apiCost: 140, category: 'BVN_LOOKUP' },
  bvn_bank_verify: { code: 'bvn_bank_verify', label: 'BVN + Bank Account Match', group: 'bank', pricingId: 'vp-bvn-bank-verify', defaultFee: 200, apiCost: 90, category: 'BVN_LOOKUP' },
  meter_address: { code: 'meter_address', label: 'Address by Electricity Meter', group: 'meter', pricingId: 'vp-meter-address', defaultFee: 600, apiCost: 360, category: 'CAC_FILING' },
};

const VERIFYPLATFORM_ASYNC_CATALOG: Record<
  VerifyPlatformAsyncJobType,
  {
    submitEndpoint: string;
    statusEndpoint: string;
    label: string;
    pricingId: string;
    defaultFee: number;
    category: ServiceQueueItem['category'];
  }
> = {
  bvn_retrieval: {
    submitEndpoint: 'bvn_retrieval.php',
    statusEndpoint: 'bvn_retrieval_status.php',
    label: 'BVN Retrieval (Phone + Name)',
    pricingId: 'prc-3',
    defaultFee: 1000,
    category: 'BVN_LOOKUP',
  },
  ipe: {
    submitEndpoint: 'ipe.php',
    statusEndpoint: 'ipe_status.php',
    label: 'IPE Clearance',
    pricingId: 'vp-ipe',
    defaultFee: 800,
    category: 'NIN_MODIFICATION',
  },
  ipe_modification: {
    submitEndpoint: 'ipe_modification.php',
    statusEndpoint: 'ipe_modification_status.php',
    label: 'IPE Modification Clearance',
    pricingId: 'vp-ipe-mod',
    defaultFee: 1200,
    category: 'NIN_MODIFICATION',
  },
  validation: {
    submitEndpoint: 'validation.php',
    statusEndpoint: 'validation_status.php',
    label: 'NIN Validation',
    pricingId: 'vp-validation',
    defaultFee: 1000,
    category: 'NIN_MODIFICATION',
  },
  personalization: {
    submitEndpoint: 'personalization.php',
    statusEndpoint: 'personalization_status.php',
    label: 'NIN Personalisation',
    pricingId: 'vp-personalization',
    defaultFee: 300,
    category: 'NIN_MODIFICATION',
  },
};

let verifyPlatformListCache: { fetchedAt: number; payload: Record<string, unknown> } | null = null;

app.get('/api/verifyplatform/status', (_req, res) => {
  const configured = Boolean(getVerifyPlatformApiKey());
  res.json({
    provider: '3X Hub',
    configured,
    totalServices: 28,
    statusChecksFree: true,
    rateLimit: getVerifyPlatformRateLimitStatus(),
    pricing: {
      ninBasic: getDynamicSellingPrice('prc-1', NIN_SLIP_OPTIONS.basic_slip.fee),
      ninRegular: getDynamicSellingPrice('prc-1', NIN_SLIP_OPTIONS.regular_slip.fee),
      ninStandard: getDynamicSellingPrice('vp-nin-standard', NIN_SLIP_OPTIONS.standard_slip.fee),
      ninPremium: getDynamicSellingPrice('prc-1', NIN_SLIP_OPTIONS.premium_slip.fee),
      ninVnin: getDynamicSellingPrice('prc-1', NIN_SLIP_OPTIONS.vnin_slip.fee),
      bvnFullDetails: getDynamicSellingPrice('vp-bvn-full-details', 140),
      bvnPremium: getDynamicSellingPrice('vp-bvn-premium', 140),
      bvnRetrieval: getDynamicSellingPrice(
        VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.pricingId,
        VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.defaultFee
      ),
      plasticIdPremium: getDynamicSellingPrice('plastic-id-premium', 160),
      plasticIdPremiumPhone: getDynamicSellingPrice('plastic-id-premium-phone', 200),
      ninDemo: getDynamicSellingPrice('vp-nin-demo', 250),
      pvcStudioCard: getDynamicSellingPrice('pvc-studio-card', 20),
      pvcStudioA4: getDynamicSellingPrice('pvc-studio-a4', 200),
    },
  });
});

// Dedicated Premium-Only Plastic ID Card (Bulk A4) verification endpoint:
// Strictly enforces Verifyplatform Premium endpoints (nin_by_nin.php or nin_by_phone_premium.php),
// charges ₦160 per successful verification (status === "success"), and auto-refunds failed items individually.
app.post('/api/verifyplatform/plastic-id-premium', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord }).authUser;
    if (!authUser) {
      res.status(401).json({
        verified: false,
        status: 'error',
        error: 'Please sign in with your verified 3X Hub account to continue.',
      });
      return;
    }

    if (!(await enforceServerServiceAccess(req, res, ['plastic_id_card']))) return;

    const rawMethod = String(req.body?.method || '').trim().toLowerCase();
    if (rawMethod !== 'nin' && rawMethod !== 'phone') {
      res.status(400).json({
        verified: false,
        status: 'error',
        error: 'Plastic ID Card (Bulk A4) supports Premium Search by NIN or Search by Phone Number only.',
      });
      return;
    }

    if (req.body?.consentAcknowledged !== true) {
      res.status(400).json({
        verified: false,
        status: 'error',
        error: 'Please confirm data-subject consent before verifying.',
      });
      return;
    }

    const digits =
      rawMethod === 'phone'
        ? normalizeNigerianPhone(req.body?.value)
        : normalizeNinNumber(req.body?.value);
    if (rawMethod === 'nin' && !isValidNinNumber(digits)) {
      res.status(400).json({
        verified: false,
        status: 'error',
        error: 'Enter a valid 11-digit NIN number.',
      });
      return;
    }
    if (rawMethod === 'phone' && !isValidNigerianPhone(digits)) {
      res.status(400).json({
        verified: false,
        status: 'error',
        error: 'Enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678).',
      });
      return;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) {
      return;
    }

    const effectiveFee =
      rawMethod === 'phone'
        ? getDynamicSellingPrice('plastic-id-premium-phone', 200)
        : getDynamicSellingPrice('plastic-id-premium', 160);

    const reference = `A3-PID-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const maskedValue = `${digits.slice(0, 3)}*****${digits.slice(-3)}`;
    const methodLabel = rawMethod === 'phone' ? 'Phone' : 'NIN';
    const effectiveLabel = `Plastic ID Premium Slip (${methodLabel})`;

    // Atomic Cloud Firestore wallet debit to prevent concurrent double-spend, with guaranteed idempotent auto-refund on failure
    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: `plastic_id_premium_${rawMethod}`,
      description: `${effectiveLabel} (${maskedValue})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        verified: false,
        status: 'error',
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    let refunded = false;
    const refundWalletOnFailure = async (
      httpStatus: number,
      reason: string,
      extraMeta?: Record<string, unknown>
    ): Promise<void> => {
      if (!refunded) {
        refunded = true;
        debitTx.status = 'FAILED';
        const refundRes = await creditUserWalletAtomic({
          user: authUser,
          amountNgn: effectiveFee,
          reference: `${reference}-RF`,
          serviceId: `plastic_id_premium_${rawMethod}_refund`,
          description: `Auto-Refund: ${effectiveLabel} (${maskedValue})`,
          txKind: 'WALLET_REFUND',
          status: 'REFUNDED',
        });
        const refundTx = refundRes.transaction;
        savePortalState();

        const brandedErr = get3XHubErrorMessage(reason, 'verification', effectiveFee);
        res.status(httpStatus).json({
          verified: false,
          status: 'error',
          refunded: true,
          refundedAmount: effectiveFee,
          errorTitle: brandedErr.title,
          errorKind: brandedErr.kind,
          reference,
          walletBalance: authUser.walletBalance,
          transactions: refundTx ? [refundTx, debitTx] : [debitTx],
          rateLimit: getVerifyPlatformRateLimitStatus(),
          ...(extraMeta || {}),
          error: brandedErr.message,
        });
      }
    };

    // Strictly Verifyplatform Premium endpoints only (configurable via lib/verifyplatformConfig.ts)
    const vpEndpoint = resolveVerifyPlatformNinEndpoint('premium_slip', rawMethod, process.env);
    // Verifyplatform phone & NIN endpoints BOTH expect the 11-digit identifier in the "nin" field
    const vpResult = await callVerifyPlatform(vpEndpoint, { nin: digits }, 28000);
    const vpJson = vpResult.json;
    const vpStatus = String(vpJson.status ?? '').trim().toLowerCase();
    const extractedSlip = extractSlipFromVerifyPlatformResponse(vpJson);
    const isSuccess = isVerifyPlatformCallSuccessful(vpResult, vpJson, extractedSlip);

    if (!isSuccess) {
      const mappedStatus = vpResult.timedOut
        ? 504
        : vpResult.httpStatus === 429
          ? 429
          : vpResult.httpStatus === 503
            ? 503
            : vpResult.httpStatus === 404
              ? 404
              : 502;
      const providerMsg =
        String(vpJson.message || vpJson.error || vpJson.detail || '').trim() ||
        (vpResult.timedOut
          ? '3X Hub verification request timed out.'
          : mappedStatus === 429
            ? '3X Hub verification rate limit reached (HTTP 429). Please wait briefly and resume.'
            : mappedStatus === 503
              ? '3X Hub verification service is temporarily unavailable (HTTP 503). Retrying shortly.'
              : `3X Hub verification returned HTTP ${vpResult.httpStatus} (status: ${vpStatus || 'unknown'}).`);

      await refundWalletOnFailure(mappedStatus, `3X Hub verification error: ${providerMsg}`, {
        providerError: providerMsg,
        endpoint: vpEndpoint,
        rateLimited: mappedStatus === 429,
        serviceUnavailable: mappedStatus === 503,
        ...(vpResult.retryAfterSeconds ? { retryAfterSeconds: vpResult.retryAfterSeconds } : {}),
      });
      return;
    }

    let officialPdfBase64 = extractedSlip.pdfBase64;
    const officialPdfUrl = extractedSlip.pdfUrl;
    if (!officialPdfBase64 && officialPdfUrl) {
      officialPdfBase64 = await maybeFetchPdfBase64FromAllowlistedUrl(officialPdfUrl);
    }

    const rawUserData = extractSanitizedUserDataMap(vpJson);
    const slipMissingOnPaidSuccess = !officialPdfBase64 && !officialPdfUrl;
    if (slipMissingOnPaidSuccess) {
      console.warn(
        `[Verifyplatform Plastic ID Slip Missing Debug] endpoint=${vpEndpoint} method=${rawMethod} topLevelKeys=${JSON.stringify(extractedSlip.topLevelKeys)} responseKeys=${JSON.stringify(extractedSlip.responseKeys)}`
      );
    }

    const biodata = extractBiodataRecord(vpJson, 'verifyplatform_slip');
    if (!biodata.nin && rawMethod === 'nin') biodata.nin = digits;
    if (!biodata.phoneNumber && rawMethod === 'phone') biodata.phoneNumber = digits;
    if (officialPdfBase64) {
      try {
        await enrichBiodataFromOfficialPdf(biodata, officialPdfBase64);
      } catch (enrichErr) {
        console.warn('[Plastic ID PDF Enrichment Skipped]', enrichErr instanceof Error ? enrichErr.message : enrichErr);
      }
    }

    const verifiedAt = formatNowTimestamp();
    const resolvedIdentifier = biodata.nin || digits;

    const upstreamApiReference =
      String(vpJson.reference || vpJson.transaction_id || vpJson.ref || '').trim().slice(0, 120) ||
      reference;

    const storedRecord: VerifiedIdentityRecord = {
      id: `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      reference,
      apiReference: upstreamApiReference,
      userId: authUser.id,
      userEmail: authUser.email,
      agentName: authUser.name,
      identityType: 'nin',
      method: rawMethod,
      slipType: 'premium_slip',
      slipLabel: 'Premium Slip (Plastic ID)',
      queryIdentifier: resolvedIdentifier,
      maskedValue: resolvedIdentifier,
      fee: effectiveFee,
      verifiedAt,
      verifiedAtMs: Date.now(),
      biodata,
      officialPdfBase64,
      hasOriginalPdf: Boolean(officialPdfBase64 || officialPdfUrl),
    };
    verifiedIdentityRecords.unshift(storedRecord);

    adminQueue.unshift({
      id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      reference,
      agentName: authUser.name,
      agentEmail: authUser.email,
      category: 'NIN_VERIFY',
      serviceTitle: effectiveLabel,
      targetIdentity: resolvedIdentifier,
      details: biodata.fullName
        ? `3X Hub Premium Plastic ID: ${biodata.fullName}`
        : '3X Hub Premium Plastic ID verified',
      fee: effectiveFee,
      status: 'Approved',
      submittedAt: verifiedAt,
    });
    syncAgentFromUser(authUser);
    savePortalState();

    // Server-First Atomic Save: archive EXACT original Plastic ID Premium PDF + verified portrait photo
    let cloudRecord: {
      docId: string;
      downloadURL: string;
      pdfUrl: string;
      storagePath: string;
      fileName: string;
      hasOriginalPdf: boolean;
    } | null = null;
    try {
      const { persistVerificationSlipServerFirst } = await loadServerCloudRecords();
      const subjectLabel = biodata.fullName || resolvedIdentifier || reference;
      const savedCloud = await persistVerificationSlipServerFirst({
        userId: resolveRequestCloudUid(req, authUser),
        reference,
        apiReference: upstreamApiReference,
        pdfBase64: officialPdfBase64,
        photoBase64: biodata.photo || null,
        fileName: `3XHUB_Slip_${reference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
        label: `Premium Slip (Plastic ID) · ${subjectLabel}`,
        type: 'NIN_PREMIUM',
        nin: biodata.nin || resolvedIdentifier || null,
        fullName: biodata.fullName || null,
        firstName: biodata.firstName || null,
        lastName: biodata.lastName || null,
        middleName: biodata.middleName || null,
        dateOfBirth: biodata.dateOfBirth || null,
        gender: biodata.gender || null,
        phoneNumber: biodata.phoneNumber || null,
        stateOfOrigin: biodata.stateOfOrigin || null,
        address: biodata.address || null,
        residenceLga: biodata.residenceLga || null,
        trackingId: biodata.trackingId || null,
        slipType: 'premium_slip',
        method: rawMethod,
        amount: effectiveFee,
      });
      if (savedCloud.photoDownloadURL) {
        biodata.photo = savedCloud.photoDownloadURL;
      }
      if (savedCloud.ok) {
        cloudRecord = {
          docId: savedCloud.docId,
          downloadURL: savedCloud.downloadURL,
          pdfUrl: savedCloud.pdfUrl || savedCloud.downloadURL,
          storagePath: savedCloud.storagePath,
          fileName: savedCloud.fileName,
          hasOriginalPdf: Boolean(savedCloud.downloadURL),
        };
        if (savedCloud.downloadURL) {
          storedRecord.downloadURL = savedCloud.downloadURL;
          storedRecord.pdfUrl = savedCloud.downloadURL;
          storedRecord.hasOriginalPdf = true;
          savePortalState();
        }
      }
      if (!storedRecord.pdfUrl && officialPdfUrl) {
        storedRecord.pdfUrl = officialPdfUrl;
      }
    } catch (cloudSaveErr) {
      console.warn('[Plastic ID Premium] Server-first Firebase save warning:', cloudSaveErr instanceof Error ? cloudSaveErr.message : cloudSaveErr);
    }

    res.json({
      verified: true,
      status: 'success',
      provider: '3X Hub',
      endpoint: vpEndpoint,
      method: rawMethod,
      slipType: 'premium_slip',
      slipLabel: 'Premium Slip (Plastic ID)',
      reference,
      apiReference: upstreamApiReference,
      maskedValue: resolvedIdentifier,
      fee: effectiveFee,
      verifiedAt,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
      hasOriginalPdf: Boolean(officialPdfBase64 || cloudRecord?.downloadURL || officialPdfUrl),
      record: {
        ...toPublicVerifiedRecord(storedRecord, false),
        apiReference: upstreamApiReference,
        ...(cloudRecord?.downloadURL ? { downloadURL: cloudRecord.downloadURL, pdfUrl: cloudRecord.downloadURL } : {}),
      },
      ...(cloudRecord
        ? {
            cloudRecord,
            downloadURL: cloudRecord.downloadURL,
            ...(cloudRecord.downloadURL ? { pdfUrl: cloudRecord.downloadURL } : {}),
          }
        : {}),
      biodata,
      user_data: rawUserData,
      rateLimit: getVerifyPlatformRateLimitStatus(),
      ...(officialPdfBase64
        ? {
            officialPdfBase64,
            pdfBase64: officialPdfBase64,
            pdf_base64: officialPdfBase64,
          }
        : {}),
      ...(officialPdfUrl ? { pdfUrl: officialPdfUrl, pdf_url: officialPdfUrl } : {}),
      ...(extractedSlip.detectedField ? { slipDetectedField: extractedSlip.detectedField } : {}),
      ...(slipMissingOnPaidSuccess
        ? {
            slipMissingWarning: true,
            providerTopLevelKeys: extractedSlip.topLevelKeys,
            providerResponseKeys: extractedSlip.responseKeys,
          }
        : {}),
      message: String(vpJson.message || 'Premium Plastic ID verification completed successfully.'),
    });
  } catch (err) {
    console.error('Plastic ID Premium verification error:', err);
    res.status(500).json({
      verified: false,
      status: 'error',
      error: 'Unexpected error during Plastic ID Premium verification.',
    });
  }
});

// Server-enforced wallet billing for Upload Image/PDF -> PVC Studio exports
// Pricing: ₦20 per individual ID card (CR80), ₦200 per A4 Print Sheet page
app.post('/api/studio/pvc-export-charge', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord }).authUser;
    if (!authUser) {
      res.status(401).json({
        ok: false,
        error: 'Please sign in with your verified 3X Hub account to continue.',
      });
      return;
    }

    const rawMode = String(req.body?.mode || '').trim().toLowerCase();
    if (rawMode !== 'single_card' && rawMode !== 'a4_sheet') {
      res.status(400).json({
        ok: false,
        error: 'Invalid export mode. Must be "single_card" or "a4_sheet".',
      });
      return;
    }

    const quantity = Number(req.body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) {
      res.status(400).json({
        ok: false,
        error: 'Quantity must be a whole number between 1 and 200.',
      });
      return;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) {
      return;
    }

    const unitPrice =
      rawMode === 'single_card'
        ? getDynamicSellingPrice('pvc-studio-card', 20)
        : getDynamicSellingPrice('pvc-studio-a4', 200);
    const totalFee = unitPrice * quantity;

    const reference = `A3-PVC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const descLabel =
      rawMode === 'single_card'
        ? `PVC Studio Single ID Card (${quantity} card${quantity > 1 ? 's' : ''} × ₦${unitPrice})`
        : `PVC Studio A4 Print Sheet (${quantity} A4 page${quantity > 1 ? 's' : ''} × ₦${unitPrice})`;

    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: totalFee,
      reference,
      serviceId: `pvc_studio_${rawMode}`,
      description: descLabel,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        ok: false,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${totalFee.toLocaleString()}, Available: ₦${debitRes.walletBalance.toLocaleString()}). Please fund your wallet via Paystack.`,
        requiredAmount: totalFee,
        walletBalance: debitRes.walletBalance,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    res.json({
      ok: true,
      mode: rawMode,
      quantity,
      unitPrice,
      chargedAmount: totalFee,
      reference,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
    });
  } catch (err) {
    console.error('PVC studio export charge error:', err);
    res.status(500).json({
      ok: false,
      error: 'Could not process PVC Studio wallet charge. Please try again.',
    });
  }
});

// Atomic ₦50 wallet charge whenever a user edits ANYTHING in OCR / PDF Studio and clicks Download/Print
app.post('/api/pdf-studio/charge-edit', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord }).authUser;
    if (!authUser) {
      res.status(401).json({ ok: false, error: 'Please sign in first.' });
      return;
    }

    const rawKind = String(req.body?.exportKind || 'pdf').trim().toLowerCase();
    const exportKind =
      rawKind === 'png' || rawKind === 'print' || rawKind === 'txt' ? rawKind : 'pdf';
    const rawFile = String(req.body?.fileName || 'Document')
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    const editFee = getDynamicSellingPrice('ocr-pdf-edit', 50);
    const reference = `A3-OCR-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const description = `OCR / PDF Edit Download (${exportKind.toUpperCase()} · ${rawFile || 'Slip'})`;

    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: editFee,
      reference,
      serviceId: 'ocr_pdf_edit',
      description,
      status: 'COMPLETED',
    });

    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        ok: false,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${editFee.toLocaleString()}, Available: ₦${debitRes.walletBalance.toLocaleString()}). Please fund your wallet via Paystack.`,
        requiredAmount: editFee,
        walletBalance: debitRes.walletBalance,
      });
      return;
    }

    savePortalState();

    res.json({
      ok: true,
      chargedAmount: editFee,
      reference,
      walletBalance: authUser.walletBalance,
      transaction: debitRes.transaction,
    });
  } catch (err) {
    console.error('OCR/PDF Studio edit charge error:', err);
    res.status(500).json({
      ok: false,
      error: 'Could not process OCR / PDF edit wallet charge. Please try again.',
    });
  }
});

app.get('/api/verifyplatform/services', requireVerifiedPortalAuth, async (_req, res) => {
  const lookups = Object.values(VERIFYPLATFORM_LOOKUP_CATALOG).map((item) => ({
    code: item.code,
    label: item.label,
    group: item.group,
    fee: getDynamicSellingPrice(item.pricingId, item.defaultFee),
  }));

  const asyncServices = Object.entries(VERIFYPLATFORM_ASYNC_CATALOG).map(([key, item]) => ({
    code: key,
    label: item.label,
    fee: getDynamicSellingPrice(item.pricingId, item.defaultFee),
    statusCheckFee: 0,
  }));

  // Optionally fetch & cache Verifyplatform's live lookup service list (including bank codes) once every 12 hours
  const configured = Boolean(getVerifyPlatformApiKey());
  const now = Date.now();
  if (configured && (!verifyPlatformListCache || now - verifyPlatformListCache.fetchedAt > 12 * 60 * 60 * 1000)) {
    const listRes = await callVerifyPlatform('lookup.php', { service: 'list' }, 15000);
    if (listRes.ok && listRes.json && typeof listRes.json === 'object') {
      verifyPlatformListCache = { fetchedAt: now, payload: listRes.json };
    }
  }

  res.json({
    configured,
    demoNinFee: getDynamicSellingPrice('vp-nin-demo', 250),
    lookups,
    asyncServices,
    providerCatalog: verifyPlatformListCache?.payload || null,
  });
});

app.post('/api/verifyplatform/demo-nin', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in to run NIN demographic search.' });
      return;
    }
    if (!checkIdentityRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many verification requests. Please wait a few minutes.' });
      return;
    }

    if (!(await enforceServerServiceAccess(req, res, ['demo']))) return;

    const firstName = String(req.body?.firstName || req.body?.first_name || '').trim().slice(0, 60);
    const lastName = String(req.body?.lastName || req.body?.last_name || '').trim().slice(0, 60);
    const gender = String(req.body?.gender || '').trim().toLowerCase();
    const dob = String(req.body?.dob || req.body?.date_of_birth || '').trim().slice(0, 20);

    if (firstName.length < 2 || lastName.length < 2) {
      res.status(400).json({ error: 'First name and last name are required.' });
      return;
    }
    if (gender !== 'male' && gender !== 'female' && gender !== 'm' && gender !== 'f') {
      res.status(400).json({ error: 'Please select a valid gender (Male or Female).' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) && !/^\d{2}-\d{2}-\d{4}$/.test(dob)) {
      res.status(400).json({ error: 'Date of birth must be YYYY-MM-DD or DD-MM-YYYY.' });
      return;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) return;

    const effectiveFee = getDynamicSellingPrice('vp-nin-demo', 250);
    const reference = `A3-DEMO-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const displayTarget = `${firstName} ${lastName} (${dob})`;

    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: 'vp_nin_demo',
      description: `NIN by Demographic (${displayTarget})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    const refundDemo = async (
      status: number,
      reason: string,
      extraMeta?: Record<string, unknown>
    ) => {
      debitTx.status = 'FAILED';
      const refundRes = await creditUserWalletAtomic({
        user: authUser,
        amountNgn: effectiveFee,
        reference: `${reference}-RF`,
        serviceId: 'vp_nin_demo_refund',
        description: `Auto-Refund: NIN by Demographic (${displayTarget})`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      const refundTx = refundRes.transaction;
      savePortalState();
      const brandedErr = get3XHubErrorMessage(reason, 'verification', effectiveFee);
      res.status(status).json({
        verified: false,
        refunded: true,
        refundedAmount: effectiveFee,
        errorTitle: brandedErr.title,
        errorKind: brandedErr.kind,
        walletBalance: authUser.walletBalance,
        transactions: refundTx ? [refundTx, debitTx] : [debitTx],
        rateLimit: getVerifyPlatformRateLimitStatus(),
        ...(extraMeta || {}),
        error: brandedErr.message,
      });
    };

    const callerIsAdmin = Boolean(
      (req as Request & { isPortalAdmin?: boolean }).isPortalAdmin
    );
    const normalizedGender = gender.startsWith('f') ? 'female' : 'male';
    const demoPayload = {
      first_name: firstName,
      last_name: lastName,
      gender: normalizedGender,
      date_of_birth: dob,
      dob,
    };
    const vpResult = await callVerifyPlatform('nin_by_demo.php', demoPayload);
    const vpJson = vpResult.json;
    const extractedDemoSlip = extractSlipFromVerifyPlatformResponse(vpJson);
    const demoSucceeded = isVerifyPlatformCallSuccessful(vpResult, vpJson, extractedDemoSlip);

    if (!demoSucceeded) {
      const mappedStatus = vpResult.timedOut
        ? 504
        : vpResult.httpStatus === 429
          ? 429
          : vpResult.httpStatus === 503
            ? 503
            : vpResult.httpStatus === 404
              ? 404
              : 502;
      const rawUpstreamReason = String(
        vpJson.message || vpJson.error || vpJson.detail || ''
      ).trim();
      const rawBodyForLog = (vpResult.rawBody || JSON.stringify(vpJson)).slice(0, 1500);
      console.error('[DEMO_NIN_ERROR]', {
        reference,
        endpoint: vpResult.requestUrl,
        payload: {
          ...demoPayload,
          api_key: '[REDACTED]',
        },
        httpStatus: vpResult.httpStatus,
        timedOut: Boolean(vpResult.timedOut),
        networkError: Boolean(vpResult.networkError),
        rawMessage: rawUpstreamReason || null,
        rawBody: rawBodyForLog,
      });
      await refundDemo(
        mappedStatus,
        rawUpstreamReason ||
          (mappedStatus === 429
            ? '3X Hub hourly verification rate limit reached (60 requests/hour). Please pause and retry shortly.'
            : mappedStatus === 503
              ? '3X Hub verification service is temporarily unavailable (HTTP 503).'
              : 'Demographic NIN search failed.'),
        {
          rateLimited: mappedStatus === 429,
          serviceUnavailable: mappedStatus === 503,
          ...(vpResult.retryAfterSeconds ? { retryAfterSeconds: vpResult.retryAfterSeconds } : {}),
          ...(callerIsAdmin
            ? {
                adminDebug: {
                  httpStatus: vpResult.httpStatus,
                  endpoint: '3X Hub Verification Gateway (nin_by_demo)',
                  rawMessage: sanitizeProviderTextForClient(rawUpstreamReason) || `HTTP ${vpResult.httpStatus}`,
                  rawBody: sanitizeProviderTextForClient(rawBodyForLog),
                },
              }
            : {}),
        }
      );
      return;
    }

    let officialPdfBase64 = extractedDemoSlip.pdfBase64;
    const officialPdfUrl = extractedDemoSlip.pdfUrl;
    if (!officialPdfBase64 && officialPdfUrl) {
      officialPdfBase64 = await maybeFetchPdfBase64FromAllowlistedUrl(officialPdfUrl);
    }
    const rawUserData = extractSanitizedUserDataMap(vpJson);
    const demoSlipMissing = !officialPdfBase64 && !officialPdfUrl;
    if (demoSlipMissing) {
      console.warn(
        `[Verifyplatform Demo NIN Slip Missing Debug] topLevelKeys=${JSON.stringify(extractedDemoSlip.topLevelKeys)} responseKeys=${JSON.stringify(extractedDemoSlip.responseKeys)}`
      );
    }
    const biodata = extractBiodataRecord(vpJson, 'verifyplatform_slip');
    if (officialPdfBase64) {
      try {
        await enrichBiodataFromOfficialPdf(biodata, officialPdfBase64);
      } catch (enrichErr) {
        console.warn('[Demo NIN PDF Enrichment Skipped]', enrichErr instanceof Error ? enrichErr.message : enrichErr);
      }
    }
    const verifiedAt = formatNowTimestamp();
    const resolvedDemoId = biodata.nin || biodata.trackingId || displayTarget;

    const upstreamApiReference =
      String(vpJson.reference || vpJson.transaction_id || vpJson.ref || '').trim().slice(0, 120) ||
      reference;

    const storedRecord: VerifiedIdentityRecord = {
      id: `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      reference,
      apiReference: upstreamApiReference,
      userId: authUser.id,
      userEmail: authUser.email,
      agentName: authUser.name,
      identityType: 'nin',
      method: 'nin',
      slipType: 'premium_slip',
      slipLabel: 'NIN Demographic Premium Slip',
      queryIdentifier: resolvedDemoId,
      maskedValue: resolvedDemoId,
      fee: effectiveFee,
      verifiedAt,
      verifiedAtMs: Date.now(),
      biodata,
      officialPdfBase64,
      hasOriginalPdf: Boolean(officialPdfBase64 || officialPdfUrl),
    };
    verifiedIdentityRecords.unshift(storedRecord);

    adminQueue.unshift({
      id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      reference,
      agentName: authUser.name,
      agentEmail: authUser.email,
      category: 'NIN_VERIFY',
      serviceTitle: 'NIN by Demographic (3X Hub)',
      targetIdentity: resolvedDemoId,
      details: biodata.fullName ? `Demographic verified: ${biodata.fullName}` : 'Demographic NIN verified',
      fee: effectiveFee,
      status: 'Approved',
      submittedAt: verifiedAt,
    });
    syncAgentFromUser(authUser);
    savePortalState();

    // Server-First Atomic Save: Upload EXACT original Demo NIN PDF bytes to Firebase Storage & persist to Firestore
    let cloudRecord: {
      docId: string;
      downloadURL: string;
      pdfUrl: string;
      storagePath: string;
      fileName: string;
      hasOriginalPdf: boolean;
    } | null = null;
    try {
      const { persistVerificationSlipServerFirst } = await loadServerCloudRecords();
      const subjectLabel = biodata.fullName || `${firstName} ${lastName}`.trim() || resolvedDemoId;
      const savedCloud = await persistVerificationSlipServerFirst({
        userId: resolveRequestCloudUid(req, authUser),
        reference,
        apiReference: upstreamApiReference,
        pdfBase64: officialPdfBase64,
        photoBase64: biodata.photo || null,
        fileName: `3XHUB_Slip_${reference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
        label: `NIN Demographic Slip · ${subjectLabel}`,
        type: 'NIN_PREMIUM',
        nin: biodata.nin || null,
        fullName: subjectLabel,
        firstName: biodata.firstName || firstName || null,
        lastName: biodata.lastName || lastName || null,
        middleName: biodata.middleName || null,
        dateOfBirth: biodata.dateOfBirth || null,
        gender: biodata.gender || null,
        phoneNumber: biodata.phoneNumber || null,
        stateOfOrigin: biodata.stateOfOrigin || null,
        address: biodata.address || null,
        residenceLga: biodata.residenceLga || null,
        trackingId: biodata.trackingId || null,
        slipType: 'premium_slip',
        method: 'demo',
        amount: effectiveFee,
      });
      if (savedCloud.photoDownloadURL) {
        biodata.photo = savedCloud.photoDownloadURL;
      }
      if (savedCloud.ok) {
        cloudRecord = {
          docId: savedCloud.docId,
          downloadURL: savedCloud.downloadURL,
          pdfUrl: savedCloud.pdfUrl || savedCloud.downloadURL,
          storagePath: savedCloud.storagePath,
          fileName: savedCloud.fileName,
          hasOriginalPdf: Boolean(savedCloud.downloadURL),
        };
        if (savedCloud.downloadURL) {
          storedRecord.downloadURL = savedCloud.downloadURL;
          storedRecord.pdfUrl = savedCloud.downloadURL;
          storedRecord.hasOriginalPdf = true;
          savePortalState();
        }
      }
      if (!storedRecord.pdfUrl && officialPdfUrl) {
        storedRecord.pdfUrl = officialPdfUrl;
      }
    } catch (cloudSaveErr) {
      console.warn('[Demo NIN] Server-first Firebase save warning:', cloudSaveErr instanceof Error ? cloudSaveErr.message : cloudSaveErr);
    }

    res.json({
      verified: true,
      provider: '3X Hub',
      reference,
      apiReference: upstreamApiReference,
      maskedValue: resolvedDemoId,
      fee: effectiveFee,
      verifiedAt,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
      hasOriginalPdf: Boolean(officialPdfBase64 || cloudRecord?.downloadURL || officialPdfUrl),
      record: {
        ...toPublicVerifiedRecord(storedRecord, false),
        apiReference: upstreamApiReference,
        ...(cloudRecord?.downloadURL ? { downloadURL: cloudRecord.downloadURL, pdfUrl: cloudRecord.downloadURL } : {}),
      },
      ...(cloudRecord
        ? {
            cloudRecord,
            downloadURL: cloudRecord.downloadURL,
            ...(cloudRecord.downloadURL ? { pdfUrl: cloudRecord.downloadURL } : {}),
          }
        : {}),
      biodata,
      user_data: rawUserData,
      rateLimit: getVerifyPlatformRateLimitStatus(),
      ...(officialPdfBase64
        ? {
            officialPdfBase64,
            pdfBase64: officialPdfBase64,
            pdf_base64: officialPdfBase64,
          }
        : {}),
      ...(officialPdfUrl && sanitizeProviderUrlForClient(officialPdfUrl)
        ? { pdfUrl: sanitizeProviderUrlForClient(officialPdfUrl), pdf_url: sanitizeProviderUrlForClient(officialPdfUrl) }
        : {}),
      ...(extractedDemoSlip.detectedField ? { slipDetectedField: extractedDemoSlip.detectedField } : {}),
      ...(demoSlipMissing
        ? {
            slipMissingWarning: true,
            providerTopLevelKeys: extractedDemoSlip.topLevelKeys,
            providerResponseKeys: extractedDemoSlip.responseKeys,
          }
        : {}),
      message: sanitizeProviderTextForClient(vpJson.message) || 'NIN Demographic slip generated successfully.',
    });
  } catch (err) {
    const callerIsAdmin = Boolean(
      (req as Request & { isPortalAdmin?: boolean }).isPortalAdmin
    );
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error('[DEMO_NIN_ERROR]', {
      endpoint: 'nin_by_demo.php',
      httpStatus: 500,
      error: errMsg,
    });
    const brandedErr = get3XHubErrorMessage(errMsg, 'nin', 0);
    res.status(500).json({
      errorTitle: brandedErr.title,
      errorKind: brandedErr.kind,
      error: brandedErr.message,
      ...(callerIsAdmin
        ? {
            adminDebug: {
              httpStatus: 500,
              endpoint: '3X Hub Verification Gateway (nin_by_demo)',
              rawMessage: sanitizeProviderTextForClient(errMsg),
            },
          }
        : {}),
    });
  }
});

app.get('/api/verifyplatform/async-jobs', requireVerifiedPortalAuth, (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in to view your tracked requests.' });
    return;
  }
  const userJobs = verifyPlatformAsyncJobs
    .filter((j) => j.userEmail.toLowerCase() === authUser.email.toLowerCase())
    .slice(0, 50)
    .map((j) => ({
      id: j.id,
      reference: j.reference,
      providerTransactionId: j.providerTransactionId,
      providerTicketId: j.providerTicketId,
      jobType: j.jobType,
      serviceLabel: j.serviceLabel,
      targetSummary: j.targetSummary,
      rawTarget: j.rawTarget || '',
      requestType: j.requestType || '',
      fee: j.fee,
      balanceBefore: typeof j.balanceBefore === 'number' ? j.balanceBefore : undefined,
      balanceAfter: typeof j.balanceAfter === 'number' ? j.balanceAfter : undefined,
      status: j.status,
      statusMessage: j.statusMessage,
      submittedAt: j.submittedAt,
      submittedAtIso: j.submittedAtIso || '',
      updatedAt: j.updatedAt,
      completedAtIso: j.completedAtIso || null,
      resultData: j.resultData || null,
      hasPdf: Boolean(j.officialPdfBase64),
      officialPdfBase64: j.officialPdfBase64 || null,
    }));
  res.json({ jobs: userJobs });
});

app.post('/api/verifyplatform/async-submit', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in to submit this service request.' });
      return;
    }
    if (!checkIdentityRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many requests. Please wait a few minutes.' });
      return;
    }

    const rawJobType = String(req.body?.jobType || '').trim() as VerifyPlatformAsyncJobType;
    const jobMeta = VERIFYPLATFORM_ASYNC_CATALOG[rawJobType];
    if (!jobMeta) {
      res.status(400).json({ error: 'Unsupported 3X Hub verification service type.' });
      return;
    }

    const asyncServiceMap: Record<string, string> = {
      bvn_retrieval: 'bvn_retrieve',
      ipe: 'ipe_clearance',
      ipe_modification: 'ipe_mod_clearance',
      personalization: 'personalization',
      nin_validation: 'nin_validation',
    };
    const mappedAsyncId = asyncServiceMap[rawJobType] || rawJobType;
    if (!(await enforceServerServiceAccess(req, res, [mappedAsyncId]))) return;

    let vpPayload: Record<string, unknown> = {};
    let targetSummary = '';
    let rawTarget = '';
    let requestType = '';

    if (rawJobType === 'bvn_retrieval') {
      const phone = normalizeNigerianPhone(req.body?.phone ?? req.body?.phoneNumber);
      const firstName = String(req.body?.firstName || req.body?.first_name || '').trim().slice(0, 60);
      const lastName = String(req.body?.lastName || req.body?.last_name || '').trim().slice(0, 60);
      if (!isValidNigerianPhone(phone)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit Nigerian phone number (e.g. 08012345678).' });
        return;
      }
      if (firstName.length < 2 || lastName.length < 2) {
        res.status(400).json({ error: 'First name and last name are required for BVN retrieval.' });
        return;
      }
      vpPayload = { phone, phone_number: phone, first_name: firstName, last_name: lastName };
      targetSummary = `${phone} • ${firstName} ${lastName}`;
      rawTarget = phone;
      requestType = 'BVN Retrieval';
    } else if (rawJobType === 'ipe' || rawJobType === 'ipe_modification' || rawJobType === 'personalization') {
      const trackingId = String(req.body?.trackingId || req.body?.tracking_id || '').trim().toUpperCase().slice(0, 40);
      if (!/^[A-Z0-9-]{6,40}$/.test(trackingId)) {
        res.status(400).json({ error: 'Please enter a valid NIMC Tracking ID (6–40 letters/digits).' });
        return;
      }
      // Verifyplatform rule: sending a tracking ID that is still processing is refused and must not be charged again
      if (rawJobType === 'personalization') {
        const duplicatePending = verifyPlatformAsyncJobs.find(
          (j) =>
            j.jobType === 'personalization' &&
            j.userEmail.toLowerCase() === authUser.email.toLowerCase() &&
            j.targetSummary.toUpperCase() === trackingId &&
            (j.status === 'pending' || j.status === 'processing')
        );
        if (duplicatePending) {
          res.status(409).json({
            ok: false,
            refunded: false,
            error: `Tracking ID ${trackingId} is already processing (Transaction ID: ${duplicatePending.providerTransactionId}). Check its status in Personalisation history — you were not charged again.`,
            job: duplicatePending,
          });
          return;
        }
      }
      vpPayload = { tracking_id: trackingId };
      targetSummary = trackingId;
      rawTarget = trackingId;
      requestType =
        rawJobType === 'personalization'
          ? 'NIN Personalisation'
          : rawJobType === 'ipe_modification'
            ? 'Modification Tracking ID'
            : 'Tracking ID';
    } else if (rawJobType === 'validation') {
      const nin = String(req.body?.nin || '').replace(/\D/g, '').trim();
      const errorType = String(req.body?.errorType || req.body?.error_type || 'No Record Found').trim().slice(0, 80);
      if (!/^\d{11}$/.test(nin)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit NIN number.' });
        return;
      }
      if (errorType.length < 2) {
        res.status(400).json({ error: 'Please select or enter the NIN validation error type.' });
        return;
      }
      vpPayload = { nin, error_type: errorType };
      targetSummary = `${nin.slice(0, 3)}*****${nin.slice(-3)} (${errorType})`;
      rawTarget = nin;
      requestType = errorType;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) return;

    const effectiveFee = getDynamicSellingPrice(jobMeta.pricingId, jobMeta.defaultFee);
    const reference = `A3-VP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: `vp_async_${jobMeta.pricingId}`,
      description: `${jobMeta.label} (${targetSummary})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    const submitTimeoutMs = rawJobType === 'personalization' ? 45000 : 25000;
    const vpResult = await callVerifyPlatform(jobMeta.submitEndpoint, vpPayload, submitTimeoutMs);
    const vpJson = vpResult.json;
    const vpStatus = String(vpJson.status || '').toLowerCase();
    const failed =
      !vpResult.ok ||
      vpJson.success === false ||
      vpStatus === 'error' ||
      vpStatus === 'failed';

    if (failed) {
      debitTx.status = 'FAILED';
      const refundRes = await creditUserWalletAtomic({
        user: authUser,
        amountNgn: effectiveFee,
        reference: `${reference}-RF`,
        serviceId: `vp_async_${jobMeta.pricingId}_refund`,
        description: `Auto-Refund: ${jobMeta.label}`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      const refundTx = refundRes.transaction;
      savePortalState();
      const rawAsyncErr = String(vpJson.message || vpJson.error || `HTTP ${vpResult.httpStatus}`);
      console.error('[VERIFYPLATFORM_ASYNC_SUBMIT_ERROR]', {
        jobType: rawJobType,
        reference,
        url: vpResult.requestUrl,
        payload: vpPayload,
        httpStatus: vpResult.httpStatus,
        rawResponse: vpResult.rawBody || rawAsyncErr,
      });
      const asyncServiceKind: HubErrorServiceType =
        rawJobType === 'bvn_retrieval'
          ? 'bvn_retrieval'
          : rawJobType === 'validation'
            ? 'validation'
            : rawJobType === 'personalization'
              ? 'personalisation'
              : 'ipe';
      const brandedErr = get3XHubErrorMessage(rawAsyncErr, asyncServiceKind, effectiveFee);
      const callerIsAdmin = Boolean((req as Request & { isPortalAdmin?: boolean }).isPortalAdmin);
      res.status(vpResult.timedOut ? 504 : vpResult.httpStatus === 429 ? 429 : 502).json({
        ok: false,
        refunded: true,
        refundedAmount: effectiveFee,
        errorTitle: brandedErr.title,
        errorKind: brandedErr.kind,
        walletBalance: authUser.walletBalance,
        transactions: refundTx ? [refundTx, debitTx] : [debitTx],
        error: brandedErr.message,
        ...(callerIsAdmin
          ? {
              adminDebug: {
                httpStatus: vpResult.httpStatus,
                endpoint: `3X Hub Verification Gateway (${rawJobType})`,
                rawMessage: sanitizeProviderTextForClient(rawAsyncErr),
              },
            }
          : {}),
      });
      return;
    }

    const nestedData = (vpJson.data && typeof vpJson.data === 'object' ? vpJson.data : {}) as Record<string, unknown>;
    const providerTxId = String(
      vpJson.transaction_id || nestedData.transaction_id || vpJson.reference || nestedData.reference || reference
    ).trim();
    const providerTicketId = String(vpJson.ticket_id || nestedData.ticket_id || '').trim() || null;
    const nowIso = new Date().toISOString();
    const nowLabel = formatNowTimestamp();
    const balanceAfterDebit = debitRes.walletBalance;
    const balanceBeforeDebit = Math.round((balanceAfterDebit + effectiveFee) * 100) / 100;

    const job: VerifyPlatformAsyncJob = {
      id: `vpjob_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      reference,
      providerTransactionId: providerTxId,
      providerTicketId,
      userId: authUser.id,
      userEmail: authUser.email,
      agentName: authUser.name,
      jobType: rawJobType,
      serviceLabel: jobMeta.label,
      targetSummary,
      rawTarget: rawTarget || targetSummary,
      requestType: requestType || jobMeta.label,
      fee: effectiveFee,
      balanceBefore: balanceBeforeDebit,
      balanceAfter: balanceAfterDebit,
      status: vpStatus === 'completed' ? 'completed' : 'pending',
      statusMessage: String(vpJson.message || 'Submitted to 3X Hub. Check status for updates.'),
      submittedAt: nowLabel,
      submittedAtIso: nowIso,
      updatedAt: nowLabel,
      completedAtIso: vpStatus === 'completed' ? nowIso : null,
      resultData: Object.keys(nestedData).length > 0 ? nestedData : null,
      officialPdfBase64: extractPdfBase64FromResponse(vpJson),
    };
    verifyPlatformAsyncJobs.unshift(job);
    if (verifyPlatformAsyncJobs.length > 1000) verifyPlatformAsyncJobs.length = 1000;

    adminQueue.unshift({
      id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      reference,
      agentName: authUser.name,
      agentEmail: authUser.email,
      category: jobMeta.category,
      serviceTitle: `${jobMeta.label} (3X Hub)`,
      targetIdentity: targetSummary,
      details: `Provider TX: ${providerTxId}${providerTicketId ? ` • Ticket: ${providerTicketId}` : ''}`,
      fee: effectiveFee,
      status: 'Processing',
      submittedAt: nowLabel,
    });
    syncAgentFromUser(authUser);
    savePortalState();

    // Server-First Atomic Save for IPE / Validation / Personalisation before sending HTTP response
    let cloudRecord: {
      docId: string;
      downloadURL: string;
      storagePath: string;
      fileName: string;
    } | null = null;
    try {
      const { persistVerificationSlipServerFirst, logServerActivity } = await loadServerCloudRecords();
      const cloudUid = resolveRequestCloudUid(req, authUser);
      if (job.officialPdfBase64) {
        const savedCloud = await persistVerificationSlipServerFirst({
          userId: cloudUid,
          reference,
          apiReference: providerTxId || reference,
          pdfBase64: job.officialPdfBase64,
          photoBase64: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.photo || null,
          fileName: `3XHUB_Slip_${reference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
          label: `${jobMeta.label} · ${targetSummary}`,
          type: 'VERIFICATION',
          nin: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.nin || null,
          bvn: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.bvn || null,
          fullName: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.fullName || null,
          firstName: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.firstName || null,
          lastName: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.lastName || null,
          dateOfBirth: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.dateOfBirth || null,
          gender: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.gender || null,
          phoneNumber: (job as { biodata?: VerifiedIdentityRecordBiodata }).biodata?.phoneNumber || null,
          slipType: rawJobType,
          method: rawJobType,
          amount: effectiveFee,
        });
        if (savedCloud.ok) {
          cloudRecord = {
            docId: savedCloud.docId,
            downloadURL: savedCloud.downloadURL,
            storagePath: savedCloud.storagePath,
            fileName: savedCloud.fileName,
          };
        }
      } else {
        await logServerActivity({
          userId: cloudUid,
          serviceType: `VP_${rawJobType.toUpperCase()}`.slice(0, 48),
          title: `${jobMeta.label} · ${targetSummary}`.slice(0, 180),
          reference,
          amount: effectiveFee,
          status: job.status === 'completed' ? 'success' : 'pending',
        });
      }
    } catch (cloudSaveErr) {
      console.warn('[Async Submit] Server-first Firebase save warning:', cloudSaveErr instanceof Error ? cloudSaveErr.message : cloudSaveErr);
    }

    res.json({
      ok: true,
      reference,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
      job,
      ...(cloudRecord ? { cloudRecord, downloadURL: cloudRecord.downloadURL } : {}),
      message: job.statusMessage,
    });
  } catch (err) {
    console.error('Verifyplatform async-submit error:', err);
    const branded = get3XHubErrorMessage(err, 'manual');
    res.status(500).json({
      errorTitle: branded.title,
      errorKind: branded.kind,
      error: branded.message,
    });
  }
});

app.post('/api/verifyplatform/async-status', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in to check status.' });
      return;
    }

    const jobId = String(req.body?.jobId || '').trim();
    const rawJobType = String(req.body?.jobType || '').trim() as VerifyPlatformAsyncJobType;
    const rawTransactionId = String(req.body?.transactionId || req.body?.transaction_id || '')
      .trim()
      .slice(0, 80);
    const rawTicketId = String(req.body?.ticketId || req.body?.ticket_id || '').trim().slice(0, 80);
    const rawTrackingId = String(req.body?.trackingId || req.body?.tracking_id || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 40);

    const userEmailLower = authUser.email.toLowerCase();
    let existingJob = jobId
      ? verifyPlatformAsyncJobs.find(
          (j) => j.id === jobId && j.userEmail.toLowerCase() === userEmailLower
        )
      : undefined;

    if (!existingJob && rawTransactionId) {
      existingJob = verifyPlatformAsyncJobs.find(
        (j) =>
          j.userEmail.toLowerCase() === userEmailLower &&
          (!rawJobType || j.jobType === rawJobType) &&
          (j.providerTransactionId === rawTransactionId || j.reference === rawTransactionId)
      );
    }

    if (!existingJob && rawTrackingId) {
      existingJob = verifyPlatformAsyncJobs.find(
        (j) =>
          j.userEmail.toLowerCase() === userEmailLower &&
          (!rawJobType || j.jobType === rawJobType) &&
          j.targetSummary.toUpperCase() === rawTrackingId
      );
    }

    const jobType = existingJob?.jobType || rawJobType;
    const jobMeta = VERIFYPLATFORM_ASYNC_CATALOG[jobType];
    if (!jobMeta) {
      res.status(400).json({ error: 'Unsupported status check service type.' });
      return;
    }

    // For personalization_status.php, Verifyplatform accepts transaction_id OR tracking_id
    const candidateTxId = existingJob?.providerTransactionId || rawTransactionId;
    const txId =
      jobType === 'personalization' && candidateTxId.startsWith('A3-VP-')
        ? ''
        : candidateTxId;
    const ticketId = existingJob?.providerTicketId || rawTicketId;
    const trackingId =
      rawTrackingId ||
      (existingJob && /^[A-Z0-9-]{6,40}$/.test(existingJob.targetSummary.toUpperCase())
        ? existingJob.targetSummary.toUpperCase()
        : '');

    if (!txId && !ticketId && !trackingId) {
      res.status(400).json({
        error:
          jobType === 'personalization'
            ? 'Please provide a Transaction ID or Tracking ID.'
            : 'Please provide a Transaction ID or Ticket ID.',
      });
      return;
    }

    const statusPayload: Record<string, unknown> = {};
    if (jobType === 'personalization') {
      if (txId) {
        statusPayload.transaction_id = txId;
      } else if (trackingId) {
        statusPayload.tracking_id = trackingId;
      }
    } else {
      if (txId) statusPayload.transaction_id = txId;
      if (ticketId) statusPayload.ticket_id = ticketId;
      if (!txId && !ticketId && trackingId) statusPayload.tracking_id = trackingId;
    }

    const statusTimeoutMs = jobType === 'personalization' ? 90000 : 25000;
    const vpResult = await callVerifyPlatform(jobMeta.statusEndpoint, statusPayload, statusTimeoutMs);
    const vpJson = vpResult.json;

    if (!vpResult.ok || vpJson.success === false) {
      const rawErr = String(vpJson.message || vpJson.error || `HTTP ${vpResult.httpStatus}`);
      console.warn('[VERIFYPLATFORM_ASYNC_STATUS_ERROR]', {
        jobType,
        url: vpResult.requestUrl,
        payload: statusPayload,
        httpStatus: vpResult.httpStatus,
        rawResponse: vpResult.rawBody || rawErr,
      });
      const statusServiceKind: HubErrorServiceType =
        jobType === 'personalization'
          ? 'personalisation'
          : jobType === 'validation'
            ? 'validation'
            : jobType === 'bvn_retrieval'
              ? 'bvn_retrieval'
              : 'ipe';
      const branded = get3XHubErrorMessage(rawErr, statusServiceKind);
      const isNotFound = vpResult.httpStatus === 404 || /not\s*found|no\s+personalisation\s+request/i.test(rawErr);
      res.status(isNotFound ? 404 : vpResult.httpStatus === 429 ? 429 : 502).json({
        ok: false,
        errorTitle: isNotFound ? 'Request Not Found' : branded.title,
        errorKind: branded.kind,
        error: isNotFound
          ? 'No personalisation request with that Transaction ID or Tracking ID was found.'
          : branded.message,
      });
      return;
    }

    const nestedData =
      vpJson.data && typeof vpJson.data === 'object' && !Array.isArray(vpJson.data)
        ? (vpJson.data as Record<string, unknown>)
        : null;

    // Verifyplatform spec: "success": true means looked up correctly; always read data.status for the result
    const rawState = String(
      nestedData?.status ||
        vpJson.request_status ||
        vpJson.status ||
        'pending'
    ).toLowerCase();

    const normalizedState: VerifyPlatformAsyncJob['status'] =
      rawState === 'completed' || rawState === 'approved' || rawState === 'done'
        ? 'completed'
        : rawState === 'failed' || rawState === 'rejected'
          ? 'failed'
          : rawState === 'processing' || rawState === 'in_progress'
            ? 'processing'
            : 'pending';

    const extractedAsyncSlip = extractSlipFromVerifyPlatformResponse(vpJson);
    let officialPdfBase64 = extractedAsyncSlip.pdfBase64;
    const officialPdfUrl = extractedAsyncSlip.pdfUrl;
    if (!officialPdfBase64 && officialPdfUrl) {
      officialPdfBase64 = await maybeFetchPdfBase64FromAllowlistedUrl(officialPdfUrl);
    }
    const parsedBiodata = extractBiodataRecord(vpJson, 'verifyplatform_slip');

    // Strip heavy pdf_base64 from both top-level and nested data before storing in resultData
    const cleanNestedData = nestedData ? { ...nestedData } : null;
    if (cleanNestedData) {
      delete cleanNestedData.pdf_base64;
      delete cleanNestedData.pdfBase64;
      delete cleanNestedData.slip_base64;
      delete cleanNestedData.slipBase64;
    }
    const cleanResult: Record<string, unknown> = {
      ...vpJson,
      ...(cleanNestedData ? { data: cleanNestedData } : {}),
    };
    delete cleanResult.pdf_base64;
    delete cleanResult.pdfBase64;
    delete cleanResult.slip_base64;
    delete cleanResult.slipBase64;

    const resolvedProviderTxId =
      String(nestedData?.transaction_id || vpJson.transaction_id || txId || '').trim() ||
      existingJob?.providerTransactionId ||
      '';
    const resolvedTrackingId =
      String(nestedData?.tracking_id || vpJson.tracking_id || trackingId || '').trim().toUpperCase() ||
      existingJob?.targetSummary ||
      '';
    const errorDetail = String(
      nestedData?.error_detail || nestedData?.reason || ''
    ).trim();
    const resolvedMessage =
      normalizedState === 'failed' && errorDetail
        ? errorDetail
        : String(vpJson.message || `Current status: ${normalizedState}`);

    // If user manually looked up an older request by transaction_id / tracking_id, add it to their tracked history
    if (!existingJob && jobType === 'personalization' && (resolvedProviderTxId || resolvedTrackingId)) {
      const nowLabel = formatNowTimestamp();
      const syntheticJob: VerifyPlatformAsyncJob = {
        id: `vpjob_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        reference: resolvedProviderTxId || `PZN-${resolvedTrackingId || Date.now()}`,
        providerTransactionId: resolvedProviderTxId || resolvedTrackingId,
        providerTicketId: null,
        userId: authUser.id,
        userEmail: authUser.email,
        agentName: authUser.name,
        jobType: 'personalization',
        serviceLabel: jobMeta.label,
        targetSummary: resolvedTrackingId || resolvedProviderTxId,
        fee: getDynamicSellingPrice(jobMeta.pricingId, jobMeta.defaultFee),
        status: normalizedState,
        statusMessage: resolvedMessage,
        submittedAt: String(nestedData?.submitted_at || nowLabel),
        updatedAt: String(nestedData?.completed_at || nowLabel),
        resultData: cleanResult,
        officialPdfBase64: officialPdfBase64 || null,
      };
      verifyPlatformAsyncJobs.unshift(syntheticJob);
      if (verifyPlatformAsyncJobs.length > 1000) verifyPlatformAsyncJobs.length = 1000;
      existingJob = syntheticJob;
    }

    if (existingJob) {
      if (resolvedProviderTxId && existingJob.providerTransactionId.startsWith('A3-VP-')) {
        existingJob.providerTransactionId = resolvedProviderTxId;
      }
      const polledTicketId = String(nestedData?.ticket_id || vpJson.ticket_id || '').trim();
      if (polledTicketId && !existingJob.providerTicketId) {
        existingJob.providerTicketId = polledTicketId;
      }
      if (resolvedTrackingId && !existingJob.targetSummary) {
        existingJob.targetSummary = resolvedTrackingId;
      }
      existingJob.status = normalizedState;
      existingJob.statusMessage = resolvedMessage;
      const completedStamp = String(nestedData?.completed_at || '').trim();
      existingJob.updatedAt = completedStamp || formatNowTimestamp();
      if (normalizedState === 'completed' && !existingJob.completedAtIso) {
        existingJob.completedAtIso = completedStamp || new Date().toISOString();
      }
      existingJob.resultData = cleanResult;
      if (officialPdfBase64) {
        existingJob.officialPdfBase64 = officialPdfBase64;
      }

      // When Personalisation (or any async slip job) returns an official PDF slip, store it in Verification History for free re-download
      if (officialPdfBase64 || (normalizedState === 'completed' && (parsedBiodata.nin || parsedBiodata.bvn || parsedBiodata.fullName))) {
        const effectivePdf = officialPdfBase64 || existingJob.officialPdfBase64 || null;
        if (effectivePdf) {
          try {
            await enrichBiodataFromOfficialPdf(parsedBiodata, effectivePdf);
          } catch {
            // non-blocking
          }
        }
        const historyIdx = verifiedIdentityRecords.findIndex(
          (rec) => rec.reference === existingJob!.reference && rec.userEmail.toLowerCase() === userEmailLower
        );
        const resolvedId =
          parsedBiodata.nin || parsedBiodata.bvn || parsedBiodata.trackingId || existingJob.targetSummary;
        const historyRecord: VerifiedIdentityRecord = {
          id: historyIdx >= 0 ? verifiedIdentityRecords[historyIdx].id : `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          reference: existingJob.reference,
          userId: authUser.id,
          userEmail: authUser.email,
          agentName: authUser.name,
          identityType: jobType === 'bvn_retrieval' ? 'bvn_retrieve' : 'nin',
          method: jobType === 'bvn_retrieval' ? 'phone' : 'nin',
          slipType: jobType === 'bvn_retrieval' ? undefined : 'premium_slip',
          slipLabel: existingJob.serviceLabel,
          queryIdentifier: resolvedId,
          maskedValue: resolvedId,
          fee: existingJob.fee,
          verifiedAt: existingJob.updatedAt,
          verifiedAtMs: Date.now(),
          biodata: parsedBiodata,
          officialPdfBase64: effectivePdf,
        };
        if (historyIdx >= 0) {
          verifiedIdentityRecords[historyIdx] = historyRecord;
        } else {
          verifiedIdentityRecords.unshift(historyRecord);
        }
      }
      savePortalState();
    }

    // Server-First Atomic Save when async-status resolves with an official PDF slip (e.g. Personalisation)
    let cloudRecord: {
      docId: string;
      downloadURL: string;
      storagePath: string;
      fileName: string;
    } | null = null;
    if (officialPdfBase64 || normalizedState === 'completed') {
      try {
        const { persistVerificationSlipServerFirst } = await loadServerCloudRecords();
        const refForCloud = existingJob?.reference || resolvedProviderTxId || ticketId || resolvedTrackingId || `VPSTAT-${Date.now()}`;
        const savedCloud = await persistVerificationSlipServerFirst({
          userId: resolveRequestCloudUid(req, authUser),
          reference: refForCloud,
          apiReference: resolvedProviderTxId || refForCloud,
          pdfBase64: officialPdfBase64 || existingJob?.officialPdfBase64 || null,
          photoBase64: parsedBiodata.photo || null,
          fileName: `3XHUB_Slip_${refForCloud.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
          label: `${jobMeta.label} · ${parsedBiodata.fullName || existingJob?.targetSummary || refForCloud}`,
          type: 'VERIFICATION',
          nin: parsedBiodata.nin || null,
          bvn: parsedBiodata.bvn || null,
          fullName: parsedBiodata.fullName || null,
          firstName: parsedBiodata.firstName || null,
          lastName: parsedBiodata.lastName || null,
          middleName: parsedBiodata.middleName || null,
          dateOfBirth: parsedBiodata.dateOfBirth || null,
          gender: parsedBiodata.gender || null,
          phoneNumber: parsedBiodata.phoneNumber || null,
          stateOfOrigin: parsedBiodata.stateOfOrigin || null,
          address: parsedBiodata.address || null,
          residenceLga: parsedBiodata.residenceLga || null,
          trackingId: parsedBiodata.trackingId || null,
          slipType: jobType,
          method: jobType,
          amount: existingJob?.fee || 0,
        });
        if (savedCloud.photoDownloadURL) {
          parsedBiodata.photo = savedCloud.photoDownloadURL;
        }
        if (savedCloud.ok) {
          cloudRecord = {
            docId: savedCloud.docId,
            downloadURL: savedCloud.downloadURL,
            storagePath: savedCloud.storagePath,
            fileName: savedCloud.fileName,
          };
          if (existingJob) {
            const matchIdx = verifiedIdentityRecords.findIndex(
              (rec) =>
                rec.reference === existingJob!.reference &&
                rec.userEmail.toLowerCase() === userEmailLower
            );
            if (matchIdx >= 0) {
              if (savedCloud.downloadURL) {
                verifiedIdentityRecords[matchIdx].downloadURL = savedCloud.downloadURL;
                verifiedIdentityRecords[matchIdx].pdfUrl = savedCloud.downloadURL;
              } else if (officialPdfUrl && !verifiedIdentityRecords[matchIdx].pdfUrl) {
                verifiedIdentityRecords[matchIdx].pdfUrl = officialPdfUrl;
              }
              verifiedIdentityRecords[matchIdx].hasOriginalPdf = Boolean(
                savedCloud.downloadURL || verifiedIdentityRecords[matchIdx].officialPdfBase64
              );
              verifiedIdentityRecords[matchIdx].apiReference = resolvedProviderTxId || refForCloud;
              if (savedCloud.photoDownloadURL) {
                verifiedIdentityRecords[matchIdx].biodata.photo = savedCloud.photoDownloadURL;
              }
              savePortalState();
            }
          }
        }
      } catch (cloudSaveErr) {
        console.warn('[Async Status] Server-first Firebase save warning:', cloudSaveErr instanceof Error ? cloudSaveErr.message : cloudSaveErr);
      }
    }

    res.json({
      ok: true,
      jobType,
      status: normalizedState,
      message: resolvedMessage,
      errorDetail: errorDetail || null,
      refunded: Boolean(nestedData?.refunded),
      amountRefunded: nestedData?.amount_refunded ?? null,
      data: cleanResult,
      biodata: parsedBiodata,
      ...(cloudRecord ? { cloudRecord, downloadURL: cloudRecord.downloadURL } : {}),
      ...(officialPdfBase64
        ? {
            officialPdfBase64,
            pdfBase64: officialPdfBase64,
            pdf_base64: officialPdfBase64,
          }
        : {}),
      ...(officialPdfUrl ? { pdfUrl: officialPdfUrl, pdf_url: officialPdfUrl } : {}),
      job: existingJob || null,
    });
  } catch (err) {
    console.error('Verifyplatform async-status error:', err);
    res.status(500).json({ error: 'Unable to check status right now.' });
  }
});

// ============================================================================
// Dedicated BVN Retrieval Endpoints (Returns ONLY 11-Digit BVN — No PDF Slip)
// ============================================================================

async function queryVerifyPlatformBvnRetrievalStatus(params: {
  transactionId?: string;
  reference?: string;
  ticketId?: string;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  status: 'pending' | 'completed' | 'failed';
  retrievedBvn: string | null;
  statusMessage: string;
  providerTransactionId: string;
  providerTicketId: string;
  error?: string;
}> {
  const txId = String(params.transactionId || params.reference || '').trim().slice(0, 96);
  const ticketId = String(params.ticketId || '').trim().slice(0, 96);
  if (!txId && !ticketId) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'pending',
      retrievedBvn: null,
      statusMessage: 'Missing reference or transaction ID.',
      providerTransactionId: '',
      providerTicketId: '',
      error: 'Please provide a valid reference or transaction ID to check BVN retrieval status.',
    };
  }

  const statusPayload: Record<string, unknown> = {};
  if (txId) {
    statusPayload.transaction_id = txId;
    statusPayload.reference = txId;
    statusPayload.request_id = txId;
  }
  if (ticketId) {
    statusPayload.ticket_id = ticketId;
  }

  const endpoint = resolveVerifyPlatformBvnRetrievalEndpoint('status', process.env);
  const vpResult = await callVerifyPlatform(endpoint, statusPayload, 20000);
  const vpJson = vpResult.json;

  if (!vpResult.ok && vpJson.success === false) {
    const rawErr = String(vpJson.message || vpJson.error || `HTTP ${vpResult.httpStatus}`);
    console.warn(`[3X Hub BVN Retrieval Status Error] raw=${rawErr}`);
    const branded = get3XHubErrorMessage(rawErr, 'bvn_retrieval');
    return {
      ok: false,
      httpStatus: vpResult.httpStatus === 404 ? 404 : 502,
      status: 'pending',
      retrievedBvn: null,
      statusMessage: branded.message,
      providerTransactionId: txId,
      providerTicketId: ticketId,
      error: branded.message,
    };
  }

  const nestedData =
    vpJson.data && typeof vpJson.data === 'object' ? (vpJson.data as Record<string, unknown>) : {};
  const retrievedBvn = extractRetrievedBvnFromPayload(vpJson);
  const rawState = String(
    vpJson.request_status || nestedData.request_status || nestedData.status || vpJson.status || 'pending'
  )
    .trim()
    .toLowerCase();

  let normalizedStatus: 'pending' | 'completed' | 'failed' = 'pending';
  if (retrievedBvn && isValidBvnNumber(retrievedBvn)) {
    normalizedStatus = 'completed';
  } else if (rawState === 'failed' || rawState === 'rejected' || rawState === 'cancelled' || rawState === 'error') {
    normalizedStatus = 'failed';
  } else if (rawState === 'completed' || rawState === 'approved' || rawState === 'done') {
    // Only mark completed once the 11-digit BVN is present; otherwise stay pending
    normalizedStatus = retrievedBvn ? 'completed' : 'pending';
  }

  const providerTransactionId = String(
    vpJson.transaction_id || nestedData.transaction_id || vpJson.request_id || nestedData.request_id || txId
  )
    .trim()
    .slice(0, 96);
  const providerTicketId = String(
    vpJson.ticket_id || nestedData.ticket_id || ticketId || ''
  )
    .trim()
    .slice(0, 96);

  const statusMessage = String(
    vpJson.message ||
      nestedData.message ||
      (normalizedStatus === 'completed'
        ? 'BVN retrieved successfully.'
        : normalizedStatus === 'failed'
          ? 'BVN retrieval could not be completed.'
          : 'Request is still processing (typically completed within 24 hours).')
  )
    .trim()
    .slice(0, 220);

  return {
    ok: true,
    httpStatus: 200,
    status: normalizedStatus,
    retrievedBvn,
    statusMessage,
    providerTransactionId,
    providerTicketId,
  };
}

app.post('/api/bvn-retrieval/submit', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in with your verified 3X Hub account to continue.' });
      return;
    }
    if (!checkIdentityRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
      return;
    }

    if (!(await enforceServerServiceAccess(req, res, ['bvn_retrieve']))) return;

    const normalizedPhone = normalizeNigerianPhone(req.body?.phoneNumber ?? req.body?.phone);
    const firstName = String(req.body?.firstName || req.body?.first_name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    const lastName = String(req.body?.lastName || req.body?.last_name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);

    if (!isValidNigerianPhone(normalizedPhone)) {
      res.status(400).json({
        error: 'Please enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678).',
      });
      return;
    }
    if (firstName.length < 2) {
      res.status(400).json({ error: 'Please enter a valid First Name (at least 2 characters).' });
      return;
    }
    if (lastName.length < 2) {
      res.status(400).json({ error: 'Please enter a valid Last Name (at least 2 characters).' });
      return;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) return;

    const effectiveFee = getDynamicSellingPrice(
      VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.pricingId,
      VERIFYPLATFORM_BVN_RETRIEVAL_CONFIG.defaultFee
    );
    const reference = `A3-BVNR-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const targetSummary = `${normalizedPhone} · ${firstName} ${lastName}`;

    // Atomically deduct from user's Firestore wallet before submitting to Verifyplatform
    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: 'bvn_retrieval',
      description: `BVN Retrieval (${targetSummary})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    const submitEndpoint = resolveVerifyPlatformBvnRetrievalEndpoint('submit', process.env);
    const vpResult = await callVerifyPlatform(
      submitEndpoint,
      {
        phone: normalizedPhone,
        phone_number: normalizedPhone,
        first_name: firstName,
        last_name: lastName,
      },
      25000
    );
    const vpJson = vpResult.json;
    const vpStatus = String(vpJson.status || '').trim().toLowerCase();
    const rejected =
      !vpResult.ok ||
      vpJson.success === false ||
      vpStatus === 'error' ||
      vpStatus === 'failed' ||
      vpStatus === 'rejected';

    if (rejected) {
      debitTx.status = 'FAILED';
      const refundRes = await creditUserWalletAtomic({
        user: authUser,
        amountNgn: effectiveFee,
        reference: `${reference}-RF`,
        serviceId: 'bvn_retrieval_refund',
        description: `Auto-Refund: BVN Retrieval (${normalizedPhone})`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      const refundTx = refundRes.transaction;
      savePortalState();

      const rawRetrievalErr = String(
        vpJson.message || vpJson.error || `HTTP ${vpResult.httpStatus}`
      ).trim();
      console.error(`[3X Hub BVN Retrieval Failed] ref=${reference} raw=${rawRetrievalErr}`);
      const brandedErr = get3XHubErrorMessage(rawRetrievalErr, 'bvn_retrieval', effectiveFee);

      res.status(vpResult.timedOut ? 504 : 502).json({
        ok: false,
        refunded: true,
        refundedAmount: effectiveFee,
        errorTitle: brandedErr.title,
        errorKind: brandedErr.kind,
        walletBalance: authUser.walletBalance,
        transactions: refundTx ? [refundTx, debitTx] : [debitTx],
        error: brandedErr.message,
      });
      return;
    }

    const nestedData =
      vpJson.data && typeof vpJson.data === 'object' ? (vpJson.data as Record<string, unknown>) : {};
    const retrievedBvn = extractRetrievedBvnFromPayload(vpJson);
    const status: 'completed' | 'pending' =
      retrievedBvn && isValidBvnNumber(retrievedBvn) ? 'completed' : 'pending';
    const providerTransactionId = String(
      vpJson.transaction_id ||
        nestedData.transaction_id ||
        vpJson.request_id ||
        nestedData.request_id ||
        vpJson.reference ||
        nestedData.reference ||
        reference
    )
      .trim()
      .slice(0, 96);
    const providerTicketId = String(vpJson.ticket_id || nestedData.ticket_id || '')
      .trim()
      .slice(0, 96);
    const statusMessage = String(
      vpJson.message ||
        nestedData.message ||
        (status === 'completed'
          ? 'BVN retrieved instantly via 3X Hub.'
          : 'Request submitted to 3X Hub. Most requests are completed within 24 hours.')
    )
      .trim()
      .slice(0, 220);

    const nowLabel = formatNowTimestamp();
    adminQueue.unshift({
      id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      reference,
      agentName: authUser.name,
      agentEmail: authUser.email,
      category: 'BVN_LOOKUP',
      serviceTitle: 'BVN Retrieval (Phone + Name)',
      targetIdentity: targetSummary,
      details: `Provider Ref: ${providerTransactionId}${providerTicketId ? ` · Ticket: ${providerTicketId}` : ''}${retrievedBvn ? ` · BVN: ${retrievedBvn}` : ''}`,
      fee: effectiveFee,
      status: status === 'completed' ? 'Approved' : 'Processing',
      submittedAt: nowLabel,
    });
    syncAgentFromUser(authUser);
    savePortalState();

    // Server-First Atomic Save: Persist BVN Retrieval record to Firestore BEFORE sending HTTP response
    let cloudSaved = false;
    let cloudDocId = '';
    try {
      const { persistBvnRetrievalServerFirst } = await loadServerCloudRecords();
      const saved = await persistBvnRetrievalServerFirst({
        userId: resolveRequestCloudUid(req, authUser),
        phoneNumber: normalizedPhone,
        firstName,
        lastName,
        retrievedBvn,
        status,
        amount: effectiveFee,
        reference,
        providerTransactionId,
        providerTicketId,
        statusMessage,
      });
      cloudSaved = saved.ok;
      cloudDocId = saved.docId;
    } catch (cloudErr) {
      console.warn('[BVN Retrieval] Server-first Firestore save warning:', cloudErr instanceof Error ? cloudErr.message : cloudErr);
    }

    res.json({
      ok: true,
      cloudSaved,
      cloudDocId,
      reference,
      providerTransactionId,
      providerTicketId,
      phoneNumber: normalizedPhone,
      firstName,
      lastName,
      retrievedBvn,
      status,
      amount: effectiveFee,
      statusMessage,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
    });
  } catch (err) {
    console.error('BVN retrieval submit error:', err);
    res.status(500).json({ error: 'Unable to submit BVN retrieval request right now.' });
  }
});

app.post('/api/bvn-retrieval/status', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in to check BVN retrieval status.' });
      return;
    }

    const reqReference = String(req.body?.reference || '').trim();
    const result = await queryVerifyPlatformBvnRetrievalStatus({
      transactionId: String(req.body?.providerTransactionId || req.body?.transactionId || '').trim(),
      reference: reqReference,
      ticketId: String(req.body?.providerTicketId || req.body?.ticketId || '').trim(),
    });

    if (!result.ok) {
      res.status(result.httpStatus).json({ ok: false, error: result.error });
      return;
    }

    // Server-first Firestore status update before responding
    if (reqReference) {
      try {
        const { updateBvnRetrievalServerFirst } = await loadServerCloudRecords();
        await updateBvnRetrievalServerFirst({
          reference: reqReference,
          retrievedBvn: result.retrievedBvn,
          status: result.status,
          statusMessage: result.statusMessage,
          providerTransactionId: result.providerTransactionId,
          providerTicketId: result.providerTicketId,
        });
      } catch {
        // non-blocking
      }
    }

    res.json(result);
  } catch (err) {
    console.error('BVN retrieval status error:', err);
    res.status(500).json({ ok: false, error: 'Unable to check BVN retrieval status right now.' });
  }
});

app.post('/api/admin/bvn-retrieval/status', requireAdminAuth, async (req, res) => {
  try {
    const result = await queryVerifyPlatformBvnRetrievalStatus({
      transactionId: String(req.body?.providerTransactionId || req.body?.transactionId || '').trim(),
      reference: String(req.body?.reference || '').trim(),
      ticketId: String(req.body?.providerTicketId || req.body?.ticketId || '').trim(),
    });

    if (!result.ok) {
      res.status(result.httpStatus).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  } catch (err) {
    console.error('Admin BVN retrieval status error:', err);
    res.status(500).json({ ok: false, error: 'Unable to sync BVN retrieval status right now.' });
  }
});

app.post('/api/verifyplatform/lookup', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in to run instant verifications.' });
      return;
    }
    if (!checkIdentityRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many verification requests. Please wait a few minutes.' });
      return;
    }

    const service = String(req.body?.service || '').trim().toLowerCase();
    const meta = VERIFYPLATFORM_LOOKUP_CATALOG[service];
    if (!meta) {
      res.status(400).json({ error: 'Unsupported lookup service code.' });
      return;
    }

    const lookupServiceIds = ['verify_hub'];
    if (service.startsWith('tin')) lookupServiceIds.push('kyb_tin');
    else if (service.startsWith('cac')) lookupServiceIds.push('kyb_cac');
    else if (service === 'nuban' || service === 'bank_account') lookupServiceIds.push('nuban_verify');
    if (!(await enforceServerServiceAccess(req, res, lookupServiceIds))) return;

    const rawFields =
      req.body?.fields && typeof req.body.fields === 'object'
        ? (req.body.fields as Record<string, unknown>)
        : (req.body as Record<string, unknown>);
    const fieldStr = (k: string, maxLen = 100): string =>
      String(rawFields[k] ?? '').trim().slice(0, maxLen);

    const payload: Record<string, unknown> = { service };
    let targetSummary = '';

    // Strict per-service validation per Verifyplatform docs (Section 8)
    if (service === 'tin') {
      const number = fieldStr('number', 25);
      if (!/^[A-Za-z0-9-]{8,20}$/.test(number)) {
        res.status(400).json({ error: 'Enter a valid TIN (8–20 letters/digits, optional dash).' });
        return;
      }
      payload.number = number;
      targetSummary = number;
    } else if (service === 'tin_by_nin') {
      const number = fieldStr('number', 15).replace(/\D/g, '');
      if (!/^\d{11}$/.test(number)) {
        res.status(400).json({ error: 'Enter a valid 11-digit NIN.' });
        return;
      }
      payload.number = number;
      targetSummary = `${number.slice(0, 3)}*****${number.slice(-3)}`;
    } else if (service === 'tin_by_phone') {
      const number = fieldStr('number', 18).replace(/\s+/g, '');
      if (!/^\+?\d{10,15}$/.test(number)) {
        res.status(400).json({ error: 'Enter a valid 11-digit Nigerian phone number.' });
        return;
      }
      payload.number = number;
      targetSummary = number;
    } else if (service === 'tin_by_cac') {
      const number = fieldStr('number', 25).replace(/^(RC|BN)[\s-]*/i, '').replace(/\D/g, '');
      if (number.length < 3 || number.length > 15) {
        res.status(400).json({ error: 'Enter a valid RC / BN number.' });
        return;
      }
      payload.number = number;
      targetSummary = `RC ${number}`;
    } else if (service === 'tcc') {
      const tccNumber = fieldStr('tcc_number', 25).replace(/\D/g, '');
      const tinOrFirs = fieldStr('tin_or_firs_id', 35);
      if (tccNumber.length < 8 || tccNumber.length > 20) {
        res.status(400).json({ error: 'TCC number must be 8–20 digits.' });
        return;
      }
      if (!/^[A-Za-z0-9/-]{5,30}$/.test(tinOrFirs)) {
        res.status(400).json({ error: 'Enter a valid TIN or FIRS ID (5–30 chars).' });
        return;
      }
      payload.tcc_number = tccNumber;
      payload.tin_or_firs_id = tinOrFirs;
      targetSummary = tccNumber;
    } else if (service === 'business_tax') {
      const taxNumber = fieldStr('tax_number', 20).replace(/\D/g, '');
      if (taxNumber.length < 10 || taxNumber.length > 15) {
        res.status(400).json({ error: 'Business tax number must be 10–15 digits.' });
        return;
      }
      payload.tax_number = taxNumber;
      targetSummary = taxNumber;
    } else if (service === 'cac_basic' || service === 'cac_advance' || service === 'cac_premium') {
      const rcNumber = fieldStr('rc_number', 25).replace(/^(RC|BN|IT|LP|LLP)[\s-]*/i, '').replace(/\D/g, '');
      const companyType = fieldStr('company_type', 10).toUpperCase();
      if (rcNumber.length < 3 || rcNumber.length > 15) {
        res.status(400).json({ error: 'Enter a valid CAC RC / BN number (digits only).' });
        return;
      }
      if (!['RC', 'BN', 'IT', 'LP', 'LLP'].includes(companyType)) {
        res.status(400).json({ error: 'Select a valid company type (RC, BN, IT, LP, or LLP).' });
        return;
      }
      payload.rc_number = rcNumber;
      payload.company_type = companyType;
      targetSummary = `${companyType}-${rcNumber}`;
    } else if (service === 'scuml') {
      const companyNumber = fieldStr('company_number', 25).replace(/[^A-Za-z0-9]/g, '');
      if (companyNumber.length < 3 || companyNumber.length > 20) {
        res.status(400).json({ error: 'Enter a valid SCUML / company registration number (3–20 letters/digits).' });
        return;
      }
      payload.company_number = companyNumber;
      targetSummary = companyNumber;
    } else if (service === 'voters_card') {
      const number = fieldStr('number', 30).replace(/\s+/g, '');
      const firstName = fieldStr('first_name', 60);
      const lastName = fieldStr('last_name', 60);
      const dob = fieldStr('dob', 15);
      const state = fieldStr('state', 50);
      const lga = fieldStr('lga', 60);
      if (!/^[A-Za-z0-9]{9,25}$/.test(number)) {
        res.status(400).json({ error: "Enter a valid Voter's Card VIN (9–25 letters/digits)." });
        return;
      }
      if (!firstName || !lastName || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || !state || !lga) {
        res.status(400).json({ error: 'First name, last name, DOB (YYYY-MM-DD), state, and LGA are required.' });
        return;
      }
      Object.assign(payload, { number, first_name: firstName, last_name: lastName, dob, state, lga });
      targetSummary = `${number} (${firstName} ${lastName})`;
    } else if (service === 'drivers_license') {
      const number = fieldStr('number', 25).replace(/\s+/g, '');
      const firstName = fieldStr('first_name', 60);
      const lastName = fieldStr('last_name', 60);
      if (!/^[A-Za-z0-9]{6,20}$/.test(number) || !firstName || !lastName) {
        res.status(400).json({ error: "Enter valid Driver's Licence number (6–20 chars), first name, and last name." });
        return;
      }
      Object.assign(payload, { number, first_name: firstName, last_name: lastName });
      targetSummary = number;
    } else if (service === 'passport') {
      const number = fieldStr('number', 20).replace(/\s+/g, '');
      const nin = fieldStr('nin', 15).replace(/\D/g, '');
      const dob = fieldStr('dob', 15);
      if (!/^[A-Za-z0-9]{6,12}$/.test(number) || !/^\d{11}$/.test(nin) || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
        res.status(400).json({ error: 'Enter valid passport number (6–12 chars), 11-digit NIN, and DOB (YYYY-MM-DD).' });
        return;
      }
      Object.assign(payload, { number, nin, dob });
      targetSummary = number;
    } else if (service === 'plate_number' || service === 'plate_advance') {
      const vehicleNumber = fieldStr('vehicle_number', 18).replace(/[\s-]+/g, '').toUpperCase();
      if (!/^[A-Z0-9]{5,10}$/.test(vehicleNumber)) {
        res.status(400).json({ error: 'Enter a valid vehicle plate number (5–10 letters/digits, e.g. ABC123DE).' });
        return;
      }
      payload.vehicle_number = vehicleNumber;
      targetSummary = vehicleNumber;
    } else if (service === 'vin_chassis') {
      const vin = fieldStr('vin', 25).replace(/\s+/g, '').toUpperCase();
      if (!/^[A-Z0-9]{6,20}$/.test(vin)) {
        res.status(400).json({ error: 'Enter a valid Chassis / VIN number (6–20 letters/digits).' });
        return;
      }
      payload.vin = vin;
      targetSummary = vin;
    } else if (service === 'bank_account') {
      const number = fieldStr('number', 15).replace(/\D/g, '');
      const bankCode = fieldStr('bank_code', 10).replace(/\D/g, '');
      if (!/^\d{10}$/.test(number) || !/^\d{3,6}$/.test(bankCode)) {
        res.status(400).json({ error: 'Enter a valid 10-digit account number and bank code.' });
        return;
      }
      payload.number = number;
      payload.bank_code = bankCode;
      targetSummary = `${number} (${bankCode})`;
    } else if (service === 'bank_account_match') {
      const number = fieldStr('number', 15).replace(/\D/g, '');
      const bankCode = fieldStr('bank_code', 10).replace(/\D/g, '');
      const customerName = fieldStr('customer_name', 100);
      if (!/^\d{10}$/.test(number) || !/^\d{3,6}$/.test(bankCode) || customerName.length < 3) {
        res.status(400).json({ error: 'Enter a 10-digit account number, bank code, and expected customer name.' });
        return;
      }
      Object.assign(payload, { number, bank_code: bankCode, customer_name: customerName });
      targetSummary = `${number} (${customerName})`;
    } else if (service === 'bvn_bank_verify') {
      const bvn = fieldStr('bvn', 15).replace(/\D/g, '');
      const bankCode = fieldStr('bankCode', 10).replace(/\D/g, '') || fieldStr('bank_code', 10).replace(/\D/g, '');
      const bankAccount = fieldStr('bankAccount', 15).replace(/\D/g, '') || fieldStr('number', 15).replace(/\D/g, '');
      if (!/^22\d{9}$/.test(bvn) || !/^\d{3,6}$/.test(bankCode) || !/^\d{10}$/.test(bankAccount)) {
        res.status(400).json({ error: 'Enter a valid 11-digit BVN (starts with 22), bank code, and 10-digit account number.' });
        return;
      }
      Object.assign(payload, { bvn, bankCode, bankAccount, bank_code: bankCode, number: bankAccount });
      targetSummary = `${bankAccount} • BVN ${bvn.slice(0, 3)}*****${bvn.slice(-3)}`;
    } else if (service === 'meter_address') {
      const meterNumber = fieldStr('meter_number', 25).replace(/\D/g, '');
      const disco = fieldStr('electricity_company', 12).toUpperCase();
      const allowedDiscos = ['AEDC', 'ABA', 'BEDC', 'EKEDC', 'EEDC', 'IBEDC', 'IKEDC', 'JED', 'KAEDCO', 'KEDCO', 'PHED', 'YEDC'];
      if (meterNumber.length < 6 || meterNumber.length > 20 || !allowedDiscos.includes(disco)) {
        res.status(400).json({ error: 'Enter a valid meter number (6–20 digits) and select an electricity company.' });
        return;
      }
      payload.meter_number = meterNumber;
      payload.electricity_company = disco;
      targetSummary = `${disco} • ${meterNumber}`;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) return;

    const effectiveFee = getDynamicSellingPrice(meta.pricingId, meta.defaultFee);
    const reference = `A3-LK-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: effectiveFee,
      reference,
      serviceId: `vp_lookup_${service}`,
      description: `${meta.label} (${targetSummary})`,
      status: 'COMPLETED',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const debitTx = debitRes.transaction;
    savePortalState();

    const vpResult = await callVerifyPlatform('lookup.php', payload, 25000);
    const vpJson = vpResult.json;
    const responseCode = String(vpJson.response_code || '');
    const vpStatus = String(vpJson.status || '').toLowerCase();

    // Per Verifyplatform docs:
    // "00" = found (charged), "01" = not_found (charged by provider),
    // "02"/"03"/"04"/"05"/"06"/"07"/"08"/"09" or refunded=true or HTTP error = refund user immediately!
    const shouldRefund =
      vpResult.timedOut ||
      vpResult.networkError ||
      vpJson.refunded === true ||
      (!vpResult.ok && responseCode !== '00' && responseCode !== '01') ||
      (responseCode !== '' && responseCode !== '00' && responseCode !== '01') ||
      (vpStatus === 'error' || vpStatus === 'failed');

    if (shouldRefund) {
      debitTx.status = 'FAILED';
      const refundRes = await creditUserWalletAtomic({
        user: authUser,
        amountNgn: effectiveFee,
        reference: `${reference}-RF`,
        serviceId: `vp_lookup_${service}_refund`,
        description: `Auto-Refund: ${meta.label} (${targetSummary})`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      const refundTx = refundRes.transaction;
      savePortalState();

      const rawLookupErr = String(vpJson.message || vpJson.error || `HTTP ${vpResult.httpStatus}`);
      console.error(`[3X Hub Instant Lookup Failed] service=${service} code=${responseCode} ref=${reference} raw=${rawLookupErr}`);
      const mappedCodeErr = responseCode
        ? mapLookupResponseCodeTo3XHub(responseCode, rawLookupErr)
        : null;
      const brandedErr = get3XHubErrorMessage(rawLookupErr, 'lookup', effectiveFee);

      res.status(
        vpResult.timedOut
          ? 504
          : mappedCodeErr
            ? mappedCodeErr.httpStatus
            : vpResult.httpStatus === 400
              ? 400
              : 502
      ).json({
        ok: false,
        refunded: true,
        refundedAmount: effectiveFee,
        errorTitle: mappedCodeErr?.title || brandedErr.title,
        errorKind: brandedErr.kind,
        responseCode,
        walletBalance: authUser.walletBalance,
        transactions: refundTx ? [refundTx, debitTx] : [debitTx],
        error: mappedCodeErr?.message || brandedErr.message,
      });
      return;
    }

    const verifiedAt = formatNowTimestamp();
    const lookupFound = responseCode === '00' || (responseCode === '' && vpStatus === 'success');
    const lookupBiodata = extractBiodataRecord(vpJson, 'verifyplatform_lookup');

    if (lookupFound) {
      const mappedIdentityType: LiveIdentityVerifyType =
        service === 'cac_basic' || service === 'cac_advance' || service === 'scuml'
          ? 'cac_basic'
          : service === 'cac_premium'
            ? 'cac_premium'
            : service.startsWith('tin') || service === 'tcc' || service === 'business_tax'
              ? 'kyb_tin'
              : service.startsWith('bank_') || service === 'bvn_bank_verify'
                ? 'nuban_resolve'
                : 'nin';
      verifiedIdentityRecords.unshift({
        id: `vrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        reference,
        userId: authUser.id,
        userEmail: authUser.email,
        agentName: authUser.name,
        identityType: mappedIdentityType,
        slipLabel: meta.label,
        queryIdentifier: targetSummary,
        maskedValue: targetSummary,
        fee: effectiveFee,
        verifiedAt,
        verifiedAtMs: Date.now(),
        biodata: lookupBiodata,
        officialPdfBase64: null,
      });
    }

    adminQueue.unshift({
      id: `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      reference,
      agentName: authUser.name,
      agentEmail: authUser.email,
      category: meta.category,
      serviceTitle: `${meta.label} (3X Hub)`,
      targetIdentity: targetSummary,
      details:
        responseCode === '01'
          ? '3X Hub lookup completed (No record found)'
          : '3X Hub instant lookup completed',
      fee: effectiveFee,
      status: 'Approved',
      submittedAt: verifiedAt,
    });
    syncAgentFromUser(authUser);
    savePortalState();

    res.json({
      ok: true,
      found: lookupFound,
      responseCode: responseCode || (vpStatus === 'success' ? '00' : '01'),
      service,
      serviceLabel: meta.label,
      reference,
      providerReference: vpJson.reference || null,
      fee: effectiveFee,
      verifiedAt,
      walletBalance: authUser.walletBalance,
      transaction: debitTx,
      message: String(vpJson.message || (responseCode === '01' ? 'No record found for these details.' : 'Verification completed.')),
      data: vpJson.data ?? null,
      biodata: lookupBiodata,
    });
  } catch (err) {
    console.error('Verifyplatform lookup error:', err);
    res.status(500).json({ error: 'Unable to complete instant verification right now.' });
  }
});

// ============================================================================
// Live VTU (Data & Airtime) API Proxy (Zero Mock / Simulated Fulfillment)
// ============================================================================
const VTU_DATA_PLAN_PRICES: Record<string, number> = {
  '500MB SME (30 Days) - ₦140': 140,
  '1GB SME (30 Days) - ₦260': 260,
  '2GB SME (30 Days) - ₦520': 520,
  '5GB Corporate Gifting (30 Days) - ₦1,300': 1300,
};

function resolveVtuEndpoint(serviceId: 'buy_data' | 'buy_airtime'): { url?: string; error?: string } {
  const rawBaseUrl = getVtuBaseUrl();
  if (!rawBaseUrl) {
    return {
      error:
        'Live VTU provider is not configured yet. Please add VTU_API_TOKEN and VTU_BASE_URL in Settings → Secrets.',
    };
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBaseUrl);
  } catch {
    return { error: 'VTU_BASE_URL is not a valid HTTPS URL.' };
  }

  if (parsedBase.protocol !== 'https:' || isBlockedHost(parsedBase.hostname)) {
    return { error: 'VTU_BASE_URL must be a public HTTPS provider endpoint.' };
  }

  const endpoints = getEffectiveVtuEndpoints();
  const rawPath = serviceId === 'buy_data' ? endpoints.dataPurchase : endpoints.airtime;

  if (!/^\/[a-zA-Z0-9/_\-.]{1,120}$/.test(rawPath) || rawPath.includes('..')) {
    return { error: 'Invalid VTU provider endpoint path configuration.' };
  }

  const basePath = parsedBase.pathname.replace(/\/+$/, '');
  return { url: `${parsedBase.origin}${basePath}${rawPath}` };
}

registerVtuRoutes(app, {
  requireVerifiedPortalAuth,
  requireAdminAuth,
  verifyUserTransactionPin: (req, res, user) =>
    verifyUserTransactionPin(req, res, user as unknown as RegisteredUserRecord),
  checkRateLimit: checkIdentityRateLimit,
  isBlockedHost,
  getUserByEmail: (email) => registeredUsers.get(email.toLowerCase()),
  getUserTier: (email) => {
    const matchedAgent = adminAgents.find((a) => a.email.toLowerCase() === email.toLowerCase());
    return matchedAgent && (matchedAgent.tier === 'Sub-Agent' || matchedAgent.tier === 'API Partner')
      ? 'agent'
      : 'user';
  },
  syncAgentFromUser: (user) => syncAgentFromUser(user as unknown as RegisteredUserRecord),
  savePortalState,
  formatNowTimestamp,
  debitWalletAtomic: (params) =>
    debitUserWalletAtomic({
      user: params.user as unknown as RegisteredUserRecord,
      amountNgn: params.amountNgn,
      reference: params.reference,
      serviceId: params.serviceId,
      description: params.description,
      status: params.status,
    }),
  creditWalletAtomic: (params) =>
    creditUserWalletAtomic({
      user: params.user as unknown as RegisteredUserRecord,
      amountNgn: params.amountNgn,
      reference: params.reference,
      serviceId: params.serviceId,
      description: params.description,
      txKind: params.txKind,
      status: params.status,
    }),
});

// Mount optional Bigisub webhook receiver (strictly isolated; purchases never depend on it)
registerOptionalVtuWebhookRoute(app);

app.post('/api/vtu/purchase', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Please sign in with your verified 3X Hub user account to purchase VTU services.' });
      return;
    }

    const clientIp = req.ip || 'unknown';
    if (!checkIdentityRateLimit(`vtu:${clientIp}`)) {
      res.status(429).json({ error: 'Too many VTU requests. Please wait a few minutes and try again.' });
      return;
    }

    const serviceId = String(req.body?.serviceId || '').trim();
    if (serviceId !== 'buy_data' && serviceId !== 'buy_airtime') {
      res.status(400).json({ error: 'Unsupported VTU service type.' });
      return;
    }

    if (!(await enforceServerServiceAccess(req, res, ['vtu_hub', serviceId]))) return;

    const network = String(req.body?.network || '').trim().toUpperCase() as DataNetworkId;
    if (!['MTN', 'AIRTEL', 'GLO', '9MOBILE'].includes(network)) {
      res.status(400).json({ error: 'Please select a valid Nigerian mobile network (MTN, AIRTEL, GLO, 9MOBILE).' });
      return;
    }

    const phoneNumber = normalizeNigerianPhone(req.body?.phoneNumber);
    if (!isValidNigerianPhone(phoneNumber)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit Nigerian recipient phone number (e.g. 08034567890).' });
      return;
    }

    let fee = 0;
    let planLabel = '';
    let numericPlanId: number | null = null;
    if (serviceId === 'buy_data') {
      const requestedPlan = String(req.body?.plan || '').trim();
      const matchedFee = VTU_DATA_PLAN_PRICES[requestedPlan];
      if (!matchedFee) {
        res.status(400).json({ error: 'Please select a valid data bundle plan.' });
        return;
      }
      const suppliedPlanId = Number(req.body?.planId);
      if (Number.isInteger(suppliedPlanId) && suppliedPlanId > 0) {
        numericPlanId = suppliedPlanId;
      }
      fee = matchedFee;
      planLabel = requestedPlan;
    } else {
      const requestedAmount = Math.round(Number(req.body?.amount));
      if (!Number.isFinite(requestedAmount) || requestedAmount < 25 || requestedAmount > 50000) {
        res.status(400).json({ error: 'Airtime amount must be between ₦25 and ₦50,000.' });
        return;
      }
      fee = requestedAmount;
      planLabel = `₦${requestedAmount.toLocaleString()} Airtime`;
    }

    if (!verifyUserTransactionPin(req, res, authUser)) {
      return;
    }

    const bigisubCfg = getBigisubConfig();
    if (!bigisubCfg.hasKey || !bigisubCfg.hasPin) {
      const missingLog = JSON.stringify({
        reason: 'missing_env',
        hasKey: bigisubCfg.hasKey,
        hasPin: bigisubCfg.hasPin,
      });
      if (process.env.VERCEL) {
        console.error(`[BIGISUB_VTU_ERROR] ${missingLog}`);
      } else {
        console.warn(`[BIGISUB_VTU_ERROR] ${missingLog}`);
      }
      const branded = get3XHubErrorMessage('service unavailable', serviceId === 'buy_data' ? 'data' : 'vtu');
      res.status(503).json({
        ok: false,
        errorTitle: branded.title,
        errorKind: branded.kind,
        error: branded.message,
      });
      return;
    }

    const endpoints = getEffectiveVtuEndpoints();
    const targetPath = serviceId === 'buy_data' ? endpoints.dataPurchase : endpoints.airtime;

    const reference = `A3-VTU-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const description = `${network} ${serviceId === 'buy_data' ? 'Data' : 'Airtime'} (${planLabel}) → ${phoneNumber}`;

    // Atomically verify & debit in Cloud Firestore BEFORE calling Bigisub
    const debitRes = await debitUserWalletAtomic({
      user: authUser,
      amountNgn: fee,
      reference,
      serviceId,
      description,
      status: 'PAID',
    });
    if (!debitRes.ok || !debitRes.transaction) {
      res.status(402).json({
        walletBalance: debitRes.walletBalance,
        error:
          debitRes.error ||
          `Insufficient wallet balance (Required: ₦${fee.toLocaleString()}). Please fund your wallet via Paystack.`,
      });
      return;
    }
    const transaction = debitRes.transaction;
    savePortalState();

    const payload =
      serviceId === 'buy_data'
        ? {
            network: BIGISUB_NETWORK_ID[network],
            plan: numericPlanId ?? planLabel,
            phone_number: phoneNumber,
            ported_number: false,
          }
        : {
            network: BIGISUB_NETWORK_ID[network],
            phone_number: phoneNumber,
            amount: String(fee),
            airtime_type: 'vtu',
          };

    const apiResult = await callBigisubApi(
      targetPath,
      {
        method: 'POST',
        payload,
        timeoutMs: 25000,
        reference,
        idempotencyKey: reference,
        requirePin: true,
        injectPin: true,
      },
      isBlockedHost
    );

    const nestedData =
      apiResult.json.data && typeof apiResult.json.data === 'object' && !Array.isArray(apiResult.json.data)
        ? (apiResult.json.data as Record<string, unknown>)
        : null;
    const rawDataStatus = String(nestedData?.status ?? apiResult.json.status ?? '').trim().toLowerCase();

    const isUncertainPending =
      apiResult.timedOut ||
      apiResult.networkError ||
      apiResult.httpStatus >= 500 ||
      ['processing', 'pending', 'queued', 'initiated', 'in_progress'].includes(rawDataStatus);

    const isDefiniteFailure =
      apiResult.httpStatus === 401 ||
      apiResult.httpStatus === 400 ||
      apiResult.httpStatus === 402 ||
      (apiResult.httpStatus >= 400 && apiResult.httpStatus < 500) ||
      ['failed', 'fail', 'error', 'reversed', 'refunded'].includes(rawDataStatus) ||
      (!isUncertainPending && (apiResult.json.success === false || apiResult.json.status === false));

    if (isDefiniteFailure) {
      await creditUserWalletAtomic({
        user: authUser,
        amountNgn: fee,
        reference: `${reference}-RF`,
        serviceId: `${serviceId}_refund`,
        description: `Auto-Refund: ${description}`,
        txKind: 'WALLET_REFUND',
        status: 'REFUNDED',
      });
      savePortalState();
      const rawMsg =
        apiResult.httpStatus === 401
          ? 'service unavailable'
          : String(apiResult.json.message || apiResult.json.error || `HTTP ${apiResult.httpStatus}`);
      const brandedErr = get3XHubErrorMessage(rawMsg, serviceId === 'buy_data' ? 'data' : 'vtu', fee);
      res.status(apiResult.httpStatus === 400 ? 400 : 502).json({
        ok: false,
        refunded: true,
        refundedAmount: fee,
        errorTitle: brandedErr.title,
        errorKind: brandedErr.kind,
        walletBalance: authUser.walletBalance,
        error: brandedErr.message,
      });
      return;
    }

    if (!isUncertainPending) {
      transaction.status = 'COMPLETED';
    }
    savePortalState();

    res.json({
      ok: true,
      pending: isUncertainPending,
      reference,
      fee,
      walletBalance: authUser.walletBalance,
      transaction,
      message: isUncertainPending
        ? 'Processing, check history'
        : String(apiResult.json.message || `Live VTU order delivered: ${description}`),
    });
  } catch (err) {
    console.error('VTU purchase error:', err);
    const branded = get3XHubErrorMessage(err, 'vtu');
    res.status(500).json({
      errorTitle: branded.title,
      errorKind: branded.kind,
      error: branded.message,
    });
  }
});

// ============================================================================
// Live Agency & Manual Processing Desk Requests (Server-Backed Queue + Wallet)
// ============================================================================
const LIVE_AGENCY_SERVICES: Record<
  string,
  { fee: number; label: string; category: ServiceQueueItem['category'] }
> = {
  phone: { fee: 150, label: 'Phone NIN Lookup', category: 'NIN_VERIFY' },
  demo: { fee: 145, label: 'NIN Demographic Search', category: 'NIN_VERIFY' },
  bvn_retrieve: { fee: 1000, label: 'BVN Search with Phone Number', category: 'BVN_LOOKUP' },
  bvn_onboard: { fee: 15000, label: 'BVN User Onboard', category: 'BVN_ENROLLMENT' },
  bvn_deletion: { fee: 1500, label: 'BVN Deletion', category: 'BVN_MODIFICATION' },
  bvn_mod: { fee: 6000, label: 'BVN Modification', category: 'BVN_MODIFICATION' },
  nin_mod: { fee: 6000, label: 'NIN Modification', category: 'NIN_MODIFICATION' },
  nin_enrollment: { fee: 1500, label: 'NIN Enrollment', category: 'NIN_MODIFICATION' },
  suspended_nin_bvn: { fee: 500, label: 'Suspended NIN/BVN Resolution', category: 'NIN_MODIFICATION' },
  personalization: { fee: 800, label: 'NIN Personalization', category: 'NIN_MODIFICATION' },
  attestation: { fee: 22000, label: 'Birth Attestation', category: 'CAC_FILING' },
  cac: { fee: 1500, label: 'CAC Registration', category: 'CAC_FILING' },
  cac_annual_return: { fee: 2500, label: 'CAC Annual Return', category: 'CAC_FILING' },
  cac_modification: { fee: 2000, label: 'CAC Modification', category: 'CAC_FILING' },
  scuml_registration: { fee: 3000, label: 'SCUML Registration', category: 'CAC_FILING' },
  newspaper_pub: { fee: 5000, label: 'Newspaper Publication', category: 'CAC_FILING' },
  tin_number: { fee: 1000, label: 'TIN Generation', category: 'CAC_FILING' },
  self_service_unblock: { fee: 600, label: 'Self Service Unblock', category: 'NIN_MODIFICATION' },
  jamb_services: { fee: 1000, label: 'JAMB Services', category: 'CAC_FILING' },
};

app.post('/api/portal/requests', requireVerifiedPortalAuth, async (req, res) => {
  const authUser = (req as Request & { authUser?: RegisteredUserRecord | null }).authUser;
  if (!authUser) {
    res.status(401).json({ error: 'Please sign in with your verified 3X Hub user account to submit service requests.' });
    return;
  }

  const serviceId = String(req.body?.serviceId || '').trim();
  const serviceMeta = LIVE_AGENCY_SERVICES[serviceId];
  if (!serviceMeta) {
    res.status(400).json({ error: 'Unsupported agency service requested.' });
    return;
  }

  if (!(await enforceServerServiceAccess(req, res, [serviceId]))) return;

  let inputValue = String(req.body?.inputValue || '').trim().slice(0, 280);
  let effectiveFee = serviceMeta.fee;
  let effectiveLabel = serviceMeta.label;
  let requestAttachments: ServiceQueueAttachment[] | undefined;

  const validateImageAttachment = (
    raw: unknown,
    label: string,
    allowPdf = false
  ): { ok: true; attachment: ServiceQueueAttachment } | { ok: false; error: string } => {
    if (!raw || typeof raw !== 'object') {
      return {
        ok: false,
        error: allowPdf
          ? `Please upload ${label} (JPEG, PNG, WEBP, or PDF).`
          : `Please upload ${label} (JPEG, PNG, or WEBP).`,
      };
    }
    const obj = raw as Record<string, unknown>;

    // Preferred path: Direct-to-Firebase Storage lightweight metadata reference (zero binary payload through Vercel)
    const rawDownloadUrl = String(obj.downloadURL || '').trim();
    if (rawDownloadUrl) {
      const validFirebaseUrl =
        /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(rawDownloadUrl);
      if (!validFirebaseUrl) {
        return { ok: false, error: `${label} must be hosted in Firebase Storage.` };
      }
      const rawMime = String(obj.mimeType || obj.contentType || 'application/pdf').toLowerCase().trim();
      const allowedMimes = allowPdf
        ? ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']
        : ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if (!allowedMimes.includes(rawMime)) {
        return {
          ok: false,
          error: allowPdf
            ? `${label} must be a valid JPEG, PNG, WEBP, or PDF document.`
            : `${label} must be a valid JPEG, PNG, or WEBP image.`,
        };
      }
      const sizeBytes = Number(obj.sizeBytes || obj.fileSize || 0);
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 25 * 1024 * 1024) {
        return { ok: false, error: `${label} file size must be between 1 byte and 25 MB.` };
      }
      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const defaultExt = mimeType === 'application/pdf' ? 'pdf' : 'jpg';
      const fileName = String(obj.fileName || `${label.toLowerCase().replace(/\s+/g, '_')}.${defaultExt}`)
        .replace(/[^\w.-]/g, '_')
        .slice(0, 80);
      const storagePath = String(obj.storagePath || '').trim().slice(0, 260);
      return {
        ok: true,
        attachment: {
          label,
          fileName,
          mimeType,
          sizeBytes: Math.round(sizeBytes),
          downloadURL: rawDownloadUrl,
          ...(storagePath ? { storagePath } : {}),
        },
      };
    }

    const dataUrl = String(obj.dataUrl || '').trim();
    const pattern = allowPdf
      ? /^data:(image\/(?:jpeg|jpg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/
      : /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
    const match = pattern.exec(dataUrl);
    if (!match) {
      return {
        ok: false,
        error: allowPdf
          ? `${label} must be a valid JPEG, PNG, WEBP, or PDF document.`
          : `${label} must be a valid JPEG, PNG, or WEBP image.`,
      };
    }
    const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length < 32 || buffer.length > 2 * 1024 * 1024) {
      return { ok: false, error: `${label} must be under 2MB.` };
    }
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    const isPdf =
      allowPdf &&
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46;
    if (!isJpeg && !isPng && !isWebp && !isPdf) {
      return {
        ok: false,
        error: allowPdf
          ? `${label} failed file content verification. Please upload a real JPG, PNG, WEBP, or PDF file.`
          : `${label} failed image content verification. Please upload a real JPEG, PNG, or WEBP photo.`,
      };
    }
    const defaultExt = isPdf ? 'pdf' : 'jpg';
    const fileName = String(obj.fileName || `${label.toLowerCase().replace(/\s+/g, '_')}.${defaultExt}`)
      .replace(/[^\w.-]/g, '_')
      .slice(0, 80);
    return {
      ok: true,
      attachment: {
        label,
        fileName,
        mimeType,
        sizeBytes: buffer.length,
        dataUrl,
      },
    };
  };

  if (serviceId === 'bvn_retrieve') {
    const retrieveMethod =
      String(req.body?.retrieveMethod || 'phone').trim().toLowerCase() === 'central_risk'
        ? 'central_risk'
        : 'phone';
    const rawPhone = String(req.body?.phoneNumber || '').replace(/[\s-]/g, '').trim();
    const rawFullName = String(req.body?.fullName || '').trim().slice(0, 120);

    if (retrieveMethod === 'central_risk') {
      const rawNin = String(req.body?.nin || '').replace(/\s+/g, '').trim();
      const rawDob = String(req.body?.dateOfBirth || '').trim().slice(0, 32);
      if (!/^\d{11}$/.test(rawNin)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit NIN number for Central Risk retrieval.' });
        return;
      }
      if (rawFullName.length < 2) {
        res.status(400).json({ error: 'Please enter the customer full name.' });
        return;
      }
      if (!rawDob) {
        res.status(400).json({ error: 'Please provide the date of birth for Central Risk retrieval.' });
        return;
      }
      if (!/^\+?\d{10,15}$/.test(rawPhone)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit phone number (eg. 08100000000).' });
        return;
      }
      effectiveFee = 3000;
      effectiveLabel = 'BVN Retrieve (Central Risk)';
      inputValue = `Method: Central Risk • NIN: ${rawNin} • Name: ${rawFullName} • DOB: ${rawDob} • Phone: ${rawPhone}`;
    } else {
      if (!/^\+?\d{10,15}$/.test(rawPhone)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit phone number (eg. 08100000000).' });
        return;
      }
      if (rawFullName.length < 2) {
        res.status(400).json({ error: 'Please enter the customer fullname.' });
        return;
      }
      effectiveFee = 1000;
      effectiveLabel = 'BVN Retrieve (Phone Number)';
      inputValue = `Method: Phone Number • Phone: ${rawPhone} • Fullname: ${rawFullName}`;
    }
  } else if (serviceId === 'demo') {
    const demoVersion =
      String(req.body?.demoVersion || 'v2').trim().toLowerCase() === 'v1' ? 'V1' : 'V2';
    const rawFirst = String(req.body?.firstName || '').trim().slice(0, 80);
    const rawLast = String(req.body?.lastName || '').trim().slice(0, 80);
    const rawGender = String(req.body?.gender || '').trim();
    const rawDob = String(req.body?.dateOfBirth || '').trim().slice(0, 16);
    const rawSlipType = String(req.body?.slipType || 'basic').trim().toLowerCase();

    const DEMO_SLIP_CATALOG: Record<string, { label: string; fee: number }> = {
      basic: { label: 'Basic', fee: 145 },
      regular: { label: 'Regular', fee: 145 },
      standard: { label: 'Standard', fee: 145 },
      premium: { label: 'Premium', fee: 145 },
      vnin: { label: 'VNIN', fee: 200 },
    };
    const slipMeta = DEMO_SLIP_CATALOG[rawSlipType];

    if (rawFirst.length < 2) {
      res.status(400).json({ error: 'Please enter a valid First Name.' });
      return;
    }
    if (rawLast.length < 2) {
      res.status(400).json({ error: 'Please enter a valid Last Name.' });
      return;
    }
    if (rawGender !== 'Male' && rawGender !== 'Female') {
      res.status(400).json({ error: 'Please select a valid Gender (Male or Female).' });
      return;
    }
    const dobMatch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(rawDob);
    const dobDay = dobMatch ? Number(dobMatch[1]) : 0;
    const dobMonth = dobMatch ? Number(dobMatch[2]) : 0;
    const dobYear = dobMatch ? Number(dobMatch[3]) : 0;
    if (
      !dobMatch ||
      dobDay < 1 ||
      dobDay > 31 ||
      dobMonth < 1 ||
      dobMonth > 12 ||
      dobYear < 1900 ||
      dobYear > new Date().getFullYear()
    ) {
      res.status(400).json({ error: 'Please enter Date of Birth in DD-MM-YYYY format (e.g. 01-01-1990).' });
      return;
    }
    if (!slipMeta) {
      res.status(400).json({ error: 'Please select a valid slip type.' });
      return;
    }

    effectiveFee = slipMeta.fee;
    effectiveLabel = `Demographic Search ${demoVersion} (${slipMeta.label})`;
    inputValue = `${demoVersion} • Slip: ${slipMeta.label} • Name: ${rawFirst} ${rawLast} • Gender: ${rawGender} • DOB: ${rawDob}`;
  } else if (serviceId === 'bvn_onboard') {
    const d = (req.body?.onboardDetails && typeof req.body.onboardDetails === 'object'
      ? req.body.onboardDetails
      : req.body) as Record<string, unknown>;
    const agentLocation = String(d?.agentLocation || '').trim().slice(0, 80);
    const agentBvn = String(d?.agentBvn || '').replace(/\D/g, '').trim();
    const accountNumber = String(d?.accountNumber || '').replace(/\D/g, '').trim();
    const bankName = String(d?.bankName || '').trim().slice(0, 80);
    const accountName = String(d?.accountName || '').trim().slice(0, 120);
    const firstName = String(d?.firstName || '').trim().slice(0, 60);
    const lastName = String(d?.lastName || '').trim().slice(0, 60);
    const dateOfBirth = String(d?.dateOfBirth || '').trim().slice(0, 32);
    const nin = String(d?.nin || '').replace(/\D/g, '').trim();
    const email = String(d?.email || '').trim().toLowerCase().slice(0, 120);
    const altEmail = String(d?.alternativeEmail || '').trim().toLowerCase().slice(0, 120);
    const phone = String(d?.phone || '').replace(/[\s-]/g, '').trim();
    const altPhone = String(d?.alternativePhone || '').replace(/[\s-]/g, '').trim();
    const address = String(d?.address || '').trim().slice(0, 200);
    const state = String(d?.state || '').trim().slice(0, 60);
    const lga = String(d?.lga || '').trim().slice(0, 80);
    const geoPoliticalZone = String(d?.geoPoliticalZone || '').trim().slice(0, 40);

    if (agentLocation.length < 2) {
      res.status(400).json({ error: 'Please enter the Agent Location.' });
      return;
    }
    if (!/^\d{11}$/.test(agentBvn)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit Agent BVN.' });
      return;
    }
    if (!/^\d{10}$/.test(accountNumber)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Bank Account Number.' });
      return;
    }
    if (bankName.length < 2 || accountName.length < 2) {
      res.status(400).json({ error: 'Please enter both Bank Name and Account Name.' });
      return;
    }
    if (firstName.length < 2 || lastName.length < 2) {
      res.status(400).json({ error: 'Please enter both First Name and Last Name.' });
      return;
    }
    if (!dateOfBirth) {
      res.status(400).json({ error: 'Please provide Date of Birth.' });
      return;
    }
    if (!/^\d{11}$/.test(nin)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit NIN.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid Email address.' });
      return;
    }
    if (altEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(altEmail)) {
      res.status(400).json({ error: 'Alternative Email format is invalid.' });
      return;
    }
    if (!/^\+?\d{10,15}$/.test(phone)) {
      res.status(400).json({ error: 'Please enter a valid Phone number.' });
      return;
    }
    if (altPhone && !/^\+?\d{10,15}$/.test(altPhone)) {
      res.status(400).json({ error: 'Alternative Phone format is invalid.' });
      return;
    }
    if (address.length < 4 || !state || lga.length < 2 || !geoPoliticalZone) {
      res.status(400).json({ error: 'Please complete Address, State, LGA, and Geo-Political Zone.' });
      return;
    }

    const businessName = String(d?.businessName || '').trim().slice(0, 120);
    const additionalNotes = String(d?.additionalNotes || '').trim().slice(0, 240);

    // Collect & validate all uploaded BVN Licence onboarding documents (JPG, PNG, WEBP, PDF — up to 10 files)
    const onboardAttachments: ServiceQueueAttachment[] = [];
    const seenUrls = new Set<string>();
    const appendOnboardDoc = (raw: unknown, fallbackLabel: string): string | null => {
      if (!raw || typeof raw !== 'object' || onboardAttachments.length >= 10) return null;
      const obj = raw as Record<string, unknown>;
      const label = String(obj.label || fallbackLabel).trim().slice(0, 80) || fallbackLabel;
      const check = validateImageAttachment(raw, label, true);
      if (!check.ok) return check.error;
      const key = check.attachment.downloadURL || `${check.attachment.fileName}_${check.attachment.sizeBytes}`;
      if (!seenUrls.has(key)) {
        seenUrls.add(key);
        onboardAttachments.push(check.attachment);
      }
      return null;
    };

    if (Array.isArray(d?.attachments)) {
      for (let i = 0; i < Math.min(d.attachments.length, 10); i += 1) {
        const err = appendOnboardDoc(d.attachments[i], `Supporting Document ${i + 1}`);
        if (err) {
          res.status(400).json({ error: err });
          return;
        }
      }
    } else {
      for (const [slotKey, slotLabel] of [
        ['passportPhoto', 'Passport Photograph'],
        ['validIdDocument', 'Valid ID / NIN Slip'],
        ['utilityBill', 'Utility Bill / Bank Proof'],
        ['cacDocument', 'CAC / Business Document'],
      ] as const) {
        if (d?.[slotKey]) {
          const err = appendOnboardDoc(d[slotKey], slotLabel);
          if (err) {
            res.status(400).json({ error: err });
            return;
          }
        }
      }
      if (Array.isArray(d?.additionalDocuments)) {
        for (let i = 0; i < Math.min(d.additionalDocuments.length, 6); i += 1) {
          const err = appendOnboardDoc(d.additionalDocuments[i], `Supporting File ${i + 1}`);
          if (err) {
            res.status(400).json({ error: err });
            return;
          }
        }
      }
    }

    effectiveFee = 15000;
    effectiveLabel = 'BVN Licence — Agent Onboarding';
    if (onboardAttachments.length > 0) {
      requestAttachments = onboardAttachments;
    }
    inputValue = [
      `Name: ${firstName} ${lastName}`,
      `DOB: ${dateOfBirth}`,
      `NIN: ${nin}`,
      `Phone: ${phone}${altPhone ? ` / ${altPhone}` : ''}`,
      `Email: ${email}${altEmail ? ` / ${altEmail}` : ''}`,
      `Agent: ${agentLocation} (BVN ${agentBvn})${businessName ? ` • ${businessName}` : ''}`,
      `Bank: ${bankName} • ${accountNumber} (${accountName})`,
      `Location: ${address}, ${lga}, ${state} (${geoPoliticalZone})`,
      ...(additionalNotes ? [`Notes: ${additionalNotes}`] : []),
      ...(onboardAttachments.length > 0
        ? [`Files (${onboardAttachments.length}): ${onboardAttachments.map((a) => a.label).join(', ')}`]
        : []),
    ].join(' | ');
  } else if (serviceId === 'newspaper_pub') {
    const d = (req.body?.publicationDetails && typeof req.body.publicationDetails === 'object'
      ? req.body.publicationDetails
      : req.body) as Record<string, unknown>;
    const pubType =
      String(d?.publicationType || 'change_of_name').trim().toLowerCase() === 'change_of_year'
        ? 'change_of_year'
        : 'change_of_name';
    const newFirstName = String(d?.newFirstName || '').trim().slice(0, 60);
    const newMiddleName = String(d?.newMiddleName || '').trim().slice(0, 60);
    const newSurname = String(d?.newSurname || '').trim().slice(0, 60);
    const newDob = String(d?.newDateOfBirth || '').trim().slice(0, 32);
    const oldFirstName = String(d?.oldFirstName || '').trim().slice(0, 60);
    const oldMiddleName = String(d?.oldMiddleName || '').trim().slice(0, 60);
    const oldSurname = String(d?.oldSurname || '').trim().slice(0, 60);
    const oldDob = String(d?.oldDateOfBirth || '').trim().slice(0, 32);
    const address = String(d?.address || '').trim().slice(0, 200);
    const reasons = String(d?.reasons || '').trim().slice(0, 400);

    if (newFirstName.length < 2 || newSurname.length < 2 || !newDob) {
      res.status(400).json({ error: 'Please complete First Name, Surname, and Date of Birth under New Details.' });
      return;
    }
    if (oldFirstName.length < 2 || oldSurname.length < 2 || !oldDob) {
      res.status(400).json({ error: 'Please complete First Name, Surname, and Date of Birth under Old Details.' });
      return;
    }
    if (address.length < 4) {
      res.status(400).json({ error: 'Please enter the Residential Address.' });
      return;
    }
    if (reasons.length < 5) {
      res.status(400).json({ error: 'Please state the reason for this publication.' });
      return;
    }

    const newFull = [newFirstName, newMiddleName, newSurname].filter(Boolean).join(' ');
    const oldFull = [oldFirstName, oldMiddleName, oldSurname].filter(Boolean).join(' ');
    effectiveFee = pubType === 'change_of_year' ? 6000 : 5000;
    effectiveLabel =
      pubType === 'change_of_year'
        ? 'Newspaper Publication (Change of Year)'
        : 'Newspaper Publication (Change of Name)';
    inputValue = [
      `Type: ${pubType === 'change_of_year' ? 'Change of Year' : 'Change of Name'}`,
      `New: ${newFull} (DOB ${newDob})`,
      `Old: ${oldFull} (DOB ${oldDob})`,
      `Address: ${address}`,
      `Reason: ${reasons}`,
    ].join(' | ');
  } else if (serviceId === 'bvn_mod') {
    const d = (req.body?.bvnModDetails && typeof req.body.bvnModDetails === 'object'
      ? req.body.bvnModDetails
      : req.body) as Record<string, unknown>;
    const rawModType = String(d?.modificationType || 'name').trim().toLowerCase();
    const modType: 'name' | 'dob' | 'phone' | 'address' | 'gender' =
      rawModType === 'dob' ||
      rawModType === 'phone' ||
      rawModType === 'address' ||
      rawModType === 'gender'
        ? rawModType
        : 'name';
    const bvn = String(d?.bvn || '').replace(/\D/g, '').trim();
    const nin = String(d?.nin || '').replace(/\D/g, '').trim();
    const institution = String(d?.institution || 'Agency').trim();

    if (!/^\d{11}$/.test(bvn)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit BVN Number.' });
      return;
    }
    if (!/^\d{11}$/.test(nin)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit NIN Number.' });
      return;
    }
    if (institution !== 'Agency') {
      res.status(400).json({ error: 'Only Agency is currently active for BVN Modification.' });
      return;
    }

    let changeSummary = '';
    if (modType === 'name') {
      const newFirst = String(d?.newFirstName || '').trim().slice(0, 60);
      const newLast = String(d?.newLastName || '').trim().slice(0, 60);
      const newMiddle = String(d?.newMiddleName || '').trim().slice(0, 60);
      if (newFirst.length < 2 || newLast.length < 2) {
        res.status(400).json({ error: 'Please enter both New First Name and New Last Name.' });
        return;
      }
      changeSummary = `New Name: ${[newFirst, newMiddle, newLast].filter(Boolean).join(' ')}`;
    } else if (modType === 'dob') {
      const newDob = String(d?.newDateOfBirth || '').trim().slice(0, 16);
      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(newDob);
      const day = m ? Number(m[1]) : 0;
      const mon = m ? Number(m[2]) : 0;
      const yr = m ? Number(m[3]) : 0;
      if (!m || day < 1 || day > 31 || mon < 1 || mon > 12 || yr < 1900 || yr > new Date().getFullYear()) {
        res.status(400).json({ error: 'Please enter New Date of Birth in DD-MM-YYYY format (e.g. 15-06-1990).' });
        return;
      }
      changeSummary = `New DOB: ${newDob}`;
    } else if (modType === 'phone') {
      const newPhone = String(d?.newPhoneNumber || '').replace(/\D/g, '').trim();
      if (!/^\d{11}$/.test(newPhone)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit New Phone Number.' });
        return;
      }
      changeSummary = `New Phone: ${newPhone}`;
    } else if (modType === 'gender') {
      const gender = String(d?.correctGender || '').trim();
      if (gender !== 'Male' && gender !== 'Female') {
        res.status(400).json({ error: 'Please select a valid Correct Gender (Male or Female).' });
        return;
      }
      changeSummary = `Correct Gender: ${gender}`;
    } else {
      const newAddress = String(d?.newResidentialAddress || '').trim().slice(0, 260);
      if (newAddress.length < 5) {
        res.status(400).json({ error: 'Please enter the New Residential Address.' });
        return;
      }
      changeSummary = `New Address: ${newAddress}`;
    }

    const ninSlipCheck = validateImageAttachment(d?.ninSlip, 'NIN Slip');
    if (!ninSlipCheck.ok) {
      res.status(400).json({ error: ninSlipCheck.error });
      return;
    }

    const attachments: ServiceQueueAttachment[] = [ninSlipCheck.attachment];
    if (d?.supportingDocument && typeof d.supportingDocument === 'object') {
      const docCheck = validateImageAttachment(d.supportingDocument, 'Supporting Document');
      if (!docCheck.ok) {
        res.status(400).json({ error: docCheck.error });
        return;
      }
      attachments.push(docCheck.attachment);
    }

    const modTypeLabel =
      modType === 'dob'
        ? 'DOB'
        : modType === 'phone'
          ? 'Phone'
          : modType === 'address'
            ? 'Address'
            : modType === 'gender'
              ? 'Gender'
              : 'Name';

    effectiveFee = 6000;
    effectiveLabel = `BVN ${modTypeLabel} Modification`;
    requestAttachments = attachments;
    inputValue = [
      `Type: ${modTypeLabel}`,
      `BVN: ${bvn}`,
      `NIN: ${nin}`,
      `Institution: ${institution}`,
      changeSummary,
      `Docs: ${attachments.map((a) => a.label).join(', ')}`,
    ].join(' | ');
  } else if (serviceId === 'nin_mod') {
    const d = (req.body?.ninModDetails && typeof req.body.ninModDetails === 'object'
      ? req.body.ninModDetails
      : req.body) as Record<string, unknown>;
    const rawTab = String(d?.tab || 'dob_5yr').trim().toLowerCase();
    const tab: 'dob_5yr' | 'dob_10yr' | 'name' | 'gender' | 'phone' | 'address' =
      rawTab === 'dob_10yr' ||
      rawTab === 'name' ||
      rawTab === 'gender' ||
      rawTab === 'phone' ||
      rawTab === 'address'
        ? rawTab
        : 'dob_5yr';
    const affidavitOption: 'with_affidavit' | 'without_affidavit' =
      String(d?.affidavitOption || 'with_affidavit').trim().toLowerCase() === 'without_affidavit'
        ? 'without_affidavit'
        : 'with_affidavit';
    const nin = String(d?.nin || '').replace(/\D/g, '').trim();

    if (!/^\d{11}$/.test(nin)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit NIN.' });
      return;
    }

    const attachments: ServiceQueueAttachment[] = [];
    const affidavitLabel =
      affidavitOption === 'without_affidavit' ? 'Without Affidavit' : 'With Affidavit';

    if (tab === 'dob_5yr' || tab === 'dob_10yr') {
      const firstName = String(d?.dobFirstName || '').trim().slice(0, 60);
      const surname = String(d?.dobSurname || '').trim().slice(0, 60);
      const middleName = String(d?.dobMiddleName || '').trim().slice(0, 60);
      const oldDob = String(d?.oldDateOfBirth || '').trim().slice(0, 32);
      const newDob = String(d?.newDateOfBirth || '').trim().slice(0, 32);

      if (firstName.length < 2 || surname.length < 2) {
        res.status(400).json({ error: 'Please enter both First Name and Surname.' });
        return;
      }
      if (!oldDob || !newDob || oldDob === newDob) {
        res.status(400).json({ error: 'Please provide distinct Old Date of Birth and New Date of Birth.' });
        return;
      }
      const photoCheck = validateImageAttachment(d?.fullShoulderPhoto, 'Full Shoulder Picture');
      if (!photoCheck.ok) {
        res.status(400).json({ error: photoCheck.error });
        return;
      }
      attachments.push(photoCheck.attachment);

      const fullName = [firstName, middleName, surname].filter(Boolean).join(' ');
      effectiveFee = tab === 'dob_10yr' ? 80000 : 65000;
      effectiveLabel =
        tab === 'dob_10yr'
          ? 'NIN DOB Modification (5–10 Years)'
          : 'NIN DOB Modification (<5 Years)';
      requestAttachments = attachments;
      inputValue = [
        `Type: ${tab === 'dob_10yr' ? 'DOB 5–10 Years' : 'DOB <5 Years'}`,
        `NIN: ${nin}`,
        `Name: ${fullName}`,
        `Old DOB: ${oldDob}`,
        `New DOB: ${newDob}`,
        `Docs: ${attachments.map((a) => a.label).join(', ')}`,
      ].join(' | ');
    } else if (tab === 'name') {
      const oldFirst = String(d?.oldFirstName || '').trim().slice(0, 60);
      const oldSurname = String(d?.oldSurname || '').trim().slice(0, 60);
      const oldMiddle = String(d?.oldMiddleName || '').trim().slice(0, 60);
      const newFirst = String(d?.newFirstName || '').trim().slice(0, 60);
      const newSurname = String(d?.newSurname || '').trim().slice(0, 60);
      const newMiddle = String(d?.newMiddleName || '').trim().slice(0, 60);

      if (oldFirst.length < 2 || oldSurname.length < 2) {
        res.status(400).json({ error: 'Please enter Old First Name and Old Surname.' });
        return;
      }
      if (newFirst.length < 2 || newSurname.length < 2) {
        res.status(400).json({ error: 'Please enter New First Name and New Surname.' });
        return;
      }
      const photoCheck = validateImageAttachment(d?.fullShoulderPhoto, 'Full Shoulder Picture');
      if (!photoCheck.ok) {
        res.status(400).json({ error: photoCheck.error });
        return;
      }
      attachments.push(photoCheck.attachment);

      const oldFull = [oldFirst, oldMiddle, oldSurname].filter(Boolean).join(' ');
      const newFull = [newFirst, newMiddle, newSurname].filter(Boolean).join(' ');
      effectiveFee = 6000;
      effectiveLabel = 'NIN Name Modification';
      requestAttachments = attachments;
      inputValue = [
        'Type: Name Modification',
        `NIN: ${nin}`,
        `Old: ${oldFull}`,
        `New: ${newFull}`,
        `Docs: ${attachments.map((a) => a.label).join(', ')}`,
      ].join(' | ');
    } else if (tab === 'phone') {
      const oldPhone = String(d?.oldPhoneNumber || '').replace(/\D/g, '').trim().slice(0, 11);
      const newPhone = String(d?.newPhoneNumber || '').replace(/\D/g, '').trim().slice(0, 11);
      if (!/^0[789][01]\d{8}$/.test(newPhone)) {
        res.status(400).json({
          error: 'Please enter a valid 11-digit Nigerian New Phone Number (e.g. 08012345678).',
        });
        return;
      }

      effectiveFee = 6000;
      effectiveLabel = 'NIN Phone Number Modification';
      requestAttachments = undefined;
      inputValue = [
        'Type: Phone Number Modification',
        `NIN: ${nin}`,
        ...(oldPhone ? [`Old Phone: ${oldPhone}`] : []),
        `New Phone: ${newPhone}`,
      ].join(' | ');
    } else if (tab === 'address') {
      const newAddress = String(d?.newAddress || '').trim().slice(0, 260);
      const oldAddress = String(d?.oldAddress || '').trim().slice(0, 260);
      const addressState = String(d?.addressState || '').trim().slice(0, 60);
      const addressLga = String(d?.addressLga || '').trim().slice(0, 80);
      const rawDocType = String(d?.addressDocType || 'utility_bill').trim().toLowerCase();
      const docTypeLabel =
        rawDocType === 'residential_document'
          ? 'Residential Document'
          : rawDocType === 'court_order'
            ? 'Court Order'
            : 'Utility Bill';

      if (newAddress.length < 5) {
        res.status(400).json({ error: 'Please enter the New Residential Address.' });
        return;
      }
      if (addressState.length < 2 || addressLga.length < 2) {
        res.status(400).json({ error: 'Please enter both State and LGA for the new address.' });
        return;
      }
      const docCheck = validateImageAttachment(d?.addressDocument, docTypeLabel, true);
      if (!docCheck.ok) {
        res.status(400).json({ error: docCheck.error });
        return;
      }
      attachments.push(docCheck.attachment);

      effectiveFee = 6000;
      effectiveLabel = 'NIN Address Modification';
      requestAttachments = attachments;
      inputValue = [
        'Type: Address Modification',
        `NIN: ${nin}`,
        `New Address: ${newAddress}, ${addressLga}, ${addressState}`,
        ...(oldAddress ? [`Old Address: ${oldAddress}`] : []),
        `Doc: ${docTypeLabel}`,
      ].join(' | ');
    } else {
      const gender = String(d?.correctGender || '').trim();
      if (gender !== 'Male' && gender !== 'Female') {
        res.status(400).json({ error: 'Please select a valid Correct Gender (Male or Female).' });
        return;
      }

      effectiveFee = 6000;
      effectiveLabel = 'NIN Gender Modification';
      requestAttachments = undefined;
      inputValue = [
        'Type: Gender Modification',
        `NIN: ${nin}`,
        `Correct Gender: ${gender}`,
      ].join(' | ');
    }
  } else if (serviceId === 'attestation') {
    const d = (req.body?.attestationDetails && typeof req.body.attestationDetails === 'object'
      ? req.body.attestationDetails
      : req.body) as Record<string, unknown>;
    const title = String(d?.title || '').trim().slice(0, 20);
    const lastName = String(d?.lastName || '').trim().slice(0, 60);
    const firstName = String(d?.firstName || '').trim().slice(0, 60);
    const middleName = String(d?.middleName || '').trim().slice(0, 60);
    const nin = String(d?.nin || '').replace(/\D/g, '').trim();
    const phoneNumber = String(d?.phoneNumber || '').replace(/[\s-]/g, '').trim();
    const gender = String(d?.gender || '').trim();
    const maritalStatus = String(d?.maritalStatus || '').trim().slice(0, 30);
    const dateOfBirth = String(d?.dateOfBirth || '').trim().slice(0, 32);
    const placeOfWork = String(d?.placeOfWork || '').trim().slice(0, 100);

    const residenceTown = String(d?.residenceTown || '').trim().slice(0, 80);
    const residenceCity = String(d?.residenceCity || '').trim().slice(0, 80);
    const residenceState = String(d?.residenceState || '').trim().slice(0, 60);
    const residenceLga = String(d?.residenceLga || '').trim().slice(0, 80);
    const fullAddress = String(d?.fullAddress || '').trim().slice(0, 240);

    const originState = String(d?.originState || '').trim().slice(0, 60);
    const originLga = String(d?.originLga || '').trim().slice(0, 80);

    const birthState = String(d?.birthState || '').trim().slice(0, 60);
    const birthLga = String(d?.birthLga || '').trim().slice(0, 80);
    const birthCity = String(d?.birthCity || '').trim().slice(0, 80);

    const fatherSurname = String(d?.fatherSurname || '').trim().slice(0, 60);
    const fatherFirstName = String(d?.fatherFirstName || '').trim().slice(0, 60);
    const fatherStateOfOrigin = String(d?.fatherStateOfOrigin || '').trim().slice(0, 60);
    const fatherLga = String(d?.fatherLga || '').trim().slice(0, 80);
    const fatherTown = String(d?.fatherTown || '').trim().slice(0, 80);

    const motherSurname = String(d?.motherSurname || '').trim().slice(0, 60);
    const motherFirstName = String(d?.motherFirstName || '').trim().slice(0, 60);
    const motherStateOfOrigin = String(d?.motherStateOfOrigin || '').trim().slice(0, 60);
    const motherLga = String(d?.motherLga || '').trim().slice(0, 80);
    const motherTown = String(d?.motherTown || '').trim().slice(0, 80);
    const motherMaidenName = String(d?.motherMaidenName || '').trim().slice(0, 60);

    if (!title || lastName.length < 2 || firstName.length < 2) {
      res.status(400).json({ error: 'Please complete Title, Last Name, and First Name under Personal Details.' });
      return;
    }
    if (!/^\d{11}$/.test(nin)) {
      res.status(400).json({ error: 'Please enter a valid 11-digit NIN.' });
      return;
    }
    if (!/^\+?\d{10,15}$/.test(phoneNumber)) {
      res.status(400).json({ error: 'Please enter a valid Phone Number.' });
      return;
    }
    if ((gender !== 'Male' && gender !== 'Female') || !maritalStatus || !dateOfBirth) {
      res.status(400).json({ error: 'Please select Gender, Marital Status, and Date of Birth.' });
      return;
    }

    const facePhotoCheck = validateImageAttachment(d?.facePhoto, 'Clear Face Photo');
    if (!facePhotoCheck.ok) {
      res.status(400).json({ error: facePhotoCheck.error });
      return;
    }

    if (
      residenceTown.length < 2 ||
      residenceCity.length < 2 ||
      !residenceState ||
      residenceLga.length < 2 ||
      fullAddress.length < 5
    ) {
      res.status(400).json({ error: 'Please complete all required Residence Details.' });
      return;
    }
    if (!originState || originLga.length < 2) {
      res.status(400).json({ error: 'Please complete State of Origin and LGA.' });
      return;
    }
    if (!birthState || birthLga.length < 2 || birthCity.length < 2) {
      res.status(400).json({ error: 'Please complete Place of Birth (State, LGA, and City).' });
      return;
    }
    if (
      fatherSurname.length < 2 ||
      fatherFirstName.length < 2 ||
      !fatherStateOfOrigin ||
      fatherLga.length < 2 ||
      fatherTown.length < 2
    ) {
      res.status(400).json({ error: "Please complete all required Father's Details." });
      return;
    }
    if (
      motherSurname.length < 2 ||
      motherFirstName.length < 2 ||
      !motherStateOfOrigin ||
      motherLga.length < 2 ||
      motherTown.length < 2 ||
      motherMaidenName.length < 2
    ) {
      res.status(400).json({ error: "Please complete all required Mother's Details (including Maiden Name)." });
      return;
    }

    const fullName = [title, firstName, middleName, lastName].filter(Boolean).join(' ');
    effectiveFee = 22000;
    effectiveLabel = 'NPC Birth Attestation';
    requestAttachments = [facePhotoCheck.attachment];
    inputValue = [
      `Applicant: ${fullName} (${gender}, ${maritalStatus}, DOB ${dateOfBirth})`,
      `NIN: ${nin} | Phone: ${phoneNumber}${placeOfWork ? ` | Work: ${placeOfWork}` : ''}`,
      `Residence: ${fullAddress}, ${residenceTown}, ${residenceCity}, ${residenceLga}, ${residenceState}`,
      `Origin: ${originLga}, ${originState} | Birth: ${birthCity}, ${birthLga}, ${birthState}`,
      `Father: ${fatherFirstName} ${fatherSurname} (${fatherTown}, ${fatherLga}, ${fatherStateOfOrigin})`,
      `Mother: ${motherFirstName} ${motherSurname} [Maiden: ${motherMaidenName}] (${motherTown}, ${motherLga}, ${motherStateOfOrigin})`,
    ].join(' | ');
  } else {
    if (inputValue.length < 3) {
      res.status(400).json({ error: `Please enter the required details for ${serviceMeta.label}.` });
      return;
    }

    if (serviceId === 'phone' && !/^(0|\+?234)[789][01]\d{8}$/.test(inputValue.replace(/[\s-]/g, ''))) {
      res.status(400).json({ error: 'Please enter a valid 11-digit Nigerian phone number (e.g. 08034567890).' });
      return;
    }
  }

  if (!verifyUserTransactionPin(req, res, authUser)) {
    return;
  }

  const reference = `A3-REQ-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const debitRes = await debitUserWalletAtomic({
    user: authUser,
    amountNgn: effectiveFee,
    reference,
    serviceId,
    description: `${effectiveLabel} (${inputValue.slice(0, 80)})`,
    status: 'COMPLETED',
  });
  if (!debitRes.ok || !debitRes.transaction) {
    res.status(402).json({
      walletBalance: debitRes.walletBalance,
      error:
        debitRes.error ||
        `Insufficient wallet balance (Required: ₦${effectiveFee.toLocaleString()}). Please fund your wallet via Paystack.`,
    });
    return;
  }
  const transaction = debitRes.transaction;

  // Forward supported Manual Services using Authorization: Bearer + multipart/form-data (never JSON)
  const VERIFYPLATFORM_MANUAL_SERVICE_MAP: Record<string, { serviceCode: string; endpoint: string }> = {
    nin_mod: { serviceCode: 'nin_modification', endpoint: process.env.VERIFYPLATFORM_MANUAL_NIN_MOD_ENDPOINT?.trim() || 'nin_modification.php' },
    bvn_mod: { serviceCode: 'bvn_modification', endpoint: process.env.VERIFYPLATFORM_MANUAL_BVN_MOD_ENDPOINT?.trim() || 'bvn_modification.php' },
    cac: { serviceCode: 'cac_registration', endpoint: process.env.VERIFYPLATFORM_MANUAL_CAC_REG_ENDPOINT?.trim() || 'cac_registration.php' },
    cac_reg: { serviceCode: 'cac_registration', endpoint: process.env.VERIFYPLATFORM_MANUAL_CAC_REG_ENDPOINT?.trim() || 'cac_registration.php' },
    attestation: { serviceCode: 'nin_attestation', endpoint: process.env.VERIFYPLATFORM_MANUAL_ATTESTATION_ENDPOINT?.trim() || 'nin_attestation.php' },
    npc_attestation: { serviceCode: 'nin_attestation', endpoint: process.env.VERIFYPLATFORM_MANUAL_ATTESTATION_ENDPOINT?.trim() || 'nin_attestation.php' },
    bvn_onboard: { serviceCode: 'bvn_licence', endpoint: process.env.VERIFYPLATFORM_MANUAL_BVN_LICENCE_ENDPOINT?.trim() || 'bvn_licence.php' },
    self_service_unblock: { serviceCode: 'self_service_modification', endpoint: process.env.VERIFYPLATFORM_MANUAL_SELF_SERVICE_ENDPOINT?.trim() || 'self_service_modification.php' },
    self_service_modification: { serviceCode: 'self_service_modification', endpoint: process.env.VERIFYPLATFORM_MANUAL_SELF_SERVICE_ENDPOINT?.trim() || 'self_service_modification.php' },
    modification_after_delinking: { serviceCode: 'modification_after_delinking', endpoint: process.env.VERIFYPLATFORM_MANUAL_DELINK_ENDPOINT?.trim() || 'modification_after_delinking.php' },
    bvn_crm: { serviceCode: 'bvn_crm', endpoint: process.env.VERIFYPLATFORM_MANUAL_CRM_ENDPOINT?.trim() || 'bvn_crm.php' },
  };

  let providerManualRef: string | undefined;
  let providerManualStatus: string | undefined;
  const vpApiKey = getVerifyPlatformApiKey();
  const manualRouteMeta = VERIFYPLATFORM_MANUAL_SERVICE_MAP[serviceId];

  if (vpApiKey && manualRouteMeta && /^[a-z0-9_]+\.php$/i.test(manualRouteMeta.endpoint)) {
    try {
      const formData = new FormData();
      formData.append('reference', reference);
      formData.append('service', manualRouteMeta.serviceCode);
      formData.append('service_type', manualRouteMeta.serviceCode);
      formData.append('details', inputValue);
      formData.append('agent_name', authUser.name);
      formData.append('agent_email', authUser.email);

      // Forward scalar form fields cleanly inside multipart/form-data
      const rawBodyDetails =
        req.body?.ninModDetails ||
        req.body?.bvnModDetails ||
        req.body?.cacRegDetails ||
        req.body?.cacModDetails ||
        req.body?.attestationDetails ||
        req.body?.onboardDetails ||
        req.body?.bvnOnboardDetails ||
        req.body?.details;
      if (rawBodyDetails && typeof rawBodyDetails === 'object' && !Array.isArray(rawBodyDetails)) {
        for (const [k, v] of Object.entries(rawBodyDetails as Record<string, unknown>)) {
          if (v !== null && v !== undefined && typeof v !== 'object') {
            const strVal = String(v).trim();
            if (strVal && strVal.length <= 500) {
              formData.append(k, strVal);
            }
          }
        }
      }

      // Attach any uploaded document images/PDFs into multipart/form-data
      if (requestAttachments && requestAttachments.length > 0) {
        for (let idx = 0; idx < requestAttachments.length; idx += 1) {
          const att = requestAttachments[idx];
          const fieldKey = idx === 0 ? 'document' : `document_${idx + 1}`;
          if (att.dataUrl) {
            const m = /^data:([^;]+);base64,(.+)$/i.exec(att.dataUrl);
            if (m) {
              const fileBuf = Buffer.from(m[2], 'base64');
              formData.append(fieldKey, new Blob([fileBuf], { type: m[1] }), att.fileName);
            }
          } else if (att.downloadURL) {
            formData.append(`${fieldKey}_url`, att.downloadURL);
          }
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/${manualRouteMeta.endpoint}`, {
          method: 'POST',
          headers: {
            // Strictly Authorization: Bearer (NO Content-Type header so fetch sets multipart/form-data boundary)
            Authorization: `Bearer ${vpApiKey}`,
            Accept: 'application/json',
          },
          body: formData,
          signal: controller.signal,
        });
        const vpJson = (await vpResp.json().catch(() => ({}))) as Record<string, unknown>;
        if (vpResp.ok) {
          const nested = (vpJson.data && typeof vpJson.data === 'object' ? vpJson.data : {}) as Record<string, unknown>;
          providerManualRef = String(vpJson.reference || nested.reference || vpJson.request_id || nested.request_id || reference).trim();
          providerManualStatus = String(vpJson.status || nested.status || 'submitted').trim();
        } else {
          console.warn(
            `[Verifyplatform Manual Multipart Fallback] endpoint=${manualRouteMeta.endpoint} http=${vpResp.status} msg=${String(vpJson.message || vpJson.error || '')}`
          );
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (manualErr) {
      console.warn(
        `[Verifyplatform Manual Multipart Warning] service=${serviceId}`,
        manualErr instanceof Error ? manualErr.message : manualErr
      );
    }
  }

  // Persist any server-received attachment buffers directly to Firebase Storage (zero local disk / zero base64 in DB)
  let persistedAttachments: ServiceQueueAttachment[] | undefined;
  if (requestAttachments && requestAttachments.length > 0) {
    const cloudUid = resolveRequestCloudUid(req, authUser);
    const { uploadServerAttachmentToFirebaseStorage } = await loadServerCloudRecords();
    persistedAttachments = await Promise.all(
      requestAttachments.map(async (att) => {
        if (att.downloadURL) {
          return {
            label: att.label,
            fileName: att.fileName,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            downloadURL: att.downloadURL,
            ...(att.storagePath ? { storagePath: att.storagePath } : {}),
          };
        }
        if (att.dataUrl) {
          const match = /^data:([^;]+);base64,(.+)$/i.exec(att.dataUrl);
          if (match) {
            const fileBuf = Buffer.from(match[2], 'base64');
            const uploaded = await uploadServerAttachmentToFirebaseStorage({
              userId: cloudUid,
              reference,
              label: att.label,
              fileName: att.fileName,
              mimeType: match[1] || att.mimeType,
              buffer: fileBuf,
            });
            if (uploaded.ok && uploaded.downloadURL) {
              return {
                label: att.label,
                fileName: att.fileName,
                mimeType: att.mimeType,
                sizeBytes: att.sizeBytes,
                downloadURL: uploaded.downloadURL,
                storagePath: uploaded.storagePath,
              };
            }
          }
        }
        // Never keep raw base64 dataUrl in persisted queue records
        return {
          label: att.label,
          fileName: att.fileName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          ...(att.storagePath ? { storagePath: att.storagePath } : {}),
        };
      })
    );
  }

  const queueId = `req_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const reviewDetails = providerManualRef ? `${inputValue} | Ref: ${providerManualRef}` : inputValue;

  adminQueue.unshift({
    id: queueId,
    reference,
    agentName: authUser.name,
    agentEmail: authUser.email,
    category: serviceMeta.category,
    serviceTitle: effectiveLabel,
    targetIdentity: inputValue.slice(0, 90),
    details: reviewDetails,
    fee: effectiveFee,
    status: 'Pending',
    submittedAt: formatNowTimestamp(),
    ...(persistedAttachments && persistedAttachments.length > 0
      ? { attachments: persistedAttachments }
      : {}),
  });

  // Persist manual review request directly to Firestore `review_requests` (Pending Review) so it survives restarts
  // and appears live in both Admin Submissions & Review Hub and the User's per-service Result panel
  try {
    const submittedFields: Record<string, string> = {};
    const skipKeys = new Set([
      'dataUrl',
      'downloadURL',
      'storagePath',
      'mimeType',
      'sizeBytes',
      'fileName',
      'pin',
      'transactionPin',
      'password',
      'ninSlip',
      'affidavit',
      'fullShoulderPhoto',
      'affidavitImage',
      'addressDocImage',
      'facePhoto',
      'passportPhoto',
      'signatureImage',
      'idCardImage',
      'validIdDocument',
      'utilityBill',
      'cacDocument',
      'additionalDocuments',
      'attachments',
    ]);
    const collectFields = (source: unknown, prefix = '') => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return;
      for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
        if (Object.keys(submittedFields).length >= 42) return;
        if (skipKeys.has(key)) continue;
        if (val === null || val === undefined) continue;
        const label = prefix ? `${prefix} ${key}` : key;
        if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
          const strVal = String(val).trim();
          if (strVal && !strVal.startsWith('data:') && strVal.length <= 240) {
            submittedFields[label] = strVal;
          }
        } else if (typeof val === 'object' && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          if ('dataUrl' in obj || 'downloadURL' in obj) continue;
          collectFields(obj, label);
        }
      }
    };

    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (bodyObj.onboardDetails) collectFields(bodyObj.onboardDetails);
    if (bodyObj.publicationDetails) collectFields(bodyObj.publicationDetails);
    if (bodyObj.bvnModDetails) collectFields(bodyObj.bvnModDetails);
    if (bodyObj.ninModDetails) collectFields(bodyObj.ninModDetails);
    if (bodyObj.attestationDetails) collectFields(bodyObj.attestationDetails);
    if (inputValue && !submittedFields.inputSummary) {
      submittedFields.inputSummary = inputValue.slice(0, 240);
    }
    if (providerManualRef) {
      submittedFields.providerReference = providerManualRef;
    }

    const { persistReviewRequestServerFirst } = await loadServerCloudRecords();
    await persistReviewRequestServerFirst({
      requestId: queueId,
      reference,
      userId: resolveRequestCloudUid(req, authUser),
      userEmail: authUser.email,
      userName: authUser.name,
      userPhone: authUser.phone || '',
      paymentStatus: 'PAID',
      submittedFields,
      category: serviceMeta.category,
      serviceId,
      serviceTitle: effectiveLabel,
      targetIdentity: inputValue.slice(0, 180),
      details: reviewDetails,
      fee: effectiveFee,
      attachments: persistedAttachments,
    });
  } catch (reviewErr) {
    console.warn('[Portal Requests] Firestore review_requests save skipped:', reviewErr instanceof Error ? reviewErr.message : reviewErr);
  }

  savePortalState();

  res.status(201).json({
    ok: true,
    requestId: queueId,
    reference,
    ...(providerManualRef ? { providerReference: providerManualRef } : {}),
    ...(providerManualStatus ? { providerStatus: providerManualStatus } : {}),
    status: 'Pending Review',
    fee: effectiveFee,
    walletBalance: authUser.walletBalance,
    transaction,
    message: `SUBMITTED FOR ADMIN REVIEW: ${effectiveLabel} placed in Pending Review queue • Fee: ₦${effectiveFee.toLocaleString()} • Ref #${reference}`,
  });
});

// 3X Hub Manual Service Status Check (`GET /request_status.php?transaction_id=...` or `?reference=...` with Authorization: Bearer)
const handleManualStatusCheck = async (req: Request, res: Response): Promise<void> => {
  try {
    const reqWithAuth = req as Request & {
      authUser?: RegisteredUserRecord | null;
      isPortalAdmin?: boolean;
    };
    const authUser = reqWithAuth.authUser;
    const isPortalAdmin = Boolean(reqWithAuth.isPortalAdmin);
    if (!authUser && !isPortalAdmin) {
      res.status(401).json({ error: 'Please sign in to check manual request status.' });
      return;
    }
    const apiKey = getVerifyPlatformApiKey();
    if (!apiKey) {
      console.error('[3X Hub Manual Status] Upstream API key is not configured.');
      const branded = get3XHubErrorMessage('Service unavailable', 'manual');
      res.status(503).json({ errorTitle: branded.title, errorKind: branded.kind, error: branded.message });
      return;
    }
    const transactionId = String(
      req.query?.transaction_id || req.body?.transaction_id || req.body?.transactionId || ''
    ).trim().slice(0, 120);
    const reference = String(
      req.query?.reference || req.body?.reference || ''
    ).trim().slice(0, 120);

    if (!transactionId && !reference) {
      res.status(400).json({ error: 'Please provide a valid transaction_id or reference.' });
      return;
    }

    const ownedReq = adminQueue.find(
      (item) =>
        (reference && item.reference === reference) ||
        (transactionId && (item.id === transactionId || item.details.includes(transactionId)))
    );
    if (!isPortalAdmin && ownedReq && authUser && ownedReq.agentEmail.toLowerCase() !== authUser.email.toLowerCase()) {
      res.status(403).json({ error: 'You do not have access to check this request.' });
      return;
    }
    if (!isPortalAdmin && !ownedReq) {
      res.status(403).json({ error: 'You do not have access to check this request reference.' });
      return;
    }

    const qs = new URLSearchParams();
    if (transactionId) qs.set('transaction_id', transactionId);
    if (reference) qs.set('reference', reference);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/request_status.php?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      const vpJson = (await vpResp.json().catch(() => ({}))) as Record<string, unknown>;
      const rawStatus = String(
        vpJson.request_status ||
          (vpJson.data && typeof vpJson.data === 'object'
            ? (vpJson.data as Record<string, unknown>).status
            : '') ||
          vpJson.status ||
          'pending'
      ).toLowerCase();

      if (ownedReq && vpResp.ok) {
        if (['completed', 'approved', 'done', 'success'].includes(rawStatus)) {
          ownedReq.status = 'Approved';
        } else if (['rejected', 'failed', 'declined'].includes(rawStatus)) {
          ownedReq.status = 'Rejected';
        } else if (['processing', 'in_progress'].includes(rawStatus)) {
          ownedReq.status = 'Processing';
        }
        savePortalState();
      }

      if (!vpResp.ok) {
        const rawErr = String(vpJson.message || vpJson.error || `HTTP ${vpResp.status}`);
        console.warn(`[3X Hub Manual Status Error] ref=${reference || transactionId} raw=${rawErr}`);
        const branded = get3XHubErrorMessage(rawErr, 'manual');
        res.status(vpResp.status === 404 ? 404 : 502).json({
          ok: false,
          reference: reference || transactionId,
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
        });
        return;
      }

      const sanitizedData = sanitizeProviderPayloadForClient(vpJson.data ?? vpJson, {
        transactionId: transactionId || String(vpJson.transaction_id || ''),
        reference: reference || ownedReq?.reference || '',
      });

      res.status(200).json({
        ok: true,
        reference: reference || transactionId,
        status: rawStatus,
        message: sanitizeProviderTextForClient(vpJson.message) || `Order status: ${rawStatus}`,
        data: sanitizedData,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.error('[3X Hub Manual Status Error]', err);
    const branded = get3XHubErrorMessage(err, 'manual');
    res.status(500).json({ errorTitle: branded.title, errorKind: branded.kind, error: branded.message });
  }
};

app.get('/api/verify/manual-status', requireVerifiedPortalAuth, handleManualStatusCheck);
app.post('/api/verify/manual-status', requireVerifiedPortalAuth, handleManualStatusCheck);
app.post('/api/verifyplatform/manual-status', requireVerifiedPortalAuth, handleManualStatusCheck);

// 3X Hub White-Labeled Manual File Download Proxy (`GET /request_file.php?transaction_id=...&field=...` with Bearer auth)
app.get('/api/verify/file', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const reqWithAuth = req as Request & {
      authUser?: RegisteredUserRecord | null;
      isPortalAdmin?: boolean;
    };
    const authUser = reqWithAuth.authUser;
    const isPortalAdmin = Boolean(reqWithAuth.isPortalAdmin);
    if (!authUser && !isPortalAdmin) {
      res.status(401).json({ error: 'Please sign in to download this document.' });
      return;
    }
    const apiKey = getVerifyPlatformApiKey();
    if (!apiKey) {
      res.status(503).json({ error: '3X Hub Verification Service is temporarily unavailable. Please try again later.' });
      return;
    }

    const transactionId = String(req.query?.transaction_id || '').trim().slice(0, 120);
    const field = String(req.query?.field || '').trim().slice(0, 120);
    const reference = String(req.query?.reference || '').trim().slice(0, 120);
    if (!transactionId && !reference) {
      res.status(400).json({ error: 'Missing transaction_id or reference.' });
      return;
    }

    const ownedReq = adminQueue.find(
      (item) =>
        (reference && item.reference === reference) ||
        (transactionId && (item.id === transactionId || item.details.includes(transactionId)))
    );
    if (!isPortalAdmin && (!ownedReq || !authUser || ownedReq.agentEmail.toLowerCase() !== authUser.email.toLowerCase())) {
      res.status(403).json({ error: 'You do not have access to download this document.' });
      return;
    }

    const qs = new URLSearchParams();
    if (transactionId) qs.set('transaction_id', transactionId);
    if (field) qs.set('field', field);
    if (!transactionId && reference) qs.set('reference', reference);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/request_file.php?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/pdf, image/*, application/json',
        },
        signal: controller.signal,
      });
      const contentType = (vpResp.headers.get('content-type') || 'application/pdf').split(';')[0].trim().toLowerCase();
      const rawBuf = Buffer.from(await vpResp.arrayBuffer().catch(() => new ArrayBuffer(0)));

      if (!vpResp.ok || rawBuf.length < 32) {
        const branded = get3XHubErrorMessage(`HTTP ${vpResp.status}`, 'manual');
        res.status(vpResp.status === 404 ? 404 : 502).json({
          ok: false,
          errorTitle: branded.title,
          error: branded.message,
        });
        return;
      }

      const isPdf = contentType.includes('pdf') || rawBuf.subarray(0, 5).toString('latin1') === '%PDF-';
      const isPng = contentType.includes('png');
      const isWebp = contentType.includes('webp');
      const isJpeg = contentType.includes('jpeg') || contentType.includes('jpg');
      const safeContentType = isPdf
        ? 'application/pdf'
        : isPng
          ? 'image/png'
          : isWebp
            ? 'image/webp'
            : isJpeg
              ? 'image/jpeg'
              : 'application/pdf';
      const ext = isPdf ? 'pdf' : isPng ? 'png' : isWebp ? 'webp' : 'jpg';
      const safeRef = (reference || transactionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'Document';
      res.setHeader('Content-Type', safeContentType);
      res.setHeader('Content-Disposition', `attachment; filename="3XHub_Document_${safeRef}.${ext}"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(rawBuf);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.error('[3X Hub File Proxy Error]', err);
    const branded = get3XHubErrorMessage(err, 'manual');
    res.status(500).json({ errorTitle: branded.title, error: branded.message });
  }
});

// Backwards-compatible POST manual file fetcher (`GET /request_file.php?...` with Authorization: Bearer)
app.post('/api/verifyplatform/manual-file', requireVerifiedPortalAuth, async (req, res) => {
  try {
    const reqWithAuth = req as Request & {
      authUser?: RegisteredUserRecord | null;
      isPortalAdmin?: boolean;
    };
    const authUser = reqWithAuth.authUser;
    const isPortalAdmin = Boolean(reqWithAuth.isPortalAdmin);
    if (!authUser && !isPortalAdmin) {
      res.status(401).json({ error: 'Please sign in to download manual request files.' });
      return;
    }
    const apiKey = getVerifyPlatformApiKey();
    if (!apiKey) {
      console.error('[3X Hub Manual File] Upstream API key is not configured.');
      const branded = get3XHubErrorMessage('Service unavailable', 'manual');
      res.status(503).json({ errorTitle: branded.title, errorKind: branded.kind, error: branded.message });
      return;
    }
    const transactionId = String(req.body?.transaction_id || req.body?.transactionId || '').trim().slice(0, 120);
    const reference = String(req.body?.reference || '').trim().slice(0, 120);
    const field = String(req.body?.field || req.body?.fileId || req.body?.file_id || '').trim().slice(0, 120);
    if (!transactionId && !reference) {
      res.status(400).json({ error: 'Please provide a valid transaction_id or request reference.' });
      return;
    }

    const ownedReq = adminQueue.find(
      (item) =>
        (reference && item.reference === reference) ||
        (transactionId && (item.id === transactionId || item.details.includes(transactionId)))
    );
    if (!isPortalAdmin && (!ownedReq || !authUser || ownedReq.agentEmail.toLowerCase() !== authUser.email.toLowerCase())) {
      res.status(403).json({ error: 'You do not have access to download files for this reference.' });
      return;
    }

    const qs = new URLSearchParams();
    if (transactionId) qs.set('transaction_id', transactionId);
    if (field) qs.set('field', field);
    if (!transactionId && reference) qs.set('reference', reference);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/request_file.php?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json, application/pdf, image/*',
        },
        signal: controller.signal,
      });
      const contentType = (vpResp.headers.get('content-type') || '').toLowerCase();
      const rawBuf = Buffer.from(await vpResp.arrayBuffer().catch(() => new ArrayBuffer(0)));

      if (vpResp.ok && rawBuf.length >= 64 && (contentType.includes('pdf') || rawBuf.subarray(0, 5).toString('latin1') === '%PDF-')) {
        const b64 = rawBuf.toString('base64');
        res.json({
          ok: true,
          reference: reference || transactionId,
          pdfBase64: b64,
          officialPdfBase64: b64,
          pdf_base64: b64,
          pdfUrl: `/api/verify/file?${qs.toString()}`,
          contentType: 'application/pdf',
        });
        return;
      }

      const parsed = (() => {
        try {
          return JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
        } catch {
          return {};
        }
      })();
      const extracted = extractSlipFromVerifyPlatformResponse(parsed);
      if (!vpResp.ok) {
        const rawErr = String(parsed.message || parsed.error || `HTTP ${vpResp.status}`);
        console.warn(`[3X Hub Manual File Error] ref=${reference || transactionId} raw=${rawErr}`);
        const branded = get3XHubErrorMessage(rawErr, 'manual');
        res.status(vpResp.status === 404 ? 404 : 502).json({
          ok: false,
          reference: reference || transactionId,
          errorTitle: branded.title,
          errorKind: branded.kind,
          error: branded.message,
        });
        return;
      }

      const safePdfUrl = sanitizeProviderUrlForClient(extracted.pdfUrl) || `/api/verify/file?${qs.toString()}`;
      res.status(200).json({
        ok: true,
        reference: reference || transactionId,
        ...(extracted.pdfBase64
          ? {
              pdfBase64: extracted.pdfBase64,
              officialPdfBase64: extracted.pdfBase64,
              pdf_base64: extracted.pdfBase64,
            }
          : {}),
        pdfUrl: safePdfUrl,
        pdf_url: safePdfUrl,
        message: sanitizeProviderTextForClient(parsed.message) || 'Document retrieved successfully.',
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.error('[3X Hub Manual File Error]', err);
    const branded = get3XHubErrorMessage(err, 'manual');
    res.status(500).json({ errorTitle: branded.title, errorKind: branded.kind, error: branded.message });
  }
});

// 3X Hub Manual Services & Prices Catalog (`GET /services.php` with Authorization: Bearer)
app.get('/api/verify/services', requireVerifiedPortalAuth, async (_req, res) => {
  const apiKey = getVerifyPlatformApiKey();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      error: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
    });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/services.php`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const vpJson = (await vpResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!vpResp.ok) {
      const branded = get3XHubErrorMessage(vpJson.message || vpJson.error || `HTTP ${vpResp.status}`, 'manual');
      res.status(502).json({ ok: false, error: branded.message });
      return;
    }
    res.json({
      ok: true,
      services: sanitizeProviderPayloadForClient(vpJson.services ?? vpJson.data ?? vpJson),
    });
  } catch (err) {
    const branded = get3XHubErrorMessage(err, 'manual');
    res.status(502).json({ ok: false, error: branded.message });
  } finally {
    clearTimeout(timer);
  }
});

// 3X Hub Admin Verification Gateway Balance (`GET /balance.php` with Authorization: Bearer — Admin only)
app.get('/api/verify/balance', requireAdminAuth, async (_req, res) => {
  const apiKey = getVerifyPlatformApiKey();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      error: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
    });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const vpResp = await fetch(`${VERIFYPLATFORM_BASE_URL}/balance.php`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const vpJson = (await vpResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!vpResp.ok) {
      res.status(502).json({
        ok: false,
        error: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
      });
      return;
    }
    res.json({
      ok: true,
      data: sanitizeProviderPayloadForClient(vpJson.data ?? vpJson),
    });
  } catch {
    res.status(502).json({
      ok: false,
      error: '3X Hub Verification Service is temporarily unavailable. Please try again later.',
    });
  } finally {
    clearTimeout(timer);
  }
});

// Stateless AI Passport Photo Studio Enhancement & Segmentation Route (Gemini API via process.env.GEMINI_API_KEY)
app.post('/api/passport/enhance', requireVerifiedPortalAuth, async (req, res) => {
  try {
    if (!(await enforceServerServiceAccess(req, res, ['passport_studio']))) return;

    const body = (req.body || {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
      mode?: unknown;
      aspectPreset?: unknown;
    };

    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim()
      ? body.mimeType.trim()
      : 'image/jpeg';
    const rawMode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : 'both';
    const mode: 'remove_bg' | 'enhance' | 'both' =
      rawMode === 'remove_bg' || rawMode === 'enhance' || rawMode === 'both'
        ? rawMode
        : 'both';
    const aspectPreset =
      typeof body.aspectPreset === 'string' ? body.aspectPreset.trim().slice(0, 64) : '35mm x 45mm';

    if (!imageBase64 || imageBase64.length < 100) {
      res.status(400).json({
        ok: false,
        error: 'Please upload or capture a valid portrait image before running AI enhancement.',
      });
      return;
    }

    const { analyzeAndEnhancePassportWithGemini } = await import('./server/passportEnhanceService');
    const result = await analyzeAndEnhancePassportWithGemini({
      imageBase64,
      mimeType,
      mode,
      aspectPreset,
    });

    res.status(200).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[3X Hub Passport Studio Gemini Error]:', msg);

    if (msg === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        ok: false,
        error:
          'AI Studio enhancement is currently unavailable because the server Gemini API key is not configured.',
      });
      return;
    }

    if (msg === 'INVALID_IMAGE_PAYLOAD' || msg === 'UNSUPPORTED_IMAGE_MIME') {
      res.status(400).json({
        ok: false,
        error: 'Unsupported or oversized image format. Please use a JPG, PNG, or WEBP portrait.',
      });
      return;
    }

    const lower = msg.toLowerCase();
    if (lower.includes('429') || lower.includes('quota') || lower.includes('rate limit')) {
      res.status(429).json({
        ok: false,
        error: 'AI Passport Studio is temporarily busy. Please wait a few seconds and try again.',
      });
      return;
    }

    res.status(502).json({
      ok: false,
      error: 'We could not reach the AI enhancement engine right now. Please try again shortly.',
    });
  }
});

const NO_HMR_VITE_CLIENT_SHIM = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
const BaseErrorOverlayElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseErrorOverlayElement {}
`.trim();

function resolveCliFlagValue(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && args[i + 1]) {
      return args[i + 1];
    }
    if (args[i].startsWith(`${flag}=`)) {
      return args[i].slice(flag.length + 1);
    }
  }
  return undefined;
}

async function startServer() {
  const distPath = path.resolve(PROJECT_ROOT, 'dist');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    IS_COMPILED_SERVER ||
    Boolean(process.env.RENDER) ||
    (process.env.npm_lifecycle_event === 'start' &&
      fs.existsSync(path.join(distPath, 'index.html')));

  const cliPort = Number(resolveCliFlagValue('--port'));
  const envPort = Number(process.env.PORT);
  // In AI Studio dev containers, nginx occupies PORT=8080 while the dev server must run on 3000.
  const PORT = isProduction
    ? (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : 0) ||
      (Number.isFinite(envPort) && envPort > 0 ? envPort : 3000)
    : (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : 0) || 3000;
  const HOST = resolveCliFlagValue('--host') || '0.0.0.0';

  const httpServer = http.createServer(app);
  httpServer.on('error', (err) => {
    console.error('3X Hub HTTP server error:', err);
  });

  // Always return clean JSON for unknown /api/* paths and JSON body/payload errors
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status)
        : 500;
    const isPayloadTooLarge =
      (err as { type?: unknown })?.type === 'entity.too.large' || status === 413;
    const isBadJson =
      (err as { type?: unknown })?.type === 'entity.parse.failed' || err instanceof SyntaxError;
    if (req.path.startsWith('/api') || isPayloadTooLarge || isBadJson) {
      res.status(isPayloadTooLarge ? 413 : isBadJson ? 400 : status).json({
        error: isPayloadTooLarge
          ? 'Uploaded file payload is too large. Please compress and try again.'
          : isBadJson
            ? 'Invalid JSON request payload.'
            : 'An unexpected server error occurred. Please try again.',
      });
      return;
    }
    next(err);
  });

  if (!isProduction) {
    const disableHmr = process.env.DISABLE_HMR === 'true';

    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(NO_HMR_VITE_CLIENT_SHIM);
      });
    }

    let resolvedViteMiddlewares: ((req: Request, res: Response, next: NextFunction) => void) | null = null;
    let viteReadyPromise: Promise<(req: Request, res: Response, next: NextFunction) => void> | null = null;

    const ensureViteReady = () => {
      if (!viteReadyPromise) {
        viteReadyPromise = (async () => {
          const { createServer: createViteServer } = await import('vite');
          const vite = await createViteServer({
            server: {
              middlewareMode: true,
              hmr: disableHmr ? false : { server: httpServer },
              ...(disableHmr ? { ws: false as const, watch: null } : {}),
            },
            appType: 'spa',
          });
          resolvedViteMiddlewares = vite.middlewares as unknown as (
            req: Request,
            res: Response,
            next: NextFunction
          ) => void;
          return resolvedViteMiddlewares;
        })();
      }
      return viteReadyPromise;
    };

    app.use((req, res, next) => {
      if (resolvedViteMiddlewares) {
        resolvedViteMiddlewares(req, res, next);
        return;
      }
      ensureViteReady()
        .then((mw) => mw(req, res, next))
        .catch((err) => next(err));
    });

    // Bind port immediately before loading Vite so readiness probes succeed right away
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(PORT, HOST, () => {
        httpServer.removeListener('error', reject);
        console.log(`3X Hub server running on http://${HOST}:${PORT}`);
        resolve();
      });
    });

    setImmediate(() => {
      void ensureViteReady().catch((err) => {
        console.error('Vite middleware initialization failed:', err);
      });
    });
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(PORT, HOST, () => {
        httpServer.removeListener('error', reject);
        console.log(`3X Hub server running on http://${HOST}:${PORT}`);
        resolve();
      });
    });
  }
}

loadPortalState();

if (!process.env.VERCEL) {
  startServer()
    .then(() => {
      setTimeout(() => {
        void backfillVerifiedRecordsFromPdfs();
      }, 1500);
    })
    .catch((err) => {
      console.error('Failed to start 3X Hub server:', err);
      process.exit(1);
    });
} else {
  void backfillVerifiedRecordsFromPdfs();
}

export default app;

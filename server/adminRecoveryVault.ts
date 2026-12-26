import crypto from 'crypto';

export interface ProvisionedStaffAdminRecord {
  adminId: string;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  phone: string;
  role: 'admin' | 'admin_1';
  permissions: string[];
  issuedPasswordEnc?: string;
  issuedPinEnc?: string;
  passwordUpdatedAt: string;
  pinUpdatedAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserRecoveryVaultEntry {
  email: string;
  userId?: string;
  username?: string;
  verifiedNin?: string;
  verifiedBvn?: string;
  verifiedAccountNumber?: string;
  issuedPasswordEnc?: string;
  issuedPinEnc?: string;
  lastPasswordResetAt?: string;
  lastPinResetAt?: string;
  lastResetBy?: string;
  updatedAt: string;
}

export type UserRecoveryType = 'reset_pin' | 'forgot_password' | 'forgot_details';
export type UserRecoveryStatus = 'Pending' | 'Resolved' | 'Rejected';

export interface UserRecoveryRequestRecord {
  id: string;
  reference: string;
  recoveryType: UserRecoveryType;
  submittedIdentifier: string;
  submittedAccountNumber: string;
  submittedNin: string;
  note: string;
  status: UserRecoveryStatus;
  adminNote: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
  createdAtMs: number;
}

function deriveVaultKey(secretMaterial: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`3xhub-credential-handoff-vault-v1:${secretMaterial}`)
    .digest();
}

export function encryptVaultSecret(plaintext: string, secretMaterial: string): string {
  const clean = String(plaintext || '');
  if (!clean) return '';
  const key = deriveVaultKey(secretMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptVaultSecret(ciphertext: string | undefined, secretMaterial: string): string | null {
  if (!ciphertext || typeof ciphertext !== 'string' || !ciphertext.startsWith('v1:')) {
    return null;
  }
  const parts = ciphertext.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    const key = deriveVaultKey(secretMaterial);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function generateRandomPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;

  const targetLen = Math.max(10, Math.min(24, length));
  const chars: string[] = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  for (let i = chars.length; i < targetLen; i += 1) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  // Fisher-Yates shuffle with crypto.randomInt
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

const WEAK_PINS = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '1234',
  '4321',
  '0123',
  '2580',
]);

export function generateRandomPin(): string {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const pin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    if (!WEAK_PINS.has(pin)) {
      return pin;
    }
  }
  return '4829';
}

export function generateRandomAdminUsername(
  displayName?: string,
  email?: string,
  isTaken?: (candidate: string) => boolean
): string {
  const rawBase =
    (displayName || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') ||
    (email || '')
      .split('@')[0]
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') ||
    'staff';

  const prefix = `adm_${rawBase.slice(0, 10)}`.replace(/_+$/g, '');
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const suffix = String(crypto.randomInt(1000, 9999));
    const candidate = `${prefix}_${suffix}`.slice(0, 24);
    if (!isTaken || !isTaken(candidate)) {
      return candidate;
    }
  }
  return `adm_${crypto.randomBytes(4).toString('hex')}`;
}

const recoveryRateLimitMap = new Map<string, { count: number; resetAt: number }>();

export function checkRecoveryRequestRateLimit(clientIp: string): boolean {
  const now = Date.now();
  const key = clientIp || 'unknown';
  const entry = recoveryRateLimitMap.get(key);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 8) return false;
    entry.count += 1;
    return true;
  }
  if (recoveryRateLimitMap.size > 2000) {
    for (const [k, v] of recoveryRateLimitMap.entries()) {
      if (now >= v.resetAt) recoveryRateLimitMap.delete(k);
    }
  }
  recoveryRateLimitMap.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  return true;
}

export function sanitizeDigits(raw: unknown, maxLen: number): string {
  return String(raw || '')
    .replace(/\D/g, '')
    .slice(0, maxLen);
}

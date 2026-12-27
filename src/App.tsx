/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { copyTextToClipboard } from './utils/clipboard';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  File,
  FileBadge,
  FilePen,
  FilePenLine,
  FileText,
  GraduationCap,
  Handshake,
  History,
  Home,
  Hourglass,
  IdCard,
  Info,
  Landmark,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Newspaper,
  Phone,
  Plus,
  PlusCircle,
  Printer,
  Receipt,
  RefreshCw,
  ScanFace,
  School,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  User,
  UserCheck,
  Wallet,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import StarterPage from './components/StarterPage';
import LoginPage from './components/LoginPage';
import AdminPortal from './components/AdminPortal';
import PaystackWalletModal, {
  type PaystackReceiptData,
  VirtualAccount,
  WalletTransaction,
} from './components/PaystackWalletModal';
import VerifiedSlipModal, {
  buildBrandedPdfFilename,
  decodePdfBase64ToBlob,
  downloadOfficialPdfBlob,
  downloadVerifiedSlipPdf,
  getSafeExternalPdfUrl,
  normalizePdfBase64String,
  printOfficialPdfBlob,
  type NinSlipType,
  type VerifiedIdentitySlipData,
} from './components/VerifiedSlipModal';
import FullScreenPdfStudio from './components/FullScreenPdfStudio';
import PlasticIdCardStudio from './components/PlasticIdCardStudio';
import PassportPhotoStudio from './components/PassportPhotoStudio';
import BulkNinA4SheetPanel from './components/BulkNinA4SheetPanel';
import VtuDigitalHub, { type VtuModuleId } from './components/VtuDigitalHub';
import BuyDataPage from './components/BuyDataPage';
import BuyAirtimePage from './components/BuyAirtimePage';
import ExamPinsPage from './components/ExamPinsPage';
import NinValidationPage from './components/NinValidationPage';
import NinPersonalisationPage from './components/NinPersonalisationPage';
import IpeClearancePage from './components/IpeClearancePage';
import OrbitalServicesHub from './components/OrbitalServicesHub';
import VerificationRecoveryPanel from './components/VerificationRecoveryPanel';
import NinSlipSelectorCards from './components/NinSlipSelectorCards';
import BvnSlipSelectorCards from './components/BvnSlipSelectorCards';
import BvnRetrievalPanel from './components/BvnRetrievalPanel';
import CloudStorageManager from './components/CloudStorageManager';
import {
  subscribeToUserVerificationDocuments,
  uploadVerifiedSlipPdfToFirebaseStorage,
  type CloudStoredDocumentRecord,
  type VerificationRecordType,
} from './services/cloudStorage';
import {
  evaluateServiceAccess,
  logAuditEvent,
  subscribeToBroadcastNotifications,
  subscribeToServiceControls,
  subscribeToUserReviewRequests,
  uploadDataUrlAttachmentToStorage,
  type BroadcastNotificationRecord,
  type ManualReviewRequestRecord,
  type ServiceControlRecord,
} from './services/adminControlService';
import BroadcastPopupModal from './components/BroadcastPopupModal';
import HubAiChatbot from './components/HubAiChatbot';
import PerServiceResultPanel, {
  UserManualSubmissionsPanel,
  hasPerServiceResults,
} from './components/PerServiceResultPanel';
import { subscribeToPortalWallet } from './services/cloudWallet';
import {
  isValidBvnNumber,
  isValidNigerianPhone,
  isValidNinNumber,
  normalizeBvnNumber,
  normalizeNigerianPhone,
  normalizeNinNumber,
  normalizeNinSlipType,
  VERIFYPLATFORM_BVN_SLIP_MAP,
  type AuthenticBvnSlipType,
  type AuthenticNinSlipType,
} from '../lib/verifyplatformConfig';
import { auth as firebaseAuth, syncUserTransactionPinStatus } from './firebase';
import TransactionPinModal from './components/TransactionPinModal';
import type { TransactionSuccessPayload } from './components/TransactionSuccessModal';
import { useSuccessModal } from './context/SuccessModalContext';
import {
  build3XHubFilename,
} from './utils/pdfActions';
import TransactionErrorModal, {
  type AdminErrorDebugInfo,
} from './components/TransactionErrorModal';
import {
  get3XHubErrorMessage,
  type HubErrorPayload,
  type HubErrorServiceType,
} from '../lib/hubErrors';
import UserProfileModal, { type ActiveProfileUser } from './components/UserProfileModal';
import DemographicSearchPanel, {
  DEMO_SLIP_OPTIONS,
  type DemoSearchVersion,
  type DemoSlipType,
} from './components/DemographicSearchPanel';
import BvnUserOnboardPanel, {
  BVN_ONBOARD_FEE,
  collectBvnOnboardAttachments,
  INITIAL_BVN_ONBOARD_FORM,
  type BvnOnboardFormState,
} from './components/BvnUserOnboardPanel';
import NewspaperPublicationPanel, {
  getNewspaperPubMeta,
  INITIAL_NEWSPAPER_PUB_FORM,
  type NewspaperPubFormState,
} from './components/NewspaperPublicationPanel';
import BvnModificationPanel, {
  getBvnModFee,
  getBvnModTypeLabel,
  INITIAL_BVN_MOD_FORM,
  type BvnModFormState,
} from './components/BvnModificationPanel';
import NinModificationPanel, {
  getNinModFee,
  getNinModMeta,
  INITIAL_NIN_MOD_FORM,
  type NinModFormState,
} from './components/NinModificationPanel';
import AttestationPanel, {
  ATTESTATION_FEE,
  INITIAL_ATTESTATION_FORM,
  type AttestationFormState,
} from './components/AttestationPanel';
import LumiIdServicesPanel, {
  INITIAL_LUMIID_FORM,
  LUMIID_TOOL_PRICING,
  type LumiIdFormState,
} from './components/LumiIdServicesPanel';
import VerifyPlatformHub, {
  type VerifyHubResultPayload,
} from './components/VerifyPlatformHub';
import PageLoader, { BRAND_LOGO_URL } from './components/PageLoader';
import AnnouncementBanner, { type LiveAnnouncement } from './components/AnnouncementBanner';
import WalletAccountCard from './components/WalletAccountCard';
import TiltQuickActionButton from './components/TiltQuickActionButton';
import {
  ensureUserProfile,
  initAuth,
  logout,
  recordServiceExecution,
  recordWalletFunding,
} from './firebase';
import {
  apiFetch,
  getStoredSessionToken,
  LAST_IDENTIFIER_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  setStoredSessionToken,
  subscribeSessionToken,
  USER_PROFILE_STORAGE_KEY,
} from './services/apiClient';

type DashboardServiceId =
  | 'buy_data'
  | 'buy_airtime'
  | 'exam_pins'
  | 'nin'
  | 'phone'
  | 'demo'
  | 'bvn'
  | 'bvn_retrieve'
  | 'bvn_onboard'
  | 'bvn_deletion'
  | 'bvn_mod'
  | 'nin_validation'
  | 'nin_mod'
  | 'nin_enrollment'
  | 'suspended_nin_bvn'
  | 'personalization'
  | 'attestation'
  | 'cac'
  | 'cac_annual_return'
  | 'cac_modification'
  | 'scuml_registration'
  | 'newspaper_pub'
  | 'tin_number'
  | 'self_service_unblock'
  | 'jamb_services'
  | 'kyb_cac'
  | 'kyb_tin'
  | 'nuban_verify'
  | 'biometrics_verify'
  | 'verify_hub'
  | 'ipe_clearance'
  | 'ipe_mod_clearance'
  | 'vtu_hub'
  | 'plastic_id_card'
  | 'passport_studio'
  | 'verifications'
  | 'transaction_history';

interface DashboardServiceItem {
  id: DashboardServiceId;
  label: string;
  icon: typeof Wifi;
  category: 'vtu' | 'bvn' | 'nin_agency' | 'cac_legal' | 'history';
  fee: number;
  subtitle: string;
  inputLabel: string;
  inputPlaceholder: string;
}

const DASHBOARD_SERVICES: DashboardServiceItem[] = [
  {
    id: 'vtu_hub',
    label: 'VTU & Digital Hub',
    icon: Smartphone,
    category: 'vtu',
    fee: 100,
    subtitle: 'Airtime, Data, Cable TV, Recharge PINs, Electricity, Education, ISP, 38 Betting, Bulk SMS & Marketing',
    inputLabel: 'VTU & Digital Services',
    inputPlaceholder: 'Select module below',
  },
  {
    id: 'buy_data',
    label: 'Buy Data',
    icon: Wifi,
    category: 'vtu',
    fee: 260,
    subtitle: 'MTN • Airtel • Glo • 9mobile SME, CG, Gifting & Direct Data',
    inputLabel: 'Recipient Phone Number',
    inputPlaceholder: '08034567890',
  },
  {
    id: 'buy_airtime',
    label: 'Buy Airtime',
    icon: Phone,
    category: 'vtu',
    fee: 100,
    subtitle: 'Instant VTU Airtime Top-Up Across All Networks',
    inputLabel: 'Recipient Phone Number',
    inputPlaceholder: '08034567890',
  },
  {
    id: 'exam_pins',
    label: 'Exam PINs',
    icon: GraduationCap,
    category: 'vtu',
    fee: 1000,
    subtitle: 'WAEC, NECO, NABTEB & NBAIS Result Checker PINs',
    inputLabel: 'Select Exam PIN',
    inputPlaceholder: 'Select exam below',
  },
  {
    id: 'passport_studio',
    label: 'Passport Studio',
    icon: Camera,
    category: 'nin_agency',
    fee: 0,
    subtitle: 'AI Passport Photo Studio · Live Camera, Image/PDF Crop, BG Removal & 20 Studio Colors',
    inputLabel: 'AI Passport Studio',
    inputPlaceholder: 'Launch studio below',
  },
  {
    id: 'nin',
    label: 'NIN Verification',
    icon: IdCard,
    category: 'nin_agency',
    fee: 140,
    subtitle: 'Verify by NIN or Phone Number · 5 Authentic 3X Hub Slips',
    inputLabel: 'NIN Number Or Phone Number',
    inputPlaceholder: 'NIN Number Or Phone Number',
  },
  {
    id: 'phone',
    label: 'Phone',
    icon: Phone,
    category: 'nin_agency',
    fee: 150,
    subtitle: 'NIN Phone Number Lookup Request',
    inputLabel: '11-Digit Phone Number',
    inputPlaceholder: '08034567890',
  },
  {
    id: 'demo',
    label: 'Demo',
    icon: Search,
    category: 'nin_agency',
    fee: 250,
    subtitle: 'NIN Demographic Search (3X Hub Live API · Premium Slip — ₦250)',
    inputLabel: 'Demographic Details',
    inputPlaceholder: 'First Name, Last Name, Gender & DOB',
  },
  {
    id: 'bvn',
    label: 'BVN Verification',
    icon: Landmark,
    category: 'bvn',
    fee: 140,
    subtitle: 'Verify by BVN Number · Authentic Full Details & Premium Slips',
    inputLabel: 'BVN Number',
    inputPlaceholder: 'Enter 11-digit BVN Number',
  },
  {
    id: 'bvn_retrieve',
    label: 'BVN Retrieval',
    icon: Landmark,
    category: 'bvn',
    fee: 1000,
    subtitle: 'Retrieve 11-Digit BVN by Phone & Name · Saved to BVN Retrieval History',
    inputLabel: 'Phone Number *',
    inputPlaceholder: 'eg. 08012345678',
  },
  {
    id: 'bvn_onboard',
    label: 'BVN Licence',
    icon: Landmark,
    category: 'bvn',
    fee: 15000,
    subtitle: 'Agent onboarding licence · Agent, Bank, Personal Details & Supporting Documents',
    inputLabel: 'BVN Licence Onboarding Form',
    inputPlaceholder: 'Complete agent onboarding form below',
  },
  {
    id: 'bvn_deletion',
    label: 'BVN Deletion',
    icon: Landmark,
    category: 'bvn',
    fee: 1500,
    subtitle: 'Duplicate BVN Record Cleanup & Resolution Filing',
    inputLabel: 'Target 11-Digit BVN & Reason',
    inputPlaceholder: '22234567890 • Duplicate Entry',
  },
  {
    id: 'bvn_mod',
    label: 'BVN Modification',
    icon: Landmark,
    category: 'bvn',
    fee: 6000,
    subtitle: 'Name, DOB, Phone, Address & Gender Modification · ₦6,000.00',
    inputLabel: 'BVN Modification Form',
    inputPlaceholder: 'Complete modification form below',
  },
  {
    id: 'nin_validation',
    label: 'NIN Validation',
    icon: Shield,
    category: 'nin_agency',
    fee: 1000,
    subtitle: '3X Hub NIN Validation (No Record Found / Photo Error / Bank Sync) — ₦1,000',
    inputLabel: '11-Digit NIN Number',
    inputPlaceholder: '12345678901',
  },
  {
    id: 'nin_mod',
    label: 'NIN Modification',
    icon: FilePenLine,
    category: 'nin_agency',
    fee: 6000,
    subtitle: 'Name / Address / Gender / Phone (₦6k) · Date of Birth <5yr (₦65k) · Date of Birth 5-10yr (₦80k)',
    inputLabel: 'NIN Modification Form',
    inputPlaceholder: 'Complete modification form below',
  },
  {
    id: 'nin_enrollment',
    label: 'NIN Enrollment',
    icon: User,
    category: 'nin_agency',
    fee: 1500,
    subtitle: 'Fresh NIN Enrollment & Tracking ID Registration',
    inputLabel: 'Applicant Full Name & Phone',
    inputPlaceholder: 'Full Name • 08034567890',
  },
  {
    id: 'suspended_nin_bvn',
    label: 'Suspended NIN/BVN Generated',
    icon: Hourglass,
    category: 'nin_agency',
    fee: 500,
    subtitle: 'Resolve Suspended NIN or BVN-Generated Tracking IDs',
    inputLabel: 'Tracking ID or 11-Digit NIN',
    inputPlaceholder: 'TRK-882910445 • 12345678901',
  },
  {
    id: 'personalization',
    label: 'Personalization',
    icon: UserCheck,
    category: 'nin_agency',
    fee: 300,
    subtitle: '3X Hub NIN Personalisation & Official PDF Slip (₦300 · Free Status Check)',
    inputLabel: '15-Character Tracking ID',
    inputPlaceholder: '0A1B2C3D4E5F6G7',
  },
  {
    id: 'attestation',
    label: 'Attestation',
    icon: Newspaper,
    category: 'cac_legal',
    fee: 22000,
    subtitle: 'NPC Birth Attestation · Personal, Residence, Origin, Birth, Parents & Clear Face Photo',
    inputLabel: 'Birth Attestation Form',
    inputPlaceholder: 'Complete attestation form below',
  },
  {
    id: 'cac',
    label: 'CAC',
    icon: FileText,
    category: 'cac_legal',
    fee: 1500,
    subtitle: 'Corporate Affairs Commission Business Name & LTD Filing',
    inputLabel: 'Proposed Business / Company Name',
    inputPlaceholder: '3X HUB ENTERPRISE',
  },
  {
    id: 'cac_annual_return',
    label: 'CAC Annual Return',
    icon: File,
    category: 'cac_legal',
    fee: 2500,
    subtitle: 'Annual Return Filing to Keep RC / BN Status Active',
    inputLabel: 'RC or BN Registration Number',
    inputPlaceholder: 'BN-3456789',
  },
  {
    id: 'cac_modification',
    label: 'CAC Modification',
    icon: FilePen,
    category: 'cac_legal',
    fee: 2000,
    subtitle: 'Change of Business Name, Address or Proprietor Details',
    inputLabel: 'RC / BN Number & Requested Update',
    inputPlaceholder: 'BN-3456789 • Update Address',
  },
  {
    id: 'scuml_registration',
    label: 'Scuml Registration',
    icon: FileBadge,
    category: 'cac_legal',
    fee: 3000,
    subtitle: 'EFCC Special Control Unit Against Money Laundering Cert.',
    inputLabel: 'CAC Number & Business Category',
    inputPlaceholder: 'RC-1928374 • General Merchandise',
  },
  {
    id: 'newspaper_pub',
    label: 'Newspaper Pub',
    icon: Newspaper,
    category: 'cac_legal',
    fee: 5000,
    subtitle: 'Change of Name (₦5,000) or Change of Year (₦6,000) · Signed Publication PDF',
    inputLabel: 'Newspaper Publication Form',
    inputPlaceholder: 'Complete publication form below',
  },
  {
    id: 'tin_number',
    label: 'Tin Number',
    icon: BadgeCheck,
    category: 'cac_legal',
    fee: 1000,
    subtitle: 'JTB / FIRS Tax Identification Number Generation',
    inputLabel: 'NIN / CAC Number & Business Name',
    inputPlaceholder: 'BN-3456789 • 3X HUB',
  },
  {
    id: 'self_service_unblock',
    label: 'Self Service Unblock',
    icon: Handshake,
    category: 'nin_agency',
    fee: 600,
    subtitle: 'Unlock Restricted Self-Service Portal Accounts',
    inputLabel: '11-Digit NIN & Linked Email',
    inputPlaceholder: '12345678901 • user@email.com',
  },
  {
    id: 'jamb_services',
    label: 'Jamb Services',
    icon: School,
    category: 'cac_legal',
    fee: 1000,
    subtitle: 'JAMB Profile Code, Original Result & Admission Letter',
    inputLabel: 'JAMB Registration Number / Profile Code',
    inputPlaceholder: '202630495812AB',
  },
  {
    id: 'kyb_cac',
    label: 'KYB CAC Verify',
    icon: Building2,
    category: 'cac_legal',
    fee: 500,
    subtitle: 'Instant CAC Basic (₦500) & CAC Premium (₦1,500) Live Verification',
    inputLabel: 'CAC RC / BN Number',
    inputPlaceholder: 'RC1234567',
  },
  {
    id: 'kyb_tin',
    label: 'KYB TIN Verify',
    icon: BadgeCheck,
    category: 'cac_legal',
    fee: 500,
    subtitle: 'Live JTB / FIRS Tax Identification Number Verification',
    inputLabel: 'TIN Number',
    inputPlaceholder: '12345678-0001',
  },
  {
    id: 'nuban_verify',
    label: 'NUBAN Lookup',
    icon: Landmark,
    category: 'bvn',
    fee: 100,
    subtitle: 'NUBAN Account Resolve (₦100) & Possible Banks Discovery (₦150)',
    inputLabel: '10-Digit Account Number',
    inputPlaceholder: '0123456789',
  },
  {
    id: 'biometrics_verify',
    label: 'Face & Liveness',
    icon: ScanFace,
    category: 'nin_agency',
    fee: 350,
    subtitle: 'AI Biometrics Face Match (₦350) & Passive Liveness Detection (₦300)',
    inputLabel: 'Biometric Photo Verification',
    inputPlaceholder: 'Upload or capture photo below',
  },
  {
    id: 'verify_hub',
    label: 'Instant Lookups',
    icon: ShieldCheck,
    category: 'cac_legal',
    fee: 150,
    subtitle: '20 Instant 3X Hub Lookups · TIN, CAC, SCUML, ID Docs, Plate/VIN, Bank & Electricity Meter',
    inputLabel: '3X Hub Instant Lookup',
    inputPlaceholder: 'Select lookup service below',
  },
  {
    id: 'ipe_clearance',
    label: 'IPE Clearance',
    icon: Shield,
    category: 'nin_agency',
    fee: 800,
    subtitle: '3X Hub IPE Clearance Submission (₦800) & Free Live Status Checker',
    inputLabel: 'NIMC Tracking ID',
    inputPlaceholder: 'Enter Tracking ID below',
  },
  {
    id: 'ipe_mod_clearance',
    label: 'IPE Mod Clear',
    icon: FilePenLine,
    category: 'nin_agency',
    fee: 1200,
    subtitle: '3X Hub IPE Modification Clearance (₦1,200) & Free Live Status Checker',
    inputLabel: 'Modification Tracking ID',
    inputPlaceholder: 'Enter Modification Tracking ID below',
  },
  {
    id: 'verifications',
    label: 'Verifications',
    icon: History,
    category: 'history',
    fee: 0,
    subtitle: 'All Completed NIN, BVN & Agency Verification Logs',
    inputLabel: '',
    inputPlaceholder: '',
  },
  {
    id: 'transaction_history',
    label: 'Transaction History',
    icon: CreditCard,
    category: 'history',
    fee: 0,
    subtitle: 'Paystack Wallet Deposits & Instant Service Debits',
    inputLabel: '',
    inputPlaceholder: '',
  },
];


function loadStoredLastIdentifier(): string {
  if (typeof window === 'undefined') return '';
  try {
    const direct = window.localStorage.getItem(LAST_IDENTIFIER_STORAGE_KEY);
    if (direct && direct.trim()) return direct.trim();
    const raw = window.localStorage.getItem(USER_PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { username?: string; email?: string };
      return String(parsed?.username || parsed?.email || '').trim();
    }
  } catch {
    // ignore storage restrictions
  }
  return '';
}

function loadStoredUserProfile(): {
  name: string;
  username?: string;
  email: string;
  phone?: string;
  role?: 'user' | 'super_admin' | 'admin_1';
  isVerified: boolean;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    // Prevent entering a tokenless zombie dashboard session when session token is missing
    const token = window.localStorage.getItem(SESSION_STORAGE_KEY);
    const raw = window.localStorage.getItem(USER_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      name?: string;
      username?: string;
      email?: string;
      phone?: string;
      role?: 'user' | 'super_admin' | 'admin_1';
      isVerified?: boolean;
    };
    if (!token) {
      const hint = String(parsed?.username || parsed?.email || '').trim();
      if (hint) {
        window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, hint);
      }
      window.localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
      return null;
    }
    if (parsed && parsed.isVerified && parsed.name && parsed.email) {
      return {
        name: parsed.name,
        username: parsed.username,
        email: parsed.email,
        phone: parsed.phone,
        role:
          parsed.role === 'super_admin' || parsed.role === 'admin_1' ? parsed.role : 'user',
        isVerified: true,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function isAdminRole(role?: string | null): role is 'super_admin' | 'admin_1' {
  return role === 'super_admin' || role === 'admin_1';
}

export default function App() {
  const [activeUser, setActiveUser] = useState<ActiveProfileUser | null>(() => loadStoredUserProfile());
  const [currentPage, setCurrentPage] = useState<'starter' | 'auth' | 'dashboard' | 'admin'>(() => {
    if (typeof window !== 'undefined') {
      const normalizedPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      const stored = loadStoredUserProfile();
      if (normalizedPath === '/admin') {
        if (stored?.isVerified && isAdminRole(stored.role)) {
          return 'admin';
        }
        return stored?.isVerified ? 'dashboard' : 'auth';
      }
      if (normalizedPath === '/dashboard') {
        return stored?.isVerified ? 'dashboard' : 'auth';
      }
    }
    return 'starter';
  });
  const [authMode, setAuthMode] = useState<'signup' | 'login'>(() => {
    if (typeof window !== 'undefined') {
      const normalizedPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (
        normalizedPath === '/dashboard' ||
        normalizedPath === '/admin' ||
        loadStoredLastIdentifier()
      ) {
        return 'login';
      }
    }
    return 'signup';
  });
  const [selectedService, setSelectedService] = useState<string | undefined>(undefined);
  const [prefillLoginIdentifier, setPrefillLoginIdentifier] = useState<string>(() =>
    loadStoredLastIdentifier()
  );
  const [authSessionNotice, setAuthSessionNotice] = useState<string | null>(null);
  const [authSessionToken, setAuthSessionToken] = useState<string | null>(() =>
    getStoredSessionToken()
  );
  const [hasTransactionPin, setHasTransactionPin] = useState<boolean>(true);
  const [isPinModalOpen, setIsPinModalOpen] = useState<boolean>(false);
  const [pinModalMode, setPinModalMode] = useState<'authorize' | 'manage'>('authorize');
  const [pinModalError, setPinModalError] = useState<string | null>(null);
  const [isRefreshingWallet, setIsRefreshingWallet] = useState<boolean>(false);
  const [pendingPinSummary, setPendingPinSummary] = useState<{
    serviceLabel: string;
    targetSummary: string;
    amountFee: number;
  } | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Keep React authSessionToken state synced whenever apiClient refreshes or clears the token
  useEffect(() => {
    return subscribeSessionToken((nextToken) => {
      setAuthSessionToken(nextToken);
    });
  }, []);

  // Dashboard interactive view: null = Main 3-Column Icon Grid Home; serviceId = active workspace
  const [activeDashboardService, setActiveDashboardService] = useState<DashboardServiceId | null>(null);
  const [serviceControls, setServiceControls] = useState<Record<string, ServiceControlRecord>>({});
  const [broadcastPopups, setBroadcastPopups] = useState<BroadcastNotificationRecord[]>([]);
  const [userReviewRequests, setUserReviewRequests] = useState<ManualReviewRequestRecord[]>([]);
  const [userVerificationDocs, setUserVerificationDocs] = useState<CloudStoredDocumentRecord[]>([]);
  const [suspendedServiceNotice, setSuspendedServiceNotice] = useState<{
    label: string;
    reason: string;
  } | null>(null);

  // Live Admin Service Controls & Broadcast Pop-ups
  useEffect(() => {
    const unsubControls = subscribeToServiceControls((map) => setServiceControls(map));
    const unsubBroadcasts = subscribeToBroadcastNotifications((items) => setBroadcastPopups(items));
    return () => {
      unsubControls();
      unsubBroadcasts();
    };
  }, []);

  // Real-time route guard: if Admin hides or suspends the currently open service (and user is not allowlisted/Admin), exit immediately
  useEffect(() => {
    if (!activeDashboardService) return;
    const access = evaluateServiceAccess(activeDashboardService, serviceControls, {
      uid: firebaseUser?.uid || activeUser?.username,
      email: activeUser?.email,
      isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
    });
    if (!access.visible) {
      setActiveDashboardService(null);
      return;
    }
    if (access.suspended) {
      const svcMeta = DASHBOARD_SERVICES.find((s) => s.id === activeDashboardService);
      setActiveDashboardService(null);
      setSuspendedServiceNotice({
        label: svcMeta?.label || activeDashboardService.replace(/_/g, ' ').toUpperCase(),
        reason: access.suspendMessage || access.suspendReason,
      });
    }
  }, [activeDashboardService, serviceControls, firebaseUser?.uid, activeUser]);

  // Live Per-Service Review Requests & Saved Verification Slips for the signed-in user
  useEffect(() => {
    const rawIds = Array.from(
      new Set(
        [firebaseUser?.uid, activeUser?.username, activeUser?.email]
          .map((v) => (v || '').trim())
          .filter(Boolean)
      )
    );
    if (rawIds.length === 0) {
      setUserReviewRequests([]);
      setUserVerificationDocs([]);
      return;
    }

    const reviewBuckets = new Map<string, ManualReviewRequestRecord[]>();
    const verifyBuckets = new Map<string, CloudStoredDocumentRecord[]>();
    const unsubs: Array<() => void> = [];

    const flushReviews = () => {
      const merged = new Map<string, ManualReviewRequestRecord>();
      for (const list of reviewBuckets.values()) {
        for (const r of list) merged.set(r.requestId, r);
      }
      setUserReviewRequests(
        Array.from(merged.values()).sort((a, b) => b.createdAtMs - a.createdAtMs)
      );
    };

    const flushVerifications = () => {
      const merged = new Map<string, CloudStoredDocumentRecord>();
      for (const list of verifyBuckets.values()) {
        for (const d of list) merged.set(d.docId, d);
      }
      setUserVerificationDocs(
        Array.from(merged.values()).sort((a, b) => b.createdAtMs - a.createdAtMs)
      );
    };

    for (const id of rawIds) {
      unsubs.push(
        subscribeToUserReviewRequests(id, (list) => {
          reviewBuckets.set(id, list);
          flushReviews();
        })
      );
      unsubs.push(
        subscribeToUserVerificationDocuments(id, (list) => {
          verifyBuckets.set(id, list);
          flushVerifications();
        })
      );
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [firebaseUser?.uid, activeUser?.username, activeUser?.email]);
  const [vtuHubMode, setVtuHubMode] = useState<'orbit' | 'module'>('orbit');
  const [selectedVtuModule, setSelectedVtuModule] = useState<VtuModuleId>('data');
  const [lookupInput, setLookupInput] = useState('');
  const [ninVerifyMethod, setNinVerifyMethod] = useState<'nin' | 'phone'>('nin');
  const [ninSlipType, setNinSlipType] = useState<AuthenticNinSlipType>('premium_slip');
  const [ninWorkspaceMode, setNinWorkspaceMode] = useState<'verify' | 'recover'>('verify');
  const [plasticIdTab, setPlasticIdTab] = useState<'bulk_a4' | 'single_studio'>('bulk_a4');
  const [pendingBulkSlip, setPendingBulkSlip] = useState<VerifiedIdentitySlipData | null>(null);
  const [recoveryRefreshSignal, setRecoveryRefreshSignal] = useState<number>(0);
  const [ninConsentChecked, setNinConsentChecked] = useState(false);
  const [bvnSlipType, setBvnSlipType] = useState<AuthenticBvnSlipType>('full_details');
  const [bvnConsentChecked, setBvnConsentChecked] = useState(false);
  const [liveVerifyPricing, setLiveVerifyPricing] = useState<{
    ninBasic: number;
    ninRegular: number;
    ninStandard: number;
    ninPremium: number;
    ninVnin: number;
    bvnFullDetails: number;
    bvnPremium: number;
    bvnRetrieval: number;
  }>({
    ninBasic: 140,
    ninRegular: 140,
    ninStandard: 150,
    ninPremium: 140,
    ninVnin: 140,
    bvnFullDetails: 140,
    bvnPremium: 140,
    bvnRetrieval: 1000,
  });

  // Hydrate live Admin Pricing for Verifyplatform NIN, BVN slips & BVN Retrieval
  useEffect(() => {
    let active = true;
    const loadPricing = async () => {
      try {
        const res = await apiFetch('/api/verifyplatform/status', { method: 'GET' });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          pricing?: Partial<{
            ninBasic: number;
            ninRegular: number;
            ninStandard: number;
            ninPremium: number;
            ninVnin: number;
            bvnFullDetails: number;
            bvnPremium: number;
            bvnRetrieval: number;
          }>;
        };
        if (!active || !data.pricing) return;
        setLiveVerifyPricing((prev) => ({
          ninBasic: typeof data.pricing?.ninBasic === 'number' ? data.pricing.ninBasic : prev.ninBasic,
          ninRegular: typeof data.pricing?.ninRegular === 'number' ? data.pricing.ninRegular : prev.ninRegular,
          ninStandard: typeof data.pricing?.ninStandard === 'number' ? data.pricing.ninStandard : prev.ninStandard,
          ninPremium: typeof data.pricing?.ninPremium === 'number' ? data.pricing.ninPremium : prev.ninPremium,
          ninVnin: typeof data.pricing?.ninVnin === 'number' ? data.pricing.ninVnin : prev.ninVnin,
          bvnFullDetails:
            typeof data.pricing?.bvnFullDetails === 'number' ? data.pricing.bvnFullDetails : prev.bvnFullDetails,
          bvnPremium:
            typeof data.pricing?.bvnPremium === 'number' ? data.pricing.bvnPremium : prev.bvnPremium,
          bvnRetrieval:
            typeof data.pricing?.bvnRetrieval === 'number' ? data.pricing.bvnRetrieval : prev.bvnRetrieval,
        }));
      } catch {
        // Keep defaults on transient network error
      }
    };
    if (
      !activeDashboardService ||
      activeDashboardService === 'nin' ||
      activeDashboardService === 'bvn' ||
      activeDashboardService === 'bvn_retrieve'
    ) {
      void loadPricing();
    }
    return () => {
      active = false;
    };
  }, [activeDashboardService]);
  const [demoVersion, setDemoVersion] = useState<DemoSearchVersion>('v2');
  const [demoFirstName, setDemoFirstName] = useState('');
  const [demoLastName, setDemoLastName] = useState('');
  const [demoGender, setDemoGender] = useState<'' | 'Male' | 'Female'>('');
  const [demoDob, setDemoDob] = useState('');
  const [demoSlipType, setDemoSlipType] = useState<DemoSlipType>('premium');
  const [bvnOnboardForm, setBvnOnboardForm] = useState<BvnOnboardFormState>(INITIAL_BVN_ONBOARD_FORM);
  const [newspaperForm, setNewspaperForm] = useState<NewspaperPubFormState>(INITIAL_NEWSPAPER_PUB_FORM);
  const [bvnModForm, setBvnModForm] = useState<BvnModFormState>(INITIAL_BVN_MOD_FORM);
  const [ninModForm, setNinModForm] = useState<NinModFormState>(INITIAL_NIN_MOD_FORM);
  const [attestationForm, setAttestationForm] = useState<AttestationFormState>(INITIAL_ATTESTATION_FORM);
  const [lumiIdForm, setLumiIdForm] = useState<LumiIdFormState>(INITIAL_LUMIID_FORM);
  const [vtuNetwork] = useState<'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE'>('MTN');
  const [vtuPlan] = useState('1GB SME (30 Days) - ₦260');
  const [vtuAirtimeAmount] = useState('100');
  const [lookupOutput, setLookupOutput] = useState<string | null>(null);
  const [lookupIsError, setLookupIsError] = useState(false);
  const [submittingService, setSubmittingService] = useState(false);
  const [verifiedBiodata, setVerifiedBiodata] = useState<VerifiedIdentitySlipData | null>(null);
  const [hubServiceResult, setHubServiceResult] = useState<VerifyHubResultPayload | null>(null);
  const [inlineOfficialPdfUrl, setInlineOfficialPdfUrl] = useState<string | null>(null);
  const [isSlipModalOpen, setIsSlipModalOpen] = useState(false);
  const [slipModalMode, setSlipModalMode] = useState<'slip' | 'thermal'>('slip');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'funding' | 'services'>('all');
  const [isPageLoading, setIsPageLoading] = useState<boolean>(true);

  // Navigation drawers & sheets
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isWhatsappOpen, setIsWhatsappOpen] = useState(false);

  // Live server-backed Wallet & Paystack state (zero mock/demo defaults)
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [showBalance, setShowBalance] = useState<boolean>(true);
  const [copiedAcc, setCopiedAcc] = useState<string | null>(null);
  const [isPaystackOpen, setIsPaystackOpen] = useState<boolean>(false);
  const [paystackInitialTab, setPaystackInitialTab] = useState<'checkout' | 'virtual'>('checkout');
  const [paystackReceipt, setPaystackReceipt] = useState<PaystackReceiptData | null>(null);
  const [virtualAccounts, setVirtualAccounts] = useState<VirtualAccount[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [walletHydrated, setWalletHydrated] = useState<boolean>(false);
  const [announcements, setAnnouncements] = useState<LiveAnnouncement[]>([]);
  const [customPinExecutor, setCustomPinExecutor] = useState<
    ((pin: string) => Promise<{ ok: boolean; error?: string }>) | null
  >(null);
  const [hubStudioPdf, setHubStudioPdf] = useState<{
    pdfBase64: string;
    filename: string;
    title: string;
    reference?: string;
    entries?: Array<{ label: string; value: string }>;
  } | null>(null);
  const { showSuccess: showGlobalSuccess, setDefaults: setGlobalSuccessDefaults } =
    useSuccessModal();
  const [txErrorModal, setTxErrorModal] = useState<
    (HubErrorPayload & { onRetry?: () => void; adminDebug?: AdminErrorDebugInfo | null }) | null
  >(null);

  const showTransactionSuccess = useCallback(
    (payload: TransactionSuccessPayload) => {
      showGlobalSuccess(payload);
    },
    [showGlobalSuccess]
  );

  const showTransactionError = (
    rawError: unknown,
    serviceType: HubErrorServiceType = 'general',
    refundedAmount?: number,
    onRetry?: () => void,
    adminDebug?: AdminErrorDebugInfo | null
  ) => {
    const branded = get3XHubErrorMessage(rawError, serviceType, refundedAmount);
    setTxErrorModal({ ...branded, onRetry, adminDebug: adminDebug || null });
  };

  // Subscribe to Firebase Auth & hydrate Firestore user profile + transaction history
  useEffect(() => {
    const unsubscribe = initAuth(
      (user) => {
        setFirebaseUser(user);
        const fallbackName = user.displayName || user.email?.split('@')[0] || '3X Hub User';
        const fallbackEmail = user.email || '';
        setActiveUser((prev) => prev || { name: fallbackName, email: fallbackEmail, isVerified: true });

        void (async () => {
          try {
            // Ensure Firebase-authenticated users always have a verified Bearer token for live APIs
            const fbToken = await user.getIdToken().catch(() => null);
            if (fbToken && !getStoredSessionToken()) {
              setStoredSessionToken(fbToken);
            }

            const profile = await ensureUserProfile(user, false);
            setActiveUser((prev) =>
              prev && prev.isVerified
                ? prev
                : { name: profile.displayName, email: profile.email, isVerified: true }
            );
          } catch (err) {
            console.error('Firestore profile hydration failed:', err);
          }
        })();
      },
      () => {
        setFirebaseUser(null);
      }
    );
    return unsubscribe;
  }, []);

  // Keep browser URL synchronized with verified /admin and /dashboard access
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (currentPage === 'admin' && activeUser?.isVerified && isAdminRole(activeUser.role)) {
      if (window.location.pathname !== '/admin') {
        window.history.pushState({}, '', '/admin');
      }
    } else if (currentPage === 'dashboard' && activeUser?.isVerified) {
      if (window.location.pathname !== '/dashboard') {
        window.history.pushState({}, '', '/dashboard');
      }
    } else if (
      window.location.pathname === '/dashboard' ||
      window.location.pathname === '/admin'
    ) {
      window.history.replaceState({}, '', '/');
    }
  }, [currentPage, activeUser]);

  // Show the 2-second spinning 3X Hub logo loader whenever any page/view is opened
  const activePageKey = `${currentPage}:${activeDashboardService ?? 'home'}`;
  useEffect(() => {
    setIsPageLoading(true);
    const timer = window.setTimeout(() => {
      setIsPageLoading(false);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [activePageKey]);

  // Auto-restore live authenticated user session across browser reloads (Bearer token, HttpOnly cookie, or Firebase)
  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/auth/me', {
      method: 'GET',
      skipAuthRetry: !authSessionToken,
    })
      .then(async (r) => {
        if (r.status === 401 || r.status === 403) {
          if (authSessionToken) {
            throw new Error('SESSION_UNAUTHORIZED');
          }
          return null;
        }
        if (!r.ok) {
          // Transient server/cold-start error: keep the signed token intact
          return null;
        }
        return r.json() as Promise<{
          token?: string;
          user?: {
            id: string;
            name: string;
            username?: string;
            email: string;
            phone?: string;
            role?: 'user' | 'super_admin' | 'admin_1';
            isVerified: boolean;
            hasTransactionPin?: boolean;
          };
        }>;
      })
      .then((data) => {
        if (cancelled || !data?.user?.isVerified) return;
        if (data.token && data.token !== getStoredSessionToken()) {
          setStoredSessionToken(data.token);
        }
        if (typeof data.user.hasTransactionPin === 'boolean') {
          setHasTransactionPin(data.user.hasTransactionPin);
        }
        const resolvedRole: 'user' | 'super_admin' | 'admin_1' =
          data.user.role === 'super_admin' || data.user.role === 'admin_1'
            ? data.user.role
            : 'user';
        const verifiedProfile = {
          id: data.user.id,
          name: data.user.name,
          username: data.user.username,
          email: data.user.email,
          phone: data.user.phone,
          role: resolvedRole,
          isVerified: true,
        };
        setActiveUser(verifiedProfile);
        setAuthSessionNotice(null);
        try {
          window.localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(verifiedProfile));
          const identifier = data.user.username || data.user.email;
          if (identifier) {
            window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, identifier);
          }
        } catch {
          // ignore storage restrictions
        }
        setCurrentPage((prev) => {
          if (prev === 'admin') {
            return isAdminRole(resolvedRole) ? 'admin' : 'dashboard';
          }
          if (prev === 'auth' || prev === 'starter') {
            return isAdminRole(resolvedRole) ? 'admin' : 'dashboard';
          }
          return prev;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof Error && err.message === 'SESSION_UNAUTHORIZED') {
          const hint = activeUser?.username || activeUser?.email || loadStoredLastIdentifier();
          try {
            if (hint) {
              window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, hint);
            }
            window.localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
          } catch {
            // ignore storage restrictions
          }
          setStoredSessionToken(null);
          setActiveUser(null);
          if (hint) setPrefillLoginIdentifier(hint);
          setAuthSessionNotice('Your session expired. Please sign in to continue.');
          setAuthMode('login');
          setCurrentPage((prev) => (prev === 'dashboard' || prev === 'admin' ? 'auth' : prev));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authSessionToken]);

  // Reusable live wallet + virtual account + transaction history refresh helper
  const refreshWalletAccount = useCallback(
    async (forceSync = false) => {
      if (!activeUser?.isVerified) return null;
      if (forceSync) setIsRefreshingWallet(true);
      try {
        const res = forceSync
          ? await apiFetch('/api/paystack/sync', {
              method: 'POST',
              tokenOverride: authSessionToken ?? undefined,
            })
          : await apiFetch('/api/portal/account', {
              method: 'GET',
              tokenOverride: authSessionToken ?? undefined,
            });
        if (!res.ok) return null;
        const data = (await res.json().catch(() => null)) as {
          user?: {
            id?: string;
            name?: string;
            hasTransactionPin?: boolean;
            gender?: '' | 'Male' | 'Female';
            dateOfBirth?: string;
            state?: string;
            lga?: string;
            passportUrl?: string;
            passportStoragePath?: string;
          };
          walletBalance?: number;
          virtualAccounts?: VirtualAccount[];
          transactions?: WalletTransaction[];
          newlyCreditedCount?: number;
          newlyCreditedAmount?: number;
          sync?: { newlyCreditedCount?: number; newlyCreditedAmount?: number };
        } | null;
        if (!data) return null;

        if (typeof data.user?.hasTransactionPin === 'boolean') {
          setHasTransactionPin(data.user.hasTransactionPin);
        }
        if (data.user) {
          const u = data.user;
          setActiveUser((prev) =>
            prev
              ? {
                  ...prev,
                  ...(u.id ? { id: u.id } : {}),
                  ...(u.name ? { name: u.name } : {}),
                  ...(u.gender !== undefined ? { gender: u.gender } : {}),
                  ...(u.dateOfBirth !== undefined ? { dateOfBirth: u.dateOfBirth } : {}),
                  ...(u.state !== undefined ? { state: u.state } : {}),
                  ...(u.lga !== undefined ? { lga: u.lga } : {}),
                  ...(u.passportUrl !== undefined ? { passportUrl: u.passportUrl } : {}),
                  ...(u.passportStoragePath !== undefined
                    ? { passportStoragePath: u.passportStoragePath }
                    : {}),
                }
              : prev
          );
        }
        if (typeof data.walletBalance === 'number') {
          setWalletBalance(data.walletBalance);
        }
        if (Array.isArray(data.virtualAccounts)) {
          setVirtualAccounts(data.virtualAccounts.slice(0, 1));
        }
        if (Array.isArray(data.transactions)) {
          setTransactions(data.transactions);
        }
        setWalletHydrated(true);

        const newlyCreditedCount =
          typeof data.newlyCreditedCount === 'number'
            ? data.newlyCreditedCount
            : data.sync?.newlyCreditedCount ?? 0;
        const newlyCreditedAmount =
          typeof data.newlyCreditedAmount === 'number'
            ? data.newlyCreditedAmount
            : data.sync?.newlyCreditedAmount ?? 0;

        return {
          walletBalance: typeof data.walletBalance === 'number' ? data.walletBalance : 0,
          newlyCreditedCount,
          newlyCreditedAmount,
        };
      } catch {
        return null;
      } finally {
        if (forceSync) setIsRefreshingWallet(false);
      }
    },
    [activeUser?.isVerified, authSessionToken]
  );

  // Auto-verify Paystack redirect callback (?reference=... or ?trxref=...) or pending checkout ref and open official receipt
  useEffect(() => {
    if (typeof window === 'undefined' || !activeUser?.isVerified) return;
    const params = new URLSearchParams(window.location.search);
    const refFromUrl = (params.get('reference') || params.get('trxref') || '').trim();
    let pendingStorageRef = '';
    try {
      pendingStorageRef = (window.sessionStorage.getItem('3xhub_pending_paystack_ref') || '').trim();
    } catch {
      pendingStorageRef = '';
    }

    const targetRef = refFromUrl || pendingStorageRef;
    if (!targetRef || !/^[A-Za-z0-9_-]{6,80}$/.test(targetRef)) return;

    if (refFromUrl) {
      // Clean callback query params from URL immediately so page reload does not re-trigger
      window.history.replaceState({}, '', '/dashboard');
    }

    let cancelled = false;
    apiFetch(`/api/paystack/verify?reference=${encodeURIComponent(targetRef)}`, {
      method: 'GET',
      tokenOverride: authSessionToken ?? undefined,
    })
      .then((r) => r.json().catch(() => null))
      .then((data) => {
        if (cancelled || !data?.verified) return;
        try {
          window.sessionStorage.removeItem('3xhub_pending_paystack_ref');
        } catch {
          // ignore storage restrictions
        }

        const paidAmount = Number(data.amountPaid || 0);
        const verifiedRef = String(data.reference || targetRef);
        const paymentMethod = String(data.paymentMethod || 'PAYSTACK_CHECKOUT');
        const channel = String(data.channel || 'CHECKOUT');

        if (paidAmount > 0) {
          handleCreditWallet({
            amount: paidAmount,
            reference: verifiedRef,
            method: paymentMethod,
            walletBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
            transaction: data.transaction || null,
          });
        } else if (typeof data.walletBalance === 'number') {
          setWalletBalance(data.walletBalance);
        }

        void refreshWalletAccount(false);

        const nextReceipt: PaystackReceiptData = {
          reference: verifiedRef,
          amountPaid: paidAmount,
          paymentMethod,
          channel,
          paidOn: String(data.paidOn || new Date().toISOString()),
          customerName: String(data.customerName || activeUser.name),
          customerEmail: String(data.customerEmail || activeUser.email),
          walletBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
        };
        setPaystackReceipt(nextReceipt);
        showTransactionSuccess({
          title: 'Transaction Successful!',
          message: `Your 3XHUB wallet has been credited with ₦${paidAmount.toLocaleString()}.`,
          reference: verifiedRef,
          amount: paidAmount,
          serviceId: 'wallet_funding',
          serviceName: '3XHUB Wallet Funding',
          theme: 'emerald',
          statusLabel: 'Credited',
          dateLabel: new Date(nextReceipt.paidOn).toLocaleString(),
          details: [
            { label: 'Payment Method', value: paymentMethod },
            { label: 'Channel', value: channel },
            ...(typeof data.walletBalance === 'number'
              ? [{ label: 'New Balance', value: `₦${data.walletBalance.toLocaleString()}` }]
              : []),
          ],
          primaryButtonLabel: 'View Receipt',
          secondaryButtonLabel: 'Fund Again',
          onPrimaryAction: () => {
            setIsPaystackOpen(true);
          },
          onSecondaryAction: () => {
            setPaystackReceipt(null);
            setIsPaystackOpen(true);
          },
        });
      })
      .catch(() => null);

    return () => {
      cancelled = true;
    };
  }, [authSessionToken, activeUser?.isVerified, activeUser?.name, activeUser?.email, refreshWalletAccount]);

  // Real-time Firestore listener (backed by IndexedDB offline cache) for instant wallet balance & transaction history across refreshes/offline
  useEffect(() => {
    if (!activeUser?.isVerified || !activeUser.id) return;
    const unsubscribe = subscribeToPortalWallet(
      activeUser.id,
      (snapshot) => {
        if (typeof snapshot.walletBalance === 'number') {
          setWalletBalance(snapshot.walletBalance);
        }
        if (snapshot.transactions && snapshot.transactions.length > 0) {
          setTransactions(
            snapshot.transactions.map((t) => ({
              id: t.id,
              reference: t.reference,
              type: t.type,
              description: t.description,
              amount: t.amount,
              status: t.status,
              timestamp: t.timestamp,
            }))
          );
        }
        setWalletHydrated(true);
      },
      () => {
        setWalletHydrated(true);
      }
    );
    return () => {
      unsubscribe();
    };
  }, [activeUser?.isVerified, activeUser?.id]);

  // Hydrate live server-backed wallet balance, virtual accounts & transactions for signed-in user
  useEffect(() => {
    if (!activeUser?.isVerified) return;
    void refreshWalletAccount(false);
  }, [authSessionToken, activeUser?.isVerified, refreshWalletAccount]);

  // Fetch active Admin announcements ONCE per session on dashboard load (no polling flood)
  const announcementsFetchedRef = useRef(false);
  useEffect(() => {
    if (currentPage !== 'dashboard' || announcementsFetchedRef.current) return;
    announcementsFetchedRef.current = true;
    let cancelled = false;

    fetch('/api/announcements/active')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.announcements)) {
          setAnnouncements(data.announcements);
        }
      })
      .catch(() => null);

    return () => {
      cancelled = true;
    };
  }, [currentPage]);

  const handleCopyText = (text: string) => {
    void copyTextToClipboard(text);
    setCopiedAcc(text);
    window.setTimeout(() => setCopiedAcc(null), 1800);
  };

  const handleNavigateAuth = (mode: 'signup' | 'login' = 'signup', service?: string) => {
    setIsPageLoading(true);
    if (activeUser?.isVerified) {
      setActiveDashboardService(null);
      setCurrentPage(isAdminRole(activeUser.role) ? 'admin' : 'dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setAuthMode(mode);
    setSelectedService(service);
    setCurrentPage('auth');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAuthSuccess = (user: {
    name: string;
    username?: string;
    email: string;
    phone?: string;
    uid?: string;
    role?: 'user' | 'super_admin' | 'admin_1';
    accessToken?: string | null;
    isVerified?: boolean;
    sessionToken?: string | null;
  }) => {
    if (!user.isVerified) {
      setCurrentPage('auth');
      return;
    }
    setIsPageLoading(true);
    const resolvedRole: 'user' | 'super_admin' | 'admin_1' =
      user.role === 'super_admin' || user.role === 'admin_1' ? user.role : 'user';
    const verifiedProfile = {
      name: user.name,
      username: user.username,
      email: user.email,
      phone: user.phone,
      role: resolvedRole,
      isVerified: true,
    };
    setActiveUser(verifiedProfile);
    setAuthSessionNotice(null);
    const identifierHint = user.username || user.email;
    if (identifierHint) {
      setPrefillLoginIdentifier(identifierHint);
    }
    try {
      window.localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(verifiedProfile));
      if (identifierHint) {
        window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, identifierHint);
      }
    } catch {
      // ignore storage restrictions
    }
    if (user.sessionToken) {
      setStoredSessionToken(user.sessionToken);
    }
    setActiveDashboardService(null);
    setCurrentPage(isAdminRole(resolvedRole) ? 'admin' : 'dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReauthenticate = (reason?: string) => {
    const hint = activeUser?.username || activeUser?.email || loadStoredLastIdentifier();
    setIsPaystackOpen(false);
    try {
      if (hint) {
        window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, hint);
      }
      window.localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
    if (hint) {
      setPrefillLoginIdentifier(hint);
    }
    setStoredSessionToken(null);
    setActiveUser(null);
    setAuthMode('login');
    setAuthSessionNotice(reason || 'Please sign in to refresh your live 3X Hub session.');
    setCurrentPage('auth');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSignOutAll = async () => {
    void apiFetch('/api/auth/logout', {
      method: 'POST',
      skipAuthRetry: true,
    }).catch(() => null);
    try {
      await logout();
    } catch {
      // ignore if user was signed in locally
    }
    try {
      window.localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
    setStoredSessionToken(null);
    setFirebaseUser(null);
    setActiveUser(null);
    setWalletBalance(0);
    setVirtualAccounts([]);
    setTransactions([]);
    setActiveDashboardService(null);
    setCurrentPage('starter');
  };

  const handleCreditWallet = (payload: {
    amount: number;
    reference: string;
    method: string;
    walletBalance?: number;
    transaction?: WalletTransaction | null;
  }) => {
    const hasAuthoritativeBalance =
      typeof payload.walletBalance === 'number' && Number.isFinite(payload.walletBalance);
    if (hasAuthoritativeBalance) {
      setWalletBalance(payload.walletBalance as number);
    } else {
      void refreshWalletAccount(false);
    }

    if (payload.transaction) {
      const newTx = payload.transaction;
      setTransactions((prev) =>
        prev.some((t) => t.reference === newTx.reference) ? prev : [newTx, ...prev]
      );
    }

    if (firebaseUser && hasAuthoritativeBalance) {
      void recordWalletFunding(
        firebaseUser.uid,
        payload.walletBalance as number,
        payload.amount,
        payload.reference,
        payload.method
      ).catch((err) => {
        console.error('Failed to mirror wallet funding to Firestore user profile:', err);
      });
      void logAuditEvent({
        actorUid: firebaseUser.uid,
        actorEmail: activeUser?.email || firebaseUser.email || '',
        actorName: activeUser?.name || firebaseUser.displayName || '',
        actorRole: 'user',
        action: 'WALLET_FUND',
        targetId: payload.reference,
        referenceId: payload.reference,
        summary: `Funded wallet with ₦${Number(payload.amount || 0).toLocaleString('en-NG')} via ${payload.method}`,
        status: 'success',
      });
    }
  };

  useEffect(() => {
    const rawPdf = verifiedBiodata?.officialPdfBase64 || hubServiceResult?.officialPdfBase64 || null;
    if (rawPdf) {
      const blob = decodePdfBase64ToBlob(rawPdf);
      if (blob) {
        const url = URL.createObjectURL(blob);
        setInlineOfficialPdfUrl(url);
        return () => {
          URL.revokeObjectURL(url);
        };
      }
    }
    const fallbackUrl = getSafeExternalPdfUrl(
      verifiedBiodata?.pdfUrl || verifiedBiodata?.downloadURL || null
    );
    setInlineOfficialPdfUrl(fallbackUrl);
    return undefined;
  }, [
    verifiedBiodata?.officialPdfBase64,
    verifiedBiodata?.pdfUrl,
    verifiedBiodata?.downloadURL,
    hubServiceResult?.officialPdfBase64,
  ]);

  const openDashboardService = (serviceId: DashboardServiceId | null) => {
    if (serviceId) {
      const access = evaluateServiceAccess(serviceId, serviceControls, {
        uid: firebaseUser?.uid || activeUser?.username,
        email: activeUser?.email,
        isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
      });
      if (!access.visible) {
        return;
      }
      if (access.suspended) {
        const svcMeta = DASHBOARD_SERVICES.find((s) => s.id === serviceId);
        setSuspendedServiceNotice({
          label: svcMeta?.label || serviceId.replace(/_/g, ' ').toUpperCase(),
          reason: access.suspendMessage || access.suspendReason,
        });
        return;
      }
    }
    setActiveDashboardService(serviceId);
    setLookupOutput(null);
    setLookupIsError(false);
    setVerifiedBiodata(null);
    setHubServiceResult(null);
    setLookupInput('');
    if (serviceId === 'vtu_hub') {
      setVtuHubMode('orbit');
    }
    if (serviceId === 'buy_data') {
      setSelectedVtuModule('data');
      setVtuHubMode('module');
    }
    if (serviceId === 'buy_airtime') {
      setSelectedVtuModule('airtime');
      setVtuHubMode('module');
    }
    if (serviceId === 'nin') {
      setNinVerifyMethod('nin');
      setNinSlipType('premium_slip');
      setNinConsentChecked(false);
    }
    if (serviceId === 'bvn') {
      setBvnSlipType('full_details');
      setBvnConsentChecked(false);
    }
    if (serviceId === 'demo') {
      setDemoVersion('v2');
      setDemoFirstName('');
      setDemoLastName('');
      setDemoGender('');
      setDemoDob('');
      setDemoSlipType('premium');
    }
    if (serviceId === 'bvn_onboard') {
      setBvnOnboardForm(INITIAL_BVN_ONBOARD_FORM);
    }
    if (serviceId === 'newspaper_pub') {
      setNewspaperForm(INITIAL_NEWSPAPER_PUB_FORM);
    }
    if (serviceId === 'bvn_mod') {
      setBvnModForm(INITIAL_BVN_MOD_FORM);
    }
    if (serviceId === 'nin_mod') {
      setNinModForm(INITIAL_NIN_MOD_FORM);
    }
    if (serviceId === 'attestation') {
      setAttestationForm(INITIAL_ATTESTATION_FORM);
    }
    if (serviceId === 'kyb_cac') {
      setLumiIdForm({ ...INITIAL_LUMIID_FORM, toolType: 'cac_basic' });
    }
    if (serviceId === 'kyb_tin') {
      setLumiIdForm({ ...INITIAL_LUMIID_FORM, toolType: 'kyb_tin' });
    }
    if (serviceId === 'nuban_verify') {
      setLumiIdForm({ ...INITIAL_LUMIID_FORM, toolType: 'nuban_resolve' });
    }
    if (serviceId === 'biometrics_verify') {
      setLumiIdForm({ ...INITIAL_LUMIID_FORM, toolType: 'face_match' });
    }
    if (serviceId === 'verifications') {
      setHistoryFilter('services');
    } else if (serviceId === 'transaction_history') {
      setHistoryFilter('all');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeServiceConfig = activeDashboardService
    ? DASHBOARD_SERVICES.find((s) => s.id === activeDashboardService) || null
    : null;

  useEffect(() => {
    setGlobalSuccessDefaults({
      activeServiceId: activeServiceConfig?.id,
      activeServiceName: activeServiceConfig?.label,
      customerName: activeUser?.name,
      authSessionToken,
      onBackToHome: () => {
        openDashboardService(null);
      },
    });
  }, [
    setGlobalSuccessDefaults,
    activeServiceConfig?.id,
    activeServiceConfig?.label,
    activeUser?.name,
    authSessionToken,
  ]);

  const NIN_SLIP_CONFIG: Record<NinSlipType, { label: string; fee: number }> = {
    information_slip: { label: 'Basic slip', fee: liveVerifyPricing.ninBasic },
    basic_slip: { label: 'Basic slip', fee: liveVerifyPricing.ninBasic },
    regular_slip: { label: 'Regular slip', fee: liveVerifyPricing.ninRegular },
    standard_slip: { label: 'Standard slip', fee: liveVerifyPricing.ninStandard },
    premium_slip: { label: 'Premium slip', fee: liveVerifyPricing.ninPremium },
    vnin_slip: { label: 'VNIN slip', fee: liveVerifyPricing.ninVnin },
  };

  const getActiveServiceFee = (service: DashboardServiceItem | null): number => {
    if (!service) return 0;
    if (service.id === 'nin') {
      return NIN_SLIP_CONFIG[ninSlipType]?.fee ?? service.fee;
    }
    if (service.id === 'bvn') {
      return bvnSlipType === 'premium'
        ? liveVerifyPricing.bvnPremium
        : liveVerifyPricing.bvnFullDetails;
    }
    if (service.id === 'bvn_retrieve') {
      return liveVerifyPricing.bvnRetrieval;
    }
    if (service.id === 'demo') {
      return 250;
    }
    if (service.id === 'bvn_onboard') {
      return BVN_ONBOARD_FEE;
    }
    if (service.id === 'newspaper_pub') {
      return getNewspaperPubMeta(newspaperForm.publicationType).fee;
    }
    if (service.id === 'bvn_mod') {
      return getBvnModFee();
    }
    if (service.id === 'nin_mod') {
      return getNinModFee(ninModForm.tab, ninModForm.affidavitOption);
    }
    if (service.id === 'attestation') {
      return ATTESTATION_FEE;
    }
    if (
      service.id === 'kyb_cac' ||
      service.id === 'kyb_tin' ||
      service.id === 'nuban_verify' ||
      service.id === 'biometrics_verify'
    ) {
      return LUMIID_TOOL_PRICING[lumiIdForm.toolType].fee;
    }
    if (service.id === 'buy_data') {
      const planFees: Record<string, number> = {
        '500MB SME (30 Days) - ₦140': 140,
        '1GB SME (30 Days) - ₦260': 260,
        '2GB SME (30 Days) - ₦520': 520,
        '5GB Corporate Gifting (30 Days) - ₦1,300': 1300,
      };
      return planFees[vtuPlan] ?? service.fee;
    }
    if (service.id === 'buy_airtime') {
      const parsed = Math.round(Number(vtuAirtimeAmount));
      return Number.isFinite(parsed) && parsed > 0 ? parsed : service.fee;
    }
    return service.fee;
  };

  const effectiveServiceFee = getActiveServiceFee(activeServiceConfig);

  const handleExecuteService = () => {
    if (!activeServiceConfig || submittingService) return;
    const fee = effectiveServiceFee;
    const trimmedInput = lookupInput.trim();
    const isLumiIdSuite =
      activeServiceConfig.id === 'kyb_cac' ||
      activeServiceConfig.id === 'kyb_tin' ||
      activeServiceConfig.id === 'nuban_verify' ||
      activeServiceConfig.id === 'biometrics_verify';
    const isIdentityLookup =
      activeServiceConfig.id === 'nin' ||
      activeServiceConfig.id === 'bvn' ||
      activeServiceConfig.id === 'nin_validation' ||
      isLumiIdSuite;
    const isVtuService =
      activeServiceConfig.id === 'buy_data' || activeServiceConfig.id === 'buy_airtime';

    if (walletBalance < fee) {
      setLookupIsError(true);
      setVerifiedBiodata(null);
      setLookupOutput(
        `Insufficient wallet balance (Required: ₦${fee.toLocaleString()}). Please fund via Paystack.`
      );
      return;
    }

    let summaryLabel = activeServiceConfig.label;
    let summaryTarget = trimmedInput;

    if (isIdentityLookup) {
      const cleanedDigits = trimmedInput.replace(/\s+/g, '');
      summaryTarget = cleanedDigits;
      if (activeServiceConfig.id === 'nin') {
        if (ninVerifyMethod === 'phone') {
          const normalizedPhone = normalizeNigerianPhone(trimmedInput);
          if (!isValidNigerianPhone(normalizedPhone)) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput(
              'Please enter a valid 11-digit Nigerian Phone Number (e.g. 08012345678 or +2348012345678).'
            );
            return;
          }
          summaryTarget = normalizedPhone;
        } else {
          const normalizedNin = normalizeNinNumber(trimmedInput);
          if (!isValidNinNumber(normalizedNin)) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please enter a valid 11-digit NIN Number.');
            return;
          }
          summaryTarget = normalizedNin;
        }
        if (!ninConsentChecked) {
          setLookupIsError(true);
          setVerifiedBiodata(null);
          setLookupOutput(
            'Please check the consent box confirming you have data subject permission before verifying.'
          );
          return;
        }
        const selectedSlipLabel =
          NIN_SLIP_CONFIG[ninSlipType]?.label || 'NIN Verification';
        summaryLabel = `NIN Verification (${selectedSlipLabel} · ${ninVerifyMethod === 'phone' ? 'By Phone' : 'By NIN'})`;
      } else if (activeServiceConfig.id === 'bvn') {
        const normalizedBvn = normalizeBvnNumber(trimmedInput);
        if (!isValidBvnNumber(normalizedBvn)) {
          setLookupIsError(true);
          setVerifiedBiodata(null);
          setLookupOutput('Please enter a valid 11-digit BVN Number.');
          return;
        }
        summaryTarget = normalizedBvn;
        if (!bvnConsentChecked) {
          setLookupIsError(true);
          setVerifiedBiodata(null);
          setLookupOutput(
            'Please check the consent box confirming you have data subject permission before verifying.'
          );
          return;
        }
        const bvnSlipMeta = VERIFYPLATFORM_BVN_SLIP_MAP[bvnSlipType];
        summaryLabel = `BVN Verification (${bvnSlipMeta?.label || 'Full details slip'})`;
      } else if (isLumiIdSuite) {
        const toolMeta = LUMIID_TOOL_PRICING[lumiIdForm.toolType];
        summaryLabel = toolMeta.label;
        if (!lumiIdForm.consentAcknowledged) {
          setLookupIsError(true);
          setVerifiedBiodata(null);
          setLookupOutput('Please check the consent box confirming lawful authorization before verifying.');
          return;
        }
        if (lumiIdForm.toolType === 'cac_basic' || lumiIdForm.toolType === 'cac_premium') {
          const rc = lumiIdForm.rcNumber.trim().toUpperCase();
          if (rc.length < 3 || !/^[A-Z0-9-]+$/.test(rc)) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please enter a valid CAC RC / BN / IT registration number.');
            return;
          }
          summaryTarget = rc;
        } else if (lumiIdForm.toolType === 'kyb_tin') {
          const tin = lumiIdForm.tinNumber.trim();
          if (tin.length < 6 || !/^[0-9-]+$/.test(tin)) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please enter a valid Tax Identification Number (TIN).');
            return;
          }
          summaryTarget = tin;
        } else if (lumiIdForm.toolType === 'nuban_resolve' || lumiIdForm.toolType === 'nuban_banks') {
          const acct = lumiIdForm.accountNumber.replace(/\D/g, '').trim();
          if (!/^\d{10}$/.test(acct)) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please enter a valid 10-digit NUBAN account number.');
            return;
          }
          summaryTarget =
            lumiIdForm.toolType === 'nuban_resolve' ? `${acct} (${lumiIdForm.bankCode})` : acct;
        } else if (lumiIdForm.toolType === 'face_match') {
          if (!lumiIdForm.selfiePhoto || !lumiIdForm.referencePhoto) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please upload or capture both the Live Selfie and ID Portrait photo.');
            return;
          }
          summaryTarget = '1:1 Face Match';
        } else if (lumiIdForm.toolType === 'liveness') {
          if (!lumiIdForm.selfiePhoto) {
            setLookupIsError(true);
            setVerifiedBiodata(null);
            setLookupOutput('Please upload or capture a Live Face Selfie for Liveness Detection.');
            return;
          }
          summaryTarget = 'Passive Liveness Check';
        }
      } else if (!/^\d{11}$/.test(cleanedDigits)) {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter a valid 11-digit NIN number.');
        return;
      }
    } else if (activeServiceConfig.id === 'demo') {
      const cleanFirst = demoFirstName.trim();
      const cleanLast = demoLastName.trim();
      const cleanDob = demoDob.trim();
      if (cleanFirst.length < 2) {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter a valid First Name.');
        return;
      }
      if (cleanLast.length < 2) {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter a valid Last Name.');
        return;
      }
      if (demoGender !== 'Male' && demoGender !== 'Female') {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please select Gender (Male or Female).');
        return;
      }
      const dobMatch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(cleanDob);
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
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter Date of Birth in DD-MM-YYYY format (e.g. 01-01-1990).');
        return;
      }
      const selectedSlip =
        DEMO_SLIP_OPTIONS.find((s) => s.id === demoSlipType) || DEMO_SLIP_OPTIONS[0];
      summaryLabel = `Demographic Search (${demoVersion.toUpperCase()} · ${selectedSlip.label})`;
      summaryTarget = `${cleanFirst} ${cleanLast} • ${demoGender} • ${cleanDob}`;
    } else if (activeServiceConfig.id === 'bvn_onboard') {
      const f = bvnOnboardForm;
      const fail = (msg: string) => {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput(msg);
      };
      if (f.agentLocation.trim().length < 2) {
        fail('Please enter the Agent Location (e.g. Lagos).');
        return;
      }
      if (!/^\d{11}$/.test(f.agentBvn.trim())) {
        fail('Please enter a valid 11-digit Agent BVN.');
        return;
      }
      if (!/^\d{10}$/.test(f.accountNumber.trim())) {
        fail('Please enter a valid 10-digit Bank Account Number.');
        return;
      }
      if (f.bankName.trim().length < 2) {
        fail('Please enter the Bank Name (e.g. GTBank).');
        return;
      }
      if (f.accountName.trim().length < 2) {
        fail('Please enter the Full Account Holder Name.');
        return;
      }
      if (f.firstName.trim().length < 2 || f.lastName.trim().length < 2) {
        fail('Please enter both First Name and Last Name.');
        return;
      }
      if (!f.dateOfBirth.trim()) {
        fail('Please select the Date of Birth.');
        return;
      }
      if (!/^\d{11}$/.test(f.nin.trim())) {
        fail('Please enter a valid 11-digit NIN.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) {
        fail('Please enter a valid Email address.');
        return;
      }
      if (
        f.alternativeEmail.trim() &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.alternativeEmail.trim())
      ) {
        fail('Alternative Email format is invalid.');
        return;
      }
      if (!/^\+?\d{10,15}$/.test(f.phone.trim())) {
        fail('Please enter a valid Phone number (e.g. 08012345678).');
        return;
      }
      if (f.alternativePhone.trim() && !/^\+?\d{10,15}$/.test(f.alternativePhone.trim())) {
        fail('Alternative Phone format is invalid.');
        return;
      }
      if (f.address.trim().length < 4) {
        fail('Please enter the Full Address.');
        return;
      }
      if (!f.state.trim()) {
        fail('Please select a State.');
        return;
      }
      if (f.lga.trim().length < 2) {
        fail('Please enter the LGA.');
        return;
      }
      if (!f.geoPoliticalZone.trim()) {
        fail('Please select a Geo-Political Zone.');
        return;
      }
      summaryLabel = 'BVN Licence — Agent Onboarding';
      summaryTarget = `${f.firstName.trim()} ${f.lastName.trim()} • NIN ${f.nin.trim()}`;
    } else if (activeServiceConfig.id === 'newspaper_pub') {
      const f = newspaperForm;
      const fail = (msg: string) => {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput(msg);
      };
      if (f.newFirstName.trim().length < 2 || f.newSurname.trim().length < 2) {
        fail('Please enter both First Name and Surname under New Details.');
        return;
      }
      if (!f.newDateOfBirth.trim()) {
        fail('Please select Date of Birth under New Details.');
        return;
      }
      if (f.oldFirstName.trim().length < 2 || f.oldSurname.trim().length < 2) {
        fail('Please enter both First Name and Surname under Old Details.');
        return;
      }
      if (!f.oldDateOfBirth.trim()) {
        fail('Please select Date of Birth under Old Details.');
        return;
      }
      if (f.address.trim().length < 4) {
        fail('Please enter the Residential Address.');
        return;
      }
      if (f.reasons.trim().length < 5) {
        fail('Please state the reason for this publication.');
        return;
      }
      const pubMeta = getNewspaperPubMeta(f.publicationType);
      summaryLabel = `Newspaper Publication (${pubMeta.label})`;
      summaryTarget = `${f.oldFirstName.trim()} ${f.oldSurname.trim()} → ${f.newFirstName.trim()} ${f.newSurname.trim()}`;
    } else if (activeServiceConfig.id === 'bvn_mod') {
      const f = bvnModForm;
      const fail = (msg: string) => {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput(msg);
      };
      if (!/^\d{11}$/.test(f.bvn.trim())) {
        fail('Please enter a valid 11-digit BVN Number.');
        return;
      }
      if (!/^\d{11}$/.test(f.nin.trim())) {
        fail('Please enter a valid 11-digit NIN Number.');
        return;
      }
      if (f.institution !== 'Agency') {
        fail('Only Agency is currently active for BVN Modification.');
        return;
      }
      if (f.modificationType === 'name') {
        if (f.newFirstName.trim().length < 2 || f.newLastName.trim().length < 2) {
          fail('Please enter both New First Name and New Last Name.');
          return;
        }
      } else if (f.modificationType === 'dob') {
        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(f.newDateOfBirth.trim());
        const d = m ? Number(m[1]) : 0;
        const mo = m ? Number(m[2]) : 0;
        const y = m ? Number(m[3]) : 0;
        if (!m || d < 1 || d > 31 || mo < 1 || mo > 12 || y < 1900 || y > new Date().getFullYear()) {
          fail('Please enter New Date of Birth in DD-MM-YYYY format (e.g. 15-06-1990).');
          return;
        }
      } else if (f.modificationType === 'phone') {
        if (!/^\d{11}$/.test(f.newPhoneNumber.trim())) {
          fail('Please enter a valid 11-digit New Phone Number (e.g. 08012345678).');
          return;
        }
      } else if (f.modificationType === 'address') {
        if (f.newResidentialAddress.trim().length < 5) {
          fail('Please enter the New Residential Address.');
          return;
        }
      } else if (f.modificationType === 'gender') {
        if (f.correctGender !== 'Male' && f.correctGender !== 'Female') {
          fail('Please select the Correct Gender (Male or Female).');
          return;
        }
      }
      if (!f.ninSlip?.dataUrl) {
        fail('Please upload your NIN Slip image.');
        return;
      }
      const modLabel = getBvnModTypeLabel(f.modificationType);
      summaryLabel = `BVN ${modLabel} Modification`;
      summaryTarget = `BVN ${f.bvn.trim()} • ${f.institution}`;
    } else if (activeServiceConfig.id === 'nin_mod') {
      const f = ninModForm;
      const fail = (msg: string) => {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput(msg);
      };
      if (!/^\d{11}$/.test(f.nin.trim())) {
        fail('Please enter a valid 11-digit NIN.');
        return;
      }
      if (f.tab === 'dob_5yr' || f.tab === 'dob_10yr') {
        if (f.dobFirstName.trim().length < 2 || f.dobSurname.trim().length < 2) {
          fail('Please enter both First Name and Surname.');
          return;
        }
        if (!f.oldDateOfBirth.trim() || !f.newDateOfBirth.trim()) {
          fail('Please select both Old Date of Birth and New Date of Birth.');
          return;
        }
        if (f.oldDateOfBirth.trim() === f.newDateOfBirth.trim()) {
          fail('New Date of Birth must be different from Old Date of Birth.');
          return;
        }
        if (!f.fullShoulderPhoto?.dataUrl) {
          fail('Please upload your Full Shoulder Picture.');
          return;
        }
      } else if (f.tab === 'name') {
        if (f.oldFirstName.trim().length < 2 || f.oldSurname.trim().length < 2) {
          fail('Please enter Old First Name and Old Surname.');
          return;
        }
        if (f.newFirstName.trim().length < 2 || f.newSurname.trim().length < 2) {
          fail('Please enter New First Name and New Surname.');
          return;
        }
        if (!f.fullShoulderPhoto?.dataUrl) {
          fail('Please upload your Full Shoulder Picture.');
          return;
        }
      } else if (f.tab === 'gender') {
        if (f.correctGender !== 'Male' && f.correctGender !== 'Female') {
          fail('Please select the Correct Gender (Male or Female).');
          return;
        }
      } else if (f.tab === 'phone') {
        if (!/^0[789][01]\d{8}$/.test(f.newPhoneNumber.trim())) {
          fail('Please enter a valid 11-digit Nigerian New Phone Number (e.g. 08012345678).');
          return;
        }
      } else if (f.tab === 'address') {
        if (f.newAddress.trim().length < 5) {
          fail('Please enter the New Residential Address.');
          return;
        }
        if (f.addressState.trim().length < 2 || f.addressLga.trim().length < 2) {
          fail('Please enter both State and LGA for the new address.');
          return;
        }
        if (!f.addressDocument?.dataUrl) {
          fail('Please upload a Utility Bill, Residential Document, or Court Order.');
          return;
        }
      }
      const ninMeta = getNinModMeta(f.tab, f.affidavitOption);
      summaryLabel = `NIN Modification — ${ninMeta.shortLabel}`;
      summaryTarget = `NIN ${f.nin.trim()}`;
    } else if (activeServiceConfig.id === 'attestation') {
      const f = attestationForm;
      const fail = (msg: string) => {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput(msg);
      };
      if (!f.title.trim() || f.lastName.trim().length < 2 || f.firstName.trim().length < 2) {
        fail('Please complete Title, Last Name, and First Name under Personal Details.');
        return;
      }
      if (!/^\d{11}$/.test(f.nin.trim())) {
        fail('Please enter a valid 11-digit NIN.');
        return;
      }
      if (!/^\+?\d{10,15}$/.test(f.phoneNumber.trim())) {
        fail('Please enter a valid Phone Number.');
        return;
      }
      if ((f.gender !== 'Male' && f.gender !== 'Female') || !f.maritalStatus.trim() || !f.dateOfBirth.trim()) {
        fail('Please select Gender, Marital Status, and Date of Birth.');
        return;
      }
      if (!f.facePhoto?.dataUrl) {
        fail('Please upload a clear picture of your face before submitting.');
        return;
      }
      if (
        f.residenceTown.trim().length < 2 ||
        f.residenceCity.trim().length < 2 ||
        !f.residenceState.trim() ||
        f.residenceLga.trim().length < 2 ||
        f.fullAddress.trim().length < 5
      ) {
        fail('Please complete all required Residence Details.');
        return;
      }
      if (!f.originState.trim() || f.originLga.trim().length < 2) {
        fail('Please complete State of Origin and LGA.');
        return;
      }
      if (!f.birthState.trim() || f.birthLga.trim().length < 2 || f.birthCity.trim().length < 2) {
        fail('Please complete Place of Birth (State, LGA, and City).');
        return;
      }
      if (
        f.fatherSurname.trim().length < 2 ||
        f.fatherFirstName.trim().length < 2 ||
        !f.fatherStateOfOrigin.trim() ||
        f.fatherLga.trim().length < 2 ||
        f.fatherTown.trim().length < 2
      ) {
        fail("Please complete all required Father's Details.");
        return;
      }
      if (
        f.motherSurname.trim().length < 2 ||
        f.motherFirstName.trim().length < 2 ||
        !f.motherStateOfOrigin.trim() ||
        f.motherLga.trim().length < 2 ||
        f.motherTown.trim().length < 2 ||
        f.motherMaidenName.trim().length < 2
      ) {
        fail("Please complete all required Mother's Details (including Maiden Name).");
        return;
      }
      summaryLabel = 'NPC Birth Attestation';
      summaryTarget = `${f.title} ${f.firstName.trim()} ${f.lastName.trim()} • NIN ${f.nin.trim()}`;
    } else if (isVtuService) {
      const cleanedPhone = trimmedInput.replace(/[\s-]/g, '');
      if (!/^(0|\+?234)[789][01]\d{8}$/.test(cleanedPhone)) {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter a valid 11-digit Nigerian phone number (e.g. 08034567890).');
        return;
      }
      if (activeServiceConfig.id === 'buy_airtime' && (fee < 50 || fee > 50000)) {
        setLookupIsError(true);
        setVerifiedBiodata(null);
        setLookupOutput('Please enter a valid airtime amount between ₦50 and ₦50,000.');
        return;
      }
      summaryLabel = `${vtuNetwork} ${activeServiceConfig.id === 'buy_data' ? 'Data Bundle' : 'Airtime'}`;
      summaryTarget = cleanedPhone;
    } else if (trimmedInput.length < 3) {
      setLookupIsError(true);
      setVerifiedBiodata(null);
      setLookupOutput(`Please enter the required ${activeServiceConfig.inputLabel.toLowerCase()} before submitting.`);
      return;
    }

    // All validations passed — require 4-digit Transaction PIN before executing
    setLookupIsError(false);
    setLookupOutput(null);
    setPinModalError(null);
    setPinModalMode('authorize');
    setPendingPinSummary({
      serviceLabel: summaryLabel,
      targetSummary: summaryTarget,
      amountFee: fee,
    });
    setIsPinModalOpen(true);
  };

  const executeServiceWithPin = async (transactionPin: string) => {
    if (!activeServiceConfig || submittingService) return;
    const fee = effectiveServiceFee;
    const trimmedInput = lookupInput.trim();
    const isLumiIdSuite =
      activeServiceConfig.id === 'kyb_cac' ||
      activeServiceConfig.id === 'kyb_tin' ||
      activeServiceConfig.id === 'nuban_verify' ||
      activeServiceConfig.id === 'biometrics_verify';
    const isIdentityLookup =
      activeServiceConfig.id === 'nin' ||
      activeServiceConfig.id === 'bvn' ||
      activeServiceConfig.id === 'nin_validation' ||
      isLumiIdSuite;
    const isVtuService =
      activeServiceConfig.id === 'buy_data' || activeServiceConfig.id === 'buy_airtime';

    const handlePinErrorResponse = (code?: string, errorMsg?: string): boolean => {
      if (code === 'PIN_NOT_SET') {
        setHasTransactionPin(false);
        setPinModalError(errorMsg || 'Please create your 4-digit Transaction PIN to continue.');
        return true;
      }
      if (code === 'PIN_INVALID' || code === 'PIN_REQUIRED' || code === 'PIN_LOCKED') {
        setPinModalError(errorMsg || 'Incorrect 4-digit Transaction PIN. Please try again.');
        return true;
      }
      return false;
    };

    if (isIdentityLookup) {
      const cleanedDigits =
        activeServiceConfig.id === 'nin'
          ? ninVerifyMethod === 'phone'
            ? normalizeNigerianPhone(trimmedInput)
            : normalizeNinNumber(trimmedInput)
          : activeServiceConfig.id === 'bvn'
            ? normalizeBvnNumber(trimmedInput)
            : trimmedInput.replace(/\s+/g, '');

      setSubmittingService(true);
      setPinModalError(null);
      setLookupIsError(false);
      setVerifiedBiodata(null);
      setLookupOutput(null);

      try {
        const res = await apiFetch('/api/identity/verify', {
          method: 'POST',
          tokenOverride: authSessionToken ?? undefined,
          body: JSON.stringify(
            activeServiceConfig.id === 'nin'
              ? {
                  type: 'nin',
                  method: ninVerifyMethod,
                  slipType: ninSlipType,
                  value: cleanedDigits,
                  consentAcknowledged: ninConsentChecked,
                  transactionPin,
                }
              : activeServiceConfig.id === 'bvn'
                ? {
                    type: 'bvn',
                    method: 'bvn',
                    bvnSlipType,
                    value: cleanedDigits,
                    consentAcknowledged: bvnConsentChecked,
                    transactionPin,
                  }
                : isLumiIdSuite
                  ? {
                      type: lumiIdForm.toolType,
                      rcNumber: lumiIdForm.rcNumber.trim().toUpperCase(),
                      businessName: lumiIdForm.businessName.trim(),
                      tinNumber: lumiIdForm.tinNumber.trim(),
                      accountNumber: lumiIdForm.accountNumber.replace(/\D/g, '').trim(),
                      bankCode: lumiIdForm.bankCode,
                      selfiePhoto: lumiIdForm.selfiePhoto,
                      referencePhoto: lumiIdForm.referencePhoto,
                      consentAcknowledged: lumiIdForm.consentAcknowledged,
                      transactionPin,
                    }
                  : {
                      type: activeServiceConfig.id,
                      value: cleanedDigits,
                      transactionPin,
                    }
          ),
        });

        const data = (await res.json().catch(() => ({}))) as {
          verified?: boolean;
          refunded?: boolean;
          refundedAmount?: number;
          type?: VerifiedIdentitySlipData['identityType'];
          code?: string;
          reference?: string;
          maskedValue?: string;
          slipLabel?: string;
          method?: string;
          fee?: number;
          verifiedAt?: string;
          walletBalance?: number;
          transaction?: WalletTransaction | null;
          transactions?: WalletTransaction[];
          biodata?: {
            fullName: string | null;
            dateOfBirth: string | null;
            gender: string | null;
            phoneNumber: string | null;
            stateOfOrigin: string | null;
            address: string | null;
            photo?: string | null;
            trackingId?: string | null;
            residenceLga?: string | null;
            nin?: string | null;
            bvn?: string | null;
            companyName?: string | null;
            rcNumber?: string | null;
            companyStatus?: string | null;
            tinNumber?: string | null;
            accountName?: string | null;
            bankName?: string | null;
            possibleBanks?: string[];
            matchScore?: string | null;
            livenessStatus?: string | null;
          };
          officialPdfBase64?: string | null;
          pdfBase64?: string | null;
          pdf_base64?: string | null;
          slip_base64?: string | null;
          slip?: string | null;
          pdf?: string | null;
          pdfUrl?: string | null;
          pdf_url?: string | null;
          slip_url?: string | null;
          downloadURL?: string | null;
          hasOriginalPdf?: boolean;
          apiReference?: string | null;
          cloudRecord?: {
            docId?: string;
            downloadURL?: string;
            pdfUrl?: string;
            storagePath?: string;
            fileName?: string;
            hasOriginalPdf?: boolean;
            apiReference?: string;
          } | null;
          slipDetectedField?: string | null;
          slipMissingWarning?: boolean;
          providerTopLevelKeys?: string[];
          providerResponseKeys?: string[];
          user_data?: Record<string, string> | null;
          data?: { pdf_base64?: string | null; slip?: string | null; pdf_url?: string | null };
          result?: { pdf_base64?: string | null; slip?: string | null; pdf_url?: string | null };
          message?: string;
          error?: string;
          adminDebug?: AdminErrorDebugInfo | null;
        };

        if (!res.ok || !data.verified) {
          if (handlePinErrorResponse(data.code, data.error)) {
            return;
          }
          if (data.refunded) {
            if (typeof data.walletBalance === 'number') {
              setWalletBalance(data.walletBalance);
            }
            if (Array.isArray(data.transactions) && data.transactions.length > 0) {
              setTransactions((prev) => {
                const existingIds = new Set(prev.map((t) => t.id));
                const fresh = data.transactions!.filter((t) => !existingIds.has(t.id));
                return [...fresh, ...prev];
              });
            }
          }
          setIsPinModalOpen(false);
          setVerifiedBiodata(null);
          setHubServiceResult(null);
          setLookupIsError(true);
          const idSvcType: HubErrorServiceType =
            activeServiceConfig.id === 'nin'
              ? 'nin'
              : activeServiceConfig.id === 'bvn'
                ? 'bvn'
                : activeServiceConfig.id === 'nin_validation'
                  ? 'validation'
                  : 'lookup';
          const refundedAmt = data.refunded
            ? typeof data.refundedAmount === 'number'
              ? data.refundedAmount
              : fee
            : 0;
          const brandedErr = get3XHubErrorMessage(
            data.error || `HTTP ${res.status}`,
            idSvcType,
            refundedAmt
          );
          setLookupOutput(brandedErr.message);
          showTransactionError(
            data.error || `HTTP ${res.status}`,
            idSvcType,
            refundedAmt,
            () => {
              handleExecuteService();
            },
            data.adminDebug || null
          );
          return;
        }

        setIsPinModalOpen(false);
        setPinModalError(null);

        const ref = data.reference || '';
        const chargedFee = typeof data.fee === 'number' ? data.fee : fee;
        const hasAuthoritativeBalance =
          typeof data.walletBalance === 'number' && Number.isFinite(data.walletBalance);
        if (hasAuthoritativeBalance) {
          setWalletBalance(data.walletBalance as number);
        } else {
          void refreshWalletAccount(false);
        }
        setLookupIsError(false);
        setRecoveryRefreshSignal((n) => n + 1);

        // 1. Dynamically detect and normalize the slip (Base64 PDF or direct HTTPS PDF URL)
        const resolvedOfficialPdf =
          normalizePdfBase64String(data.pdfBase64) ||
          normalizePdfBase64String(data.officialPdfBase64) ||
          normalizePdfBase64String(data.pdf_base64) ||
          normalizePdfBase64String(data.slip_base64) ||
          normalizePdfBase64String(data.slip) ||
          normalizePdfBase64String(data.pdf) ||
          normalizePdfBase64String(data.data?.pdf_base64) ||
          normalizePdfBase64String(data.data?.slip) ||
          normalizePdfBase64String(data.result?.pdf_base64) ||
          null;
        const resolvedPdfUrl = getSafeExternalPdfUrl(
          data.pdfUrl || data.pdf_url || data.slip_url || data.data?.pdf_url || data.result?.pdf_url || null
        );
        const rawUserDataMap =
          data.user_data && typeof data.user_data === 'object' ? data.user_data : null;

        if (data.slipMissingWarning || ((activeServiceConfig.id === 'nin' || activeServiceConfig.id === 'bvn') && !resolvedOfficialPdf && !resolvedPdfUrl)) {
          console.warn(
            '[Verifyplatform Slip Debug] Verification succeeded without a PDF slip field. Returned keys:',
            data.providerResponseKeys || data.providerTopLevelKeys || []
          );
        }

        // 2. IMMEDIATELY display the slip & user_data in React state BEFORE any Firebase Storage background upload
        const verifiedIdentityType: VerifiedIdentitySlipData['identityType'] =
          data.type ||
          (isLumiIdSuite
            ? lumiIdForm.toolType
            : activeServiceConfig.id === 'bvn' || activeServiceConfig.id === 'nin_validation'
              ? activeServiceConfig.id
              : 'nin');

        setVerifiedBiodata({
          identityType: verifiedIdentityType,
          reference: ref,
          apiReference: data.apiReference || ref,
          maskedValue: data.maskedValue || cleanedDigits || ref,
          slipType: activeServiceConfig.id === 'nin' ? ninSlipType : undefined,
          bvnSlipType: activeServiceConfig.id === 'bvn' ? bvnSlipType : undefined,
          slipLabel: data.slipLabel,
          method: data.method,
          fee: chargedFee,
          verifiedAt:
            data.verifiedAt ||
            new Date().toLocaleString([], {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
          agentName: activeUser?.name || '3X Hub Agent',
          agentUsername: activeUser?.username,
          nin: data.biodata?.nin || null,
          bvn: data.biodata?.bvn || null,
          fullName: data.biodata?.fullName || null,
          dateOfBirth: data.biodata?.dateOfBirth || null,
          gender: data.biodata?.gender || null,
          phoneNumber: data.biodata?.phoneNumber || null,
          stateOfOrigin: data.biodata?.stateOfOrigin || null,
          address: data.biodata?.address || null,
          photo: data.biodata?.photo || null,
          trackingId: data.biodata?.trackingId || null,
          residenceLga: data.biodata?.residenceLga || null,
          companyName: data.biodata?.companyName || null,
          rcNumber: data.biodata?.rcNumber || null,
          companyStatus: data.biodata?.companyStatus || null,
          tinNumber: data.biodata?.tinNumber || null,
          accountName: data.biodata?.accountName || null,
          bankName: data.biodata?.bankName || null,
          possibleBanks: data.biodata?.possibleBanks,
          matchScore: data.biodata?.matchScore || null,
          livenessStatus: data.biodata?.livenessStatus || null,
          officialPdfBase64: resolvedOfficialPdf,
          pdfUrl: data.cloudRecord?.downloadURL || data.downloadURL || resolvedPdfUrl,
          downloadURL: data.cloudRecord?.downloadURL || data.downloadURL || null,
          hasOriginalPdf: Boolean(data.hasOriginalPdf || resolvedOfficialPdf || data.cloudRecord?.downloadURL || resolvedPdfUrl),
          rawUserData: rawUserDataMap,
          slipDetectedField: data.slipDetectedField || null,
          slipMissingWarning: Boolean(
            data.slipMissingWarning ||
              ((activeServiceConfig.id === 'nin' || activeServiceConfig.id === 'bvn') &&
                !resolvedOfficialPdf &&
                !resolvedPdfUrl)
          ),
          providerTopLevelKeys: data.providerTopLevelKeys,
          providerResponseKeys: data.providerResponseKeys,
        });
        setHubServiceResult(null);

        // 3. Always ensure BOTH clean PDF (downloadURL) AND verified portrait photo (photoDownloadURL) are permanently archived in Firebase Storage + Firestore via authenticated client session
        const serverArchivedUrl = data.cloudRecord?.downloadURL || data.downloadURL || null;
        const hasCloudPhotoUrl =
          typeof data.biodata?.photo === 'string' &&
          /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(
            data.biodata.photo
          );
        if (resolvedOfficialPdf && (!serverArchivedUrl || !hasCloudPhotoUrl)) {
          void (async () => {
            try {
              const storageUid =
                firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user';
              const ninSlipRecordTypeMap: Record<AuthenticNinSlipType, VerificationRecordType> = {
                basic_slip: 'NIN_BASIC',
                regular_slip: 'NIN_REGULAR',
                standard_slip: 'NIN_STANDARD',
                premium_slip: 'NIN_PREMIUM',
                vnin_slip: 'NIN_VNIN',
              };
              const recordType: VerificationRecordType =
                activeServiceConfig.id === 'bvn'
                  ? bvnSlipType === 'premium'
                    ? 'BVN_PREMIUM'
                    : 'BVN_FULL_DETAILS'
                  : activeServiceConfig.id === 'nin'
                    ? ninSlipRecordTypeMap[normalizeNinSlipType(ninSlipType)]
                    : 'VERIFICATION';

              const uploadRes = await uploadVerifiedSlipPdfToFirebaseStorage({
                userId: storageUid,
                reference: ref,
                apiReference: data.apiReference || ref,
                pdfBase64: resolvedOfficialPdf,
                photoBase64: data.biodata?.photo || null,
                type: recordType,
                bvn:
                  activeServiceConfig.id === 'bvn'
                    ? data.biodata?.bvn || cleanedDigits
                    : data.biodata?.bvn || null,
                nin:
                  activeServiceConfig.id === 'nin'
                    ? data.biodata?.nin || (ninVerifyMethod === 'nin' ? cleanedDigits : null)
                    : data.biodata?.nin || null,
                fullName:
                  data.biodata?.fullName ||
                  data.biodata?.companyName ||
                  data.biodata?.accountName ||
                  null,
                firstName:
                  (data.biodata as { firstName?: string | null } | undefined)?.firstName || null,
                lastName:
                  (data.biodata as { lastName?: string | null } | undefined)?.lastName || null,
                middleName:
                  (data.biodata as { middleName?: string | null } | undefined)?.middleName || null,
                dateOfBirth: data.biodata?.dateOfBirth || null,
                gender: data.biodata?.gender || null,
                phoneNumber: data.biodata?.phoneNumber || null,
                stateOfOrigin: data.biodata?.stateOfOrigin || null,
                address: data.biodata?.address || null,
                residenceLga: data.biodata?.residenceLga || null,
                trackingId: data.biodata?.trackingId || null,
                slipType:
                  activeServiceConfig.id === 'bvn'
                    ? bvnSlipType
                    : activeServiceConfig.id === 'nin'
                      ? ninSlipType
                      : activeServiceConfig.id,
                method:
                  activeServiceConfig.id === 'bvn'
                    ? 'bvn'
                    : activeServiceConfig.id === 'nin'
                      ? ninVerifyMethod
                      : data.method || null,
                fileName: buildBrandedPdfFilename(
                  data.biodata?.fullName ||
                    data.biodata?.companyName ||
                    data.biodata?.accountName ||
                    data.maskedValue ||
                    cleanedDigits ||
                    ref,
                  activeServiceConfig.id === 'bvn'
                    ? 'BVN'
                    : activeServiceConfig.id === 'nin'
                      ? 'NIN'
                      : activeServiceConfig.label
                ),
                label: `${data.slipLabel || activeServiceConfig.label} · ${data.biodata?.fullName || data.maskedValue || cleanedDigits || ref}`,
              });
              if (uploadRes.ok) {
                setRecoveryRefreshSignal((n) => n + 1);
                const cloudUrl = uploadRes.record?.downloadURL || null;
                const cloudPhotoUrl = uploadRes.record?.photoDownloadURL || null;
                const cloudDob = uploadRes.record?.dateOfBirth || null;
                if (cloudUrl || cloudPhotoUrl || cloudDob) {
                  setVerifiedBiodata((prev) =>
                    prev && prev.reference === ref
                      ? {
                          ...prev,
                          ...(cloudUrl
                            ? {
                                downloadURL: cloudUrl,
                                pdfUrl: cloudUrl,
                                hasOriginalPdf: true,
                              }
                            : {}),
                          ...(cloudPhotoUrl ? { photo: cloudPhotoUrl } : {}),
                          ...(cloudDob && !prev.dateOfBirth ? { dateOfBirth: cloudDob } : {}),
                        }
                      : prev
                  );
                }
              }
            } catch (storageErr) {
              console.warn('Non-blocking verification PDF cloud save skipped:', storageErr);
            }
          })();
        }

        const slipSuffix = data.slipLabel ? ` • ${data.slipLabel}` : '';
        const detailLabel = `${activeServiceConfig.label}${slipSuffix} (${data.maskedValue || cleanedDigits})`;
        const verifiedNameSummary =
          data.biodata?.fullName ||
          data.biodata?.companyName ||
          data.biodata?.accountName ||
          data.maskedValue ||
          'Verified';
        setLookupOutput(
          `VERIFIED: ${detailLabel} • ${verifiedNameSummary} • Fee: ₦${chargedFee.toLocaleString()} • Ref #${ref}`
        );

        if (data.transaction) {
          setTransactions((prev) => [data.transaction as WalletTransaction, ...prev]);
        }

        if (firebaseUser && hasAuthoritativeBalance) {
          void recordServiceExecution({
            uid: firebaseUser.uid,
            newBalance: data.walletBalance as number,
            reference: ref,
            serviceId: activeServiceConfig.id,
            serviceLabel: activeServiceConfig.label,
            inputSummary: data.maskedValue || cleanedDigits,
            description: detailLabel,
            fee: chargedFee,
          }).catch((err) => {
            console.error('Failed to mirror service request to Firestore:', err);
          });
        }
        void logAuditEvent({
          actorRole: 'user',
          actorEmail: activeUser?.email || '',
          actorName: activeUser?.name || '',
          action:
            activeServiceConfig.id === 'bvn' || activeServiceConfig.id.startsWith('bvn_')
              ? 'BVN_VERIFY'
              : 'NIN_VERIFY',
          targetId: ref,
          referenceId: ref,
          summary: `Completed ${activeServiceConfig.label}${data.slipLabel ? ` (${data.slipLabel})` : ''} · Fee ₦${chargedFee.toLocaleString('en-NG')}`,
          status: 'success',
        });

        // Trigger unified 3XHUB animated "Transaction Successful!" bottom sheet / modal for ALL identity & verification services (NIN, BVN, Lookups)
        const modalPdfKind =
          activeServiceConfig.id === 'nin'
            ? 'nin'
            : activeServiceConfig.id === 'bvn'
              ? 'bvn'
              : 'document';
        showTransactionSuccess({
          title: 'Transaction Successful!',
          message: `Your ${activeServiceConfig.label} request was completed successfully.`,
          reference: ref,
          amount: chargedFee,
          serviceId: activeServiceConfig.id,
          serviceName: data.slipLabel
            ? `${activeServiceConfig.label} (${data.slipLabel})`
            : activeServiceConfig.label,
          statusLabel: 'Verified',
          dateLabel: new Date().toLocaleString(),
          photoUrl: data.biodata?.photo || null,
          recordId: data.cloudRecord?.docId || ref,
          pdfUrl: data.cloudRecord?.downloadURL || data.downloadURL || resolvedPdfUrl || null,
          pdfBase64: resolvedOfficialPdf || null,
          pdfFilename: build3XHubFilename(modalPdfKind, ref),
          details: [
            ...(verifiedNameSummary && verifiedNameSummary !== 'Verified'
              ? [{ label: 'Subject / Name', value: String(verifiedNameSummary) }]
              : []),
            ...(data.maskedValue || cleanedDigits
              ? [{ label: 'Identity Input', value: String(data.maskedValue || cleanedDigits) }]
              : []),
            ...(data.slipLabel ? [{ label: 'Slip Type', value: String(data.slipLabel) }] : []),
          ],
          primaryButtonLabel: 'View Receipt',
          secondaryButtonLabel: 'New Request',
          onPrimaryAction: () => {
            setSlipModalMode('slip');
            setIsSlipModalOpen(true);
          },
          onSecondaryAction: () => {
            setLookupInput('');
            setLookupOutput(null);
          },
        });
      } catch (err) {
        setIsPinModalOpen(false);
        setLookupIsError(true);
        const idSvcType: HubErrorServiceType =
          activeServiceConfig.id === 'nin'
            ? 'nin'
            : activeServiceConfig.id === 'bvn'
              ? 'bvn'
              : activeServiceConfig.id === 'nin_validation'
                ? 'validation'
                : 'lookup';
        const brandedErr = get3XHubErrorMessage(err, idSvcType, 0);
        setLookupOutput(brandedErr.message);
        showTransactionError(err, idSvcType, 0, () => {
          handleExecuteService();
        });
      } finally {
        setSubmittingService(false);
      }
      return;
    }

    if (isVtuService) {
      const cleanedPhone = trimmedInput.replace(/[\s-]/g, '');

      setSubmittingService(true);
      setPinModalError(null);
      setLookupIsError(false);
      setVerifiedBiodata(null);
      setLookupOutput(null);

      try {
        const res = await apiFetch('/api/vtu/purchase', {
          method: 'POST',
          tokenOverride: authSessionToken ?? undefined,
          body: JSON.stringify({
            serviceId: activeServiceConfig.id,
            network: vtuNetwork,
            phoneNumber: cleanedPhone,
            plan: activeServiceConfig.id === 'buy_data' ? vtuPlan : undefined,
            amount: activeServiceConfig.id === 'buy_airtime' ? fee : undefined,
            transactionPin,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          refunded?: boolean;
          refundedAmount?: number;
          reference?: string;
          fee?: number;
          walletBalance?: number;
          transaction?: WalletTransaction | null;
          message?: string;
          error?: string;
          adminDebug?: AdminErrorDebugInfo | null;
        };

        if (!res.ok || !data.ok) {
          if (handlePinErrorResponse(data.code, data.error)) {
            return;
          }
          if (typeof data.walletBalance === 'number') {
            setWalletBalance(data.walletBalance);
          }
          setIsPinModalOpen(false);
          setLookupIsError(true);
          const vtuSvcType: HubErrorServiceType =
            activeServiceConfig.id === 'buy_data' ? 'data' : 'vtu';
          const refundedAmt = data.refunded
            ? typeof data.refundedAmount === 'number'
              ? data.refundedAmount
              : fee
            : 0;
          const brandedErr = get3XHubErrorMessage(
            data.error || `HTTP ${res.status}`,
            vtuSvcType,
            refundedAmt
          );
          setLookupOutput(brandedErr.message);
          void logAuditEvent({
            actorRole: 'user',
            actorEmail: activeUser?.email || '',
            actorName: activeUser?.name || '',
            action: refundedAmt > 0 ? 'WALLET_REFUND' : 'VTU_PURCHASE',
            targetId: activeServiceConfig.id,
            summary:
              refundedAmt > 0
                ? `${activeServiceConfig.label} failed for ${cleanedPhone}; auto-refunded ₦${refundedAmt.toLocaleString('en-NG')}`
                : `${activeServiceConfig.label} failed for ${cleanedPhone}`,
            status: 'failed',
          });
          showTransactionError(
            data.error || `HTTP ${res.status}`,
            vtuSvcType,
            refundedAmt,
            () => {
              handleExecuteService();
            },
            data.adminDebug || null
          );
          return;
        }

        setIsPinModalOpen(false);
        setPinModalError(null);

        const chargedFee = typeof data.fee === 'number' ? data.fee : fee;
        const hasAuthoritativeBalance =
          typeof data.walletBalance === 'number' && Number.isFinite(data.walletBalance);
        if (hasAuthoritativeBalance) {
          setWalletBalance(data.walletBalance as number);
        } else {
          void refreshWalletAccount(false);
        }
        setLookupIsError(false);
        setLookupOutput(`${data.message || 'VTU Delivered'} • Ref #${data.reference || ''}`);
        if (data.transaction) {
          setTransactions((prev) => [data.transaction as WalletTransaction, ...prev]);
        }

        if (firebaseUser && data.reference && hasAuthoritativeBalance) {
          void recordServiceExecution({
            uid: firebaseUser.uid,
            newBalance: data.walletBalance as number,
            reference: data.reference,
            serviceId: activeServiceConfig.id,
            serviceLabel: activeServiceConfig.label,
            inputSummary: cleanedPhone,
            description: data.transaction?.description || `${vtuNetwork} ${activeServiceConfig.label} → ${cleanedPhone}`,
            fee: chargedFee,
          }).catch(() => null);
        }
        void logAuditEvent({
          actorRole: 'user',
          actorEmail: activeUser?.email || '',
          actorName: activeUser?.name || '',
          action: 'VTU_PURCHASE',
          targetId: data.reference || activeServiceConfig.id,
          referenceId: data.reference || activeServiceConfig.id,
          summary: `Purchased ${vtuNetwork} ${activeServiceConfig.label} for ${cleanedPhone} · ₦${chargedFee.toLocaleString('en-NG')}`,
          status: 'success',
        });

        showTransactionSuccess({
          title: 'Transaction Successful!',
          message:
            activeServiceConfig.id === 'buy_data'
              ? `You have gifted ${vtuPlan} to ${cleanedPhone}.`
              : `You have sent ₦${chargedFee.toLocaleString()} ${vtuNetwork} Airtime to ${cleanedPhone}.`,
          reference: data.reference,
          amount: chargedFee,
          serviceId: activeServiceConfig.id,
          serviceName: activeServiceConfig.label,
          theme: activeServiceConfig.id === 'buy_data' ? 'sky' : 'emerald',
          statusLabel: 'Completed',
          dateLabel: new Date().toLocaleString(),
          details: [
            { label: 'Network', value: vtuNetwork },
            { label: 'Recipient Phone', value: cleanedPhone },
            ...(activeServiceConfig.id === 'buy_data' && vtuPlan
              ? [{ label: 'Data Plan', value: vtuPlan }]
              : []),
          ],
          primaryButtonLabel: 'View Receipt',
          secondaryButtonLabel: 'Buy Again',
          onPrimaryAction: () => {
            openDashboardService('transaction_history');
          },
          onSecondaryAction: () => {
            setLookupInput('');
            setLookupOutput(null);
          },
        });
      } catch (err) {
        setIsPinModalOpen(false);
        setLookupIsError(true);
        const vtuSvcType: HubErrorServiceType =
          activeServiceConfig.id === 'buy_data' ? 'data' : 'vtu';
        const brandedErr = get3XHubErrorMessage(err, vtuSvcType, 0);
        setLookupOutput(brandedErr.message);
        showTransactionError(err, vtuSvcType, 0, () => {
          handleExecuteService();
        });
      } finally {
        setSubmittingService(false);
      }
      return;
    }

    // Live Verifyplatform Demographic NIN Search (instant slip + official PDF)
    if (activeServiceConfig.id === 'demo') {
      setSubmittingService(true);
      setPinModalError(null);
      setLookupIsError(false);
      setVerifiedBiodata(null);
      setLookupOutput(null);
      try {
        const res = await apiFetch('/api/verifyplatform/demo-nin', {
          method: 'POST',
          tokenOverride: authSessionToken ?? undefined,
          body: JSON.stringify({
            firstName: demoFirstName.trim(),
            lastName: demoLastName.trim(),
            gender: demoGender,
            dob: demoDob.trim(),
            transactionPin,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          verified?: boolean;
          refunded?: boolean;
          refundedAmount?: number;
          code?: string;
          reference?: string;
          maskedValue?: string;
          fee?: number;
          verifiedAt?: string;
          walletBalance?: number;
          transaction?: WalletTransaction | null;
          transactions?: WalletTransaction[];
          biodata?: VerifiedIdentitySlipData;
          officialPdfBase64?: string | null;
          pdfBase64?: string | null;
          pdf_base64?: string | null;
          slip_base64?: string | null;
          slip?: string | null;
          pdf?: string | null;
          pdfUrl?: string | null;
          pdf_url?: string | null;
          downloadURL?: string | null;
          hasOriginalPdf?: boolean;
          apiReference?: string | null;
          cloudRecord?: {
            docId?: string;
            downloadURL?: string;
            pdfUrl?: string;
            storagePath?: string;
            fileName?: string;
            hasOriginalPdf?: boolean;
            apiReference?: string;
          } | null;
          slipDetectedField?: string | null;
          slipMissingWarning?: boolean;
          providerTopLevelKeys?: string[];
          providerResponseKeys?: string[];
          user_data?: Record<string, string> | null;
          error?: string;
          adminDebug?: AdminErrorDebugInfo | null;
        };
        if (!res.ok || !data.verified) {
          if (handlePinErrorResponse(data.code, data.error)) return;
          if (data.refunded) {
            if (typeof data.walletBalance === 'number') setWalletBalance(data.walletBalance);
            if (Array.isArray(data.transactions) && data.transactions.length > 0) {
              setTransactions((prev) => {
                const existingIds = new Set(prev.map((t) => t.id));
                return [...data.transactions!.filter((t) => !existingIds.has(t.id)), ...prev];
              });
            }
          }
          setIsPinModalOpen(false);
          setVerifiedBiodata(null);
          setHubServiceResult(null);
          setLookupIsError(true);
          const refundedAmt = data.refunded
            ? typeof data.refundedAmount === 'number'
              ? data.refundedAmount
              : fee
            : 0;
          const brandedErr = get3XHubErrorMessage(
            data.error || `HTTP ${res.status}`,
            'nin',
            refundedAmt
          );
          setLookupOutput(brandedErr.message);
          showTransactionError(
            data.error || `HTTP ${res.status}`,
            'nin',
            refundedAmt,
            () => {
              handleExecuteService();
            },
            data.adminDebug || null
          );
          return;
        }
        setIsPinModalOpen(false);
        setPinModalError(null);
        if (typeof data.walletBalance === 'number') setWalletBalance(data.walletBalance);
        if (data.transaction) setTransactions((prev) => [data.transaction as WalletTransaction, ...prev]);
        setRecoveryRefreshSignal((n) => n + 1);
        const demoOfficialPdf =
          normalizePdfBase64String(data.pdfBase64) ||
          normalizePdfBase64String(data.officialPdfBase64) ||
          normalizePdfBase64String(data.pdf_base64) ||
          normalizePdfBase64String(data.slip_base64) ||
          normalizePdfBase64String(data.slip) ||
          normalizePdfBase64String(data.pdf) ||
          null;
        const demoPdfUrl = getSafeExternalPdfUrl(data.pdfUrl || data.pdf_url || null);
        const demoRef = String(data.reference || `demo_${Date.now()}`);

        // Immediately show the slip & user_data before non-blocking Firebase Storage archival
        setVerifiedBiodata({
          identityType: 'nin',
          reference: data.reference || '',
          maskedValue: data.maskedValue || `${demoFirstName} ${demoLastName}`,
          slipType: 'premium_slip',
          slipLabel: 'NIN Demographic Premium Slip',
          method: 'demo',
          fee: typeof data.fee === 'number' ? data.fee : fee,
          verifiedAt: data.verifiedAt || new Date().toLocaleString(),
          agentName: activeUser?.name || '3X Hub Agent',
          agentUsername: activeUser?.username,
          nin: data.biodata?.nin || null,
          fullName: data.biodata?.fullName || null,
          dateOfBirth: data.biodata?.dateOfBirth || null,
          gender: data.biodata?.gender || null,
          phoneNumber: data.biodata?.phoneNumber || null,
          stateOfOrigin: data.biodata?.stateOfOrigin || null,
          address: data.biodata?.address || null,
          photo: data.biodata?.photo || null,
          trackingId: data.biodata?.trackingId || null,
          residenceLga: data.biodata?.residenceLga || null,
          officialPdfBase64: demoOfficialPdf,
          pdfUrl: data.cloudRecord?.downloadURL || data.downloadURL || demoPdfUrl,
          downloadURL: data.cloudRecord?.downloadURL || data.downloadURL || null,
          hasOriginalPdf: Boolean(data.hasOriginalPdf || demoOfficialPdf || data.cloudRecord?.downloadURL || demoPdfUrl),
          apiReference: data.apiReference || demoRef,
          rawUserData: data.user_data && typeof data.user_data === 'object' ? data.user_data : null,
          slipDetectedField: data.slipDetectedField || null,
          slipMissingWarning: Boolean(data.slipMissingWarning || (!demoOfficialPdf && !demoPdfUrl)),
          providerTopLevelKeys: data.providerTopLevelKeys,
          providerResponseKeys: data.providerResponseKeys,
        });
        setHubServiceResult(null);

        const demoServerArchivedUrl = data.cloudRecord?.downloadURL || data.downloadURL || null;
        const demoHasCloudPhoto =
          typeof data.biodata?.photo === 'string' &&
          /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(
            data.biodata.photo
          );
        if (demoOfficialPdf && (!demoServerArchivedUrl || !demoHasCloudPhoto)) {
          void (async () => {
            try {
              const storageUid =
                firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user';
              const uploadRes = await uploadVerifiedSlipPdfToFirebaseStorage({
                userId: storageUid,
                reference: demoRef,
                apiReference: data.apiReference || demoRef,
                pdfBase64: demoOfficialPdf,
                photoBase64: data.biodata?.photo || null,
                type: 'NIN_PREMIUM',
                nin: data.biodata?.nin || null,
                fullName: data.biodata?.fullName || `${demoFirstName} ${demoLastName}`.trim() || null,
                firstName: data.biodata?.firstName || demoFirstName || null,
                lastName: data.biodata?.lastName || demoLastName || null,
                middleName: data.biodata?.middleName || null,
                dateOfBirth: data.biodata?.dateOfBirth || null,
                gender: data.biodata?.gender || null,
                phoneNumber: data.biodata?.phoneNumber || null,
                stateOfOrigin: data.biodata?.stateOfOrigin || null,
                address: data.biodata?.address || null,
                residenceLga: data.biodata?.residenceLga || null,
                trackingId: data.biodata?.trackingId || null,
                slipType: 'premium_slip',
                method: 'demo',
                fileName: buildBrandedPdfFilename(
                  data.biodata?.fullName || `${demoFirstName} ${demoLastName}`.trim() || demoRef,
                  'NIN'
                ),
                label: `NIN Demographic Slip · ${data.biodata?.fullName || `${demoFirstName} ${demoLastName}`.trim()}`,
              });
              if (uploadRes.ok) {
                setRecoveryRefreshSignal((n) => n + 1);
                const cloudUrl = uploadRes.record?.downloadURL || null;
                const cloudPhotoUrl = uploadRes.record?.photoDownloadURL || null;
                const cloudDob = uploadRes.record?.dateOfBirth || null;
                if (cloudUrl || cloudPhotoUrl || cloudDob) {
                  setVerifiedBiodata((prev) =>
                    prev && prev.reference === demoRef
                      ? {
                          ...prev,
                          ...(cloudUrl ? { downloadURL: cloudUrl, pdfUrl: cloudUrl, hasOriginalPdf: true } : {}),
                          ...(cloudPhotoUrl ? { photo: cloudPhotoUrl } : {}),
                          ...(cloudDob && !prev.dateOfBirth ? { dateOfBirth: cloudDob } : {}),
                        }
                      : prev
                  );
                }
              }
            } catch (storageErr) {
              console.warn('Non-blocking demographic PDF cloud save skipped:', storageErr);
            }
          })();
        }
        setLookupIsError(false);
        setLookupOutput(
          `VERIFIED: NIN Demographic Search (${data.maskedValue || demoFirstName}) • Ref #${data.reference || ''}`
        );
        void logAuditEvent({
          actorRole: 'user',
          actorEmail: activeUser?.email || '',
          actorName: activeUser?.name || '',
          action: 'NIN_VERIFY',
          targetId: demoRef,
          referenceId: demoRef,
          summary: `Completed NIN Demographic Search · Fee ₦${(typeof data.fee === 'number' ? data.fee : fee).toLocaleString('en-NG')}`,
          status: 'success',
        });
        showTransactionSuccess({
          title: 'Transaction Successful!',
          message: `Your NIN Demographic Search for ${data.biodata?.fullName || `${demoFirstName} ${demoLastName}`.trim()} was completed successfully.`,
          reference: demoRef,
          amount: typeof data.fee === 'number' ? data.fee : fee,
          serviceId: 'nin_demo',
          serviceName: 'NIN Demographic Search',
          theme: 'cyan',
          statusLabel: 'Verified',
          dateLabel: data.verifiedAt || new Date().toLocaleString(),
          photoUrl: data.biodata?.photo || null,
          recordId: data.cloudRecord?.docId || demoRef,
          pdfUrl: demoServerArchivedUrl || demoPdfUrl || null,
          pdfBase64: demoOfficialPdf || null,
          pdfFilename: build3XHubFilename('nin', demoRef),
          details: [
            ...(data.biodata?.fullName ? [{ label: 'Full Name', value: String(data.biodata.fullName) }] : []),
            ...(data.biodata?.nin ? [{ label: 'NIN', value: String(data.biodata.nin) }] : []),
            { label: 'Slip Type', value: 'NIN Demographic Premium Slip' },
          ],
          primaryButtonLabel: 'View Receipt',
          secondaryButtonLabel: 'New Request',
          onPrimaryAction: () => {
            setSlipModalMode('slip');
            setIsSlipModalOpen(true);
          },
          onSecondaryAction: () => {
            setLookupOutput(null);
          },
        });
      } catch (err) {
        setIsPinModalOpen(false);
        setLookupIsError(true);
        const brandedErr = get3XHubErrorMessage(err, 'nin', 0);
        setLookupOutput(brandedErr.message);
        showTransactionError(err, 'nin', 0, () => {
          handleExecuteService();
        });
      } finally {
        setSubmittingService(false);
      }
      return;
    }

    // Live agency & manual processing desk services
    setSubmittingService(true);
    setPinModalError(null);
    setLookupIsError(false);
    setVerifiedBiodata(null);
    setLookupOutput(null);

    try {
      const isDemoSearchWork = false;
      const isBvnOnboardWork = activeServiceConfig.id === 'bvn_onboard';
      const isNewspaperPubWork = activeServiceConfig.id === 'newspaper_pub';
      const isBvnModWork = activeServiceConfig.id === 'bvn_mod';
      const isNinModWork = activeServiceConfig.id === 'nin_mod';
      const isAttestationWork = activeServiceConfig.id === 'attestation';
      const selectedDemoSlip =
        DEMO_SLIP_OPTIONS.find((s) => s.id === demoSlipType) || DEMO_SLIP_OPTIONS[0];
      const pubMeta = getNewspaperPubMeta(newspaperForm.publicationType);
      const ninModMeta = getNinModMeta(ninModForm.tab, ninModForm.affidavitOption);
      const formattedInputValue = isDemoSearchWork
        ? `${demoVersion.toUpperCase()} • Slip: ${selectedDemoSlip.label} • Name: ${demoFirstName.trim()} ${demoLastName.trim()} • Gender: ${demoGender} • DOB: ${demoDob.trim()}`
        : isBvnOnboardWork
          ? `User: ${bvnOnboardForm.firstName.trim()} ${bvnOnboardForm.lastName.trim()} • NIN: ${bvnOnboardForm.nin.trim()} • Agent BVN: ${bvnOnboardForm.agentBvn.trim()} • ${bvnOnboardForm.state.trim()}`
          : isNewspaperPubWork
            ? `${pubMeta.label} • Old: ${newspaperForm.oldFirstName.trim()} ${newspaperForm.oldSurname.trim()} (${newspaperForm.oldDateOfBirth}) → New: ${newspaperForm.newFirstName.trim()} ${newspaperForm.newSurname.trim()} (${newspaperForm.newDateOfBirth})`
            : isBvnModWork
              ? `BVN ${getBvnModTypeLabel(bvnModForm.modificationType)} Mod • BVN: ${bvnModForm.bvn.trim()} • NIN: ${bvnModForm.nin.trim()} • Agency`
              : isNinModWork
                ? `NIN ${ninModMeta.shortLabel} Mod • NIN: ${ninModForm.nin.trim()}`
                : isAttestationWork
                  ? `Attestation • ${attestationForm.title} ${attestationForm.firstName.trim()} ${attestationForm.lastName.trim()} • NIN: ${attestationForm.nin.trim()}`
                  : trimmedInput;

      const resolveClientStorageAttachment = async <
        T extends {
          fileName: string;
          mimeType: string;
          sizeBytes: number;
          dataUrl?: string;
          downloadURL?: string;
          storagePath?: string;
        },
      >(
        att: T | null | undefined,
        serviceId: string,
        label: string
      ): Promise<T | null> => {
        if (!att) return null;
        if (att.downloadURL) return att;
        if (att.dataUrl) {
          const uploaded = await uploadDataUrlAttachmentToStorage({
            dataUrl: att.dataUrl,
            fileName: att.fileName,
            mimeType: att.mimeType,
            serviceId,
            label,
          });
          if (uploaded?.downloadURL) {
            return {
              ...att,
              downloadURL: uploaded.downloadURL,
              storagePath: uploaded.storagePath,
            };
          }
        }
        return att;
      };

      const onboardAttachments = isBvnOnboardWork
        ? collectBvnOnboardAttachments(bvnOnboardForm)
        : [];

      const bvnModNinSlip = isBvnModWork
        ? await resolveClientStorageAttachment(bvnModForm.ninSlip, 'bvn_mod', 'NIN Slip')
        : null;
      const bvnModSupportingDoc =
        isBvnModWork && bvnModForm.supportingDocument
          ? await resolveClientStorageAttachment(
              bvnModForm.supportingDocument,
              'bvn_mod',
              'Supporting Document'
            )
          : null;

      const ninModShoulderPhoto =
        isNinModWork &&
        ninModForm.tab !== 'gender' &&
        ninModForm.tab !== 'address' &&
        ninModForm.tab !== 'phone'
          ? await resolveClientStorageAttachment(
              ninModForm.fullShoulderPhoto,
              'nin_mod',
              'Full Shoulder Photo'
            )
          : null;
      const ninModAffidavitImg = null;
      const ninModAddressDoc =
        isNinModWork && ninModForm.tab === 'address'
          ? await resolveClientStorageAttachment(
              ninModForm.addressDocument,
              'nin_mod',
              'Address Document'
            )
          : null;

      const res = await apiFetch('/api/portal/requests', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          serviceId: activeServiceConfig.id,
          inputValue: formattedInputValue,
          ...(isDemoSearchWork
            ? {
                demoVersion,
                firstName: demoFirstName.trim(),
                lastName: demoLastName.trim(),
                gender: demoGender,
                dateOfBirth: demoDob.trim(),
                slipType: demoSlipType,
              }
            : {}),
          ...(isBvnOnboardWork
            ? {
                onboardDetails: {
                  ...bvnOnboardForm,
                  attachments: onboardAttachments,
                },
              }
            : {}),
          ...(isNewspaperPubWork
            ? {
                publicationDetails: newspaperForm,
              }
            : {}),
          ...(isBvnModWork
            ? {
                bvnModDetails: {
                  modificationType: bvnModForm.modificationType,
                  bvn: bvnModForm.bvn.trim(),
                  nin: bvnModForm.nin.trim(),
                  institution: 'Agency',
                  newFirstName: bvnModForm.newFirstName.trim(),
                  newLastName: bvnModForm.newLastName.trim(),
                  newMiddleName: bvnModForm.newMiddleName.trim(),
                  newDateOfBirth: bvnModForm.newDateOfBirth.trim(),
                  newPhoneNumber: bvnModForm.newPhoneNumber.trim(),
                  newResidentialAddress: bvnModForm.newResidentialAddress.trim(),
                  correctGender: bvnModForm.correctGender,
                  ninSlip: bvnModNinSlip,
                  supportingDocument: bvnModSupportingDoc,
                },
              }
            : {}),
          ...(isNinModWork
            ? {
                ninModDetails: {
                  tab: ninModForm.tab,
                  affidavitOption: ninModForm.affidavitOption,
                  nin: ninModForm.nin.trim(),
                  dobFirstName: ninModForm.dobFirstName.trim(),
                  dobSurname: ninModForm.dobSurname.trim(),
                  dobMiddleName: ninModForm.dobMiddleName.trim(),
                  oldDateOfBirth: ninModForm.oldDateOfBirth.trim(),
                  newDateOfBirth: ninModForm.newDateOfBirth.trim(),
                  oldFirstName: ninModForm.oldFirstName.trim(),
                  oldSurname: ninModForm.oldSurname.trim(),
                  oldMiddleName: ninModForm.oldMiddleName.trim(),
                  newFirstName: ninModForm.newFirstName.trim(),
                  newSurname: ninModForm.newSurname.trim(),
                  newMiddleName: ninModForm.newMiddleName.trim(),
                  correctGender: ninModForm.correctGender,
                  oldPhoneNumber: ninModForm.oldPhoneNumber.trim(),
                  newPhoneNumber: ninModForm.newPhoneNumber.trim(),
                  oldAddress: ninModForm.oldAddress.trim(),
                  newAddress: ninModForm.newAddress.trim(),
                  addressState: ninModForm.addressState.trim(),
                  addressLga: ninModForm.addressLga.trim(),
                  addressDocType: ninModForm.addressDocType,
                  fullShoulderPhoto: ninModShoulderPhoto,
                  affidavitImage: ninModAffidavitImg,
                  addressDocument: ninModAddressDoc,
                },
              }
            : {}),
          ...(isAttestationWork
            ? {
                attestationDetails: attestationForm,
              }
            : {}),
          transactionPin,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        refunded?: boolean;
        refundedAmount?: number;
        reference?: string;
        fee?: number;
        walletBalance?: number;
        transaction?: WalletTransaction | null;
        message?: string;
        error?: string;
        adminDebug?: AdminErrorDebugInfo | null;
      };

      if (!res.ok || !data.ok) {
        if (handlePinErrorResponse(data.code, data.error)) {
          return;
        }
        if (typeof data.walletBalance === 'number') {
          setWalletBalance(data.walletBalance);
        }
        setIsPinModalOpen(false);
        setLookupIsError(true);
        const refundedAmt = data.refunded
          ? typeof data.refundedAmount === 'number'
            ? data.refundedAmount
            : fee
          : 0;
        const brandedErr = get3XHubErrorMessage(
          data.error || `HTTP ${res.status}`,
          'manual',
          refundedAmt
        );
        setLookupOutput(brandedErr.message);
        showTransactionError(
          data.error || `HTTP ${res.status}`,
          'manual',
          refundedAmt,
          () => {
            handleExecuteService();
          },
          data.adminDebug || null
        );
        return;
      }

      setIsPinModalOpen(false);
      setPinModalError(null);

      const chargedFee = typeof data.fee === 'number' ? data.fee : fee;
      const hasAuthoritativeBalance =
        typeof data.walletBalance === 'number' && Number.isFinite(data.walletBalance);
      if (hasAuthoritativeBalance) {
        setWalletBalance(data.walletBalance as number);
      } else {
        void refreshWalletAccount(false);
      }
      setLookupIsError(false);
      setLookupOutput(data.message || `Submitted to live processing queue • Ref #${data.reference || ''}`);
      if (data.transaction) {
        setTransactions((prev) => [data.transaction as WalletTransaction, ...prev]);
      }
      if (isBvnOnboardWork) {
        setBvnOnboardForm(INITIAL_BVN_ONBOARD_FORM);
      }

      if (firebaseUser && data.reference && hasAuthoritativeBalance) {
        void recordServiceExecution({
          uid: firebaseUser.uid,
          newBalance: data.walletBalance as number,
          reference: data.reference,
          serviceId: activeServiceConfig.id,
          serviceLabel: activeServiceConfig.label,
          inputSummary: trimmedInput,
          description: data.transaction?.description || `${activeServiceConfig.label} (${trimmedInput})`,
          fee: chargedFee,
        }).catch((err) => {
          console.error('Failed to mirror service request to Firestore:', err);
        });
      }
      void logAuditEvent({
        actorRole: 'user',
        actorEmail: activeUser?.email || '',
        actorName: activeUser?.name || '',
        action: 'MANUAL_SUBMISSION',
        targetId: data.reference || activeServiceConfig.id,
        referenceId: data.reference || activeServiceConfig.id,
        summary: `Submitted ${activeServiceConfig.label} manual order · Fee ₦${chargedFee.toLocaleString('en-NG')}`,
        status: 'success',
      });

      showTransactionSuccess({
        title: 'Order Submitted Successfully!',
        message: `Your ${activeServiceConfig.label} order was submitted successfully on 3XHUB.`,
        reference: data.reference,
        amount: chargedFee,
        serviceId: activeServiceConfig.id,
        serviceName: activeServiceConfig.label,
        statusLabel: 'Submitted',
        dateLabel: new Date().toLocaleString(),
        isManualOrder: true,
        details: [
          ...(trimmedInput ? [{ label: 'Reference / Input', value: trimmedInput }] : []),
          { label: 'Service', value: activeServiceConfig.label },
        ],
        primaryButtonLabel: 'View Receipt',
        secondaryButtonLabel: 'New Request',
        onSecondaryAction: () => {
          setLookupInput('');
          setLookupOutput(null);
        },
      });
    } catch (err) {
      setIsPinModalOpen(false);
      setLookupIsError(true);
      const brandedErr = get3XHubErrorMessage(err, 'manual', 0);
      setLookupOutput(brandedErr.message);
      showTransactionError(err, 'manual', 0, () => {
        handleExecuteService();
      });
    } finally {
      setSubmittingService(false);
    }
  };

  if (currentPage === 'starter') {
    return (
      <>
        <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
        <StarterPage onNavigateAuth={handleNavigateAuth} />
        <HubAiChatbot currentPage="Home / Landing Page" />
      </>
    );
  }

  if (currentPage === 'admin') {
    if (!activeUser?.isVerified) {
      return (
        <>
          <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
          <LoginPage
            initialMode="login"
            initialIdentifier={prefillLoginIdentifier}
            sessionNotice={authSessionNotice}
            selectedService={selectedService}
            onBackToStarter={() => setCurrentPage('starter')}
            onAuthSuccess={handleAuthSuccess}
          />
        </>
      );
    }
    if (!isAdminRole(activeUser.role)) {
      return (
        <>
          <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
          <LoginPage
            initialMode="login"
            initialIdentifier={prefillLoginIdentifier}
            sessionNotice="Administrator access is restricted."
            selectedService={selectedService}
            onBackToStarter={() => setCurrentPage('starter')}
            onAuthSuccess={handleAuthSuccess}
          />
        </>
      );
    }
    return (
      <>
        <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
        <AdminPortal
          initialRole={activeUser.role}
          initialEmail={activeUser.email}
          initialUsername={activeUser.username || ''}
          onProfileUpdated={(updated) => {
            if (updated.token) {
              setStoredSessionToken(updated.token);
            }
            const nextUser = {
              ...activeUser,
              username: updated.username,
              email: updated.email,
              name: updated.name || activeUser.name,
              role: updated.role || activeUser.role,
              isVerified: true,
            };
            setActiveUser(nextUser);
            try {
              window.localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(nextUser));
              const hint = updated.username || updated.email;
              if (hint) {
                window.localStorage.setItem(LAST_IDENTIFIER_STORAGE_KEY, hint);
                setPrefillLoginIdentifier(hint);
              }
            } catch {
              // ignore storage restrictions
            }
          }}
          onRequireLogin={(reason) => handleReauthenticate(reason)}
          onForbidden={() => {
            setActiveDashboardService(null);
            setCurrentPage('dashboard');
          }}
          onSignOut={() => void handleSignOutAll()}
          onNavigateStarter={() => setCurrentPage('starter')}
          onNavigateAgentDashboard={() => {
            setActiveDashboardService(null);
            setCurrentPage('dashboard');
            void refreshWalletAccount(false);
          }}
          onWalletsReset={() => {
            setWalletBalance(0);
            setTransactions([]);
            void refreshWalletAccount(false);
          }}
        />
      </>
    );
  }

  // Strictly block /dashboard access until the user is verified (isVerified === true)
  if (currentPage === 'auth' || !activeUser?.isVerified) {
    return (
      <>
        <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
        <LoginPage
          initialMode={authMode}
          initialIdentifier={prefillLoginIdentifier}
          sessionNotice={authSessionNotice}
          selectedService={selectedService}
          onBackToStarter={() => setCurrentPage('starter')}
          onAuthSuccess={handleAuthSuccess}
        />
        <HubAiChatbot currentPage={authMode === 'signup' ? 'Sign Up Page' : 'Sign In Page'} />
      </>
    );
  }

  const displayName = (activeUser.name || '').toUpperCase();
  const displayUsername = (activeUser.username || '').replace(/^@+/, '');
  const displayEmail = activeUser.email;
  const primaryAccount = virtualAccounts[0];

  const filteredTransactions = transactions.filter((tx) => {
    if (historyFilter === 'funding') return tx.amount >= 0;
    if (historyFilter === 'services') return tx.amount < 0;
    return true;
  });

  const getServiceIconTone = (category: (typeof DASHBOARD_SERVICES)[number]['category']) => {
    switch (category) {
      case 'vtu':
        return 'text-emerald-400 group-hover:text-emerald-300 group-hover:bg-emerald-400/12';
      case 'cac_legal':
        return 'text-indigo-300 group-hover:text-indigo-200 group-hover:bg-indigo-400/12';
      case 'history':
        return 'text-cyan-300 group-hover:text-cyan-200 group-hover:bg-cyan-400/12';
      case 'bvn':
      case 'nin_agency':
      default:
        return 'text-sky-300 group-hover:text-sky-200 group-hover:bg-sky-400/12';
    }
  };

  return (
    <div className="min-h-screen dashboard-grid-bg text-slate-100 pb-24">
      <PageLoader visible={isPageLoading} durationMs={2000} pageKey={activePageKey} />
      {/* Deep Obsidian-Navy Top App Bar (Harmonized with 3X Hub Identity) */}
      <header className="sticky top-0 z-40 bg-[#081022]/90 backdrop-blur-xl border-b border-white/[0.08] text-white shadow-[0_8px_28px_rgba(2,6,23,0.45)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Left Zone: Drawer Trigger + Animated 3X Hub Logo + User Name & Username */}
          <div className="flex items-center gap-3 min-w-0 shrink-0 max-w-[68%] sm:max-w-[260px]">
            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              aria-label="Open menu"
              className="min-w-[44px] min-h-[44px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-200 hover:text-white hover:bg-white/[0.08] active:scale-95 transition cursor-pointer shrink-0"
            >
              <Menu className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={() => openDashboardService(null)}
              className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
            >
              <div className="relative w-10 h-10 flex items-center justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border-2 border-sky-400/25 border-t-sky-400 border-r-emerald-400 animate-spin"
                  style={{ animationDuration: '3.2s' }}
                />
                <img
                  src={BRAND_LOGO_URL}
                  alt="3X Hub"
                  className="w-8 h-8 rounded-full object-cover border border-sky-400/45 shadow-md shadow-sky-500/20 group-hover:scale-105 transition-transform"
                />
              </div>

              <div className="min-w-0">
                <p className="text-[15px] sm:text-base font-extrabold uppercase tracking-wide text-slate-50 leading-tight truncate">
                  {displayName}
                </p>
                <p className="text-xs font-semibold text-sky-300/90 mt-0.5 truncate">
                  {displayUsername || '3X Hub Member'}
                </p>
              </div>
            </button>
          </div>

          {/* Center-to-Right Zone: Live Admin Announcement Marquee (Sanarwa) */}
          <div className="hidden sm:flex flex-1 min-w-0 items-center mx-1">
            <AnnouncementBanner
              announcements={announcements}
              isPageLoading={isPageLoading}
              variant="header"
              autoPopup
            />
          </div>

          {/* Right Zone: WhatsApp Support + Profile Button */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsWhatsappOpen(true)}
              aria-label="WhatsApp Agent Support"
              className="min-w-[44px] min-h-[44px] rounded-full hover:bg-emerald-500/12 flex items-center justify-center text-emerald-400 transition active:scale-95 cursor-pointer"
            >
              <svg viewBox="0 0 32 32" className="w-[22px] h-[22px] fill-current" aria-hidden="true">
                <path d="M16.01 3.2c-7.07 0-12.81 5.73-12.81 12.8 0 2.26.59 4.46 1.71 6.4L3 29l6.79-1.78a12.77 12.77 0 0 0 6.22 1.59h.01c7.06 0 12.8-5.73 12.8-12.8S23.08 3.2 16.01 3.2zm0 23.43h-.01a10.6 10.6 0 0 1-5.41-1.48l-.39-.23-4.03 1.06 1.08-3.93-.25-.4a10.58 10.58 0 0 1-1.63-5.65c0-5.86 4.77-10.63 10.64-10.63 2.84 0 5.51 1.11 7.52 3.12a10.56 10.56 0 0 1 3.11 7.52c0 5.87-4.77 10.62-10.63 10.62zm5.83-7.96c-.32-.16-1.89-.93-2.18-1.04-.29-.1-.5-.16-.72.16-.21.32-.82 1.04-1.01 1.25-.18.22-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.59-.95-.85-1.59-1.89-1.78-2.21-.18-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.18.21-.32.32-.53.1-.21.05-.4-.03-.56-.08-.16-.72-1.73-.98-2.37-.26-.62-.52-.54-.72-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.12 1.09-1.12 2.66 0 1.57 1.15 3.09 1.31 3.3.16.21 2.26 3.45 5.47 4.83.76.33 1.36.53 1.82.68.77.24 1.46.21 2.01.13.61-.09 1.89-.77 2.15-1.52.27-.75.27-1.39.19-1.52-.08-.13-.29-.21-.61-.37z" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => setIsProfileOpen(true)}
              aria-label="Account profile"
              className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/[0.08] flex items-center justify-center text-slate-200 hover:text-white transition active:scale-95 cursor-pointer"
            >
              {activeUser?.passportUrl ? (
                <img
                  src={activeUser.passportUrl}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-sky-400/60 shadow-sm"
                />
              ) : (
                <User className="w-[22px] h-[22px]" strokeWidth={1.85} />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Header Marquee Strip (Visible on narrow phones so user name & marquee both stay crisp) */}
        {announcements.length > 0 && (
          <div className="sm:hidden">
            <AnnouncementBanner
              announcements={announcements}
              isPageLoading={isPageLoading}
              variant="mobile-bar"
              autoPopup={false}
            />
          </div>
        )}
      </header>

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-6 space-y-5">
        {/* BigiSub-Style Virtual Card Wallet & Paystack Account Section */}
        {activeDashboardService === null && (
          <WalletAccountCard
            walletBalance={walletBalance}
            showBalance={showBalance}
            onToggleShowBalance={() => setShowBalance((prev) => !prev)}
            isRefreshingWallet={isRefreshingWallet}
            onRefreshWallet={() => void refreshWalletAccount(true)}
            primaryAccount={primaryAccount}
            accountHolderFallback={
              (activeUser?.name || activeUser?.username || '3X HUB USER').toUpperCase()
            }
            copiedAcc={copiedAcc}
            onCopyAccount={handleCopyText}
            onGenerateAccount={() => {
              setPaystackInitialTab('virtual');
              setIsPaystackOpen(true);
            }}
            onFundWithPaystack={() => {
              setPaystackInitialTab('checkout');
              setIsPaystackOpen(true);
            }}
          />
        )}

        {/* Optional Cloud Sync Alert */}
        {syncNotice && (
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-400/25 text-amber-200 text-xs font-medium flex items-center justify-between gap-2">
            <span>{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="text-amber-300 hover:text-amber-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* HOME VIEW: Compact 4-Column Quick Action Circles + Unified Minimalist Icon Grid */}
        {activeDashboardService === null ? (
          <section aria-label="Agency Services" className="space-y-3.5">
            {/* Quick Primary Actions Bar (4 Filled Circular Badges with Subtle 3D Hover Tilt & Glow) */}
            {(() => {
              const accessUser = {
                uid: firebaseUser?.uid || activeUser?.username,
                email: activeUser?.email,
                isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
              };
              const quickItems: Array<{
                id: DashboardServiceId;
                label: string;
                tone: 'emerald' | 'sky';
                icon: React.ReactNode;
              }> = [
                {
                  id: 'nin',
                  label: 'NIN Verify',
                  tone: 'emerald',
                  icon: <IdCard className="w-5 h-5" strokeWidth={2} />,
                },
                {
                  id: 'bvn',
                  label: 'BVN Verify',
                  tone: 'emerald',
                  icon: <Landmark className="w-5 h-5" strokeWidth={2} />,
                },
                {
                  id: 'plastic_id_card',
                  label: 'Plastic ID Card',
                  tone: 'emerald',
                  icon: <IdCard className="w-5 h-5" strokeWidth={2} />,
                },
                {
                  id: 'passport_studio',
                  label: 'Passport Studio',
                  tone: 'sky',
                  icon: <Camera className="w-5 h-5" strokeWidth={2} />,
                },
              ];
              const visibleQuickItems = quickItems
                .map((item) => ({
                  ...item,
                  access: evaluateServiceAccess(item.id, serviceControls, accessUser),
                }))
                .filter((item) => item.access.visible);
              if (visibleQuickItems.length === 0) return null;
              const colClass =
                visibleQuickItems.length === 1
                  ? 'grid-cols-1'
                  : visibleQuickItems.length === 2
                    ? 'grid-cols-2'
                    : visibleQuickItems.length === 3
                      ? 'grid-cols-3'
                      : 'grid-cols-4';
              return (
                <div className="bg-[#0D1629]/95 rounded-2xl px-2 py-3 sm:px-5 sm:py-3.5 border border-white/[0.08] shadow-[0_8px_24px_rgba(2,6,23,0.38)]">
                  <div className={`grid ${colClass} gap-1 sm:gap-4`}>
                    {visibleQuickItems.map((item) => (
                      <div key={item.id} className={`relative ${item.access.suspended ? 'opacity-75' : ''}`}>
                        {item.access.suspended && (
                          <span
                            title={item.access.suspendMessage}
                            className="pointer-events-none absolute top-0 right-1 z-10 px-1 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[8px] font-extrabold uppercase text-amber-300"
                          >
                            Paused
                          </span>
                        )}
                        <TiltQuickActionButton
                          onClick={() => openDashboardService(item.id)}
                          label={item.label}
                          tone={item.tone}
                          icon={item.icon}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Unified Services Grid Card (Compact 4-Column Outline Icons) */}
            <div className="bg-[#0D1629]/95 rounded-2xl px-2 py-4 sm:px-5 sm:py-5 border border-white/[0.08] shadow-[0_8px_24px_rgba(2,6,23,0.38)] space-y-5">
              <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-x-1.5 gap-y-4 sm:gap-x-3 sm:gap-y-5">
                {DASHBOARD_SERVICES.filter((s) => {
                  if (s.category === 'history') return false;
                  const access = evaluateServiceAccess(s.id, serviceControls, {
                    uid: firebaseUser?.uid || activeUser?.username,
                    email: activeUser?.email,
                    isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
                  });
                  return access.visible;
                }).map((service) => {
                  const IconComponent = service.icon;
                  const isPassportFeatured = service.id === 'passport_studio';
                  const svcAccess = evaluateServiceAccess(service.id, serviceControls, {
                    uid: firebaseUser?.uid || activeUser?.username,
                    email: activeUser?.email,
                    isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
                  });
                  return (
                    <button
                      key={service.id}
                      type="button"
                      onClick={() => openDashboardService(service.id)}
                      className={`service-tile-3d relative group flex flex-col items-center justify-start text-center py-1.5 px-1 rounded-xl cursor-pointer min-h-[68px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 ${
                        svcAccess.suspended
                          ? 'opacity-75 hover:opacity-95 bg-amber-500/[0.06] ring-1 ring-amber-400/30'
                          : isPassportFeatured
                            ? 'bg-sky-500/[0.09] hover:bg-sky-500/[0.16] ring-1 ring-sky-400/30'
                            : 'hover:bg-white/[0.05]'
                      }`}
                    >
                      {svcAccess.suspended && (
                        <span
                          title={svcAccess.suspendReason}
                          className="absolute top-1 right-1 px-1 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[8px] font-extrabold uppercase text-amber-300"
                        >
                          Paused
                        </span>
                      )}
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition-all duration-200 group-hover:scale-105 ${
                          isPassportFeatured
                            ? 'bg-sky-500/20 text-sky-300 group-hover:bg-sky-500/30 group-hover:text-white group-hover:shadow-[0_0_16px_rgba(56,189,248,0.35)]'
                            : `${getServiceIconTone(service.category)} group-hover:shadow-[0_0_14px_rgba(56,189,248,0.2)]`
                        }`}
                      >
                        <IconComponent className="w-[23px] h-[23px]" strokeWidth={1.75} />
                      </div>
                      <span
                        className={`text-[11px] sm:text-xs font-medium leading-tight mt-1.5 line-clamp-2 ${
                          isPassportFeatured
                            ? 'text-sky-100 font-semibold group-hover:text-white'
                            : 'text-slate-200 group-hover:text-white'
                        }`}
                      >
                        {service.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Bottom Section: Records, History & Recover Slip */}
              <div className="pt-4 border-t border-white/[0.08]">
                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-x-1.5 gap-y-4 sm:gap-x-3 sm:gap-y-5">
                  {DASHBOARD_SERVICES.filter((s) => s.category === 'history').map((service) => {
                    const IconComponent = service.icon;
                    return (
                      <button
                        key={service.id}
                        type="button"
                        onClick={() => openDashboardService(service.id)}
                        className="service-tile-3d group flex flex-col items-center justify-start text-center py-1.5 px-1 rounded-xl hover:bg-white/[0.05] cursor-pointer min-h-[68px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
                      >
                        <div
                          className={`w-10 h-10 rounded-full flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-hover:shadow-[0_0_14px_rgba(56,189,248,0.2)] ${getServiceIconTone(service.category)}`}
                        >
                          <IconComponent className="w-[23px] h-[23px]" strokeWidth={1.75} />
                        </div>
                        <span className="text-[11px] sm:text-xs font-medium text-slate-200 group-hover:text-white leading-tight mt-1.5 line-clamp-2">
                          {service.label}
                        </span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => openDashboardService('verifications')}
                    className="service-tile-3d group flex flex-col items-center justify-start text-center py-1.5 px-1 rounded-xl hover:bg-white/[0.05] cursor-pointer min-h-[68px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                  >
                    <div className="w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-400 group-hover:bg-emerald-500/25 group-hover:text-emerald-300 flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-hover:shadow-[0_0_14px_rgba(16,185,129,0.28)]">
                      <Receipt className="w-[22px] h-[22px]" strokeWidth={1.85} />
                    </div>
                    <span className="text-[11px] sm:text-xs font-medium text-slate-200 group-hover:text-white leading-tight mt-1.5 line-clamp-2">
                      Recover Slip
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : activeDashboardService === 'passport_studio' ? (
          <PassportPhotoStudio
            userId={
              firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user'
            }
            authSessionToken={authSessionToken ?? undefined}
            onBack={() => openDashboardService(null)}
            onSavedToCloud={() => setRecoveryRefreshSignal((n) => n + 1)}
          />
        ) : activeDashboardService === 'plastic_id_card' ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => openDashboardService(null)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D1629] border border-white/10 text-slate-100 hover:bg-[#13203C] hover:border-sky-400/30 font-semibold text-sm transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-sky-400" />
                <span>Back to Services</span>
              </button>

              <div className="inline-flex rounded-xl bg-[#070D1B] p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => setPlasticIdTab('bulk_a4')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    plasticIdTab === 'bulk_a4'
                      ? 'bg-sky-400 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Plastic ID Card (Bulk A4 · Premium)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPlasticIdTab('single_studio')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    plasticIdTab === 'single_studio'
                      ? 'bg-emerald-400 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Upload Image / PDF → A4 Studio
                </button>
              </div>
            </div>

            {plasticIdTab === 'bulk_a4' ? (
              <div className="bg-[#0D1629] rounded-3xl p-4 sm:p-6 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08]">
                <BulkNinA4SheetPanel
                  userId={
                    firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user'
                  }
                  authSessionToken={authSessionToken}
                  walletBalance={walletBalance}
                  ninUnitFee={160}
                  incomingSlip={pendingBulkSlip}
                  onIncomingSlipConsumed={() => setPendingBulkSlip(null)}
                  onWalletUpdated={(newBalance, txs) => {
                    setWalletBalance(newBalance);
                    if (txs && txs.length > 0) {
                      setTransactions((prev) => [
                        ...txs.map((t) => ({
                          id: t.id,
                          reference: t.reference,
                          type: t.type,
                          description: t.description,
                          amount: t.amount,
                          status: t.status,
                          timestamp: t.timestamp,
                        })),
                        ...prev,
                      ]);
                    }
                    void refreshWalletAccount(true);
                  }}
                  onOpenFundWallet={() => setIsPaystackOpen(true)}
                  onRecordVerified={() => setRecoveryRefreshSignal((n) => n + 1)}
                  hasTransactionPin={hasTransactionPin}
                  onPinUpdated={() => {
                    setHasTransactionPin(true);
                    if (firebaseAuth.currentUser?.uid) {
                      void syncUserTransactionPinStatus(firebaseAuth.currentUser.uid, true);
                    }
                  }}
                />
              </div>
            ) : (
              <PlasticIdCardStudio
                userId={
                  firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user'
                }
                authSessionToken={authSessionToken}
                walletBalance={walletBalance}
                ninUnitFee={160}
                onBack={() => openDashboardService(null)}
                onWalletUpdated={(newBalance, txs) => {
                  setWalletBalance(newBalance);
                  if (txs && txs.length > 0) {
                    setTransactions((prev) => [
                      ...txs.map((t) => ({
                        id: t.id,
                        reference: t.reference,
                        type: t.type,
                        description: t.description,
                        amount: t.amount,
                        status: t.status,
                        timestamp: t.timestamp,
                      })),
                      ...prev,
                    ]);
                  }
                  void refreshWalletAccount(true);
                }}
                onOpenFundWallet={() => setIsPaystackOpen(true)}
                onRecordVerified={() => setRecoveryRefreshSignal((n) => n + 1)}
                hasTransactionPin={hasTransactionPin}
                onPinUpdated={() => {
                  setHasTransactionPin(true);
                  if (firebaseAuth.currentUser?.uid) {
                    void syncUserTransactionPinStatus(firebaseAuth.currentUser.uid, true);
                  }
                }}
              />
            )}
          </section>
        ) : activeServiceConfig?.category === 'history' ? (
          /* ACTIVE VIEW: Verifications & Transaction History */
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => openDashboardService(null)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D1629] border border-white/10 text-slate-100 hover:bg-[#13203C] hover:border-sky-400/30 font-semibold text-sm transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-sky-400" />
                <span>Back to Services</span>
              </button>

              <button
                type="button"
                onClick={() => setIsPaystackOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold shadow-sm transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Fund Wallet</span>
              </button>
            </div>

            {/* Search & Recover Previously Verified Records / Slips (7 Days Free · Wallet Fee After 1 Week) */}
            <VerificationRecoveryPanel
              scope="user"
              cloudUserId={
                firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || ''
              }
              authSessionToken={authSessionToken}
              refreshSignal={recoveryRefreshSignal}
              walletBalance={walletBalance}
              onWalletDebited={(newBalance, tx) => {
                setWalletBalance(newBalance);
                if (tx) {
                  setTransactions((prev) => [
                    {
                      id: tx.id,
                      reference: tx.reference,
                      type: 'SERVICE_DEBIT',
                      description: tx.description,
                      amount: tx.amount,
                      status: 'COMPLETED',
                      timestamp: tx.timestamp,
                    },
                    ...prev,
                  ]);
                }
                void refreshWalletAccount(true);
              }}
              onOpenFundWallet={() => setIsPaystackOpen(true)}
              onSelectSlip={(slip, mode) => {
                setVerifiedBiodata(slip);
                setSlipModalMode(mode);
                setIsSlipModalOpen(true);
              }}
              onRunNewVerification={(prefill) => {
                openDashboardService('nin');
                setNinWorkspaceMode('verify');
                if (prefill) {
                  const compact = prefill.replace(/\s+/g, '');
                  if (/^\+?\d{10,15}$/.test(compact)) {
                    setLookupInput(compact);
                    setNinVerifyMethod(
                      compact.startsWith('0') || compact.startsWith('+') ? 'phone' : 'nin'
                    );
                  }
                }
              }}
            />

            {/* Submitted Manual Services & Released Admin Result Documents */}
            <UserManualSubmissionsPanel reviewRequests={userReviewRequests} />

            {/* Firebase Storage Document Manager (Uploaded Slips, Verified PDFs, A4 Sheets & Receipts) */}
            <CloudStorageManager
              scope="user"
              userId={
                firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user'
              }
              refreshSignal={recoveryRefreshSignal}
            />

            <div className="bg-[#0D1629] rounded-3xl p-5 sm:p-7 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-sky-500/12 border border-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
                    <activeServiceConfig.icon className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-slate-50">
                      {activeServiceConfig.label}
                    </h2>
                    <p className="text-xs text-slate-400">{activeServiceConfig.subtitle}</p>
                  </div>
                </div>

                <div className="inline-flex items-center p-1 bg-[#070D1B] border border-white/[0.08] rounded-xl self-start">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'services', label: 'Verifications' },
                      { id: 'funding', label: 'Deposits' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHistoryFilter(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        historyFilter === tab.id
                          ? 'bg-sky-400 text-slate-950 shadow-sm'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTransactions.length === 0 ? (
                !walletHydrated ? (
                  <div className="space-y-3 py-2" aria-label="Loading transaction history">
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#070D1B] border border-white/[0.06] animate-pulse"
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-white/[0.06] shrink-0" />
                          <div className="space-y-1.5 flex-1 min-w-0">
                            <div className="h-3.5 w-48 max-w-full rounded bg-white/[0.08]" />
                            <div className="h-2.5 w-28 rounded bg-white/[0.05]" />
                          </div>
                        </div>
                        <div className="h-3.5 w-20 rounded bg-white/[0.08] shrink-0" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-10 text-slate-400 text-sm">
                    No records yet in this category. Launch any verification or fund your wallet to see history here.
                  </div>
                )
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-slate-400 text-xs">
                        <th className="py-3 pr-4 font-semibold">Reference</th>
                        <th className="py-3 pr-4 font-semibold">Service / Details</th>
                        <th className="py-3 pr-4 font-semibold">Amount</th>
                        <th className="py-3 pr-4 font-semibold">Status</th>
                        <th className="py-3 pr-4 font-semibold">Time</th>
                        <th className="py-3 font-semibold text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {filteredTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-white/[0.03] transition-colors">
                          <td className="py-3.5 pr-4 font-mono text-xs text-slate-400 whitespace-nowrap">
                            {tx.reference}
                          </td>
                          <td className="py-3.5 pr-4 text-slate-100 font-medium">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                  tx.amount >= 0
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-sky-500/15 text-sky-300'
                                }`}
                              >
                                {tx.amount >= 0 ? (
                                  <ArrowDownLeft className="w-4 h-4" />
                                ) : (
                                  <ArrowUpRight className="w-4 h-4" />
                                )}
                              </span>
                              <span>{tx.description}</span>
                            </div>
                          </td>
                          <td
                            className={`py-3.5 pr-4 font-bold tabular-nums whitespace-nowrap ${
                              tx.amount >= 0 ? 'text-emerald-400' : 'text-slate-100'
                            }`}
                          >
                            {tx.amount >= 0
                              ? `+₦${tx.amount.toLocaleString()}`
                              : `-₦${Math.abs(tx.amount).toLocaleString()}`}
                          </td>
                          <td className="py-3.5 pr-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold text-xs ${
                                tx.status === 'FAILED'
                                  ? 'text-rose-400'
                                  : tx.status === 'REFUNDED'
                                    ? 'text-sky-300'
                                    : 'text-emerald-400'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {tx.status}
                            </span>
                          </td>
                          <td className="py-3.5 pr-4 text-slate-400 text-xs tabular-nums whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {tx.timestamp}
                            </span>
                          </td>
                          <td className="py-3.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                showTransactionSuccess({
                                  title: 'Transaction Successful!',
                                  message: `${tx.description} — Ref #${tx.reference}.`,
                                  reference: tx.reference,
                                  amount: Math.abs(tx.amount),
                                  serviceId: tx.amount >= 0 ? 'wallet_funding' : activeServiceConfig?.id || 'history',
                                  serviceName: tx.description,
                                  theme: tx.amount >= 0 ? 'emerald' : 'sky',
                                  statusLabel: tx.status,
                                  dateLabel: tx.timestamp,
                                  details: [
                                    { label: 'Type', value: tx.amount >= 0 ? 'Wallet Credit' : 'Service Debit' },
                                    { label: 'Status', value: tx.status },
                                    { label: 'Date & Time', value: tx.timestamp },
                                  ],
                                  primaryButtonLabel: 'View Receipt',
                                  secondaryButtonLabel: 'Close',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-sky-500/20 border border-white/10 hover:border-sky-400/35 text-xs font-semibold text-slate-200 hover:text-sky-200 transition cursor-pointer"
                              title="View or Download 3XHUB Receipt"
                            >
                              <Receipt className="w-3.5 h-3.5 text-sky-300" />
                              Receipt
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        ) : activeServiceConfig ? (
          /* ACTIVE VIEW: Unified Obsidian-Navy Execution Workspace for BVN, VTU, CAC, NIN Mod, etc. */
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => openDashboardService(null)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D1629] border border-white/10 text-slate-100 hover:bg-[#13203C] hover:border-sky-400/30 font-semibold text-sm transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-sky-400" />
                <span>Back to Services</span>
              </button>

              {activeServiceConfig.category !== 'vtu' && (
                <span className="text-xs sm:text-sm font-bold text-sky-300 tabular-nums">
                  Service Fee: ₦{effectiveServiceFee.toLocaleString()}
                </span>
              )}
            </div>

            <div className="bg-[#0D1629] rounded-3xl p-5 sm:p-8 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08] overflow-hidden">
              <div
                className={`grid gap-7 items-start min-w-0 ${
                  activeServiceConfig.category === 'vtu' || activeServiceConfig.id === 'bvn_retrieve'
                    ? 'grid-cols-1'
                    : 'lg:grid-cols-2'
                }`}
              >
                <div className="space-y-5 min-w-0">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-sky-500/12 border border-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
                      <activeServiceConfig.icon className="w-7 h-7" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-xl sm:text-2xl font-bold text-slate-50 break-words">
                        {activeServiceConfig.label}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-400 mt-0.5 break-words">
                        {activeServiceConfig.subtitle}
                      </p>
                    </div>
                  </div>

                  {activeServiceConfig.category === 'vtu' ? (
                    activeServiceConfig.id === 'buy_data' ? (
                      <BuyDataPage
                        cloudUserId={
                          firebaseAuth.currentUser?.uid ||
                          activeUser?.username ||
                          activeUser?.email ||
                          ''
                        }
                        authSessionToken={authSessionToken}
                        walletBalance={walletBalance}
                        onWalletUpdated={(newBalance, freshTxs) => {
                          setWalletBalance(newBalance);
                          if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                            setTransactions((prev) => {
                              const existingIds = new Set(prev.map((t) => t.id));
                              return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                            });
                          }
                          void refreshWalletAccount(true);
                        }}
                        onOpenFundWallet={() => setIsPaystackOpen(true)}
                        onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                          setCustomPinExecutor(() => executor);
                          setPinModalError(null);
                          setPinModalMode('authorize');
                          setPendingPinSummary({
                            serviceLabel: title,
                            targetSummary,
                            amountFee: actionFee,
                          });
                          setIsPinModalOpen(true);
                        }}
                        onTransactionSuccess={showTransactionSuccess}
                        onTransactionError={showTransactionError}
                      />
                    ) : activeServiceConfig.id === 'buy_airtime' ? (
                      <BuyAirtimePage
                        cloudUserId={
                          firebaseAuth.currentUser?.uid ||
                          activeUser?.username ||
                          activeUser?.email ||
                          ''
                        }
                        authSessionToken={authSessionToken}
                        walletBalance={walletBalance}
                        onWalletUpdated={(newBalance, freshTxs) => {
                          setWalletBalance(newBalance);
                          if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                            setTransactions((prev) => {
                              const existingIds = new Set(prev.map((t) => t.id));
                              return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                            });
                          }
                          void refreshWalletAccount(true);
                        }}
                        onOpenFundWallet={() => setIsPaystackOpen(true)}
                        onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                          setCustomPinExecutor(() => executor);
                          setPinModalError(null);
                          setPinModalMode('authorize');
                          setPendingPinSummary({
                            serviceLabel: title,
                            targetSummary,
                            amountFee: actionFee,
                          });
                          setIsPinModalOpen(true);
                        }}
                        onTransactionSuccess={showTransactionSuccess}
                        onTransactionError={showTransactionError}
                      />
                    ) : activeServiceConfig.id === 'exam_pins' ? (
                      <ExamPinsPage
                        cloudUserId={
                          firebaseAuth.currentUser?.uid ||
                          activeUser?.username ||
                          activeUser?.email ||
                          ''
                        }
                        authSessionToken={authSessionToken}
                        walletBalance={walletBalance}
                        onWalletUpdated={(newBalance, freshTxs) => {
                          setWalletBalance(newBalance);
                          if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                            setTransactions((prev) => {
                              const existingIds = new Set(prev.map((t) => t.id));
                              return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                            });
                          }
                          void refreshWalletAccount(true);
                        }}
                        onOpenFundWallet={() => setIsPaystackOpen(true)}
                        onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                          setCustomPinExecutor(() => executor);
                          setPinModalError(null);
                          setPinModalMode('authorize');
                          setPendingPinSummary({
                            serviceLabel: title,
                            targetSummary,
                            amountFee: actionFee,
                          });
                          setIsPinModalOpen(true);
                        }}
                        onTransactionSuccess={showTransactionSuccess}
                        onTransactionError={showTransactionError}
                      />
                    ) : activeServiceConfig.id === 'vtu_hub' && vtuHubMode === 'orbit' ? (
                      <OrbitalServicesHub
                        onSelectVtuModule={(moduleId) => {
                          if (moduleId === 'data') {
                            openDashboardService('buy_data');
                            return;
                          }
                          if (moduleId === 'airtime') {
                            openDashboardService('buy_airtime');
                            return;
                          }
                          if (moduleId === 'education') {
                            openDashboardService('exam_pins');
                            return;
                          }
                          setSelectedVtuModule(moduleId);
                          setVtuHubMode('module');
                        }}
                        onSelectPortalService={(serviceId) => {
                          openDashboardService(serviceId as DashboardServiceId);
                        }}
                      />
                    ) : (
                      <div className="space-y-4">
                        {activeServiceConfig.id === 'vtu_hub' && (
                          <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/10">
                            <button
                              type="button"
                              onClick={() => setVtuHubMode('orbit')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-sky-400/25 text-xs font-bold text-sky-300 cursor-pointer transition"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              <span>Back to Orbital Hub</span>
                            </button>
                            <span className="text-[11px] font-semibold text-slate-400">
                              VTU &amp; Digital Workspace
                            </span>
                          </div>
                        )}
                        <VtuDigitalHub
                          key={selectedVtuModule}
                          initialModule={selectedVtuModule}
                          authSessionToken={authSessionToken}
                          walletBalance={walletBalance}
                          onWalletUpdated={(newBalance, freshTxs) => {
                            setWalletBalance(newBalance);
                            if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                              setTransactions((prev) => {
                                const existingIds = new Set(prev.map((t) => t.id));
                                return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                              });
                            }
                            void refreshWalletAccount(true);
                          }}
                          onOpenFundWallet={() => setIsPaystackOpen(true)}
                          onRequestPinAction={(title, actionFee, executor) => {
                            setCustomPinExecutor(() => executor);
                            setPinModalError(null);
                            setPinModalMode('authorize');
                            setPendingPinSummary({
                              serviceLabel: title,
                              targetSummary: '3X Hub VTU & Digital Services',
                              amountFee: actionFee,
                            });
                            setIsPinModalOpen(true);
                          }}
                          onTransactionSuccess={showTransactionSuccess}
                          onTransactionError={showTransactionError}
                        />
                      </div>
                    )
                  ) : activeServiceConfig.id === 'nin' ? (
                    <div className="space-y-4">
                      {/* Verify New vs Search / Recover Lost Slip Switcher */}
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#070D1B] border border-white/10">
                        <button
                          type="button"
                          onClick={() => setNinWorkspaceMode('verify')}
                          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                            ninWorkspaceMode === 'verify'
                              ? 'bg-sky-400 text-slate-950 shadow-sm'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Verify New (₦{effectiveServiceFee.toLocaleString()})
                        </button>
                        <button
                          type="button"
                          onClick={() => setNinWorkspaceMode('recover')}
                          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                            ninWorkspaceMode === 'recover'
                              ? 'bg-emerald-400 text-slate-950 shadow-sm'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Search / Recover Slip (7 Days Free)
                        </button>
                      </div>

                      {ninWorkspaceMode === 'recover' ? (
                        <VerificationRecoveryPanel
                          scope="user"
                          cloudUserId={
                            firebaseAuth.currentUser?.uid ||
                            activeUser?.username ||
                            activeUser?.email ||
                            ''
                          }
                          compact
                          authSessionToken={authSessionToken}
                          refreshSignal={recoveryRefreshSignal}
                          walletBalance={walletBalance}
                          onWalletDebited={(newBalance, tx) => {
                            setWalletBalance(newBalance);
                            if (tx) {
                              setTransactions((prev) => [
                                {
                                  id: tx.id,
                                  reference: tx.reference,
                                  type: 'SERVICE_DEBIT',
                                  description: tx.description,
                                  amount: tx.amount,
                                  status: 'COMPLETED',
                                  timestamp: tx.timestamp,
                                },
                                ...prev,
                              ]);
                            }
                            void refreshWalletAccount(true);
                          }}
                          onOpenFundWallet={() => setIsPaystackOpen(true)}
                          onSelectSlip={(slip, mode) => {
                            setVerifiedBiodata(slip);
                            setSlipModalMode(mode);
                            setIsSlipModalOpen(true);
                          }}
                          onRunNewVerification={(prefill) => {
                            setNinWorkspaceMode('verify');
                            if (prefill) {
                              const compact = prefill.replace(/\s+/g, '');
                              if (/^\+?\d{10,15}$/.test(compact)) {
                                setLookupInput(compact);
                                setNinVerifyMethod(
                                  compact.startsWith('0') || compact.startsWith('+')
                                    ? 'phone'
                                    : 'nin'
                                );
                              }
                            }
                          }}
                        />
                      ) : (
                        <>
                          {/* Unified Verification Method Switcher: Verify by NIN / Verify by Phone Number */}
                          <div>
                            <span className="block text-xs font-semibold text-slate-200 mb-1.5">
                              Verification Method
                            </span>
                            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#070D1B] border border-white/15">
                              <button
                                type="button"
                                onClick={() => {
                                  setNinVerifyMethod('nin');
                                  setLookupInput('');
                                }}
                                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                                  ninVerifyMethod === 'nin'
                                    ? 'bg-sky-400 text-slate-950 shadow-sm'
                                    : 'text-slate-300 hover:text-white'
                                }`}
                              >
                                Verify by NIN
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setNinVerifyMethod('phone');
                                  setLookupInput('');
                                }}
                                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                                  ninVerifyMethod === 'phone'
                                    ? 'bg-sky-400 text-slate-950 shadow-sm'
                                    : 'text-slate-300 hover:text-white'
                                }`}
                              >
                                Verify by Phone Number
                              </button>
                            </div>
                          </div>

                          <div>
                            <label
                              htmlFor="service-input"
                              className="block text-xs font-semibold text-slate-200 mb-1.5"
                            >
                              {ninVerifyMethod === 'phone'
                                ? 'Nigerian Phone Number (11 digits)'
                                : '11-Digit NIN Number'}
                            </label>
                            <input
                              id="service-input"
                              type="text"
                              inputMode={ninVerifyMethod === 'phone' ? 'tel' : 'numeric'}
                              maxLength={ninVerifyMethod === 'phone' ? 18 : 14}
                              value={lookupInput}
                              onChange={(e) => setLookupInput(e.target.value)}
                              placeholder={
                                ninVerifyMethod === 'phone'
                                  ? '08012345678 or +234 801 234 5678'
                                  : 'Enter 11-digit NIN Number'
                              }
                              className="w-full px-4 py-3.5 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
                            />
                            {ninVerifyMethod === 'phone' && lookupInput.trim() && (
                              <p className="mt-1.5 text-[11px] font-medium text-slate-400">
                                {(() => {
                                  const norm = normalizeNigerianPhone(lookupInput);
                                  return isValidNigerianPhone(norm) ? (
                                    <span className="text-emerald-300">
                                      Normalized to 11-digit format: <strong className="font-mono">{norm}</strong>
                                    </span>
                                  ) : (
                                    <span className="text-amber-300">
                                      Enter a valid 11-digit Nigerian phone number (e.g. 08012345678).
                                    </span>
                                  );
                                })()}
                              </p>
                            )}
                          </div>

                          {/* 5 Official Verifyplatform NIN Slip Type Cards */}
                          <NinSlipSelectorCards
                            selectedSlip={ninSlipType}
                            onSelectSlip={(slip) => setNinSlipType(slip)}
                            fees={{
                              basic_slip: liveVerifyPricing.ninBasic,
                              regular_slip: liveVerifyPricing.ninRegular,
                              standard_slip: liveVerifyPricing.ninStandard,
                              premium_slip: liveVerifyPricing.ninPremium,
                              vnin_slip: liveVerifyPricing.ninVnin,
                            }}
                          />

                          <div>
                            <label
                              htmlFor="nin-verify-amount"
                              className="block text-xs font-semibold text-slate-200 mb-1.5"
                            >
                              Amount
                            </label>
                            <input
                              id="nin-verify-amount"
                              type="text"
                              readOnly
                              value={`₦${effectiveServiceFee.toLocaleString()}`}
                              className="w-full px-4 py-3.5 rounded-xl bg-[#070D1B]/80 border border-white/12 text-sky-300 text-sm font-bold tabular-nums outline-none cursor-default"
                            />
                          </div>

                          <label
                            htmlFor="nin-consent-checkbox"
                            className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer select-none"
                          >
                            <input
                              id="nin-consent-checkbox"
                              type="checkbox"
                              checked={ninConsentChecked}
                              onChange={(e) => setNinConsentChecked(e.target.checked)}
                              className="mt-0.5 w-4 h-4 rounded accent-sky-400 shrink-0 cursor-pointer"
                            />
                            <span className="text-xs text-slate-200 leading-relaxed font-medium">
                              I acknowledge that I have gotten consent from the data subject to use their
                              data for verification purposes on our platform
                            </span>
                          </label>

                          <div className="space-y-2.5 pt-1">
                            {walletBalance < effectiveServiceFee && (
                              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-200 flex items-center justify-between gap-2">
                                <span>
                                  Insufficient wallet balance. Fund at least ₦
                                  {(effectiveServiceFee - walletBalance).toLocaleString()} more (Fee: ₦
                                  {effectiveServiceFee.toLocaleString()}) to verify.
                                </span>
                              </div>
                            )}
                            <button
                              type="button"
                              disabled={submittingService || walletBalance < effectiveServiceFee}
                              onClick={() => void handleExecuteService()}
                              className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-55 disabled:cursor-not-allowed text-slate-950 font-extrabold text-sm tracking-wide uppercase shadow-md shadow-sky-500/20 active:scale-[0.99] transition cursor-pointer"
                            >
                              {submittingService ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>VERIFYING...</span>
                                </>
                              ) : walletBalance < effectiveServiceFee ? (
                                <span>TOP UP WALLET TO VERIFY (₦{effectiveServiceFee.toLocaleString()})</span>
                              ) : (
                                <span>
                                  {ninVerifyMethod === 'phone'
                                    ? 'VERIFY BY PHONE NUMBER'
                                    : 'VERIFY BY NIN'}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setIsPaystackOpen(true)}
                              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 font-semibold text-xs transition cursor-pointer"
                            >
                              <Wallet className="w-4 h-4" />
                              <span>Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : activeServiceConfig.id === 'bvn' ? (
                    <div className="space-y-4">
                      {/* BVN Verification Method — BVN Number ONLY */}
                      <div className="rounded-2xl bg-[#070D1B] border border-sky-400/35 px-4 py-3 flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-xs font-extrabold text-white">BVN number</p>
                          <p className="text-[11px] text-slate-400">
                            Verify a Bank Verification Number (11 digits). Returns authentic 3X Hub BVN slip.
                          </p>
                        </div>
                        <span className="w-5 h-5 rounded-full border-2 border-sky-400 bg-sky-400/20 flex items-center justify-center shrink-0">
                          <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                        </span>
                      </div>

                      <div>
                        <label
                          htmlFor="service-input"
                          className="block text-xs font-semibold text-slate-200 mb-1.5"
                        >
                          11-Digit BVN Number
                        </label>
                        <input
                          id="service-input"
                          type="text"
                          inputMode="numeric"
                          maxLength={11}
                          value={lookupInput}
                          onChange={(e) => setLookupInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
                          placeholder="Enter 11-digit BVN Number (e.g. 22212345678)"
                          className="w-full px-4 py-3.5 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-mono font-semibold tracking-wider placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
                        />
                        {lookupInput.length > 0 && lookupInput.length < 11 && (
                          <p className="mt-1.5 text-[11px] font-medium text-amber-300">
                            {11 - lookupInput.length} more digit{11 - lookupInput.length === 1 ? '' : 's'} required ({lookupInput.length}/11).
                          </p>
                        )}
                      </div>

                      {/* 2 Official Verifyplatform BVN Slip Type Cards */}
                      <BvnSlipSelectorCards
                        selectedSlip={bvnSlipType}
                        onSelectSlip={(slip) => setBvnSlipType(slip)}
                        fees={{
                          full_details: liveVerifyPricing.bvnFullDetails,
                          premium: liveVerifyPricing.bvnPremium,
                        }}
                      />

                      <div>
                        <label
                          htmlFor="bvn-verify-amount"
                          className="block text-xs font-semibold text-slate-200 mb-1.5"
                        >
                          Amount
                        </label>
                        <input
                          id="bvn-verify-amount"
                          type="text"
                          readOnly
                          value={`₦${effectiveServiceFee.toLocaleString()}`}
                          className="w-full px-4 py-3.5 rounded-xl bg-[#070D1B]/80 border border-white/12 text-sky-300 text-sm font-bold tabular-nums outline-none cursor-default"
                        />
                      </div>

                      <label
                        htmlFor="bvn-consent-checkbox"
                        className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer select-none"
                      >
                        <input
                          id="bvn-consent-checkbox"
                          type="checkbox"
                          checked={bvnConsentChecked}
                          onChange={(e) => setBvnConsentChecked(e.target.checked)}
                          className="mt-0.5 w-4 h-4 rounded accent-sky-400 shrink-0 cursor-pointer"
                        />
                        <span className="text-xs text-slate-200 leading-relaxed font-medium">
                          I acknowledge that I have gotten consent from the data subject to use their
                          data for verification purposes on our platform
                        </span>
                      </label>

                      <div className="space-y-2.5 pt-1">
                        {walletBalance < effectiveServiceFee && (
                          <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-200 flex items-center justify-between gap-2">
                            <span>
                              Insufficient wallet balance. Fund at least ₦
                              {(effectiveServiceFee - walletBalance).toLocaleString()} more (Fee: ₦
                              {effectiveServiceFee.toLocaleString()}) to verify.
                            </span>
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={submittingService || walletBalance < effectiveServiceFee}
                          onClick={() => void handleExecuteService()}
                          className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-55 disabled:cursor-not-allowed text-slate-950 font-extrabold text-sm tracking-wide uppercase shadow-md shadow-sky-500/20 active:scale-[0.99] transition cursor-pointer"
                        >
                          {submittingService ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>VERIFYING BVN...</span>
                            </>
                          ) : walletBalance < effectiveServiceFee ? (
                            <span>TOP UP WALLET TO VERIFY (₦{effectiveServiceFee.toLocaleString()})</span>
                          ) : (
                            <span>VERIFY BY BVN NUMBER</span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsPaystackOpen(true)}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 font-semibold text-xs transition cursor-pointer"
                        >
                          <Wallet className="w-4 h-4" />
                          <span>Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})</span>
                        </button>
                      </div>
                    </div>
                  ) : activeServiceConfig.id === 'bvn_retrieve' ? (
                    <BvnRetrievalPanel
                      cloudUserId={
                        firebaseAuth.currentUser?.uid ||
                        activeUser?.username ||
                        activeUser?.email ||
                        ''
                      }
                      authSessionToken={authSessionToken}
                      walletBalance={walletBalance}
                      fee={liveVerifyPricing.bvnRetrieval}
                      onWalletUpdated={(newBalance, freshTx) => {
                        setWalletBalance(newBalance);
                        if (freshTx) {
                          setTransactions((prev) => {
                            const existingIds = new Set(prev.map((t) => t.id));
                            if (existingIds.has(freshTx.id)) return prev;
                            return [
                              {
                                id: freshTx.id,
                                reference: freshTx.reference,
                                type: freshTx.amount >= 0 ? 'WALLET_REFUND' : 'SERVICE_DEBIT',
                                description: freshTx.description,
                                amount: freshTx.amount,
                                status: freshTx.status,
                                timestamp: freshTx.timestamp,
                              },
                              ...prev,
                            ];
                          });
                        }
                        void refreshWalletAccount(true);
                      }}
                      onOpenFundWallet={() => setIsPaystackOpen(true)}
                      onVerifyBvnSlip={(bvn) => {
                        openDashboardService('bvn');
                        setLookupInput(bvn);
                      }}
                      onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                        setCustomPinExecutor(() => executor);
                        setPinModalError(null);
                        setPinModalMode('authorize');
                        setPendingPinSummary({
                          serviceLabel: title,
                          targetSummary,
                          amountFee: actionFee,
                        });
                        setIsPinModalOpen(true);
                      }}
                      onTransactionSuccess={showTransactionSuccess}
                      onTransactionError={showTransactionError}
                    />
                  ) : activeServiceConfig.id === 'demo' ? (
                    <DemographicSearchPanel
                      version={demoVersion}
                      onVersionChange={(v) => {
                        setDemoVersion(v);
                        setLookupOutput(null);
                        setLookupIsError(false);
                      }}
                      firstName={demoFirstName}
                      onFirstNameChange={setDemoFirstName}
                      lastName={demoLastName}
                      onLastNameChange={setDemoLastName}
                      gender={demoGender}
                      onGenderChange={setDemoGender}
                      dateOfBirth={demoDob}
                      onDateOfBirthChange={setDemoDob}
                      slipType={demoSlipType}
                      onSlipTypeChange={setDemoSlipType}
                      serviceFee={effectiveServiceFee}
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'bvn_onboard' ? (
                    <BvnUserOnboardPanel
                      form={bvnOnboardForm}
                      onChange={(patch) =>
                        setBvnOnboardForm((prev) => ({ ...prev, ...patch }))
                      }
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'newspaper_pub' ? (
                    <NewspaperPublicationPanel
                      form={newspaperForm}
                      onChange={(patch) =>
                        setNewspaperForm((prev) => ({ ...prev, ...patch }))
                      }
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'bvn_mod' ? (
                    <BvnModificationPanel
                      form={bvnModForm}
                      onChange={(patch) =>
                        setBvnModForm((prev) => ({ ...prev, ...patch }))
                      }
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'nin_mod' ? (
                    <NinModificationPanel
                      form={ninModForm}
                      onChange={(patch) =>
                        setNinModForm((prev) => ({ ...prev, ...patch }))
                      }
                      walletBalance={walletBalance}
                      transactions={transactions}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'attestation' ? (
                    <AttestationPanel
                      form={attestationForm}
                      onChange={(patch) =>
                        setAttestationForm((prev) => ({ ...prev, ...patch }))
                      }
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onOpenTopUp={() => setIsPaystackOpen(true)}
                    />
                  ) : activeServiceConfig.id === 'nin_validation' ? (
                    <NinValidationPage
                      authSessionToken={authSessionToken}
                      walletBalance={walletBalance}
                      defaultFee={activeServiceConfig.fee}
                      onWalletUpdated={(newBalance, freshTxs) => {
                        setWalletBalance(newBalance);
                        if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                          setTransactions((prev) => {
                            const existingIds = new Set(prev.map((t) => t.id));
                            return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                          });
                        }
                        void refreshWalletAccount(true);
                      }}
                      onOpenFundWallet={() => setIsPaystackOpen(true)}
                      onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                        setCustomPinExecutor(() => executor);
                        setPinModalError(null);
                        setPinModalMode('authorize');
                        setPendingPinSummary({
                          serviceLabel: title,
                          targetSummary,
                          amountFee: actionFee,
                        });
                        setIsPinModalOpen(true);
                      }}
                      onServiceResult={(resultPayload) => {
                        setVerifiedBiodata(null);
                        setLookupOutput(null);
                        setHubServiceResult(resultPayload);
                      }}
                      onTransactionSuccess={showTransactionSuccess}
                      onTransactionError={showTransactionError}
                      onRecordHistory={(entry) => {
                        if (firebaseUser && entry.reference) {
                          void recordServiceExecution({
                            uid: firebaseUser.uid,
                            newBalance:
                              typeof entry.newBalance === 'number'
                                ? entry.newBalance
                                : walletBalance,
                            reference: entry.reference,
                            serviceId: entry.serviceId,
                            serviceLabel: entry.serviceLabel,
                            inputSummary: entry.inputSummary,
                            description: entry.description,
                            fee: entry.fee,
                          }).catch(() => null);
                        }
                      }}
                    />
                  ) : activeServiceConfig.id === 'personalization' ? (
                    <NinPersonalisationPage
                      authSessionToken={authSessionToken}
                      walletBalance={walletBalance}
                      defaultFee={activeServiceConfig.fee}
                      onWalletUpdated={(newBalance, freshTxs) => {
                        setWalletBalance(newBalance);
                        if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                          setTransactions((prev) => {
                            const existingIds = new Set(prev.map((t) => t.id));
                            return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                          });
                        }
                        void refreshWalletAccount(true);
                      }}
                      onOpenFundWallet={() => setIsPaystackOpen(true)}
                      onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                        setCustomPinExecutor(() => executor);
                        setPinModalError(null);
                        setPinModalMode('authorize');
                        setPendingPinSummary({
                          serviceLabel: title,
                          targetSummary,
                          amountFee: actionFee,
                        });
                        setIsPinModalOpen(true);
                      }}
                      onServiceResult={(resultPayload) => {
                        setVerifiedBiodata(null);
                        setLookupOutput(null);
                        setHubServiceResult(resultPayload);
                      }}
                      onTransactionSuccess={showTransactionSuccess}
                      onTransactionError={showTransactionError}
                      onRecordHistory={(entry) => {
                        if (firebaseUser && entry.reference) {
                          void recordServiceExecution({
                            uid: firebaseUser.uid,
                            newBalance:
                              typeof entry.newBalance === 'number'
                                ? entry.newBalance
                                : walletBalance,
                            reference: entry.reference,
                            serviceId: entry.serviceId,
                            serviceLabel: entry.serviceLabel,
                            inputSummary: entry.inputSummary,
                            description: entry.description,
                            fee: entry.fee,
                          }).catch(() => null);
                        }
                      }}
                    />
                  ) : activeServiceConfig.id === 'ipe_clearance' ||
                    activeServiceConfig.id === 'ipe_mod_clearance' ? (
                    <IpeClearancePage
                      variant={
                        activeServiceConfig.id === 'ipe_mod_clearance'
                          ? 'ipe_modification'
                          : 'ipe'
                      }
                      authSessionToken={authSessionToken}
                      walletBalance={walletBalance}
                      defaultFee={activeServiceConfig.fee}
                      onWalletUpdated={(newBalance, freshTxs) => {
                        setWalletBalance(newBalance);
                        if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                          setTransactions((prev) => {
                            const existingIds = new Set(prev.map((t) => t.id));
                            return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                          });
                        }
                        void refreshWalletAccount(true);
                      }}
                      onOpenFundWallet={() => setIsPaystackOpen(true)}
                      onRequestPinAction={(title, targetSummary, actionFee, executor) => {
                        setCustomPinExecutor(() => executor);
                        setPinModalError(null);
                        setPinModalMode('authorize');
                        setPendingPinSummary({
                          serviceLabel: title,
                          targetSummary,
                          amountFee: actionFee,
                        });
                        setIsPinModalOpen(true);
                      }}
                      onServiceResult={(resultPayload) => {
                        setVerifiedBiodata(null);
                        setLookupOutput(null);
                        setHubServiceResult(resultPayload);
                      }}
                      onTransactionSuccess={showTransactionSuccess}
                      onTransactionError={showTransactionError}
                      onRecordHistory={(entry) => {
                        if (firebaseUser && entry.reference) {
                          void recordServiceExecution({
                            uid: firebaseUser.uid,
                            newBalance:
                              typeof entry.newBalance === 'number'
                                ? entry.newBalance
                                : walletBalance,
                            reference: entry.reference,
                            serviceId: entry.serviceId,
                            serviceLabel: entry.serviceLabel,
                            inputSummary: entry.inputSummary,
                            description: entry.description,
                            fee: entry.fee,
                          }).catch(() => null);
                        }
                      }}
                    />
                  ) : activeServiceConfig.id === 'verify_hub' ? (
                    <VerifyPlatformHub
                      initialMode="lookups"
                      initialAsyncType="ipe"
                      authSessionToken={authSessionToken}
                      onWalletUpdated={(newBalance, freshTxs) => {
                        setWalletBalance(newBalance);
                        if (Array.isArray(freshTxs) && freshTxs.length > 0) {
                          setTransactions((prev) => {
                            const existingIds = new Set(prev.map((t) => t.id));
                            return [...freshTxs.filter((t) => !existingIds.has(t.id)), ...prev];
                          });
                        }
                      }}
                      onRequestPinAction={(title, actionFee, executor) => {
                        setCustomPinExecutor(() => executor);
                        setPinModalError(null);
                        setPinModalMode('authorize');
                        setPendingPinSummary({
                          serviceLabel: title,
                          targetSummary: '3X Hub Live Verification',
                          amountFee: actionFee,
                        });
                        setIsPinModalOpen(true);
                      }}
                      onServiceResult={(resultPayload) => {
                        setVerifiedBiodata(null);
                        setLookupOutput(null);
                        setHubServiceResult(resultPayload);
                      }}
                      onTransactionSuccess={showTransactionSuccess}
                      onTransactionError={showTransactionError}
                      onRecordHistory={(entry) => {
                        if (firebaseUser && entry.reference) {
                          void recordServiceExecution({
                            uid: firebaseUser.uid,
                            newBalance:
                              typeof entry.newBalance === 'number'
                                ? entry.newBalance
                                : walletBalance,
                            reference: entry.reference,
                            serviceId: entry.serviceId,
                            serviceLabel: entry.serviceLabel,
                            inputSummary: entry.inputSummary,
                            description: entry.description,
                            fee: entry.fee,
                          }).catch(() => null);
                        }
                      }}
                    />
                  ) : activeServiceConfig.id === 'kyb_cac' ||
                    activeServiceConfig.id === 'kyb_tin' ||
                    activeServiceConfig.id === 'nuban_verify' ||
                    activeServiceConfig.id === 'biometrics_verify' ? (
                    <LumiIdServicesPanel
                      mode={
                        activeServiceConfig.id === 'kyb_cac'
                          ? 'kyb_cac'
                          : activeServiceConfig.id === 'kyb_tin'
                            ? 'kyb_tin'
                            : activeServiceConfig.id === 'nuban_verify'
                              ? 'nuban'
                              : 'biometrics'
                      }
                      value={lumiIdForm}
                      onChange={setLumiIdForm}
                      walletBalance={walletBalance}
                      submitting={submittingService}
                      onSubmit={() => handleExecuteService()}
                      onFundWallet={() => setIsPaystackOpen(true)}
                    />
                  ) : (
                    <>
                      <div>
                        <label
                          htmlFor="service-input"
                          className="block text-xs font-semibold text-slate-300 mb-1.5"
                        >
                          {activeServiceConfig.inputLabel}
                        </label>
                        <input
                          id="service-input"
                          type="text"
                          value={lookupInput}
                          onChange={(e) => setLookupInput(e.target.value)}
                          placeholder={activeServiceConfig.inputPlaceholder}
                          className="w-full px-4 py-3.5 rounded-xl bg-[#070D1B] border border-white/12 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={submittingService}
                          onClick={() => void handleExecuteService()}
                          className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-65 text-slate-950 font-bold text-sm shadow-md shadow-sky-500/20 active:scale-[0.99] transition cursor-pointer"
                        >
                          {submittingService ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Send className="w-4 h-4" />
                          )}
                          <span>
                            {submittingService
                              ? 'Processing Live...'
                              : `Submit Request (₦${effectiveServiceFee.toLocaleString()})`}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setIsPaystackOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-sky-300 font-semibold text-sm transition cursor-pointer"
                        >
                          <Wallet className="w-4 h-4" />
                          <span>Top Up Wallet</span>
                        </button>
                      </div>
                    </>
                  )}

                </div>

                {/* Live Service Result Panel (displays output, slips, PDFs, receipts, and errors for EVERY service) */}
                {activeServiceConfig.category !== 'vtu' && activeServiceConfig.id !== 'bvn_retrieve' && (
                <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#081020] to-[#111B36] p-5 flex flex-col justify-between space-y-4 lg:sticky lg:top-24 min-h-[260px]">
                  {submittingService ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center py-8 space-y-3">
                      <div className="w-14 h-14 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center">
                        <Loader2 className="w-7 h-7 animate-spin" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-base font-bold text-slate-50">
                          Processing {activeServiceConfig.label}...
                        </h3>
                        <p className="text-xs text-slate-400">
                          Connecting to live verification &amp; service gateway. Your result will appear right here.
                        </p>
                      </div>
                    </div>
                  ) : verifiedBiodata ? (
                    <div className="space-y-3.5 text-xs text-slate-300">
                      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="font-bold text-slate-100 truncate">
                            {verifiedBiodata.slipLabel
                              ? `Result · ${verifiedBiodata.slipLabel}`
                              : `Result · ${activeServiceConfig.label}`}
                          </span>
                          {(verifiedBiodata.officialPdfBase64 || verifiedBiodata.pdfUrl || verifiedBiodata.downloadURL) && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-bold text-emerald-300">
                              Official PDF
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-sky-300 font-semibold shrink-0">
                          {verifiedBiodata.nin || verifiedBiodata.bvn || verifiedBiodata.maskedValue}
                        </span>
                      </div>

                      {lookupOutput && (
                        <div
                          className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
                            lookupIsError && /record\s*not\s*found|does\s*not\s*exist/i.test(lookupOutput)
                              ? 'bg-rose-500/12 border-rose-500/35 text-rose-300 font-bold'
                              : lookupIsError
                                ? 'bg-amber-500/12 border-amber-400/25 text-amber-200'
                                : 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                          }`}
                        >
                          {lookupIsError && /record\s*not\s*found|does\s*not\s*exist/i.test(lookupOutput) ? (
                            <XCircle className="w-6 h-6 text-rose-500 shrink-0" strokeWidth={2.2} />
                          ) : lookupIsError ? (
                            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          )}
                          <span className="leading-relaxed">
                            {lookupOutput}
                          </span>
                        </div>
                      )}

                      <div className="flex items-start gap-3 p-3 rounded-xl bg-[#070D1B]/80 border border-white/[0.08]">
                        {verifiedBiodata.photo && (
                          <img
                            src={verifiedBiodata.photo}
                            alt="Verified Portrait"
                            className="w-16 h-20 rounded-xl object-cover border border-sky-400/40 shrink-0"
                          />
                        )}
                        <div className="grid grid-cols-2 gap-2 flex-1 min-w-0">
                          {verifiedBiodata.fullName && (
                            <div className="col-span-2">
                              <p className="text-[10px] uppercase font-bold text-slate-500">Full Name</p>
                              <p className="font-bold text-slate-100 text-sm uppercase">
                                {verifiedBiodata.fullName}
                              </p>
                            </div>
                          )}
                          {verifiedBiodata.nin && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">NIN</p>
                              <p className="font-mono font-semibold text-slate-100">{verifiedBiodata.nin}</p>
                            </div>
                          )}
                          {verifiedBiodata.bvn && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">BVN</p>
                              <p className="font-mono font-semibold text-slate-100">{verifiedBiodata.bvn}</p>
                            </div>
                          )}
                          {verifiedBiodata.matchScore && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Match Score</p>
                              <p className="font-semibold text-emerald-300">{verifiedBiodata.matchScore}</p>
                            </div>
                          )}
                          {verifiedBiodata.livenessStatus && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Liveness</p>
                              <p className="font-semibold text-emerald-300">{verifiedBiodata.livenessStatus}</p>
                            </div>
                          )}
                          {verifiedBiodata.companyStatus &&
                            !['success', 'ok', 'true', 'verified', 'completed'].includes(
                              verifiedBiodata.companyStatus.trim().toLowerCase()
                            ) && (
                              <div>
                                <p className="text-[10px] uppercase font-bold text-slate-500">Company Status</p>
                                <p className="font-semibold text-sky-300">{verifiedBiodata.companyStatus}</p>
                              </div>
                            )}
                          {verifiedBiodata.bankName && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Bank</p>
                              <p className="font-semibold text-slate-100">{verifiedBiodata.bankName}</p>
                            </div>
                          )}
                          {verifiedBiodata.dateOfBirth && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Date of Birth</p>
                              <p className="font-semibold text-slate-100">{verifiedBiodata.dateOfBirth}</p>
                            </div>
                          )}
                          {verifiedBiodata.gender && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Gender</p>
                              <p className="font-semibold text-slate-100 uppercase">{verifiedBiodata.gender}</p>
                            </div>
                          )}
                          {verifiedBiodata.phoneNumber && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">Phone Number</p>
                              <p className="font-semibold text-slate-100">{verifiedBiodata.phoneNumber}</p>
                            </div>
                          )}
                          {verifiedBiodata.stateOfOrigin && (
                            <div>
                              <p className="text-[10px] uppercase font-bold text-slate-500">State of Origin</p>
                              <p className="font-semibold text-slate-100">{verifiedBiodata.stateOfOrigin}</p>
                            </div>
                          )}
                          {verifiedBiodata.possibleBanks && verifiedBiodata.possibleBanks.length > 0 && (
                            <div className="col-span-2">
                              <p className="text-[10px] uppercase font-bold text-slate-500">Possible Banks</p>
                              <p className="font-semibold text-sky-200">
                                {verifiedBiodata.possibleBanks.join(' · ')}
                              </p>
                            </div>
                          )}
                          {verifiedBiodata.address && (
                            <div className="col-span-2">
                              <p className="text-[10px] uppercase font-bold text-slate-500">Address</p>
                              <p className="font-semibold text-slate-100">{verifiedBiodata.address}</p>
                            </div>
                          )}
                          {verifiedBiodata.rawUserData &&
                            Object.entries(verifiedBiodata.rawUserData)
                              .filter(([key]) => {
                                const lower = key.toLowerCase();
                                return ![
                                  'nin',
                                  'bvn',
                                  'fullname',
                                  'full_name',
                                  'gender',
                                  'sex',
                                  'phone',
                                  'phone_number',
                                  'telephoneno',
                                  'dob',
                                  'date_of_birth',
                                  'birthdate',
                                  'address',
                                  'residence_address',
                                  'state_of_origin',
                                  'stateoforigin',
                                ].includes(lower);
                              })
                              .map(([key, val]) => (
                                <div key={key} className="min-w-0">
                                  <p className="text-[10px] uppercase font-bold text-slate-500 truncate">
                                    {key.replace(/_/g, ' ')}
                                  </p>
                                  <p className="font-semibold text-slate-100 break-words">{val}</p>
                                </div>
                              ))}
                        </div>
                      </div>

                      {/* Debug Safety Net: if Verifyplatform succeeded without a PDF field, show returned top-level keys without hiding user_data */}
                      {verifiedBiodata.slipMissingWarning && !inlineOfficialPdfUrl && (
                        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/35 text-amber-200 space-y-1.5">
                          <div className="flex items-center gap-2 font-bold text-xs">
                            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>
                              3X Hub succeeded and returned user data above, but no PDF slip field was detected.
                            </span>
                          </div>
                          {((verifiedBiodata.providerResponseKeys &&
                            verifiedBiodata.providerResponseKeys.length > 0) ||
                            (verifiedBiodata.providerTopLevelKeys &&
                              verifiedBiodata.providerTopLevelKeys.length > 0)) && (
                            <p className="text-[11px] font-mono text-amber-100/90 break-all bg-[#070D1B]/70 px-2.5 py-1.5 rounded-lg border border-amber-400/20">
                              Keys returned:{' '}
                              {(
                                verifiedBiodata.providerResponseKeys ||
                                verifiedBiodata.providerTopLevelKeys ||
                                []
                              ).join(', ')}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Inline Official 3X Hub PDF Preview directly in the Result Panel */}
                      {inlineOfficialPdfUrl &&
                        (verifiedBiodata.officialPdfBase64 ||
                          verifiedBiodata.pdfUrl ||
                          verifiedBiodata.downloadURL) && (
                          <div className="w-full rounded-xl overflow-hidden border border-emerald-400/35 bg-white">
                            <div className="px-3 py-2 bg-[#070D1B] border-b border-white/10 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-emerald-300 truncate">
                                Official 3X Hub PDF
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSlipModalMode('slip');
                                  setIsSlipModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 font-bold text-[11px] cursor-pointer transition shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Preview Slip</span>
                              </button>
                            </div>
                            <iframe
                              src={inlineOfficialPdfUrl}
                              title="Official 3X Hub Slip Preview"
                              className="w-full h-[360px] sm:h-[420px] bg-white"
                            />
                          </div>
                        )}

                      {/* Direct Result Actions — Always immediate Download PDF & Preview Slip */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => downloadVerifiedSlipPdf(verifiedBiodata)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs transition cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {verifiedBiodata.officialPdfBase64 ||
                            verifiedBiodata.pdfUrl ||
                            verifiedBiodata.downloadURL
                              ? 'Download PDF'
                              : 'Download Slip'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSlipModalMode('slip');
                            setIsSlipModalOpen(true);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-200 font-bold text-xs transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview Slip</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (verifiedBiodata.officialPdfBase64) {
                              printOfficialPdfBlob(verifiedBiodata.officialPdfBase64);
                            } else {
                              setSlipModalMode('thermal');
                              setIsSlipModalOpen(true);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-300 font-bold text-xs transition cursor-pointer"
                        >
                          {verifiedBiodata.officialPdfBase64 ? (
                            <>
                              <Printer className="w-3.5 h-3.5" />
                              <span>Print Official PDF</span>
                            </>
                          ) : (
                            <>
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Thermal Receipt</span>
                            </>
                          )}
                        </button>
                      </div>

                      {activeServiceConfig.id === 'nin' && verifiedBiodata.officialPdfBase64 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingBulkSlip(verifiedBiodata);
                            setPlasticIdTab('bulk_a4');
                            openDashboardService('plastic_id_card');
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 font-extrabold text-xs transition cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Add to Bulk 5-Card A4 Plastic ID Sheet (₦0)</span>
                        </button>
                      )}
                    </div>
                  ) : hubServiceResult ? (
                    <div className="space-y-3.5 text-xs text-slate-300">
                      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                        <div className="flex items-center gap-2 min-w-0">
                          {hubServiceResult.status === 'error' ? (
                            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          )}
                          <span className="font-bold text-slate-100 truncate">
                            Result · {hubServiceResult.serviceLabel}
                          </span>
                        </div>
                        {hubServiceResult.reference && (
                          <span className="font-mono text-[11px] text-sky-300 shrink-0">
                            #{hubServiceResult.reference}
                          </span>
                        )}
                      </div>

                      <div
                        className={`p-3 rounded-xl border text-xs font-medium ${
                          hubServiceResult.status === 'error'
                            ? 'bg-amber-500/12 border-amber-400/25 text-amber-200'
                            : hubServiceResult.status === 'pending'
                              ? 'bg-sky-500/12 border-sky-400/25 text-sky-200'
                              : 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                        }`}
                      >
                        {hubServiceResult.message}
                      </div>

                      {hubServiceResult.entries && hubServiceResult.entries.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[300px] overflow-y-auto pr-1">
                          {hubServiceResult.entries.map((entry, idx) => (
                            <div
                              key={`${entry.key}-${idx}`}
                              className="p-2.5 rounded-xl bg-[#070D1B]/80 border border-white/[0.08]"
                            >
                              <p className="text-[10px] uppercase font-bold text-slate-400">
                                {entry.key}
                              </p>
                              <p className="text-xs font-semibold text-white break-words mt-0.5">
                                {entry.value}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}

                      {inlineOfficialPdfUrl && hubServiceResult.officialPdfBase64 && (
                        <div className="space-y-2">
                          <div className="w-full rounded-xl overflow-hidden border border-emerald-400/35 bg-white">
                            <div className="px-3 py-2 bg-[#070D1B] border-b border-white/10 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-emerald-300 truncate">
                                Official 3X Hub PDF
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setHubStudioPdf({
                                    pdfBase64: hubServiceResult.officialPdfBase64!,
                                      filename:
                                        hubServiceResult.pdfFilename ||
                                        buildBrandedPdfFilename(
                                          hubServiceResult.entries?.find((en) =>
                                            /name/i.test(en.key)
                                          )?.value || hubServiceResult.reference || 'OFFICIAL',
                                          hubServiceResult.serviceLabel
                                        ),
                                      title: hubServiceResult.serviceLabel,
                                      reference: hubServiceResult.reference,
                                      entries: hubServiceResult.entries?.map((en) => ({
                                        label: en.key,
                                        value: en.value,
                                      })),
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 font-bold text-[11px] cursor-pointer transition shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Full Screen · OCR &amp; Edit</span>
                                </button>
                              </div>
                              <iframe
                                src={inlineOfficialPdfUrl}
                                title="Official 3X Hub Slip"
                                className="w-full h-[340px] bg-white"
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  downloadOfficialPdfBlob(
                                    hubServiceResult.officialPdfBase64!,
                                    hubServiceResult.pdfFilename ||
                                      buildBrandedPdfFilename(
                                        hubServiceResult.entries?.find((en) =>
                                          /name/i.test(en.key)
                                        )?.value || hubServiceResult.reference || 'OFFICIAL',
                                        hubServiceResult.serviceLabel
                                      )
                                  )
                                }
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs transition cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => printOfficialPdfBlob(hubServiceResult.officialPdfBase64!)}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-300 font-bold text-xs transition cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Print PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setHubStudioPdf({
                                    pdfBase64: hubServiceResult.officialPdfBase64!,
                                    filename:
                                      hubServiceResult.pdfFilename ||
                                      buildBrandedPdfFilename(
                                        hubServiceResult.entries?.find((en) =>
                                          /name/i.test(en.key)
                                        )?.value || hubServiceResult.reference || 'OFFICIAL',
                                        hubServiceResult.serviceLabel
                                      ),
                                  title: hubServiceResult.serviceLabel,
                                  reference: hubServiceResult.reference,
                                  entries: hubServiceResult.entries?.map((en) => ({
                                    label: en.key,
                                    value: en.value,
                                  })),
                                })
                              }
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-200 font-bold text-xs transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Full Screen · OCR &amp; Edit</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : lookupOutput ? (
                    (() => {
                      const isNotFoundErr =
                        lookupIsError &&
                        /record\s*not\s*found|does\s*not\s*exist|no\s*(matching\s*)?record\s*found|nin\s*not\s*found|bvn\s*not\s*found/i.test(
                          lookupOutput
                        );
                      return (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                            <span className="text-xs font-bold text-slate-100 inline-flex items-center gap-2">
                              {isNotFoundErr ? (
                                <XCircle className="w-4 h-4 text-rose-500" />
                              ) : lookupIsError ? (
                                <AlertCircle className="w-4 h-4 text-amber-400" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                              )}
                              <span>Result · {activeServiceConfig.label}</span>
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                isNotFoundErr
                                  ? 'bg-rose-500/15 border border-rose-500/35 text-rose-400'
                                  : lookupIsError
                                    ? 'bg-amber-500/15 border border-amber-400/30 text-amber-300'
                                    : 'bg-emerald-500/15 border border-emerald-400/30 text-emerald-300'
                              }`}
                            >
                              {isNotFoundErr
                                ? 'Not Found'
                                : lookupIsError
                                  ? 'Notice / Refund'
                                  : 'Completed'}
                            </span>
                          </div>

                          {isNotFoundErr ? (
                            <div className="p-6 sm:p-8 rounded-2xl border border-rose-500/35 bg-rose-500/10 flex flex-col items-center justify-center text-center space-y-3.5">
                              <div className="w-20 h-20 rounded-full bg-rose-500/15 border-2 border-rose-500/70 flex items-center justify-center shadow-[0_0_32px_rgba(244,63,94,0.35)]">
                                <XCircle className="w-12 h-12 text-rose-500" strokeWidth={2.3} />
                              </div>
                              <p className="text-base sm:text-lg font-extrabold text-rose-300 tracking-tight break-words max-w-md">
                                {lookupOutput}
                              </p>
                            </div>
                          ) : (
                            <div
                              className={`p-4 rounded-2xl border text-sm font-medium space-y-3 ${
                                lookupIsError
                                  ? 'bg-amber-500/12 border-amber-400/25 text-amber-200'
                                  : 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                              }`}
                            >
                              <div className="flex items-start gap-3">
                                {lookupIsError ? (
                                  <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                                ) : (
                                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                                )}
                                <span className="leading-relaxed break-words">{lookupOutput}</span>
                              </div>
                              {lookupIsError && (!authSessionToken || /sign in/i.test(lookupOutput)) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReauthenticate('Please sign in to refresh your live 3X Hub session.')
                                  }
                                  className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer transition"
                                >
                                  Sign In to Refresh Session
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    hasPerServiceResults(
                      activeServiceConfig.id,
                      userReviewRequests,
                      userVerificationDocs
                    ) ? (
                      <div className="flex-1 w-full flex flex-col justify-start py-1">
                        <PerServiceResultPanel
                          serviceId={activeServiceConfig.id}
                          serviceLabel={activeServiceConfig.label}
                          reviewRequests={userReviewRequests}
                          verificationDocs={userVerificationDocs}
                          onOpenVerifiedSlip={(slip, mode) => {
                            setVerifiedBiodata(slip);
                            setSlipModalMode(mode);
                            setIsSlipModalOpen(true);
                          }}
                        />
                      </div>
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center text-center space-y-3.5 py-4">
                        <div className="w-14 h-14 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center">
                          <activeServiceConfig.icon className="w-7 h-7" strokeWidth={1.85} />
                        </div>
                        <div className="space-y-1 max-w-xs">
                          <h3 className="text-base font-bold text-slate-50">
                            {activeServiceConfig.label}
                          </h3>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {activeServiceConfig.subtitle}
                          </p>
                        </div>
                        <span className="px-3 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-[11px] font-semibold text-sky-300">
                          Service result, slip &amp; receipt will appear here
                        </span>
                      </div>
                    )
                  )}

                  <div className="w-full pt-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                      <ShieldCheck className="w-4 h-4 text-sky-400" />
                      3X Hub Desk
                    </span>
                    <span className="font-bold text-sky-300 tabular-nums">
                      Balance: ₦{walletBalance.toLocaleString()}
                    </span>
                  </div>
                </div>
                )}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* Compact Bottom Navigation Bar (Clean Minimalist Outline Icons) */}
      <nav
        aria-label="Quick bottom navigation"
        className="fixed bottom-0 left-0 right-0 z-40 bg-[#081022]/95 backdrop-blur-xl border-t border-white/[0.08] shadow-[0_-8px_28px_rgba(0,0,0,0.45)]"
      >
        {(() => {
          const accessUser = {
            uid: firebaseUser?.uid || activeUser?.username,
            email: activeUser?.email,
            isAdmin: Boolean(activeUser && isAdminRole(activeUser.role)),
          };
          const navItems: Array<{
            id: DashboardServiceId;
            label: string;
            Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
          }> = [
            { id: 'nin', label: 'NIN', Icon: IdCard },
            { id: 'bvn', label: 'BVN', Icon: Landmark },
            { id: 'phone', label: 'Phone', Icon: Phone },
            { id: 'demo', label: 'Demo', Icon: Search },
          ];
          const visibleNavItems = navItems
            .map((item) => ({
              ...item,
              access: evaluateServiceAccess(item.id, serviceControls, accessUser),
            }))
            .filter((item) => item.access.visible);
          const totalCols = visibleNavItems.length + 1;
          const colsClass =
            totalCols === 1
              ? 'grid-cols-1'
              : totalCols === 2
                ? 'grid-cols-2'
                : totalCols === 3
                  ? 'grid-cols-3'
                  : totalCols === 4
                    ? 'grid-cols-4'
                    : 'grid-cols-5';
          return (
            <div className={`max-w-lg mx-auto px-2 py-1.5 grid ${colsClass} items-center`}>
              {/* Home */}
              <button
                type="button"
                onClick={() => openDashboardService(null)}
                className={`flex flex-col items-center justify-center min-h-[48px] py-1 rounded-xl transition cursor-pointer ${
                  activeDashboardService === null
                    ? 'text-emerald-400 font-bold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Home className="w-[21px] h-[21px]" strokeWidth={activeDashboardService === null ? 2.2 : 1.8} />
                <span className="text-[10.5px] mt-1 leading-none">Home</span>
              </button>

              {visibleNavItems.map(({ id, label, Icon, access }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => openDashboardService(id)}
                  className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 rounded-xl transition cursor-pointer ${
                    activeDashboardService === id
                      ? 'text-emerald-400 font-bold'
                      : access.suspended
                        ? 'text-amber-300/80 hover:text-amber-200'
                        : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {access.suspended && (
                    <span
                      title={access.suspendMessage}
                      className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-amber-400"
                    />
                  )}
                  <Icon className="w-[21px] h-[21px]" strokeWidth={activeDashboardService === id ? 2.2 : 1.8} />
                  <span className="text-[10.5px] mt-1 leading-none">{label}</span>
                </button>
              ))}
            </div>
          );
        })()}
      </nav>

      {/* Left Slide-Over Navigation Drawer */}
      {isDrawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setIsDrawerOpen(false)}
          />
          <aside className="relative z-10 w-80 max-w-[85vw] bg-[#0B1325] border-r border-white/10 h-full shadow-2xl flex flex-col justify-between overflow-y-auto text-slate-100">
            <div>
              <div className="bg-gradient-to-r from-[#0F1D3A] to-[#161B3F] border-b border-white/[0.08] text-white p-5 flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full border-2 border-sky-400/25 border-t-sky-400 border-r-emerald-400 animate-spin"
                      style={{ animationDuration: '3.2s' }}
                    />
                    <img
                      src={BRAND_LOGO_URL}
                      alt="3X Hub"
                      className="w-9 h-9 rounded-full object-cover border border-sky-400/40 shadow-md"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="font-extrabold text-sm tracking-wide text-white uppercase truncate">
                      {displayName}
                    </p>
                    <p className="text-xs text-sky-300/90 font-semibold truncate">
                      {displayUsername || '3X Hub'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDrawerOpen(false)}
                  aria-label="Close menu"
                  className="w-9 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-slate-200 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    openDashboardService(null);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-white/[0.06] hover:text-sky-300 transition cursor-pointer"
                >
                  <Home className="w-5 h-5 text-sky-400" />
                  <span>Dashboard Services</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    setIsPaystackOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-white/[0.06] hover:text-sky-300 transition cursor-pointer"
                >
                  <Wallet className="w-5 h-5 text-sky-400" />
                  <span>Fund Wallet (Paystack)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    openDashboardService('transaction_history');
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-white/[0.06] hover:text-sky-300 transition cursor-pointer"
                >
                  <CreditCard className="w-5 h-5 text-sky-400" />
                  <span>Transaction History</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    setPinModalMode('manage');
                    setPinModalError(null);
                    setIsPinModalOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-emerald-500/10 hover:text-emerald-300 transition cursor-pointer"
                >
                  <Lock className="w-5 h-5 text-emerald-400" />
                  <span>{hasTransactionPin ? 'Change 4-Digit PIN' : 'Set 4-Digit PIN'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    setIsWhatsappOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-emerald-500/10 hover:text-emerald-300 transition cursor-pointer"
                >
                  <Phone className="w-5 h-5 text-emerald-400" />
                  <span>WhatsApp Agent Support</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    setCurrentPage('starter');
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-slate-200 hover:bg-white/[0.06] hover:text-sky-300 transition cursor-pointer"
                >
                  <Sparkles className="w-5 h-5 text-indigo-400" />
                  <span>3X Hub Home</span>
                </button>
              </div>
            </div>

            <div className="p-4 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  void handleSignOutAll();
                }}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 border border-rose-400/20 text-rose-300 font-bold text-sm transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Right Profile, Profile Settings & Logout Modal */}
      <UserProfileModal
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        user={activeUser}
        brandLogoUrl={BRAND_LOGO_URL}
        authSessionToken={authSessionToken}
        onLogout={() => {
          void handleSignOutAll();
        }}
        onProfileSaved={(updated) => {
          setActiveUser((prev) =>
            prev
              ? {
                  ...prev,
                  name: updated.name,
                  gender: updated.gender,
                  dateOfBirth: updated.dateOfBirth,
                  state: updated.state,
                  lga: updated.lga,
                  passportUrl: updated.passportUrl,
                  passportStoragePath: updated.passportStoragePath,
                }
              : prev
          );
        }}
      />

      {/* WhatsApp Support Modal (In-App Safe, No window.open) */}
      {isWhatsappOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setIsWhatsappOpen(false)}
          />
          <div className="relative z-10 w-full max-w-sm bg-[#0D1629] border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 text-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-400 flex items-center justify-center">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-50">3XHUB Support</h3>
                  <p className="text-xs text-slate-400">WhatsApp &amp; Email Helpdesk · RC9322100</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsWhatsappOpen(false)}
                aria-label="Close support"
                className="w-9 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">
              Need help with NIN, BVN, CAC, VTU, or wallet funding? Reach our verified support desk directly via WhatsApp or email.
            </p>

            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/25 flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold text-emerald-300">Support Line</p>
                <p className="font-mono font-bold text-slate-50 text-sm">07053929006</p>
                <p className="font-mono text-[11px] text-slate-400">+234 705 392 9006</p>
              </div>
              <div className="flex items-center gap-1.5">
                <a
                  href="https://wa.me/2347053929006"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition"
                >
                  <span>Chat</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleCopyText('07053929006')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-slate-100 text-xs font-bold cursor-pointer"
                >
                  {copiedAcc === '07053929006' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-400/25 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-sky-300">Contact Email · RC9322100</p>
                <a
                  href="mailto:abba3timescyberguru@gmail.com"
                  className="font-mono font-bold text-slate-50 text-xs hover:text-sky-300 transition block truncate"
                >
                  abba3timescyberguru@gmail.com
                </a>
              </div>
              <button
                type="button"
                onClick={() => handleCopyText('abba3timescyberguru@gmail.com')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-slate-100 text-xs font-bold cursor-pointer shrink-0"
              >
                {copiedAcc === 'abba3timescyberguru@gmail.com' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paystack Funding & Dedicated Virtual Account Modal */}
      {activeUser && (
        <PaystackWalletModal
          isOpen={isPaystackOpen}
          onClose={() => {
            setIsPaystackOpen(false);
            setPaystackInitialTab('checkout');
          }}
          userId={
            firebaseAuth.currentUser?.uid || activeUser?.username || activeUser?.email || 'user'
          }
          user={activeUser}
          authSessionToken={authSessionToken}
          virtualAccounts={virtualAccounts}
          onUpdateVirtualAccounts={setVirtualAccounts}
          onCreditWallet={handleCreditWallet}
          initialTab={paystackInitialTab}
          initialReceipt={paystackReceipt}
          onClearInitialReceipt={() => setPaystackReceipt(null)}
          onRequireSignIn={handleReauthenticate}
          onRefreshBalance={() => refreshWalletAccount(true)}
        />
      )}

      {/* Dedicated Verified NIN & BVN PDF Slip + Thermal Print Receipt Modal */}
      <VerifiedSlipModal
        isOpen={isSlipModalOpen}
        onClose={() => setIsSlipModalOpen(false)}
        slip={verifiedBiodata}
        initialMode={slipModalMode}
        accountUsername={activeUser?.username}
        authSessionToken={authSessionToken}
        walletBalance={walletBalance}
        onWalletUpdated={(newBalance, tx) => {
          setWalletBalance(newBalance);
          if (tx) {
            setTransactions((prev) => [tx, ...prev]);
          }
          void refreshWalletAccount(true);
        }}
        onOpenFundWallet={() => {
          setIsSlipModalOpen(false);
          setIsPaystackOpen(true);
        }}
        onRecordUpdated={(update) => {
          setVerifiedBiodata((prev) => {
            if (!prev || prev.reference !== update.reference) return prev;
            const permanentUrl = update.pdfUrl || update.downloadURL || prev.pdfUrl || prev.downloadURL || null;
            return {
              ...prev,
              ...(permanentUrl
                ? {
                    downloadURL: permanentUrl,
                    pdfUrl: permanentUrl,
                    hasOriginalPdf: true,
                  }
                : {}),
              ...(update.officialPdfBase64
                ? { officialPdfBase64: update.officialPdfBase64 }
                : {}),
              ...(update.photoDownloadURL ? { photo: update.photoDownloadURL } : {}),
            };
          });
          setRecoveryRefreshSignal((n) => n + 1);
        }}
      />

      {/* Direct Full-Screen PDF OCR & Editor Studio for Hub Service PDFs */}
      {hubStudioPdf && (
        <FullScreenPdfStudio
          pdfBase64={hubStudioPdf.pdfBase64}
          filename={hubStudioPdf.filename}
          title={hubStudioPdf.title}
          subtitle="Official 3X Hub PDF · Full-Screen OCR & Editor"
          reference={hubStudioPdf.reference}
          authSessionToken={authSessionToken}
          walletBalance={walletBalance}
          onWalletUpdated={(newBalance, tx) => {
            setWalletBalance(newBalance);
            if (tx) {
              setTransactions((prev) => [tx, ...prev]);
            }
            void refreshWalletAccount(true);
          }}
          onOpenFundWallet={() => {
            setHubStudioPdf(null);
            setIsPaystackOpen(true);
          }}
          biodataSummary={hubStudioPdf.entries}
          onClose={() => setHubStudioPdf(null)}
          onDownloadOriginal={() =>
            downloadOfficialPdfBlob(hubStudioPdf.pdfBase64, hubStudioPdf.filename)
          }
          onPrintOriginal={() => printOfficialPdfBlob(hubStudioPdf.pdfBase64)}
        />
      )}

      {/* 4-Digit Transaction PIN Authorization & Management Modal */}
      <TransactionPinModal
        isOpen={isPinModalOpen}
        onClose={() => {
          if (submittingService) return;
          setIsPinModalOpen(false);
          setPinModalError(null);
          setCustomPinExecutor(null);
        }}
        mode={pinModalMode}
        hasTransactionPin={hasTransactionPin}
        onPinUpdated={() => {
          setHasTransactionPin(true);
          if (firebaseAuth.currentUser?.uid) {
            void syncUserTransactionPinStatus(firebaseAuth.currentUser.uid, true);
          }
        }}
        serviceLabel={pendingPinSummary?.serviceLabel}
        targetSummary={pendingPinSummary?.targetSummary}
        amountFee={pendingPinSummary?.amountFee}
        submitting={submittingService}
        externalError={pinModalError}
        onClearExternalError={() => setPinModalError(null)}
        onConfirmPin={(pin) => {
          if (customPinExecutor) {
            void (async () => {
              setSubmittingService(true);
              setPinModalError(null);
              try {
                const res = await customPinExecutor(pin);
                if (res.ok) {
                  setIsPinModalOpen(false);
                  setCustomPinExecutor(null);
                } else if (res.error && /pin/i.test(res.error)) {
                  setPinModalError(res.error);
                } else {
                  setIsPinModalOpen(false);
                  setCustomPinExecutor(null);
                }
              } finally {
                setSubmittingService(false);
              }
            })();
            return;
          }
          void executeServiceWithPin(pin);
        }}
      />

      {/* Unified Global TransactionSuccessModal is mounted at app root via SuccessModalProvider */}

      {/* Branded 3X Hub "No Network / Error" Modal for ALL Services */}
      <TransactionErrorModal
        isOpen={Boolean(txErrorModal)}
        onClose={() => setTxErrorModal(null)}
        title={txErrorModal?.title || 'Network Temporarily Unavailable'}
        message={txErrorModal?.message || ''}
        kind={txErrorModal?.kind}
        refundedAmount={txErrorModal?.refundedAmount}
        onRetry={txErrorModal?.onRetry}
        isAdmin={Boolean(activeUser && isAdminRole(activeUser.role))}
        adminDebug={txErrorModal?.adminDebug}
      />

      {/* Admin Broadcast Pop-up Modal (Image / Text / Image + Text) */}
      {currentPage === 'dashboard' && (
        <BroadcastPopupModal
          notifications={broadcastPopups}
          userUid={firebaseUser?.uid || activeUser?.username}
          userEmail={activeUser?.email}
        />
      )}

      {/* Suspended Service Custom Reason Modal */}
      {suspendedServiceNotice && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#0D1629] border border-amber-400/35 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                    Service Temporarily Suspended
                  </p>
                  <h3 className="text-base font-extrabold text-white">
                    {suspendedServiceNotice.label}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSuspendedServiceNotice(null)}
                aria-label="Close suspended service notice"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed bg-[#070D1B] border border-amber-400/20 rounded-2xl p-4">
              {suspendedServiceNotice.reason}
            </p>
            <button
              type="button"
              onClick={() => setSuspendedServiceNotice(null)}
              className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs cursor-pointer"
            >
              Understood
            </button>
          </div>
        </div>
      )}
      {/* 3XHUB Multi-Turn Gemini AI Help Assistant */}
      <HubAiChatbot
        currentPage={activeDashboardService ? `Service: ${activeDashboardService}` : 'User Dashboard'}
        userName={activeUser?.name}
      />
      {/* Vercel Web Analytics */}
      <Analytics />
    </div>
  );
}

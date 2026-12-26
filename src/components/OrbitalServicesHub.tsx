import React, { useMemo, useState } from 'react';
import {
  BadgeCheck,
  Building2,
  CreditCard,
  File,
  FileBadge,
  FilePen,
  FilePenLine,
  FileText,
  Globe,
  GraduationCap,
  Handshake,
  History,
  Hourglass,
  IdCard,
  Landmark,
  Megaphone,
  MessageSquare,
  Newspaper,
  Phone,
  Printer,
  ScanFace,
  School,
  Search,
  Shield,
  ShieldCheck,
  Smartphone,
  Trophy,
  Tv,
  User,
  UserCheck,
  Wifi,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { VtuModuleId } from './VtuDigitalHub';

export type OrbitalServiceTarget =
  | { kind: 'vtu'; moduleId: VtuModuleId }
  | { kind: 'portal'; serviceId: string };

interface OrbitalServiceNode {
  id: string;
  label: string;
  shortNote: string;
  icon: LucideIcon;
  accent: string;
  ringColor: string;
  target: OrbitalServiceTarget;
}

type OrbitCategoryId = 'vtu_digital' | 'nin_identity' | 'bvn_banking' | 'cac_legal';

interface OrbitCategoryConfig {
  id: OrbitCategoryId;
  label: string;
  center: OrbitalServiceNode;
  innerRing: OrbitalServiceNode[];
  outerRing: OrbitalServiceNode[];
}

const ORBIT_CATEGORIES: OrbitCategoryConfig[] = [
  {
    id: 'vtu_digital',
    label: 'VTU & Digital',
    center: {
      id: 'vtu-buy-data',
      label: 'Buy Data',
      shortNote: 'MTN · Airtel · Glo · 9mobile',
      icon: Wifi,
      accent: 'text-sky-300',
      ringColor: 'from-amber-400 via-orange-400 to-sky-400',
      target: { kind: 'vtu', moduleId: 'data' },
    },
    innerRing: [
      {
        id: 'vtu-internet',
        label: 'Internet (ISP)',
        shortNote: 'Smile & Spectranet',
        icon: Globe,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-sky-400',
        target: { kind: 'vtu', moduleId: 'isp' },
      },
      {
        id: 'vtu-airtime',
        label: 'Buy Airtime',
        shortNote: 'Instant VTU Top-Up',
        icon: Smartphone,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-teal-400',
        target: { kind: 'vtu', moduleId: 'airtime' },
      },
      {
        id: 'vtu-social-boost',
        label: 'Social Boost',
        shortNote: 'Digital Marketing',
        icon: Megaphone,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-orange-400',
        target: { kind: 'vtu', moduleId: 'marketing' },
      },
      {
        id: 'vtu-bulk-sms',
        label: 'Bulk SMS',
        shortNote: 'Custom Sender ID',
        icon: MessageSquare,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-indigo-400',
        target: { kind: 'vtu', moduleId: 'bulk_sms' },
      },
      {
        id: 'vtu-betting',
        label: 'Sports Betting',
        shortNote: '38 Betting Wallets',
        icon: Trophy,
        accent: 'text-amber-300',
        ringColor: 'from-orange-400 to-amber-300',
        target: { kind: 'vtu', moduleId: 'betting' },
      },
      {
        id: 'vtu-cac-shortcut',
        label: 'Corporate Affairs',
        shortNote: 'CAC Filing & Reg',
        icon: Building2,
        accent: 'text-indigo-300',
        ringColor: 'from-indigo-400 to-sky-400',
        target: { kind: 'portal', serviceId: 'cac' },
      },
    ],
    outerRing: [
      {
        id: 'vtu-result-checker',
        label: 'Result Checker',
        shortNote: 'WAEC · NECO · NABTEB',
        icon: GraduationCap,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-cyan-400',
        target: { kind: 'vtu', moduleId: 'education' },
      },
      {
        id: 'vtu-electricity',
        label: 'Electricity',
        shortNote: 'Prepaid & Postpaid',
        icon: Zap,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-yellow-300',
        target: { kind: 'vtu', moduleId: 'electricity' },
      },
      {
        id: 'vtu-cable',
        label: 'Cable Subscription',
        shortNote: 'DStv · GOtv · StarTimes',
        icon: Tv,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-cyan-300',
        target: { kind: 'vtu', moduleId: 'cable' },
      },
      {
        id: 'vtu-recharge-pin',
        label: 'Printing Airtime',
        shortNote: 'A4 Recharge Vouchers',
        icon: Printer,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-amber-400',
        target: { kind: 'vtu', moduleId: 'recharge_pin' },
      },
      {
        id: 'vtu-orders',
        label: 'VTU Orders',
        shortNote: 'Receipts & History',
        icon: History,
        accent: 'text-teal-300',
        ringColor: 'from-teal-400 to-emerald-400',
        target: { kind: 'vtu', moduleId: 'orders' },
      },
      {
        id: 'vtu-nin-shortcut',
        label: 'NIN Verification',
        shortNote: 'Official NIMC Slips',
        icon: IdCard,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-blue-400',
        target: { kind: 'portal', serviceId: 'nin' },
      },
    ],
  },
  {
    id: 'nin_identity',
    label: 'NIN & Identity',
    center: {
      id: 'nin-verify',
      label: 'NIN Verification',
      shortNote: 'NIN & Phone Slips',
      icon: IdCard,
      accent: 'text-sky-300',
      ringColor: 'from-sky-400 via-cyan-300 to-emerald-400',
      target: { kind: 'portal', serviceId: 'nin' },
    },
    innerRing: [
      {
        id: 'nin-plastic-id',
        label: 'Plastic ID (A4)',
        shortNote: '5-Card CR80 Studio',
        icon: CreditCard,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-cyan-400',
        target: { kind: 'portal', serviceId: 'plastic_id_card' },
      },
      {
        id: 'nin-phone',
        label: 'Phone Lookup',
        shortNote: 'Search NIN by Phone',
        icon: Phone,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-blue-400',
        target: { kind: 'portal', serviceId: 'phone' },
      },
      {
        id: 'nin-demo',
        label: 'Demo Search',
        shortNote: 'Name, Gender & DOB',
        icon: Search,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-orange-400',
        target: { kind: 'portal', serviceId: 'demo' },
      },
      {
        id: 'nin-validation',
        label: 'NIN Validation',
        shortNote: 'No Record / Bank Sync',
        icon: Shield,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-sky-400',
        target: { kind: 'portal', serviceId: 'nin_validation' },
      },
      {
        id: 'nin-mod',
        label: 'NIN Modification',
        shortNote: 'Name · DOB · Address',
        icon: FilePenLine,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-amber-300',
        target: { kind: 'portal', serviceId: 'nin_mod' },
      },
      {
        id: 'nin-personalize',
        label: 'Personalization',
        shortNote: 'Tracking ID Slip',
        icon: UserCheck,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-teal-400',
        target: { kind: 'portal', serviceId: 'personalization' },
      },
    ],
    outerRing: [
      {
        id: 'nin-enrollment',
        label: 'NIN Enrollment',
        shortNote: 'Fresh Registration',
        icon: User,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-cyan-400',
        target: { kind: 'portal', serviceId: 'nin_enrollment' },
      },
      {
        id: 'nin-suspended',
        label: 'Suspended NIN/BVN',
        shortNote: 'Tracking Resolution',
        icon: Hourglass,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-orange-400',
        target: { kind: 'portal', serviceId: 'suspended_nin_bvn' },
      },
      {
        id: 'nin-ipe',
        label: 'IPE Clearance',
        shortNote: 'NIMC IPE Status',
        icon: ShieldCheck,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-sky-400',
        target: { kind: 'portal', serviceId: 'ipe_clearance' },
      },
      {
        id: 'nin-ipe-mod',
        label: 'IPE Mod Clear',
        shortNote: 'Modification IPE',
        icon: FilePen,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-indigo-400',
        target: { kind: 'portal', serviceId: 'ipe_mod_clearance' },
      },
      {
        id: 'nin-unblock',
        label: 'Self Service Unblock',
        shortNote: 'Portal Unlock',
        icon: Handshake,
        accent: 'text-teal-300',
        ringColor: 'from-teal-400 to-emerald-400',
        target: { kind: 'portal', serviceId: 'self_service_unblock' },
      },
      {
        id: 'nin-biometrics',
        label: 'Face & Liveness',
        shortNote: 'AI Biometric Match',
        icon: ScanFace,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-amber-400',
        target: { kind: 'portal', serviceId: 'biometrics_verify' },
      },
    ],
  },
  {
    id: 'bvn_banking',
    label: 'BVN & Banking',
    center: {
      id: 'bvn-verify',
      label: 'BVN Verification',
      shortNote: 'By BVN or Phone',
      icon: Landmark,
      accent: 'text-amber-300',
      ringColor: 'from-amber-400 via-orange-400 to-sky-400',
      target: { kind: 'portal', serviceId: 'bvn' },
    },
    innerRing: [
      {
        id: 'bvn-retrieve',
        label: 'BVN Retrieve',
        shortNote: 'Phone & Central Risk',
        icon: Landmark,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-cyan-400',
        target: { kind: 'portal', serviceId: 'bvn_retrieve' },
      },
      {
        id: 'bvn-onboard',
        label: 'BVN Licence',
        shortNote: 'Agent Onboarding Licence',
        icon: Shield,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-amber-400',
        target: { kind: 'portal', serviceId: 'bvn_onboard' },
      },
      {
        id: 'bvn-mod',
        label: 'BVN Modification',
        shortNote: 'Name · DOB · Phone',
        icon: FilePenLine,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-orange-400',
        target: { kind: 'portal', serviceId: 'bvn_mod' },
      },
      {
        id: 'bvn-deletion',
        label: 'BVN Deletion',
        shortNote: 'Duplicate Cleanup',
        icon: Shield,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-rose-400',
        target: { kind: 'portal', serviceId: 'bvn_deletion' },
      },
      {
        id: 'bvn-nuban',
        label: 'NUBAN Lookup',
        shortNote: 'Bank Account Resolve',
        icon: CreditCard,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-sky-400',
        target: { kind: 'portal', serviceId: 'nuban_verify' },
      },
    ],
    outerRing: [
      {
        id: 'bvn-instant-lookups',
        label: 'Instant Lookups',
        shortNote: '20 Live Checks',
        icon: ShieldCheck,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-cyan-400',
        target: { kind: 'portal', serviceId: 'verify_hub' },
      },
      {
        id: 'bvn-verifications',
        label: 'Verifications',
        shortNote: 'Saved Slips & Logs',
        icon: History,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-indigo-400',
        target: { kind: 'portal', serviceId: 'verifications' },
      },
      {
        id: 'bvn-tx-history',
        label: 'Transaction History',
        shortNote: 'Wallet Statement',
        icon: FileText,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-yellow-300',
        target: { kind: 'portal', serviceId: 'transaction_history' },
      },
      {
        id: 'bvn-kyb-cac',
        label: 'KYB CAC Verify',
        shortNote: 'Basic & Premium',
        icon: Building2,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-blue-400',
        target: { kind: 'portal', serviceId: 'kyb_cac' },
      },
      {
        id: 'bvn-kyb-tin',
        label: 'KYB TIN Verify',
        shortNote: 'Live JTB / FIRS',
        icon: BadgeCheck,
        accent: 'text-teal-300',
        ringColor: 'from-teal-400 to-emerald-400',
        target: { kind: 'portal', serviceId: 'kyb_tin' },
      },
    ],
  },
  {
    id: 'cac_legal',
    label: 'CAC & Legal',
    center: {
      id: 'cac-main',
      label: 'CAC Registration',
      shortNote: 'Business Name & LTD',
      icon: FileText,
      accent: 'text-sky-300',
      ringColor: 'from-amber-400 via-orange-400 to-sky-400',
      target: { kind: 'portal', serviceId: 'cac' },
    },
    innerRing: [
      {
        id: 'cac-annual',
        label: 'CAC Annual Return',
        shortNote: 'Keep RC/BN Active',
        icon: File,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-sky-400',
        target: { kind: 'portal', serviceId: 'cac_annual_return' },
      },
      {
        id: 'cac-mod',
        label: 'CAC Modification',
        shortNote: 'Name & Address Update',
        icon: FilePen,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-orange-400',
        target: { kind: 'portal', serviceId: 'cac_modification' },
      },
      {
        id: 'cac-scuml',
        label: 'SCUML Registration',
        shortNote: 'EFCC Compliance Cert',
        icon: FileBadge,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-teal-400',
        target: { kind: 'portal', serviceId: 'scuml_registration' },
      },
      {
        id: 'cac-tin',
        label: 'TIN Number',
        shortNote: 'JTB / FIRS Tax ID',
        icon: BadgeCheck,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-blue-400',
        target: { kind: 'portal', serviceId: 'tin_number' },
      },
      {
        id: 'cac-kyb',
        label: 'KYB CAC Verify',
        shortNote: 'Live RC/BN Lookup',
        icon: Building2,
        accent: 'text-orange-300',
        ringColor: 'from-orange-400 to-amber-300',
        target: { kind: 'portal', serviceId: 'kyb_cac' },
      },
    ],
    outerRing: [
      {
        id: 'cac-attestation',
        label: 'NPC Attestation',
        shortNote: 'Birth Attestation',
        icon: Newspaper,
        accent: 'text-emerald-300',
        ringColor: 'from-emerald-400 to-cyan-400',
        target: { kind: 'portal', serviceId: 'attestation' },
      },
      {
        id: 'cac-newspaper',
        label: 'Newspaper Pub',
        shortNote: 'Change of Name / Year',
        icon: Newspaper,
        accent: 'text-amber-300',
        ringColor: 'from-amber-400 to-yellow-300',
        target: { kind: 'portal', serviceId: 'newspaper_pub' },
      },
      {
        id: 'cac-jamb',
        label: 'JAMB Services',
        shortNote: 'Result & Admission',
        icon: School,
        accent: 'text-sky-300',
        ringColor: 'from-sky-400 to-cyan-300',
        target: { kind: 'portal', serviceId: 'jamb_services' },
      },
      {
        id: 'cac-kyb-tin',
        label: 'KYB TIN Verify',
        shortNote: 'Tax ID Verification',
        icon: BadgeCheck,
        accent: 'text-teal-300',
        ringColor: 'from-teal-400 to-emerald-400',
        target: { kind: 'portal', serviceId: 'kyb_tin' },
      },
      {
        id: 'cac-instant',
        label: 'Instant Lookups',
        shortNote: '20 3X Hub APIs',
        icon: ShieldCheck,
        accent: 'text-cyan-300',
        ringColor: 'from-cyan-400 to-indigo-400',
        target: { kind: 'portal', serviceId: 'verify_hub' },
      },
    ],
  },
];

interface OrbitalServicesHubProps {
  onSelectVtuModule: (moduleId: VtuModuleId) => void;
  onSelectPortalService: (serviceId: string) => void;
}

export default function OrbitalServicesHub({
  onSelectVtuModule,
  onSelectPortalService,
}: OrbitalServicesHubProps) {
  const [activeCategoryId, setActiveCategoryId] = useState<OrbitCategoryId>('vtu_digital');
  const [searchQuery, setSearchQuery] = useState('');

  const activeCategory = useMemo(
    () => ORBIT_CATEGORIES.find((c) => c.id === activeCategoryId) || ORBIT_CATEGORIES[0],
    [activeCategoryId]
  );

  // Deduplicated catalog of EVERY service across all 4 orbital worlds for instant search/launch
  const allUniqueServices = useMemo(() => {
    const seen = new Set<string>();
    const list: OrbitalServiceNode[] = [];
    for (const cat of ORBIT_CATEGORIES) {
      for (const item of [cat.center, ...cat.innerRing, ...cat.outerRing]) {
        const key =
          item.target.kind === 'vtu'
            ? `vtu:${item.target.moduleId}`
            : `portal:${item.target.serviceId}`;
        if (!seen.has(key)) {
          seen.add(key);
          list.push(item);
        }
      }
    }
    return list;
  }, []);

  const filteredDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return [
        activeCategory.center,
        ...activeCategory.innerRing,
        ...activeCategory.outerRing,
      ];
    }
    return allUniqueServices.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.shortNote.toLowerCase().includes(q)
    );
  }, [activeCategory, allUniqueServices, searchQuery]);

  const handleActivateNode = (node: OrbitalServiceNode) => {
    if (node.target.kind === 'vtu') {
      onSelectVtuModule(node.target.moduleId);
    } else {
      onSelectPortalService(node.target.serviceId);
    }
  };

  const renderOrbitNode = (
    node: OrbitalServiceNode,
    index: number,
    total: number,
    radiusPx: number,
    counterClass: string
  ) => {
    const angleDeg = (360 / total) * index;
    const Icon = node.icon;

    return (
      <div
        key={node.id}
        className="absolute left-1/2 top-1/2 pointer-events-none"
        style={{
          transform: `translate(-50%, -50%) rotate(${angleDeg}deg) translateY(-${radiusPx}px) rotate(-${angleDeg}deg)`,
        }}
      >
        <div className={counterClass}>
          <button
            type="button"
            onClick={() => handleActivateNode(node)}
            title={`${node.label} — ${node.shortNote}`}
            className="pointer-events-auto group flex flex-col items-center gap-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-2xl p-1 transition-transform duration-200 hover:scale-110 active:scale-95"
          >
            {/* Self-Rotating Icon Medallion */}
            <div className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center">
              <span
                aria-hidden="true"
                className={`orbit-self-spin absolute inset-0 rounded-full bg-gradient-to-tr ${node.ringColor} opacity-80 group-hover:opacity-100 p-[2px]`}
              >
                <span className="block w-full h-full rounded-full bg-[#0A1326]" />
              </span>
              <span className="relative z-10 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#0D1830] border border-white/15 flex items-center justify-center shadow-[0_6px_18px_rgba(2,6,23,0.7)] group-hover:bg-[#132344] transition-colors">
                <Icon className={`w-4 h-4 sm:w-[18px] sm:h-[18px] ${node.accent}`} />
              </span>
            </div>

            {/* Clean Upright Label Plate */}
            <span className="px-2.5 py-1 rounded-full bg-[#0D172B]/95 group-hover:bg-sky-400 border border-amber-300/25 group-hover:border-sky-300 text-[11px] sm:text-xs font-bold text-slate-100 group-hover:text-slate-950 whitespace-nowrap shadow-[0_6px_20px_rgba(2,6,23,0.65)] transition-colors">
              {node.label}
            </span>
          </button>
        </div>
      </div>
    );
  };

  const CenterIcon = activeCategory.center.icon;

  return (
    <div className="space-y-6">
      {/* Top Interactive Controls: Orbit Category Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Service Orbit Categories"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#070D1B] border border-white/10"
        >
          {ORBIT_CATEGORIES.map((cat) => {
            const isSelected = cat.id === activeCategoryId;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveCategoryId(cat.id)}
                className={`px-3 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  isSelected
                    ? 'bg-sky-400 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Concentric Glowing Orbital Universe (Rotation + Revolution) */}
      <div className="relative overflow-hidden rounded-3xl bg-[#070D1B] border border-white/[0.08] py-6 sm:py-8 px-2 flex flex-col items-center justify-center">
        {/* Ambient Radial Glow matching the luminous orange-gold & sky concentric rings */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(251,146,60,0.12)_0%,rgba(56,189,248,0.06)_42%,transparent_72%)]"
        />

        {/* Responsive Scale Wrapper so the 540px orbital stage fits phones cleanly without clipping */}
        <div className="relative w-full flex items-center justify-center h-[355px] sm:h-[490px] md:h-[550px]">
          <div className="orbital-stage relative w-[540px] h-[540px] shrink-0 scale-[0.63] sm:scale-[0.88] md:scale-100 origin-center select-none">
            {/* Outer Luminous Concentric Ring */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[456px] h-[456px] rounded-full border-2 border-orange-400/35 shadow-[0_0_32px_rgba(251,146,60,0.22),inset_0_0_24px_rgba(251,146,60,0.12)]"
            />

            {/* Inner Luminous Concentric Ring */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[264px] h-[264px] rounded-full border-2 border-amber-300/40 shadow-[0_0_24px_rgba(251,191,36,0.2),inset_0_0_20px_rgba(56,189,248,0.1)]"
            />

            {/* Subtle Core Halo */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[116px] h-[116px] rounded-full bg-amber-400/10 blur-md"
            />

            {/* Outer Orbiting Track (Counter-Clockwise Revolution) */}
            <div
              key={`outer-${activeCategory.id}`}
              className="orbit-revolve-ccw absolute inset-0 pointer-events-none"
            >
              {activeCategory.outerRing.map((node, idx) =>
                renderOrbitNode(
                  node,
                  idx,
                  activeCategory.outerRing.length,
                  228,
                  'orbit-counter-ccw'
                )
              )}
            </div>

            {/* Inner Orbiting Track (Clockwise Revolution) */}
            <div
              key={`inner-${activeCategory.id}`}
              className="orbit-revolve-cw absolute inset-0 pointer-events-none"
            >
              {activeCategory.innerRing.map((node, idx) =>
                renderOrbitNode(
                  node,
                  idx,
                  activeCategory.innerRing.length,
                  132,
                  'orbit-counter-cw'
                )
              )}
            </div>

            {/* Center Focal Service Hub (Self-Rotating Orbital Rim) */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
              <button
                type="button"
                onClick={() => handleActivateNode(activeCategory.center)}
                title={`${activeCategory.center.label} — ${activeCategory.center.shortNote}`}
                className="group flex flex-col items-center gap-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-2xl p-1.5 transition-transform duration-200 hover:scale-110 active:scale-95"
              >
                <div className="relative w-16 h-16 rounded-full flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className={`orbit-self-spin-reverse absolute inset-0 rounded-full bg-gradient-to-tr ${activeCategory.center.ringColor} p-[2.5px] shadow-[0_0_26px_rgba(251,146,60,0.45)]`}
                  >
                    <span className="block w-full h-full rounded-full bg-[#091224]" />
                  </span>
                  <span className="relative z-10 w-[52px] h-[52px] rounded-full bg-[#0E1A33] border border-amber-300/35 flex items-center justify-center shadow-lg group-hover:bg-[#15284D] transition-colors">
                    <CenterIcon className={`w-6 h-6 ${activeCategory.center.accent}`} />
                  </span>
                </div>

                <span className="px-3.5 py-1.5 rounded-full bg-[#0D172B] group-hover:bg-sky-400 border border-amber-300/45 group-hover:border-sky-300 text-xs sm:text-[13px] font-extrabold text-white group-hover:text-slate-950 whitespace-nowrap shadow-[0_8px_24px_rgba(2,6,23,0.75)] transition-colors">
                  {activeCategory.center.label}
                </span>
              </button>
            </div>
          </div>
        </div>

        <p className="relative z-10 mt-1 text-[11px] sm:text-xs text-slate-400 text-center px-4">
          Tap any orbiting service to open its page directly · Hover to pause rotation
        </p>
      </div>

      {/* Quick Search & All-Services Direct Launcher Below Orbit */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h3 className="text-sm font-bold text-slate-100">
              {searchQuery.trim()
                ? `Matching Services (${filteredDirectory.length})`
                : `${activeCategory.label} Services (${filteredDirectory.length})`}
            </h3>
            <p className="text-xs text-slate-400">
              All {allUniqueServices.length} 3X Hub services available in one tap
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any service..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/12 focus:border-sky-400 text-xs text-white placeholder:text-slate-500 outline-none transition"
            />
          </div>
        </div>

        {filteredDirectory.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No matching service found for &ldquo;{searchQuery}&rdquo;.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {filteredDirectory.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={`dir-${item.id}`}
                  type="button"
                  onClick={() => handleActivateNode(item)}
                  className="group flex items-center gap-2.5 p-3 rounded-2xl bg-[#070D1B] hover:bg-[#111E38] border border-white/[0.08] hover:border-sky-400/35 text-left cursor-pointer transition active:scale-[0.98]"
                >
                  <span className="w-9 h-9 rounded-xl bg-white/[0.05] group-hover:bg-sky-400/15 border border-white/10 flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${item.accent}`} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-100 group-hover:text-white truncate">
                      {item.label}
                    </span>
                    <span className="block text-[10px] text-slate-400 truncate">
                      {item.shortNote}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

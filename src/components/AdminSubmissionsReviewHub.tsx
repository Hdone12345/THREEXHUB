import React, { useEffect, useMemo, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  Award,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Fingerprint,
  Hash,
  Landmark,
  Layers,
  Loader2,
  Mail,
  MessageSquare,
  Newspaper,
  Paperclip,
  Phone,
  Receipt,
  Search,
  Send,
  ShieldAlert,
  Upload,
  User as UserIcon,
  Wallet,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  REVIEW_REQUEST_STATUSES,
  classifySubmissionHubCategory,
  downloadStorageFile,
  isImageAttachment,
  isPdfAttachment,
  updateReviewRequestByAdmin,
  uploadReviewResultFileToStorage,
  type ManualReviewRequestRecord,
  type ReviewRequestStatus,
  type SubmissionHubCategory,
} from '../services/adminControlService';
import { download3XHubReceiptPdf } from '../utils/pdfActions';
import { useSuccessModal } from '../context/SuccessModalContext';

export interface KnownSubmissionUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
}

interface AdminSubmissionsReviewHubProps {
  requests: ManualReviewRequestRecord[];
  knownUsers: KnownSubmissionUser[];
  adminEmail: string;
  onNotify: (msg: string, isError?: boolean) => void;
}

interface HubCategoryMeta {
  id: SubmissionHubCategory;
  label: string;
  shortLabel: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  activeClass: string;
}

const HUB_CATEGORIES: HubCategoryMeta[] = [
  {
    id: 'all',
    label: 'All Submissions',
    shortLabel: 'All',
    subtitle: 'Every manual service',
    icon: Layers,
    accentClass: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
    activeClass: 'border-sky-400 bg-sky-500/15 shadow-[0_0_24px_rgba(56,189,248,0.18)]',
  },
  {
    id: 'nin',
    label: 'NIN Services',
    shortLabel: 'NIN',
    subtitle: 'Enrollment, mod, validation',
    icon: Fingerprint,
    accentClass: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
    activeClass: 'border-emerald-400 bg-emerald-500/15 shadow-[0_0_24px_rgba(16,185,129,0.18)]',
  },
  {
    id: 'bvn',
    label: 'BVN Services',
    shortLabel: 'BVN',
    subtitle: 'Licence, onboarding, mod, validation',
    icon: Landmark,
    accentClass: 'text-indigo-300 bg-indigo-500/15 border-indigo-400/30',
    activeClass: 'border-indigo-400 bg-indigo-500/15 shadow-[0_0_24px_rgba(129,140,248,0.18)]',
  },
  {
    id: 'cac',
    label: 'CAC Registration',
    shortLabel: 'CAC',
    subtitle: 'Business, annual, SCUML',
    icon: Building2,
    accentClass: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
    activeClass: 'border-amber-400 bg-amber-500/15 shadow-[0_0_24px_rgba(251,191,36,0.18)]',
  },
  {
    id: 'tin',
    label: 'TIN Registration',
    shortLabel: 'TIN',
    subtitle: 'JTB / FIRS Tax ID',
    icon: FileSpreadsheet,
    accentClass: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
    activeClass: 'border-cyan-400 bg-cyan-500/15 shadow-[0_0_24px_rgba(34,211,238,0.18)]',
  },
  {
    id: 'attestation',
    label: 'Attestation',
    shortLabel: 'Attestation',
    subtitle: 'NPC / Birth certificate',
    icon: Award,
    accentClass: 'text-purple-300 bg-purple-500/15 border-purple-400/30',
    activeClass: 'border-purple-400 bg-purple-500/15 shadow-[0_0_24px_rgba(192,132,252,0.18)]',
  },
  {
    id: 'newspaper',
    label: 'Newspaper Publication',
    shortLabel: 'Newspaper',
    subtitle: 'Change of name / advert',
    icon: Newspaper,
    accentClass: 'text-rose-300 bg-rose-500/15 border-rose-400/30',
    activeClass: 'border-rose-400 bg-rose-500/15 shadow-[0_0_24px_rgba(251,113,133,0.18)]',
  },
];

const QUICK_ADMIN_NOTES = [
  'Completed — please review your updated document below.',
  'Your request is currently in progress.',
  'Completed and official document uploaded.',
  'Please re-upload a clearer photo or document.',
];

function isPendingStatus(status: ReviewRequestStatus): boolean {
  return (
    status === 'Pending Review' || status === 'In Progress' || status === 'Action Required'
  );
}

function statusBadgeStyle(status: ReviewRequestStatus): string {
  switch (status) {
    case 'Completed / Released':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
    case 'Rejected':
      return 'bg-rose-500/15 text-rose-300 border-rose-400/35';
    case 'Action Required':
      return 'bg-amber-500/15 text-amber-300 border-amber-400/35';
    case 'In Progress':
      return 'bg-sky-500/15 text-sky-300 border-sky-400/35';
    default:
      return 'bg-purple-500/15 text-purple-300 border-purple-400/35';
  }
}

function paymentBadgeStyle(status: ManualReviewRequestRecord['paymentStatus']): string {
  if (status === 'REFUNDED') {
    return 'bg-rose-500/15 text-rose-300 border-rose-400/30';
  }
  if (status === 'PENDING') {
    return 'bg-amber-500/15 text-amber-300 border-amber-400/30';
  }
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30';
}

function formatFieldLabel(key: string): string {
  const clean = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  const uppercaseWords = new Set(['nin', 'bvn', 'cac', 'tin', 'dob', 'lga', 'id', 'ref', 'scuml', 'npc']);
  return clean
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase();
      if (uppercaseWords.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function formatBytes(sizeBytes: number): string {
  if (!sizeBytes || sizeBytes <= 0) return 'Cloud file';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractSubmissionFields(
  req: ManualReviewRequestRecord
): Array<{ key: string; label: string; value: string }> {
  const entries: Array<{ key: string; label: string; value: string }> = [];
  const seenKeys = new Set<string>();

  if (req.targetIdentity && req.targetIdentity.trim()) {
    entries.push({
      key: 'targetIdentity',
      label: 'Primary Identity / Target',
      value: req.targetIdentity.trim(),
    });
    seenKeys.add('targetidentity');
    seenKeys.add('inputvalue');
  }

  for (const [k, v] of Object.entries(req.submittedFields || {})) {
    const val = String(v || '').trim();
    if (!val) continue;
    const norm = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seenKeys.has(norm) && val === req.targetIdentity.trim()) continue;
    seenKeys.add(norm);
    entries.push({
      key: k,
      label: formatFieldLabel(k),
      value: val,
    });
  }

  // Fallback parser for older submissions created before `submittedFields` was persisted
  if (entries.length <= 1 && req.details) {
    const segments = req.details
      .split(/\s*[•|]\s*|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    segments.forEach((seg, idx) => {
      const colonIdx = seg.indexOf(':');
      if (colonIdx > 1 && colonIdx < 42) {
        const rawLabel = seg.slice(0, colonIdx).trim();
        const rawVal = seg.slice(colonIdx + 1).trim();
        if (rawLabel && rawVal) {
          const norm = rawLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!seenKeys.has(norm)) {
            seenKeys.add(norm);
            entries.push({
              key: `parsed_${idx}`,
              label: rawLabel,
              value: rawVal,
            });
          }
        }
      }
    });
  }

  return entries;
}

export default function AdminSubmissionsReviewHub({
  requests,
  knownUsers,
  adminEmail,
  onNotify,
}: AdminSubmissionsReviewHubProps) {
  const { showSuccess } = useSuccessModal();
  const [activeCategory, setActiveCategory] = useState<SubmissionHubCategory>('all');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Drawer editable workflow state
  const [draftStatus, setDraftStatus] = useState<ReviewRequestStatus>('Pending Review');
  const [draftComment, setDraftComment] = useState('');
  const [draftResultURL, setDraftResultURL] = useState('');
  const [draftResultPath, setDraftResultPath] = useState('');
  const [draftResultFileName, setDraftResultFileName] = useState('');
  const [uploadingResult, setUploadingResult] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [saving, setSaving] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [expandedPdfKeys, setExpandedPdfKeys] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const userLookup = useMemo(() => {
    const byId = new Map<string, KnownSubmissionUser>();
    const byEmail = new Map<string, KnownSubmissionUser>();
    for (const u of knownUsers) {
      if (u.id) byId.set(u.id, u);
      if (u.email) byEmail.set(u.email.toLowerCase(), u);
    }
    return { byId, byEmail };
  }, [knownUsers]);

  const resolveUserMeta = (req: ManualReviewRequestRecord) => {
    const matched =
      userLookup.byId.get(req.userId) ||
      (req.userEmail ? userLookup.byEmail.get(req.userEmail.toLowerCase()) : undefined);
    return {
      name: req.userName || matched?.name || '3X Hub User',
      email: req.userEmail || matched?.email || 'No email on file',
      phone: req.userPhone || matched?.phone || 'Not provided',
    };
  };

  // Live category totals & pending counts
  const categoryStats = useMemo(() => {
    const stats: Record<SubmissionHubCategory, { total: number; pending: number }> = {
      all: { total: 0, pending: 0 },
      nin: { total: 0, pending: 0 },
      bvn: { total: 0, pending: 0 },
      cac: { total: 0, pending: 0 },
      tin: { total: 0, pending: 0 },
      attestation: { total: 0, pending: 0 },
      newspaper: { total: 0, pending: 0 },
    };
    for (const req of requests) {
      const cat = classifySubmissionHubCategory(req);
      const pending = isPendingStatus(req.status);
      stats.all.total += 1;
      stats[cat].total += 1;
      if (pending) {
        stats.all.pending += 1;
        stats[cat].pending += 1;
      }
    }
    return stats;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((req) => {
      if (activeCategory !== 'all' && classifySubmissionHubCategory(req) !== activeCategory) {
        return false;
      }
      if (statusFilter !== 'ALL' && req.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const user = resolveUserMeta(req);
      const fieldText = Object.values(req.submittedFields || {}).join(' ');
      const haystack = [
        req.reference,
        req.serviceTitle,
        req.serviceId,
        req.category,
        req.targetIdentity,
        req.details,
        req.adminComment,
        user.name,
        user.email,
        user.phone,
        req.userId,
        fieldText,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [requests, activeCategory, statusFilter, searchQuery, userLookup]);

  const selectedRequest = useMemo(
    () => (selectedId ? requests.find((r) => r.requestId === selectedId) || null : null),
    [requests, selectedId]
  );

  // Sync draft editor whenever a different submission is opened
  useEffect(() => {
    if (!selectedRequest) return;
    setDraftStatus(selectedRequest.status);
    setDraftComment(selectedRequest.adminComment || '');
    setDraftResultURL(selectedRequest.resultDownloadURL || '');
    setDraftResultPath(selectedRequest.resultStoragePath || '');
    setDraftResultFileName(selectedRequest.resultFileName || '');
    setUploadPct(0);
    setExpandedPdfKeys({});
  }, [selectedRequest?.requestId]);

  const handleCopy = (label: string, value: string) => {
    if (!value) return;
    void copyTextToClipboard(value).then((ok) => {
      if (ok) onNotify(`${label} copied.`);
    });
  };

  const handleDownloadFile = async (key: string, url: string, fileName: string) => {
    if (!url) return;
    setDownloadingKey(key);
    try {
      await downloadStorageFile(url, fileName);
      onNotify(`Download started for ${fileName}`);
    } catch {
      onNotify('Could not download file directly. Opened in new tab.', true);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadAllAttachments = async () => {
    if (!selectedRequest) return;
    const downloadable = selectedRequest.attachments.filter((att) => Boolean(att.downloadURL));
    if (downloadable.length === 0) {
      onNotify('No downloadable cloud files attached to this submission.', true);
      return;
    }
    setDownloadingKey('download_all');
    try {
      for (let i = 0; i < downloadable.length; i += 1) {
        const att = downloadable[i];
        if (!att.downloadURL) continue;
        const safePrefix = selectedRequest.reference.replace(/[^a-zA-Z0-9_-]/g, '_');
        const fname = att.fileName || `${safePrefix}_file_${i + 1}`;
        await downloadStorageFile(att.downloadURL, fname);
        if (i < downloadable.length - 1) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      onNotify(
        `Started downloads for all ${downloadable.length} uploaded file${downloadable.length === 1 ? '' : 's'}.`
      );
    } catch {
      onNotify('Some files could not be downloaded automatically. Use individual Download buttons.', true);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleUploadResult = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedRequest) return;
    e.target.value = '';
    setUploadingResult(true);
    setUploadPct(10);
    try {
      const uploaded = await uploadReviewResultFileToStorage({
        file,
        requestReference: selectedRequest.reference,
        onProgress: (pct) => setUploadPct(pct),
      });
      setDraftResultURL(uploaded.downloadURL);
      setDraftResultPath(uploaded.storagePath);
      setDraftResultFileName(uploaded.fileName);
      if (draftStatus === 'Pending Review' || draftStatus === 'In Progress') {
        setDraftStatus('Completed / Released');
      }
      onNotify(`Uploaded "${uploaded.fileName}" to Firebase Storage. Click Save & Release to publish.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to upload result document.', true);
    } finally {
      setUploadingResult(false);
    }
  };

  const handleSaveAndRelease = async () => {
    if (!selectedRequest) return;
    setSaving(true);
    try {
      await updateReviewRequestByAdmin({
        request: selectedRequest,
        status: draftStatus,
        adminComment: draftComment,
        resultDownloadURL: draftResultURL,
        resultStoragePath: draftResultPath,
        resultFileName: draftResultFileName,
        adminEmail,
      });
      onNotify(
        `Saved ${selectedRequest.reference} as "${draftStatus}"${
          draftResultURL ? ' with completed document attached.' : '.'
        }`
      );
      showSuccess({
        title: 'Submission Updated Successfully!',
        message: `Submission ${selectedRequest.reference} (${selectedRequest.serviceTitle || '3XHUB Service'}) has been marked as "${draftStatus}".`,
        reference: selectedRequest.reference,
        amount: Number(selectedRequest.fee || 0),
        serviceId: selectedRequest.serviceId || 'admin_review',
        serviceName: selectedRequest.serviceTitle || 'Submission Release',
        theme: 'emerald',
        statusLabel: draftStatus,
        dateLabel: new Date().toLocaleString(),
        pdfUrl: draftResultURL && isPdfAttachment(draftResultFileName, draftResultURL) ? draftResultURL : null,
        pdfFilename: draftResultFileName || undefined,
        details: [
          { label: 'User', value: selectedRequest.userName || selectedRequest.userEmail || 'User' },
          { label: 'Status', value: draftStatus },
          ...(draftComment ? [{ label: 'Admin Note', value: draftComment }] : []),
        ],
        primaryButtonLabel: 'View Receipt',
        secondaryButtonLabel: 'Next Submission',
        backToHomeLabel: 'Close',
        onSecondaryAction: () => {
          setSelectedId(null);
        },
        onBackToHome: () => {},
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update submission.', true);
    } finally {
      setSaving(false);
    }
  };

  const selectedUser = selectedRequest ? resolveUserMeta(selectedRequest) : null;
  const selectedFields = useMemo(
    () => (selectedRequest ? extractSubmissionFields(selectedRequest) : []),
    [selectedRequest]
  );

  return (
    <div className="space-y-5">
      {/* 1. UNIFIED SUBMISSION CATEGORIES BOX / TABS */}
      <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              Submissions &amp; Review Hub
            </h2>
            <p className="text-[11px] text-slate-400">
              Select any service category below to inspect submitted forms, preview or download user attachments, and upload completed PDF/Image results.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300">
              {categoryStats.all.pending} Pending Action
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-300">
              {categoryStats.all.total} Total
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          {HUB_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = activeCategory === cat.id;
            const counts = categoryStats[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`relative text-left p-3 rounded-xl border transition cursor-pointer flex flex-col justify-between gap-2 ${
                  active
                    ? cat.activeClass
                    : 'bg-[#070D1B] border-white/[0.08] hover:border-white/20 hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${cat.accentClass}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  {counts.pending > 0 ? (
                    <span
                      title={`${counts.pending} pending review`}
                      className="px-1.5 py-0.5 rounded-md bg-amber-400 text-slate-950 text-[10px] font-extrabold leading-none shadow-sm"
                    >
                      {counts.pending}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-slate-400 text-[10px] font-bold leading-none">
                      0
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-white truncate">{cat.label}</p>
                  <p className="text-[10px] text-slate-400 truncate mt-0.5">
                    {counts.total} {counts.total === 1 ? 'record' : 'records'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Status Pills + Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', ...REVIEW_REQUEST_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-sky-400 text-slate-950'
                    : 'bg-[#070D1B] border border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                {st === 'ALL' ? 'All Statuses' : st}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, phone, NIN, BVN, ref..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/10 text-xs text-white focus:border-sky-400/60 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 2. SUBMISSIONS LIST */}
      <div className="rounded-2xl bg-[#0D1629] border border-white/10 overflow-hidden">
        {filteredRequests.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <ClipboardCheck className="w-9 h-9 text-slate-600 mx-auto" />
            <p className="text-sm font-bold text-slate-300">No submissions match this filter.</p>
            <p className="text-xs text-slate-500">
              Try selecting another category tab or clearing your search query.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filteredRequests.map((req) => {
              const user = resolveUserMeta(req);
              const hubCat = classifySubmissionHubCategory(req);
              const catMeta = HUB_CATEGORIES.find((c) => c.id === hubCat) || HUB_CATEGORIES[0];
              const CatIcon = catMeta.icon;
              const isSelected = selectedId === req.requestId;

              return (
                <div
                  key={req.requestId}
                  onClick={() => setSelectedId(req.requestId)}
                  className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition cursor-pointer ${
                    isSelected
                      ? 'bg-sky-500/10 border-l-2 border-l-sky-400'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${catMeta.accentClass}`}
                    >
                      <CatIcon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-sky-300">
                          {req.reference}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[10px] font-bold text-slate-200">
                          {catMeta.shortLabel}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${statusBadgeStyle(req.status)}`}
                        >
                          {req.status === 'Completed / Released' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : req.status === 'Rejected' || req.status === 'Action Required' ? (
                            <ShieldAlert className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {req.status}
                        </span>
                        {req.resultDownloadURL && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-bold text-emerald-300">
                            <FileCheck2 className="w-3 h-3" />
                            Result Attached
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-bold text-white truncate">{req.serviceTitle}</p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                          {user.name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Mail className="w-3 h-3" />
                          {user.email}
                        </span>
                        {user.phone !== 'Not provided' && (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <Phone className="w-3 h-3" />
                            {user.phone}
                          </span>
                        )}
                      </div>

                      {req.targetIdentity && (
                        <p className="text-[11px] font-mono text-emerald-300 truncate">
                          Target: {req.targetIdentity}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap lg:flex-col items-center lg:items-end justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold text-white">
                        ₦{Number(req.fee || 0).toLocaleString()}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${paymentBadgeStyle(req.paymentStatus)}`}
                      >
                        {req.paymentStatus}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {req.attachments.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-[11px] font-semibold text-slate-200">
                          <Paperclip className="w-3 h-3 text-sky-400" />
                          {req.attachments.length}{' '}
                          {req.attachments.length === 1 ? 'file' : 'files'}
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400">{req.createdAtLabel}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(req.requestId);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Review
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. FULL SUBMISSION REVIEW DRAWER / MODAL */}
      {selectedRequest && selectedUser && (
        <div
          className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex justify-end"
          onClick={() => setSelectedId(null)}
        >
          <div
            className="relative w-full max-w-4xl h-full bg-[#080F1E] border-l border-white/15 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-5 py-4 bg-[#0D1629] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-sky-300">
                    {selectedRequest.reference}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${statusBadgeStyle(selectedRequest.status)}`}
                  >
                    {selectedRequest.status}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${paymentBadgeStyle(selectedRequest.paymentStatus)}`}
                  >
                    {selectedRequest.paymentStatus} · ₦
                    {Number(selectedRequest.fee || 0).toLocaleString()}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-white truncate mt-1">
                  {selectedRequest.serviceTitle}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close review drawer"
                className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* SECTION A: COMPLETE USER DETAILS */}
              <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                    <UserIcon className="w-3.5 h-3.5" />
                    Applicant &amp; Order Details
                  </h4>
                  <span className="text-[11px] text-slate-400">
                    Submitted: {selectedRequest.createdAtLabel}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07]">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Full Name</p>
                    <p className="font-bold text-white mt-0.5 break-words">{selectedUser.name}</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07]">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Email</p>
                    <p className="font-semibold text-sky-200 mt-0.5 break-all">
                      {selectedUser.email}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07]">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Phone</p>
                    <p className="font-mono font-semibold text-white mt-0.5">
                      {selectedUser.phone}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-slate-400">User ID</p>
                      <p className="font-mono text-[11px] text-slate-200 mt-0.5 truncate">
                        {selectedRequest.userId || 'N/A'}
                      </p>
                    </div>
                    {selectedRequest.userId && (
                      <button
                        type="button"
                        onClick={() => handleCopy('User ID', selectedRequest.userId)}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer shrink-0"
                        title="Copy User ID"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-slate-400">
                        Reference ID
                      </p>
                      <p className="font-mono text-[11px] text-sky-300 mt-0.5 truncate">
                        {selectedRequest.reference}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('Reference ID', selectedRequest.reference)}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer shrink-0"
                      title="Copy Reference ID"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#070D1B] border border-white/[0.07] flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                        <Wallet className="w-3 h-3 text-emerald-400" />
                        Fee &amp; Payment
                      </p>
                      <p className="font-extrabold text-emerald-300 mt-0.5">
                        ₦{Number(selectedRequest.fee || 0).toLocaleString()} ({selectedRequest.paymentStatus})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void download3XHubReceiptPdf({
                          reference: selectedRequest.reference || selectedRequest.requestId,
                          serviceName: selectedRequest.serviceTitle || '3XHUB Service',
                          amount: Number(selectedRequest.fee || 0),
                          statusLabel: selectedRequest.status,
                          dateLabel:
                            selectedRequest.updatedAtMs || selectedRequest.createdAtMs
                              ? new Date(
                                  selectedRequest.updatedAtMs || selectedRequest.createdAtMs
                                ).toLocaleString()
                              : undefined,
                          customerName: selectedUser.name,
                          message: selectedRequest.adminComment || undefined,
                          details: [
                            { label: 'User Email', value: selectedUser.email },
                            { label: 'Phone', value: selectedUser.phone },
                            { label: 'Payment', value: selectedRequest.paymentStatus || 'PAID' },
                          ],
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-[11px] font-bold cursor-pointer shrink-0 transition"
                      title="Download 3XHUB Receipt PDF"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Receipt
                    </button>
                  </div>
                </div>
              </div>

              {/* SECTION B: EVERY SUBMITTED FORM FIELD */}
              <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                  <Hash className="w-3.5 h-3.5" />
                  Submitted Form Fields ({selectedFields.length})
                </h4>

                {selectedFields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedFields.map((field) => (
                      <div
                        key={field.key}
                        className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            {field.label}
                          </p>
                          <p className="text-xs font-semibold text-white mt-0.5 break-words whitespace-pre-wrap">
                            {field.value}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(field.label, field.value)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white cursor-pointer shrink-0"
                          title={`Copy ${field.label}`}
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {selectedRequest.details && (
                  <div className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Full Submission Summary / Notes
                    </p>
                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                      {selectedRequest.details}
                    </p>
                  </div>
                )}
              </div>

              {/* SECTION C: USER-UPLOADED FILES (INLINE PREVIEW + ONE-CLICK DOWNLOAD + OPEN NEW TAB) */}
              <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5" />
                    User-Uploaded Files ({selectedRequest.attachments.length})
                  </h4>
                  <div className="flex items-center gap-2">
                    {selectedRequest.attachments.some((a) => Boolean(a.downloadURL)) && (
                      <button
                        type="button"
                        disabled={downloadingKey === 'download_all'}
                        onClick={() => void handleDownloadAllAttachments()}
                        className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                      >
                        {downloadingKey === 'download_all' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Download All Files ({selectedRequest.attachments.filter((a) => Boolean(a.downloadURL)).length})
                      </button>
                    )}
                    <span className="text-[10px] text-slate-400 hidden sm:inline">
                      Firebase Storage
                    </span>
                  </div>
                </div>

                {selectedRequest.attachments.length === 0 ? (
                  <p className="text-xs text-slate-400 p-3 rounded-xl bg-[#070D1B] border border-white/[0.06]">
                    No files or photos were attached to this submission.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {selectedRequest.attachments.map((att, idx) => {
                      const attKey = `att_${idx}_${att.fileName}`;
                      const url = att.downloadURL || '';
                      const isImg = isImageAttachment(att.fileName || url, att.mimeType);
                      const isPdf = isPdfAttachment(att.fileName || url, att.mimeType);
                      const pdfOpen = Boolean(expandedPdfKeys[attKey]);

                      return (
                        <div
                          key={attKey}
                          className="rounded-xl bg-[#070D1B] border border-white/10 overflow-hidden flex flex-col"
                        >
                          {/* Inline Preview Area */}
                          {url && isImg ? (
                            <div
                              onClick={() =>
                                setLightboxImage({
                                  url,
                                  title: `${att.label} — ${att.fileName}`,
                                })
                              }
                              className="relative h-48 bg-slate-950 flex items-center justify-center overflow-hidden cursor-zoom-in group"
                            >
                              <img
                                src={url}
                                alt={att.fileName}
                                className="w-full h-full object-contain group-hover:scale-[1.03] transition"
                              />
                              <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/75 border border-white/15 text-[10px] font-bold text-white inline-flex items-center gap-1">
                                <ZoomIn className="w-3 h-3 text-sky-300" />
                                Zoom
                              </span>
                            </div>
                          ) : url && isPdf ? (
                            <div className="bg-slate-950 border-b border-white/[0.08]">
                              {pdfOpen ? (
                                <iframe
                                  src={url}
                                  title={att.fileName}
                                  className="w-full h-72 bg-white"
                                />
                              ) : (
                                <div className="h-36 flex flex-col items-center justify-center gap-2 p-4 text-center">
                                  <FileText className="w-8 h-8 text-rose-400" />
                                  <p className="text-xs font-bold text-slate-200 truncate max-w-full">
                                    {att.fileName}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedPdfKeys((prev) => ({ ...prev, [attKey]: true }))
                                    }
                                    className="px-3 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-[11px] font-bold cursor-pointer"
                                  >
                                    Show Inline PDF Preview
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="h-28 bg-slate-950 flex items-center justify-center text-slate-500">
                              <FileImage className="w-7 h-7" />
                            </div>
                          )}

                          {/* File Metadata + Actions */}
                          <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">{att.label}</p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {att.fileName} · {formatBytes(att.sizeBytes)}
                              </p>
                            </div>

                            {url ? (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={downloadingKey === attKey}
                                  onClick={() => handleDownloadFile(attKey, url, att.fileName)}
                                  className="flex-1 py-2 px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                                >
                                  {downloadingKey === attKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                  Download
                                </button>
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open in New Tab"
                                  className="py-2 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 hover:text-white text-xs font-bold inline-flex items-center gap-1 transition"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  Open
                                </a>
                              </div>
                            ) : (
                              <p className="text-[11px] text-amber-300">
                                Storage URL not available for this legacy record.
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* SECTION D: ADMIN RESULT UPLOAD (FIREBASE STORAGE) */}
              <div className="p-4 rounded-2xl bg-[#0D1629] border border-emerald-400/25 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      Upload Completed Document (PDF / Image)
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Saved permanently in Firebase Storage and visible to the user immediately upon release.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-extrabold cursor-pointer transition">
                    {uploadingResult ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    {uploadingResult
                      ? `Uploading ${uploadPct}%...`
                      : draftResultURL
                        ? 'Replace Completed File'
                        : 'Upload PDF / Image'}
                    <input
                      type="file"
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={uploadingResult}
                      onChange={handleUploadResult}
                    />
                  </label>
                </div>

                {uploadingResult && (
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-200"
                      style={{ width: `${Math.max(8, uploadPct)}%` }}
                    />
                  </div>
                )}

                {draftResultURL ? (
                  <div className="rounded-xl bg-[#070D1B] border border-emerald-400/25 overflow-hidden">
                    {isImageAttachment(draftResultFileName || draftResultURL) ? (
                      <div
                        onClick={() =>
                          setLightboxImage({
                            url: draftResultURL,
                            title: draftResultFileName || 'Completed Result',
                          })
                        }
                        className="relative h-52 bg-slate-950 flex items-center justify-center cursor-zoom-in"
                      >
                        <img
                          src={draftResultURL}
                          alt={draftResultFileName || 'Completed result'}
                          className="w-full h-full object-contain"
                        />
                        <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/75 border border-white/15 text-[10px] font-bold text-white inline-flex items-center gap-1">
                          <ZoomIn className="w-3 h-3 text-emerald-300" />
                          Zoom
                        </span>
                      </div>
                    ) : isPdfAttachment(draftResultFileName || draftResultURL) ? (
                      <iframe
                        src={draftResultURL}
                        title={draftResultFileName || 'Completed PDF Result'}
                        className="w-full h-72 bg-white border-b border-white/10"
                      />
                    ) : null}

                    <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-emerald-200 truncate flex items-center gap-1.5">
                          <FileCheck2 className="w-4 h-4 shrink-0" />
                          {draftResultFileName || 'Completed Result Document'}
                        </p>
                        {draftResultPath && (
                          <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                            {draftResultPath}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={downloadingKey === 'admin_result'}
                          onClick={() =>
                            handleDownloadFile(
                              'admin_result',
                              draftResultURL,
                              draftResultFileName || `${selectedRequest.reference}_result.pdf`
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          {downloadingKey === 'admin_result' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Download
                        </button>
                        <a
                          href={draftResultURL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-xs font-bold inline-flex items-center gap-1 transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open
                        </a>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 p-3 rounded-xl bg-[#070D1B] border border-dashed border-white/15">
                    No completed result uploaded yet. Use the button above to attach the final certificate, slip, or publication PDF/image.
                  </p>
                )}
              </div>

              {/* SECTION E: REVIEW WORKFLOW & STATUS COMMENTS */}
              <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5" />
                  Review Status &amp; User-Facing Admin Comment
                </h4>

                <div className="flex flex-wrap gap-1.5">
                  {REVIEW_REQUEST_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setDraftStatus(st)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition cursor-pointer ${
                        draftStatus === st
                          ? statusBadgeStyle(st)
                          : 'bg-[#070D1B] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                    Quick notes:
                  </span>
                  {QUICK_ADMIN_NOTES.map((note) => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setDraftComment(note)}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-[11px] text-slate-200 transition cursor-pointer"
                    >
                      {note}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={3}
                  value={draftComment}
                  onChange={(e) => setDraftComment(e.target.value)}
                  placeholder='Write a clear status note visible to the user (e.g. "Completed", "In progress", or rejection reason)...'
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/10 text-xs text-white focus:border-sky-400/60 focus:outline-none"
                />

                {selectedRequest.reviewedBy && (
                  <p className="text-[11px] text-slate-400">
                    Last updated by <span className="text-slate-200">{selectedRequest.reviewedBy}</span>
                  </p>
                )}
              </div>
            </div>

            {/* Sticky Drawer Footer */}
            <div className="px-5 py-3.5 bg-[#0D1629] border-t border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300 cursor-pointer transition"
              >
                Close Drawer
              </button>

              <button
                type="button"
                disabled={saving || uploadingResult}
                onClick={handleSaveAndRelease}
                className="px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 transition cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {saving ? 'Saving & Releasing...' : 'Save & Release to User'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-5xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#0D1629] border border-white/15">
              <p className="text-xs font-bold text-white truncate">{lightboxImage.title}</p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadFile('lightbox', lightboxImage.url, lightboxImage.title)
                  }
                  className="px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <a
                  href={lightboxImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              className="max-h-[82vh] max-w-full rounded-2xl border border-white/15 object-contain bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}

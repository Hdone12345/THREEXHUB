import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  FolderOpen,
  IdCard,
  Loader2,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  deleteCloudStoredDocument,
  downloadFirebaseStoragePdf,
  formatStorageBytes,
  listAllCloudDocumentsForAdmin,
  listUserCloudDocuments,
  subscribeToUserCloudDocuments,
  type CloudStorageCategory,
  type CloudStoredDocumentRecord,
} from '../services/cloudStorage';

interface CloudStorageManagerProps {
  scope: 'user' | 'admin';
  userId?: string;
  refreshSignal?: number;
  title?: string;
  subtitle?: string;
}

type CategoryFilter = 'all' | CloudStorageCategory;

const CATEGORY_META: Record<
  CloudStorageCategory,
  { label: string; folderHint: string; badgeClass: string; Icon: React.FC<{ className?: string }> }
> = {
  verification: {
    label: 'Verified Slips',
    folderHint: 'verifications/{uid}',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    Icon: ShieldCheck,
  },
  a4_sheet: {
    label: 'A4 Plastic ID PDFs',
    folderHint: 'a4_sheets/{uid}',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
    Icon: IdCard,
  },
  slip_upload: {
    label: 'Uploaded Slips',
    folderHint: 'uploads/{uid}/slips',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30',
    Icon: FileImage,
  },
  receipt: {
    label: 'Payment Receipts',
    folderHint: 'receipts/{uid}',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
    Icon: Receipt,
  },
};

export default function CloudStorageManager({
  scope,
  userId,
  refreshSignal = 0,
  title,
  subtitle,
}: CloudStorageManagerProps) {
  const [records, setRecords] = useState<CloudStoredDocumentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadDocuments = useCallback(async () => {
    if (scope === 'user' && !userId) {
      return;
    }
    setLoading(true);
    try {
      const list =
        scope === 'admin'
          ? await listAllCloudDocumentsForAdmin()
          : await listUserCloudDocuments(userId || 'user');
      setRecords(list);
      setHasLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [scope, userId]);

  // Real-time Firestore listener (backed by IndexedDB offline cache) for user scope
  useEffect(() => {
    if (scope !== 'user' || !userId) return;
    setLoading(true);
    const unsubscribe = subscribeToUserCloudDocuments(
      userId,
      (items) => {
        setRecords(items);
        setHasLoaded(true);
        setLoading(false);
      },
      () => {
        setLoading(false);
        setHasLoaded(true);
      }
    );
    return () => {
      unsubscribe();
    };
  }, [scope, userId]);

  useEffect(() => {
    if (scope === 'admin') {
      void loadDocuments();
    } else if (refreshSignal > 0 && userId) {
      void loadDocuments();
    }
  }, [scope, userId, loadDocuments, refreshSignal]);

  const filteredRecords = useMemo(() => {
    if (filter === 'all') return records;
    return records.filter((item) => item.category === filter);
  }, [records, filter]);

  const totalBytes = useMemo(
    () => records.reduce((sum, item) => sum + (Number.isFinite(item.fileSize) ? item.fileSize : 0), 0),
    [records]
  );

  const countsByCategory = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: records.length,
      verification: 0,
      a4_sheet: 0,
      slip_upload: 0,
      receipt: 0,
    };
    records.forEach((item) => {
      counts[item.category] = (counts[item.category] || 0) + 1;
    });
    return counts;
  }, [records]);

  const handleConfirmDelete = async (item: CloudStoredDocumentRecord) => {
    if (scope !== 'admin') {
      setConfirmDeleteId(null);
      setStatusMessage({
        tone: 'error',
        text: 'Deleting uploaded files is restricted to verified administrators.',
      });
      return;
    }
    setDeletingId(item.docId);
    setStatusMessage(null);
    const result = await deleteCloudStoredDocument(item);
    setDeletingId(null);
    setConfirmDeleteId(null);

    if (result.ok) {
      setRecords((prev) => prev.filter((r) => !(r.docId === item.docId && r.collectionName === item.collectionName)));
      setStatusMessage({
        tone: 'success',
        text: `Deleted "${item.fileName}" from Firebase Storage and removed its metadata.`,
      });
    } else {
      setStatusMessage({
        tone: 'error',
        text: result.error || 'Could not delete this file from Firebase Storage.',
      });
    }
  };

  return (
    <section className="bg-[#0D1629] rounded-2xl border border-white/[0.08] p-4 sm:p-5 shadow-[0_12px_32px_rgba(2,6,23,0.45)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
              {title || (scope === 'admin' ? 'Firebase Cloud Storage Cleanup' : 'Cloud Saved Slips, A4 Sheets & Receipts')}
            </h3>
            <p className="text-xs text-slate-400">
              {subtitle ||
                'All uploads, verified slips, A4 PDFs, and receipts are stored directly in Firebase Storage with lightweight Firestore metadata.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-xs font-bold text-slate-200">
            <span>{records.length} file{records.length === 1 ? '' : 's'}</span>
            <span className="mx-1.5 text-slate-500">·</span>
            <span className="text-sky-300">{formatStorageBytes(totalBytes)}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDocuments()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070D1B] hover:bg-white/[0.07] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Category Filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'all', label: 'All Files' },
            { id: 'verification', label: 'Verified Slips' },
            { id: 'a4_sheet', label: 'A4 Sheets' },
            { id: 'slip_upload', label: 'Uploaded Slips' },
            { id: 'receipt', label: 'Receipts' },
          ] as Array<{ id: CategoryFilter; label: string }>
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                active
                  ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                  : 'bg-[#070D1B] border-white/[0.08] text-slate-400 hover:text-slate-200 hover:border-white/20'
              }`}
            >
              {tab.label} ({countsByCategory[tab.id] || 0})
            </button>
          );
        })}
      </div>

      {statusMessage && (
        <div
          className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-bold ${
            statusMessage.tone === 'success'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
          }`}
        >
          {statusMessage.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {(loading || !hasLoaded) && records.length === 0 ? (
        <div className="space-y-2.5" aria-label="Loading Firebase Storage records">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#070D1B] border border-white/[0.07] animate-pulse"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-white/[0.06] shrink-0" />
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="h-3.5 w-44 rounded bg-white/[0.08]" />
                  <div className="h-2.5 w-64 max-w-full rounded bg-white/[0.05]" />
                </div>
              </div>
              <div className="h-7 w-24 rounded-lg bg-white/[0.06] shrink-0" />
            </div>
          ))}
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="py-8 px-4 rounded-xl bg-[#070D1B] border border-dashed border-white/10 text-center space-y-1.5">
          <FolderOpen className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-xs font-bold text-slate-300">No cloud files in this folder yet</p>
          <p className="text-[11px] text-slate-500">
            Uploaded slips, verified 3X Hub PDFs, generated 5-card A4 PDFs, and Paystack receipts appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {filteredRecords.map((item) => {
            const meta = CATEGORY_META[item.category];
            const Icon = meta.Icon;
            const isConfirming = confirmDeleteId === `${item.collectionName}:${item.docId}`;
            const isDeleting = deletingId === item.docId;

            return (
              <div
                key={`${item.collectionName}:${item.docId}`}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-xl bg-[#070D1B] border border-white/[0.07] hover:border-white/15 transition"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${meta.badgeClass}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-extrabold text-white truncate max-w-[260px] sm:max-w-[360px]">
                        {item.label || item.fileName}
                      </p>
                      <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
                        <FileText className="w-3 h-3 shrink-0 text-slate-500" />
                        {item.fileName}
                      </span>
                      <span>{formatStorageBytes(item.fileSize)}</span>
                      <span>{item.createdAt}</span>
                      {scope === 'admin' && item.userId && (
                        <span className="text-sky-300/90 font-mono text-[10px]">UID: {item.userId}</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] font-mono text-slate-500 truncate">{item.storagePath}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.downloadURL && (
                    <>
                      <button
                        type="button"
                        onClick={() => void downloadFirebaseStoragePdf(item.downloadURL, item.fileName)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-bold transition cursor-pointer"
                        title="Download directly from Firebase Storage"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download PDF</span>
                      </button>
                      <a
                        href={item.downloadURL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open</span>
                      </a>
                    </>
                  )}

                  {scope === 'admin' &&
                    (isConfirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                        >
                          {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          <span>Confirm</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(`${item.collectionName}:${item.docId}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-rose-300 text-xs font-bold cursor-pointer transition"
                        title="Admin: delete file from Firebase Storage"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

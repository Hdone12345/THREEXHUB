import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Landmark,
  Loader2,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import { isValidBvnNumber, normalizeBvnNumber } from '../../lib/verifyplatformConfig';
import {
  listAllBvnRetrievalsForAdmin,
  updateBvnRetrievalRecord,
  type BvnRetrievalRecord,
} from '../services/bvnRetrievalStore';

type StatusFilter = 'all' | 'pending' | 'completed' | 'failed';

export default function AdminBvnRetrievalsSection() {
  const [records, setRecords] = useState<BvnRetrievalRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [manualBvnDrafts, setManualBvnDrafts] = useState<Record<string, string>>({});
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [noticeByDoc, setNoticeByDoc] = useState<
    Record<string, { kind: 'success' | 'info' | 'error'; text: string }>
  >({});
  const [copiedDocId, setCopiedDocId] = useState<string | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listAllBvnRetrievalsForAdmin();
      setRecords(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (filter !== 'all' && rec.status !== filter) return false;
      if (!q) return true;
      const haystack = `${rec.firstName} ${rec.lastName} ${rec.phoneNumber} ${rec.reference} ${rec.retrievedBvn || ''} ${rec.userId}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [records, filter, searchQuery]);

  const counts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let failed = 0;
    for (const r of records) {
      if (r.status === 'completed') completed += 1;
      else if (r.status === 'failed') failed += 1;
      else pending += 1;
    }
    return { all: records.length, pending, completed, failed };
  }, [records]);

  const handleCopy = (bvn: string, docId: string) => {
    void copyTextToClipboard(bvn);
    setCopiedDocId(docId);
    window.setTimeout(() => {
      setCopiedDocId((prev) => (prev === docId ? null : prev));
    }, 1800);
  };

  const handleSyncProvider = async (rec: BvnRetrievalRecord) => {
    setBusyDocId(rec.docId);
    try {
      const res = await apiFetch('/api/admin/bvn-retrieval/status', {
        method: 'POST',
        body: JSON.stringify({
          reference: rec.reference,
          providerTransactionId: rec.providerTransactionId || rec.reference,
          providerTicketId: rec.providerTicketId || '',
          phoneNumber: rec.phoneNumber,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: 'pending' | 'completed' | 'failed';
        retrievedBvn?: string | null;
        statusMessage?: string;
        providerTransactionId?: string;
        providerTicketId?: string;
      };
      if (!res.ok || !data.ok) {
        setNoticeByDoc((prev) => ({
          ...prev,
          [rec.docId]: {
            kind: 'error',
            text: data.error || 'Unable to query 3X Hub status endpoint.',
          },
        }));
        return;
      }

      const nextBvn =
        typeof data.retrievedBvn === 'string' && isValidBvnNumber(data.retrievedBvn)
          ? data.retrievedBvn
          : null;
      const nextStatus = nextBvn
        ? 'completed'
        : data.status === 'failed'
          ? 'failed'
          : 'pending';
      const nextMessage =
        data.statusMessage ||
        (nextBvn
          ? 'BVN synced from 3X Hub.'
          : nextStatus === 'failed'
            ? '3X Hub marked this retrieval as failed.'
            : 'Still pending on 3X Hub.');

      const upd = await updateBvnRetrievalRecord(rec.docId, {
        retrievedBvn: nextBvn,
        status: nextStatus,
        statusMessage: nextMessage,
        providerTransactionId: data.providerTransactionId || rec.providerTransactionId,
        providerTicketId: data.providerTicketId || rec.providerTicketId,
      });

      if (!upd.ok) {
        setNoticeByDoc((prev) => ({
          ...prev,
          [rec.docId]: {
            kind: 'error',
            text: upd.error || 'Firestore update failed.',
          },
        }));
        return;
      }

      setRecords((prev) =>
        prev.map((item) =>
          item.docId === rec.docId
            ? {
                ...item,
                retrievedBvn: nextBvn,
                status: nextStatus,
                statusMessage: nextMessage,
                providerTransactionId: data.providerTransactionId || item.providerTransactionId,
                providerTicketId: data.providerTicketId || item.providerTicketId,
              }
            : item
        )
      );
      setNoticeByDoc((prev) => ({
        ...prev,
        [rec.docId]: {
          kind: nextBvn ? 'success' : nextStatus === 'failed' ? 'error' : 'info',
          text: nextMessage,
        },
      }));
    } catch (err) {
      setNoticeByDoc((prev) => ({
        ...prev,
        [rec.docId]: {
          kind: 'error',
          text: err instanceof Error ? err.message : 'Status sync failed.',
        },
      }));
    } finally {
      setBusyDocId(null);
    }
  };

  const handleManualSaveBvn = async (rec: BvnRetrievalRecord) => {
    const cleaned = normalizeBvnNumber(manualBvnDrafts[rec.docId] || '');
    if (!isValidBvnNumber(cleaned)) {
      setNoticeByDoc((prev) => ({
        ...prev,
        [rec.docId]: {
          kind: 'error',
          text: 'Enter a valid 11-digit BVN number before saving.',
        },
      }));
      return;
    }

    setBusyDocId(rec.docId);
    try {
      const nextMessage = 'BVN retrieved and completed by Admin Desk.';
      const upd = await updateBvnRetrievalRecord(rec.docId, {
        retrievedBvn: cleaned,
        status: 'completed',
        statusMessage: nextMessage,
      });
      if (!upd.ok) {
        setNoticeByDoc((prev) => ({
          ...prev,
          [rec.docId]: {
            kind: 'error',
            text: upd.error || 'Could not update Firestore record.',
          },
        }));
        return;
      }

      setRecords((prev) =>
        prev.map((item) =>
          item.docId === rec.docId
            ? {
                ...item,
                retrievedBvn: cleaned,
                status: 'completed',
                statusMessage: nextMessage,
              }
            : item
        )
      );
      setManualBvnDrafts((prev) => {
        const next = { ...prev };
        delete next[rec.docId];
        return next;
      });
      setNoticeByDoc((prev) => ({
        ...prev,
        [rec.docId]: {
          kind: 'success',
          text: `Saved BVN ${cleaned}. Visible immediately in user's BVN Retrieval History.`,
        },
      }));
    } finally {
      setBusyDocId(null);
    }
  };

  const handleMarkFailed = async (rec: BvnRetrievalRecord) => {
    setBusyDocId(rec.docId);
    try {
      const nextMessage = 'Marked failed by Admin Desk. Contact support or retry.';
      const upd = await updateBvnRetrievalRecord(rec.docId, {
        retrievedBvn: null,
        status: 'failed',
        statusMessage: nextMessage,
      });
      if (!upd.ok) {
        setNoticeByDoc((prev) => ({
          ...prev,
          [rec.docId]: {
            kind: 'error',
            text: upd.error || 'Could not update Firestore record.',
          },
        }));
        return;
      }

      setRecords((prev) =>
        prev.map((item) =>
          item.docId === rec.docId
            ? { ...item, retrievedBvn: null, status: 'failed', statusMessage: nextMessage }
            : item
        )
      );
      setNoticeByDoc((prev) => ({
        ...prev,
        [rec.docId]: { kind: 'info', text: 'Marked as failed.' },
      }));
    } finally {
      setBusyDocId(null);
    }
  };

  return (
    <div className="rounded-2xl bg-[#0d1428] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              BVN Retrieval Queue (Firebase)
            </h2>
            <p className="text-xs text-slate-400">
              Sync pending 3X Hub BVN retrievals or enter a completed 11-digit BVN directly.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadRecords()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Queue</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'pending', 'completed', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize transition cursor-pointer ${
                filter === tab
                  ? 'bg-sky-400 text-slate-950'
                  : 'bg-[#070D1B] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              {tab} ({counts[tab]})
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search phone, name, ref, BVN..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#070D1B] border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
          />
        </div>
      </div>

      {loading && records.length === 0 ? (
        <div className="py-8 flex items-center justify-center gap-2 text-slate-400 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
          <span>Loading BVN retrieval records...</span>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-400">
          No BVN retrieval requests match the current filter.
        </div>
      ) : (
        <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
          {filteredRecords.map((rec) => {
            const isBusy = busyDocId === rec.docId;
            const notice = noticeByDoc[rec.docId];
            return (
              <div
                key={rec.docId}
                className="rounded-xl bg-[#070D1B] border border-white/10 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-bold text-white">
                      {rec.firstName} {rec.lastName}{' '}
                      <span className="font-mono text-sky-300 font-semibold">
                        · {rec.phoneNumber}
                      </span>
                    </p>
                    <p className="text-[11px] font-mono text-slate-400">
                      Ref: {rec.reference} · User: {rec.userId} · ₦{rec.amount.toLocaleString()} ·{' '}
                      {rec.createdAt}
                    </p>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold ${
                      rec.status === 'completed'
                        ? 'text-emerald-400'
                        : rec.status === 'failed'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {rec.status === 'completed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : rec.status === 'failed' ? (
                      <AlertCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span className="capitalize">{rec.status}</span>
                  </span>
                </div>

                {rec.retrievedBvn && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/25">
                    <div className="text-xs text-emerald-200">
                      Retrieved BVN:{' '}
                      <span className="font-mono font-black tracking-wider text-white text-sm">
                        {rec.retrievedBvn}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(rec.retrievedBvn!, rec.docId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                    >
                      {copiedDocId === rec.docId ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedDocId === rec.docId ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}

                {rec.status === 'pending' && (
                  <div className="flex flex-col md:flex-row md:items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleSyncProvider(rec)}
                      disabled={isBusy}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-bold text-xs transition cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      <span>Sync 3X Hub</span>
                    </button>

                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={11}
                        value={manualBvnDrafts[rec.docId] || ''}
                        onChange={(e) =>
                          setManualBvnDrafts((prev) => ({
                            ...prev,
                            [rec.docId]: e.target.value.replace(/\D/g, '').slice(0, 11),
                          }))
                        }
                        placeholder="Enter 11-digit BVN manually"
                        className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() => void handleManualSaveBvn(rec)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs transition cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Save BVN</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkFailed(rec)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 font-bold text-xs transition cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Fail</span>
                      </button>
                    </div>
                  </div>
                )}

                {notice && (
                  <p
                    className={`text-[11px] font-medium ${
                      notice.kind === 'success'
                        ? 'text-emerald-400'
                        : notice.kind === 'error'
                          ? 'text-rose-400'
                          : 'text-sky-300'
                    }`}
                  >
                    {notice.text}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

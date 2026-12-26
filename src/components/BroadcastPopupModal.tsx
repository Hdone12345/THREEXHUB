import React, { useMemo, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import type { BroadcastNotificationRecord } from '../services/adminControlService';

const DISMISSED_STORAGE_KEY = '3xhub_dismissed_broadcast_popups_v1';

function readDismissedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveDismissedId(id: string): string[] {
  const next = Array.from(new Set([...readDismissedIds(), id])).slice(-80);
  try {
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

interface BroadcastPopupModalProps {
  notifications: BroadcastNotificationRecord[];
  userUid?: string;
  userEmail?: string;
}

export default function BroadcastPopupModal({
  notifications,
  userUid,
  userEmail,
}: BroadcastPopupModalProps) {
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => readDismissedIds());

  const activePopup = useMemo(() => {
    const uidLower = (userUid || '').trim().toLowerCase();
    const emailLower = (userEmail || '').trim().toLowerCase();
    return (
      notifications.find((n) => {
        if (!n.active) return false;
        if (dismissedIds.includes(n.notifId)) return false;
        if (n.targetType === 'all') return true;
        return n.targetUsers.some((t) => {
          const clean = t.trim().toLowerCase();
          return (uidLower && clean === uidLower) || (emailLower && clean === emailLower);
        });
      }) || null
    );
  }, [notifications, dismissedIds, userUid, userEmail]);

  if (!activePopup) return null;

  const handleDismiss = () => {
    setDismissedIds(saveDismissedId(activePopup.notifId));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activePopup.title || '3X Hub Announcement'}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="relative w-full max-w-md rounded-3xl bg-[#0D1629] border border-sky-400/35 shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close broadcast notification"
          className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer transition"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Image Banner (for 'image' or 'image_text' formats) */}
        {activePopup.format !== 'text' && activePopup.imageUrl && (
          <div className="w-full bg-[#070D1B]">
            <img
              src={activePopup.imageUrl}
              alt={activePopup.title || '3X Hub Announcement'}
              className="w-full max-h-[65vh] object-contain mx-auto"
            />
          </div>
        )}

        {/* Text Body (for 'text' or 'image_text' formats) */}
        {activePopup.format !== 'image' && (
          <div className="p-5 space-y-2.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/30 text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
              <BellRing className="w-3.5 h-3.5" />
              3X Hub Notice
            </div>
            {activePopup.title && (
              <h3 className="text-lg font-extrabold text-white leading-snug">
                {activePopup.title}
              </h3>
            )}
            {activePopup.message && (
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                {activePopup.message}
              </p>
            )}
          </div>
        )}

        <div className="px-5 pb-4 pt-2 flex justify-end bg-[#0D1629]">
          <button
            type="button"
            onClick={handleDismiss}
            className="glow-btn w-full py-2.5 rounded-xl text-slate-950 font-bold text-xs cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}

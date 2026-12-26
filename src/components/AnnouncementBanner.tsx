import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, Megaphone, Sparkles, X } from 'lucide-react';

export interface LiveAnnouncement {
  id: string;
  title: string;
  message: string;
  tone: 'info' | 'promo' | 'alert';
  durationSeconds: number;
  createdAt: string;
  createdAtMs: number;
}

interface AnnouncementBannerProps {
  announcements: LiveAnnouncement[];
  isPageLoading: boolean;
  variant?: 'header' | 'mobile-bar';
  autoPopup?: boolean;
}

const SEEN_ANNOUNCEMENTS_KEY = '3xhub_seen_announcement_ids';

function loadSeenAnnouncementIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(SEEN_ANNOUNCEMENTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v) => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function markAnnouncementSeen(id: string): void {
  try {
    const existing = loadSeenAnnouncementIds();
    existing.add(id);
    const trimmed = Array.from(existing).slice(-40);
    window.localStorage.setItem(SEEN_ANNOUNCEMENTS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export default function AnnouncementBanner({
  announcements,
  isPageLoading,
  variant = 'header',
  autoPopup = true,
}: AnnouncementBannerProps) {
  const [activeAd, setActiveAd] = useState<LiveAnnouncement | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(10);
  const [progressPct, setProgressPct] = useState<number>(100);

  // Trigger the 10-second Ad Box automatically whenever a new unseen active announcement arrives
  useEffect(() => {
    if (!autoPopup || isPageLoading || announcements.length === 0 || activeAd) return;
    const seen = loadSeenAnnouncementIds();
    const unseenLatest = announcements.find((item) => !seen.has(item.id));
    if (unseenLatest) {
      const duration = Math.max(5, Math.min(30, unseenLatest.durationSeconds || 10));
      setActiveAd(unseenLatest);
      setRemainingSeconds(duration);
      setProgressPct(100);
    }
  }, [announcements, isPageLoading, activeAd, autoPopup]);

  // Dismiss active popup if admin deletes or pauses that announcement while it is open
  useEffect(() => {
    if (!activeAd) return;
    const stillActive = announcements.some((item) => item.id === activeAd.id);
    if (!stillActive) {
      setActiveAd(null);
    }
  }, [announcements, activeAd]);

  // Countdown timer for the active Ad Box (auto-dismisses after durationSeconds, default 10s)
  useEffect(() => {
    if (!activeAd) return;

    const totalMs = Math.max(5, Math.min(30, activeAd.durationSeconds || 10)) * 1000;
    const startedAt = Date.now();
    setRemainingSeconds(Math.ceil(totalMs / 1000));
    setProgressPct(100);

    const intervalId = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const leftMs = Math.max(0, totalMs - elapsed);
      setProgressPct((leftMs / totalMs) * 100);
      setRemainingSeconds(Math.ceil(leftMs / 1000));

      if (leftMs <= 0) {
        window.clearInterval(intervalId);
        markAnnouncementSeen(activeAd.id);
        setActiveAd(null);
      }
    }, 60);

    return () => window.clearInterval(intervalId);
  }, [activeAd]);

  if (announcements.length === 0 && !activeAd) {
    return null;
  }

  const handleDismissAd = () => {
    if (activeAd) {
      markAnnouncementSeen(activeAd.id);
    }
    setActiveAd(null);
  };

  const handleOpenAdFromMarquee = (item: LiveAnnouncement) => {
    setActiveAd(item);
  };

  const getToneStyles = (tone: LiveAnnouncement['tone']) => {
    if (tone === 'alert') {
      return {
        border: 'border-amber-400/40',
        glow: 'bg-amber-500/15',
        badge: 'bg-amber-500/15 border-amber-400/35 text-amber-300',
        bar: 'from-amber-400 via-orange-400 to-rose-400',
        icon: BellRing,
        label: 'URGENT NOTICE',
      };
    }
    if (tone === 'promo') {
      return {
        border: 'border-emerald-400/40',
        glow: 'bg-emerald-500/15',
        badge: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300',
        bar: 'from-emerald-400 via-teal-400 to-sky-400',
        icon: Sparkles,
        label: '3X HUB OFFER',
      };
    }
    return {
      border: 'border-sky-400/40',
      glow: 'bg-sky-500/15',
      badge: 'bg-sky-500/15 border-sky-400/35 text-sky-300',
      bar: 'from-sky-400 via-cyan-400 to-indigo-400',
      icon: Megaphone,
      label: '3X HUB ANNOUNCEMENT',
    };
  };

  const adStyles = activeAd ? getToneStyles(activeAd.tone) : null;
  const AdIcon = adStyles ? adStyles.icon : Megaphone;

  const isMobileBar = variant === 'mobile-bar';

  const adModal =
    activeAd && adStyles ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-box-title"
        className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      >
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
          onClick={handleDismissAd}
        />
        <div
          className={`relative z-10 w-full max-w-md overflow-hidden rounded-3xl bg-[#0C1528] border ${adStyles.border} shadow-[0_24px_64px_rgba(2,6,23,0.85)] text-slate-100`}
        >
          <div
            className={`pointer-events-none absolute -top-24 -right-16 w-56 h-56 rounded-full ${adStyles.glow} blur-3xl`}
          />

          <div className="relative p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${adStyles.badge}`}
                >
                  <AdIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-sky-300/90">
                    {adStyles.label}
                  </p>
                  <h3
                    id="ad-box-title"
                    className="text-base sm:text-lg font-bold text-white leading-snug mt-0.5"
                  >
                    {activeAd.title}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-[11px] font-mono font-bold text-sky-300 tabular-nums">
                  {remainingSeconds}s
                </span>
                <button
                  type="button"
                  onClick={handleDismissAd}
                  aria-label="Close announcement"
                  className="w-9 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center text-slate-300 hover:text-white transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#070D1B]/90 border border-white/[0.08]">
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {activeAd.message}
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-slate-400">
                Posted {activeAd.createdAt} • Continues in marquee
              </span>
              <button
                type="button"
                onClick={handleDismissAd}
                className="px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>

          {/* Smooth countdown progress strip */}
          <div className="w-full h-1.5 bg-white/[0.08]">
            <div
              className={`h-full bg-gradient-to-r ${adStyles.bar} transition-[width] duration-75 ease-linear`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>
    ) : null;

  return (
    <>
      {announcements.length > 0 && (
        <div
          role="region"
          aria-label="Admin announcements marquee"
          className={
            isMobileBar
              ? 'relative w-full overflow-hidden bg-[#0A1326]/95 border-t border-white/[0.08] flex items-center h-9'
              : 'relative w-full overflow-hidden rounded-xl bg-[#0B1427]/95 border border-sky-400/25 shadow-[0_4px_16px_rgba(2,6,23,0.45)] flex items-center h-10'
          }
        >
          <div className="shrink-0 z-10 h-full px-2.5 sm:px-3 bg-gradient-to-r from-[#0F1E3D] to-[#0B1427] border-r border-white/10 flex items-center gap-1.5">
            <Megaphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300 whitespace-nowrap">
              Sanarwa
            </span>
          </div>

          <div className="flex-1 overflow-hidden relative">
            <div className="marquee-track items-center">
              {[0, 1].map((dupIndex) => (
                <div key={dupIndex} className="flex items-center shrink-0">
                  {announcements.map((item) => (
                    <button
                      key={`${dupIndex}-${item.id}`}
                      type="button"
                      onClick={() => handleOpenAdFromMarquee(item)}
                      className="inline-flex items-center gap-2 px-5 text-xs text-slate-200 hover:text-sky-300 transition whitespace-nowrap cursor-pointer"
                    >
                      <span
                        className={`font-bold ${
                          item.tone === 'alert'
                            ? 'text-amber-300'
                            : item.tone === 'promo'
                            ? 'text-emerald-300'
                            : 'text-sky-300'
                        }`}
                      >
                        {item.title}:
                      </span>
                      <span className="text-slate-200">{item.message}</span>
                      <span className="text-slate-600 pl-3" aria-hidden="true">
                        •
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Render Ad Box modal via portal so it always overlays the full screen outside the sticky header */}
      {adModal && typeof document !== 'undefined' ? createPortal(adModal, document.body) : null}
    </>
  );
}

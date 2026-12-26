import { useEffect, useState } from 'react';

export const BRAND_LOGO_URL = '/assets/aistudio/1797197266707_d987b10b.jpg';

interface PageLoaderProps {
  visible: boolean;
  durationMs?: number;
  pageKey?: string;
}

export default function PageLoader({
  visible,
  durationMs = 2000,
  pageKey = 'default',
}: PageLoaderProps) {
  const [rendered, setRendered] = useState(visible);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      const timer = window.setTimeout(() => {
        setRendered(false);
      }, durationMs);
      return () => window.clearTimeout(timer);
    }
    setRendered(false);
    return undefined;
  }, [visible, durationMs, pageKey]);

  if (!rendered) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#040714]/92 backdrop-blur-md transition-opacity duration-300"
    >
      <div className="relative flex items-center justify-center">
        <div className="w-20 h-20 rounded-full border-2 border-sky-400/25 border-t-sky-400 animate-spin" />
        <img
          src={BRAND_LOGO_URL}
          alt="3X Hub"
          className="w-12 h-12 rounded-2xl object-cover border border-sky-400/40 shadow-lg absolute"
        />
      </div>
      <p className="mt-4 text-xs font-bold uppercase tracking-[0.2em] text-sky-300">
        3X Hub Loading...
      </p>
    </div>
  );
}

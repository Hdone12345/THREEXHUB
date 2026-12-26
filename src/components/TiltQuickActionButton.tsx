import React, { useEffect, useRef } from 'react';

interface TiltQuickActionButtonProps {
  onClick: () => void;
  label: string;
  tone?: 'emerald' | 'sky';
  icon: React.ReactNode;
}

export default function TiltQuickActionButton({
  onClick,
  label,
  tone = 'emerald',
  icon,
}: TiltQuickActionButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const el = buttonRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const px = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    const py = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);

    const rotateY = (px - 0.5) * 12; // subtle ±6deg
    const rotateX = (0.5 - py) * 12; // subtle ±6deg

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      el.setAttribute('data-tilting', 'true');
      el.style.setProperty('--qa-rx', `${rotateX.toFixed(2)}deg`);
      el.style.setProperty('--qa-ry', `${rotateY.toFixed(2)}deg`);
      el.style.setProperty('--qa-mx', `${(px * 100).toFixed(1)}%`);
      el.style.setProperty('--qa-my', `${(py * 100).toFixed(1)}%`);
      el.style.setProperty('--qa-glow', '1');
    });
  };

  const handlePointerLeave = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const el = buttonRef.current;
    if (!el) return;
    el.removeAttribute('data-tilting');
    el.style.setProperty('--qa-rx', '0deg');
    el.style.setProperty('--qa-ry', '0deg');
    el.style.setProperty('--qa-glow', '0');
  };

  const isSky = tone === 'sky';

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerLeave}
      className={`group relative overflow-hidden flex flex-col items-center justify-center py-2 px-1.5 rounded-xl border border-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
        isSky
          ? 'quick-action-3d quick-action-3d-sky focus-visible:ring-sky-400/70'
          : 'quick-action-3d quick-action-3d-emerald focus-visible:ring-emerald-400/70'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-xl ${
          isSky ? 'quick-action-spotlight-sky' : 'quick-action-spotlight-emerald'
        }`}
      />
      <div
        className={`relative z-10 w-11 h-11 rounded-full text-white flex items-center justify-center ${
          isSky
            ? 'bg-sky-500 group-hover:bg-sky-400 shadow-sm shadow-sky-500/30 quick-action-orb-sky'
            : 'bg-emerald-500 group-hover:bg-emerald-400 shadow-sm shadow-emerald-500/25 quick-action-orb-emerald'
        }`}
      >
        {icon}
      </div>
      <span className="relative z-10 text-[11.5px] sm:text-xs font-medium text-slate-200 group-hover:text-white mt-1.5 leading-tight truncate max-w-full transition-colors">
        {label}
      </span>
    </button>
  );
}

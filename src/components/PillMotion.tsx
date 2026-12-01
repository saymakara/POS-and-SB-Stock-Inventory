// Smooth, zero-reflow sliding highlight for segmented tab switches across the portal.
// Uses a track-relative Web Animations API (FLIP) engine instead of global viewport projection:
// - Animates immediately on the very first tap (no 1000ms page-settle delay).
// - Immune to page scroll, container movement, or border-radius distortion.
// - Redirects mid-flight seamlessly when the user taps rapidly across tabs.
import React, { useLayoutEffect, useRef } from 'react';
import type { HTMLMotionProps } from 'motion/react';

/** Shared Apple Titanium Pearl (#23) capsule segmented-control tokens used across the portal. */
export const CAPSULE_TRACK_CLS =
  'relative inline-flex items-center p-1 rounded-full bg-[#e7ebf0] dark:bg-slate-800/90 border border-[#dbe0e7] dark:border-slate-700/80 shadow-[inset_0_1px_2px_rgba(15,23,42,0.05)] gap-0.5 select-none';
export const CAPSULE_TRACK_COMPACT_CLS =
  'relative inline-flex items-center p-0.5 rounded-full bg-[#e7ebf0] dark:bg-slate-800/90 border border-[#dbe0e7] dark:border-slate-700/80 shadow-[inset_0_1px_2px_rgba(15,23,42,0.05)] gap-0.5 select-none';
export const CAPSULE_PILL_CLS =
  'absolute inset-0 rounded-full bg-gradient-to-b from-white to-[#f5f7fa] dark:from-slate-700 dark:to-slate-700 border border-slate-900/[0.09] dark:border-slate-600 shadow-[0_2px_6px_-1px_rgba(15,23,42,0.11),inset_0_1px_0_#ffffff] dark:shadow-[0_1px_4px_rgba(15,23,42,0.25)] z-0 pointer-events-none';
export const CAPSULE_BTN_ACTIVE_CLS = 'text-[#0b1f33] dark:text-white font-bold';
export const CAPSULE_BTN_NAVY_ACTIVE_CLS = 'text-[#002F4A] dark:text-white font-bold';
export const CAPSULE_BTN_INACTIVE_CLS =
  'text-[#55606e] dark:text-slate-300 hover:text-[#1d1d1f] dark:hover:text-white font-medium';
export const CAPSULE_COUNT_ACTIVE_CLS =
  'bg-[#ebf0f5] text-[#0b1f33] border border-[#dce3ec] font-bold dark:bg-slate-600 dark:text-white dark:border-slate-500';
export const CAPSULE_COUNT_WARN_ACTIVE_CLS =
  'bg-amber-100 text-amber-800 border border-amber-200/80 font-bold dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30';
export const CAPSULE_COUNT_INACTIVE_CLS =
  'bg-transparent border border-transparent text-slate-600 font-medium dark:bg-transparent dark:text-slate-300 dark:border-transparent';

interface PillBox {
  track: Element;
  x: number;
  y: number;
  w: number;
  h: number;
}

const lastBoxes = new Map<string, PillBox>();

function resolveTrack(el: HTMLElement): Element | null {
  return el.closest('[role="tablist"]') ?? el.parentElement?.parentElement ?? el.parentElement;
}

function measureInTrack(el: HTMLElement, track: Element): PillBox {
  const er = el.getBoundingClientRect();
  const tr = track.getBoundingClientRect();
  return {
    track,
    x: er.left - tr.left + track.scrollLeft,
    y: er.top - tr.top + track.scrollTop,
    w: er.width,
    h: er.height,
  };
}

export function PillMotion({
  layoutId,
  transition: _transition,
  initial: _initial,
  animate: _animate,
  exit: _exit,
  layout: _layout,
  whileHover: _whileHover,
  whileTap: _whileTap,
  style,
  ...rest
}: HTMLMotionProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !layoutId) return;
    const track = resolveTrack(el);
    if (!track) return;

    const to = measureInTrack(el, track);
    const from = lastBoxes.get(layoutId);
    lastBoxes.set(layoutId, to);

    let anim: Animation | null = null;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (
      !reducedMotion &&
      typeof el.animate === 'function' &&
      from &&
      from.track === track &&
      to.w > 0 &&
      from.w > 0
    ) {
      const dx = from.x - to.x;
      const dy = from.y - to.y;
      const dw = Math.abs(from.w - to.w);
      const dh = Math.abs(from.h - to.h);

      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || dw > 0.5 || dh > 0.5) {
        const sx = from.w / to.w;
        const sy = from.h / to.h;
        el.style.transformOrigin = '0 0';
        el.style.willChange = 'transform';
        anim = el.animate(
          [
            {
              transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            },
            {
              transform: 'translate3d(0, 0, 0) scale(1, 1)',
            },
          ],
          {
            duration: 170,
            easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
          },
        );
        anim.onfinish = () => {
          el.style.transformOrigin = '';
          el.style.willChange = '';
          el.style.transform = '';
        };
      }
    }

    // (23 Nov 2026, speed) keep the stored box current without measuring while a screen is being swapped. Measuring in
    // the clean-up below made the browser lay out the whole half-changed page an extra time on every tab switch
    // (up to ~180 ms on a large list). The box is refreshed once the page has settled instead; only a pill that is still
    // gliding is measured on the spot, so a quick second tap still continues from where it is.
    const remember = () => {
      if (el.isConnected && track.isConnected) {
        const live = measureInTrack(el, track);
        if (live.w > 0) lastBoxes.set(layoutId, live);
      }
    };
    const settle = window.setTimeout(remember, anim ? 210 : 320);

    return () => {
      window.clearTimeout(settle);
      if (anim && anim.playState === 'running') remember();
      if (anim) {
        anim.onfinish = null;
        anim.cancel();
        el.style.transformOrigin = '';
        el.style.willChange = '';
        el.style.transform = '';
      }
    };
  }, [layoutId]);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={style as React.CSSProperties | undefined}
      {...(rest as React.HTMLAttributes<HTMLDivElement>)}
    />
  );
}

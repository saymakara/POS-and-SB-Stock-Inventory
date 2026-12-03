// Smooth, zero-reflow sliding highlight for segmented tab switches across the portal.
// Uses a track-relative Web Animations API (FLIP) engine instead of global viewport projection:
// - Animates immediately on the very first tap (no 1000ms page-settle delay).
// - Immune to page scroll, container movement, or border-radius distortion.
// - Redirects mid-flight seamlessly when the user taps rapidly across tabs.
import React, { useLayoutEffect, useRef } from 'react';
import type { HTMLMotionProps } from 'motion/react';

/** Shared Hero-Backdrop Capsule (white track + bg-slate-100 active pill) segmented-control tokens across the portal. */
export const CAPSULE_TRACK_CLS =
  'relative inline-flex items-center p-1 rounded-full bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700/80 shadow-2xs gap-0.5 select-none';
export const CAPSULE_TRACK_COMPACT_CLS =
  'relative inline-flex items-center p-0.5 rounded-full bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700/80 shadow-2xs gap-0.5 select-none';
export const CAPSULE_PILL_CLS =
  'absolute inset-0 rounded-full bg-slate-100 dark:bg-slate-700 border border-slate-200/90 dark:border-slate-600 shadow-sm dark:shadow-[0_1px_4px_rgba(15,23,42,0.25)] z-0 pointer-events-none';
export const CAPSULE_BTN_ACTIVE_CLS = 'text-slate-900 dark:text-white font-bold';
export const CAPSULE_BTN_NAVY_ACTIVE_CLS = 'text-[#002F4A] dark:text-white font-bold';
export const CAPSULE_BTN_INACTIVE_CLS =
  'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium';
export const CAPSULE_COUNT_ACTIVE_CLS =
  'bg-white text-slate-900 border border-slate-200/90 shadow-2xs font-bold dark:bg-slate-600 dark:text-white dark:border-slate-500';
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

    const from = lastBoxes.get(layoutId);
    let anim: Animation | null = null;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // (3 Dec 2026, speed) a pill only glides from where it was in the same track. A pill that has just appeared (a page
    // opening) has nothing to glide from, so it is not measured now: measuring here made the browser lay out the whole
    // new page in the middle of drawing it (~40 ms when KPI Performance opens). It is measured once the frame is drawn.
    const glides = !reducedMotion && typeof el.animate === 'function' && !!from && from.track === track && from.w > 0;
    const to = glides ? measureInTrack(el, track) : null;
    if (to) lastBoxes.set(layoutId, to);

    if (glides && from && to && to.w > 0) {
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
    // a pill that just appeared: its box once the first frame is drawn (the page is laid out then; nothing extra)
    let firstFrame = 0;
    if (!to) firstFrame = requestAnimationFrame(() => { firstFrame = requestAnimationFrame(() => { firstFrame = 0; remember(); }); });

    return () => {
      window.clearTimeout(settle);
      if (firstFrame) cancelAnimationFrame(firstFrame);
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

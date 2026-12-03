import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * A handler that keeps the same identity across renders but always runs the
 * latest version of `fn`. Use it only for event handlers (clicks, exports,
 * steps), never for functions called while drawing: memoised page sections
 * that receive it are then not drawn again just because the parent re-rendered.
 */
export function useLatestFn<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => { ref.current = fn; });
  return useCallback((...args: A) => ref.current(...args), []);
}

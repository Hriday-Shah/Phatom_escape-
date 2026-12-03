/**
 * HTML overlays that must keep native touch scrolling. The document-level
 * touchmove listener calls preventDefault to stop iOS bounce; these targets
 * are exempt so a pan can scroll.
 */
const SCROLL_ROOT = '.pe-screen, #pe-hide-backdrop, #pe-hide-menu, #pe-hide-kinds';

export function eventAllowsTouchScroll(target: EventTarget | null): boolean {
  const start = target instanceof Element ? target : null;
  if (!start) return false;
  if (start.closest(SCROLL_ROOT)) return true;
  let n: HTMLElement | null = start instanceof HTMLElement ? start : start.parentElement;
  while (n && n !== document.body && n !== document.documentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return true;
    n = n.parentElement;
  }
  return false;
}

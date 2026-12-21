/**
 * Screen-reader announcements for the results of PM actions. One polite live region on <body>: it outlives the
 * dialog that triggered it (dialogs unmount on success), and Radix never hides [aria-live] nodes while a modal
 * is open, so the message is read even when the drawer is still open.
 */
let region: HTMLElement | null = null;
let timer: number | undefined;

export function announce(message: string) {
  if (typeof document === 'undefined') return;
  if (!region || !document.body.contains(region)) {
    region = document.createElement('div');
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    region.className = 'sr-only';
    document.body.appendChild(region);
  }
  const node = region;
  // Clear first so the same message twice in a row is still announced.
  node.textContent = '';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    node.textContent = message;
  }, 120);
}

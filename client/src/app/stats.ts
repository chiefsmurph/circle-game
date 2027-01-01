/** Visits (John's own Umami, no cookies), its own "circlebattle" count, served from this same address. Never sends names or game codes. */
interface Umami { track: (name: string, data?: Record<string, string>) => unknown }
const SITE = '8233f257-3f2b-4438-a50f-0e1092e7232c';
export function startStats() {
  try {
    if (window.top !== window || location.hostname !== 'circlebattle.com') return;
    const s = document.createElement('script'); s.defer = true; s.src = '/s.js';
    s.dataset.websiteId = SITE; s.dataset.hostUrl = location.origin; s.dataset.excludeSearch = 'true'; document.head.appendChild(s);
  } catch { /* stats must never break the game */ }
}
export function trackJoin(kind: string) {
  try { (window as unknown as { umami?: Umami }).umami?.track('join', { room: kind === 'private' ? 'friend' : 'big room' }); } catch { /* ignore */ }
}

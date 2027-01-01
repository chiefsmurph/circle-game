/** Visits (John's own Umami, no cookies). The page around the game already counts itself, so this only loads when the game is opened
 *  directly, e.g. from a friend's private link. Never sends names or game codes. */
interface Umami { track: (name: string, data?: Record<string, string>) => unknown }
const SITE = 'fceea70b-0df6-42af-a08c-ddba6994c943';
export function startStats() {
  try {
    if (window.top !== window || location.hostname !== 'circlebattle.com') return;
    const s = document.createElement('script'); s.defer = true; s.src = 'https://stats.chiefsmurph.com/script.js';
    s.dataset.websiteId = SITE; s.dataset.excludeSearch = 'true'; document.head.appendChild(s);
  } catch { /* stats must never break the game */ }
}
export function trackJoin(kind: string) {
  try { const u = (window.top as unknown as { umami?: Umami })?.umami ?? (window as unknown as { umami?: Umami }).umami; u?.track('circle-clash-join', { room: kind === 'private' ? 'friend' : 'big room' }); } catch { /* ignore */ }
}

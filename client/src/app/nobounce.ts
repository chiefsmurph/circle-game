/** No scroll bounce (John's rule for every site). iPhones ignore overscroll-behavior on a page that has nothing to scroll, so drags are stopped here
 *  unless they are over a list that can really move that way. */
export function noBounce() {
  let y0 = 0;
  document.addEventListener('touchstart', (e) => { y0 = e.touches[0]?.clientY ?? 0; }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!e.cancelable) return;
    const dy = (e.touches[0]?.clientY ?? 0) - y0;
    for (let n = e.target as HTMLElement | null; n && n !== document.body && n.nodeType === 1; n = n.parentElement) {
      if (n.scrollHeight <= n.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(n).overflowY)) continue;
      if (dy > 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1) return; // it can scroll that way
    }
    e.preventDefault();
  }, { passive: false });
}

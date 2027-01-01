/** First-game tips (John 12/31: Dan mashed the screen and only afterwards found out that new circles cover old ones).
 *  Shown until this device has finished one match, then never again. Storage can be blocked: then the tips simply stay for this visit. */
const KEY = 'cc.tips2Done';
let done = false;
try { done = localStorage.getItem(KEY) === '1'; } catch { /* private window */ }
export const tipsOn = () => !done;
export function tipsFinished() { done = true; try { localStorage.setItem(KEY, '1'); } catch { /* fine */ } }
/** who to cover: the leader, if it is not me and somebody is clearly ahead */
export function leaderToCover(counts: ArrayLike<number>, active: number[], me: number, cells: number): number {
  let best = -1; for (const i of active) if (best < 0 || counts[i]! > counts[best]!) best = i;
  return best >= 0 && best !== me && counts[best]! - counts[me]! > cells * 0.02 ? best : -1;
}

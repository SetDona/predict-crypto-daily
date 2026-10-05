/**
 * Stack price-axis tags so none overlap: `fixed` (the live price tag) stays where it is; each other tag, from the
 * top down, moves down just enough to clear the tags already placed. Returns the tags' new y, in the input order.
 *
 * Works on whole pixels in a single pass over the placed tags (sorted top to bottom), so it always ends. An earlier
 * version looped "while it overlaps, move it below that tag": with fractional pixels, (p + gap) − p can come out as
 * 19.99999999999997 < 20, so the same tag kept "overlapping" forever and froze the page (Oct 5).
 */
export function stackTags(fixed: number, ys: number[], gap: number): number[] {
  const placed: number[] = [Math.round(fixed)];
  const out = new Array<number>(ys.length);
  const order = ys.map((y, i) => ({ y: Math.round(y), i })).sort((a, b) => a.y - b.y);
  for (const { y, i } of order) {
    let ty = y;
    placed.sort((a, b) => a - b);
    // ty only grows, and placed tags are visited top to bottom, so a tag already passed can't clash again.
    for (const p of placed) if (Math.abs(p - ty) < gap) ty = p + gap;
    out[i] = ty;
    placed.push(ty);
  }
  return out;
}

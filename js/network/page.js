import { LIMITS } from '../core/config.js?v=1.3.7';
import { sortEvents } from '../core/utils.js?v=1.3.7';

/** A short EOSE is not proof that the requested interval was exhausted.
 * Probe below it before merging with another relay's older data. Repairs are
 * inclusive at the last second; never step past an unresolved same-second cap.
 * All data here belongs only to the current, explicit query.
 */
export async function readPage(connection, filter) {
  let events = [];
  try {
    events = sortEvents(await connection.query([filter]));
    let exhausted = !events.length, capped = false, blocked = false, boundaryUncertain = false, repairs = 0;
    const target = filter.limit;
    while (events.length && events.length < target && repairs < LIMITS.pageRepairs) {
      const tail = events.at(-1), low = filter.since ?? 0;
      if (tail.created_at <= low) {
        // A short exact-lower-second response can be a silent server cap.
        // There is no older second inside the filter to probe. In particular,
        // it cannot certify the nearest upward page unless it reaches that
        // page's known (time,id) anchor. Keep this uncertainty on the source.
        if (filter.since !== undefined) { exhausted = false; boundaryUncertain = true; }
        else exhausted = !capped;
        break;
      }
      if (filter.since !== undefined) {
        // For Up a short response without the boundary may be capped. Probe
        // inclusively first, so the same REQ can also supply the missing rows.
        const next = await connection.query([{...filter,until:tail.created_at}]);
        repairs++;
        const combined = sortEvents([...events,...next]);
        if (combined.length > events.length) {
          events = combined;
          break;
        }
        const prior = await connection.query([{...filter,until:tail.created_at-1,limit:1}]);
        repairs++;
        blocked = !!prior.length;
        exhausted = !blocked;
        break;
      }
      // Only one older event is needed to disprove exhaustion, regardless of the
      // relay's own result limit. Keep the original authors/kinds/tag constraints.
      const probe = await connection.query([{...filter, until: tail.created_at - 1, limit: 1}]);
      repairs++;
      if (!probe.length) { exhausted = !capped; break; }
      capped = true;
      if (repairs >= LIMITS.pageRepairs) break;
      const prefix = events.filter(e => e.created_at === tail.created_at).length;
      const limit = Math.min(LIMITS.maxPageLimit, Math.max(target, prefix + target));
      const next = await connection.query([{...filter, until: tail.created_at, limit}]);
      repairs++;
      const combined = sortEvents([...events, ...next]);
      // Do not add the probe: it might lie BELOW a same-second hole.
      if (combined.length === events.length) { blocked = true; break; }
      events = combined;
      if (sortEvents(next).at(-1)?.created_at < tail.created_at) capped = false;
    }
    events = events.slice(0, target);
    if (events.length >= target) exhausted = false;
    const tail = events.at(-1);
    // A bounded continuation can also reach the requested lower second on
    // its last repair. Carry that fact to the pager even when the loop ends.
    if (tail && tail.created_at === filter.since && events.length < target) boundaryUncertain = true;
    return {events, source: {filter, count: events.length, exhausted, blocked, boundaryUncertain,
      oldest: tail ? {id: tail.id, created_at: tail.created_at} : null}};
  } catch (error) {
    error.partial = sortEvents([...events, ...(error.partial ?? [])]);
    throw error;
  }
}

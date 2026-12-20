import { LIMITS } from '../core/config.js?v=1.3.12';
import { sortEvents } from '../core/utils.js?v=1.3.12';

/** A short EOSE is not proof that the requested interval was exhausted.
 * Probe below it before merging with another relay's older data. Repairs are
 * inclusive at the last second; never step past an unresolved same-second cap.
 * All data here belongs only to the current, explicit query.
 */
export async function readPage(connection, filter, checks, pace, muteFor) {
  const query = f => connection.query([f], checks, pace);
  let events = [];
  try {
    let mutes;
    if(muteFor){
      // These sets are disjoint. Establish both before accepting a page.
      // A partial/first-filter-only relay must never imply an empty mute list.
      const required={kinds:[10000],authors:[muteFor],limit:1};
      const mixed=await connection.query([filter,required],checks,pace);
      mutes=mixed.filter(e=>e.kind===10000 && e.pubkey===muteFor);
      if(!mutes.length)mutes=await query(required);
      events=sortEvents(mixed.filter(e=>e.kind!==10000));
    }
    if(!events.length)events = sortEvents(await query(filter));
    let exhausted = !events.length, blocked = false, boundaryUncertain = false;
    const target = filter.limit;
    if (events.length && events.length < target) {
      const tail = events.at(-1), low = filter.since ?? 0;
      if (tail.created_at <= low) {
        // A short exact-lower-second response can be a silent server cap.
        // There is no older second inside the filter to probe. In particular,
        // it cannot certify the nearest upward page unless it reaches that
        // page's known (time,id) anchor. Keep this uncertainty on the source.
        if (filter.since !== undefined) boundaryUncertain = true;
        else exhausted = true;
      } else {
        const up = filter.since !== undefined;
        let prefix = 1;
        while (prefix < events.length && events.at(-1-prefix).created_at === tail.created_at) prefix++;
        // One REQ both checks the boundary and supplies the continuation.
        // Always revisit a last second cut from a longer interval. Even
        // when the previous second is empty, it may contain more IDs.
        // Only probe first when re-sending the whole prefix cannot help.
        const onlyTail = prefix === events.length;
        // A peer need not have the Up anchor. An empty probe *inside* the
        // interval then cannot distinguish a short history from a cap hiding
        // the end of this second. Allow one older row as evidence only.
        const overlap = up && onlyTail;
        const repair = {...filter};
        if (overlap) delete repair.since;
        const prior = async () => (await query({...repair,until:tail.created_at-1,limit:1})).length > 0;
        const probeFirst = !up && onlyTail;
        if (probeFirst && !(await prior())) exhausted = true;
        else {
          const limit = overlap ? prefix+1 : up ? target : onlyTail ? Math.min(LIMITS.maxPageLimit,target+prefix)
            : target - events.length + prefix;
          const next = await query({...repair, until:tail.created_at, limit});
          const combined = sortEvents([...events,...next]);
          if (overlap && combined.at(-1).created_at < low) {
            events = combined.filter(e=>e.created_at >= low);
            exhausted = true;
          } else if (combined.length > events.length) events = combined;
          else {
            // A strict probe is never merged: the last second may be cut
            // short. Do not infer exhaustion just from a repeated prefix.
            blocked = probeFirst || await prior();
            exhausted = !blocked;
          }
        }
      }
    }
    if (events.length > target) events = events.slice(0, target);
    if (events.length >= target) exhausted = false;
    const tail = events.at(-1);
    // A bounded continuation can also reach the requested lower second on
    // its last repair. Carry that fact to the pager even when the loop ends.
    if (tail && tail.created_at === filter.since && events.length < target) boundaryUncertain = true;
    return {events, ...(muteFor?{mutes}:{}), source: {filter, count: events.length, exhausted, blocked, boundaryUncertain,
      oldest: tail ? {id: tail.id, created_at: tail.created_at} : null}};
  } catch (error) {
    // A partial mixed result contains neither a confirmed page nor a
    // confirmed mute list. Do not pass either into the ordinary event path.
    const partial = (error.partial ?? []).filter(e=>filter.since===undefined || e.created_at>=filter.since);
    error.partial = muteFor ? [] : sortEvents([...events, ...partial]);
    throw error;
  }
}

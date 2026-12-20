import { LIMITS } from '../core/config.js?v=1.3.12';
import { compareEvents, stableJSON } from '../core/utils.js?v=1.3.12';

const bounded = n => Math.min(LIMITS.maxPageLimit, n);

// A relay/filter that has not finished only certifies the newest prefix.
// All sources must cover a row before we can advance past it.
function commonFloor(sources) {
  let floor = null;
  for (const {exhausted, oldest} of sources) {
    if (!exhausted && oldest && (!floor || compareEvents(oldest, floor) < 0)) floor = oldest;
  }
  return floor;
}

/** One manual operation. Only the range math depends on relay ordering.
 * A newest-first reply can be consumed immediately towards older dates.
 * In the opposite direction the same reply must first reach the anchor. */
export class PageRange {
  constructor({anchor, newer, now, size, boundary, prior}) {
    this.anchor = this.cursor = anchor;
    this.newer = newer;
    this.now = now;
    this.size = size;
    this.budget = newer ? LIMITS.upwardQueries : LIMITS.downwardQueries;
    this.high = !anchor || newer ? now : anchor.created_at;
    this.closed = boundary.closed;
    this.blocked = false;
    this.done = false;
    this.topClosed = false;
    this.limit = bounded(size + (anchor ? boundary.count : 1));
    if (newer) {
      this.last = boundary.last;
      this.withBoundary = size + boundary.count;
      this.low = anchor.created_at;
      this.checked = this.low - 1;
      this.ceiling = this.stopAt = now;
      this.pieces = [];
      this.base = bounded(boundary.count + Math.max(32, Math.ceil(1.5 * size)));
      this.limit = now === this.low && !this.closed ? bounded(Math.max(size,boundary.count+1)) : this.base;
    }
    if (anchor && prior?.anchor === anchor.id) {
      if (prior.blocked && prior.at === now) this.blocked = true;
      if (!newer || prior.resume) {
        if (newer) this.high = Math.min(now,prior.high);
        this.limit = prior.limit || this.limit;
      }
    }
  }
  filter() {
    return this.newer && !this.overlap ? {since:this.low,until:this.high} : {until:this.high};
  }
  includes(event) {
    if (!this.cursor) return event.created_at <= this.now;
    if (event.id === this.cursor.id) return false;
    if (this.newer) return event.created_at <= this.now && (event.created_at > this.low ||
      (event.created_at === this.low && (this.closed || event.id < this.last.id)));
    if (this.cursor === this.anchor && this.closed && event.created_at === this.cursor.created_at) return true;
    return compareEvents(event,this.cursor)>0;
  }
  // Return a contiguous, newest-first slice, or null if a nearer range
  // must be probed before any row from this response can be accepted.
  covered({events,sources},attempt,remaining) {
    if (!this.newer) {
      const floor = commonFloor(sources);
      this.done = !floor;
      this.blocked = sources.some(s=>s.blocked);
      if (!this.cursor && events.length) {
        const top = events[0].created_at;
        this.topClosed = (!floor || floor.created_at < top) && events[this.size]?.created_at !== top;
      }
      if (!floor || !events.length || compareEvents(events.at(-1),floor)<=0) return events;
      const end = events.findIndex(e=>compareEvents(e,floor)>0);
      return events.slice(0,end);
    }

    const mayFinish = this.high === this.stopAt || attempt+1 === this.budget ||
      this.pieces.some(p=>p.from<=this.high+1 && p.to>this.high);
    const incomplete = sources.filter(s=>{
      if (s.exhausted) return false;
      if (!s.oldest || s.oldest.created_at > this.low) return true;
      if (s.oldest.created_at < this.low) return false;
      // Reaching the first known ID does not prove the rest of its
      // second was seen. A late ID can fall between two known IDs.
      if (compareEvents(s.oldest,this.last)<0) return true;
      if (!this.closed) return false;
      if (!s.boundaryUncertain) return true;
      // A page-sized answer including the anchor may have been silently
      // clipped before a late, larger ID. Revisit that second in isolation
      // before crossing it. A larger window already scheduled for a sparse
      // range will recheck the same second, so don't probe it twice.
      return s.count>=this.size && (this.high===this.low || (mayFinish && s.count<this.withBoundary));
    });
    if (incomplete.length) {
      // A repeated clipped prefix with older history cannot be repaired
      // by sending that same second again. Finish only the nearer interval.
      const capped = incomplete.filter(s=>s.blocked && s.oldest?.created_at>this.low);
      if (capped.length) {
        this.high = this.stopAt = Math.min(...capped.map(s=>s.oldest.created_at-1));
        this.previous = null;
        return null;
      }
      // A peer or author group need not contain the known anchor. A
      // crowded boundary second also needs proof from the earlier side.
      const checkEarlier = this.closed && this.high===this.low;
      if (this.overlap && checkEarlier && incomplete.some(s=>s.blocked)) {
        this.blocked = true;
      } else if (!this.overlap && (sources.length>1 || checkEarlier) && incomplete.some(s=>s.boundaryUncertain)) {
        this.overlap = true; this.previous = null;
      } else this.narrow(events,incomplete,attempt,remaining);
      return null;
    }

    this.checked = this.high;
    // Reuse disjoint whole seconds certified by previous probes in this
    // click. Their ID ranges cannot overlap the current result.
    let rows = events;
    for (const piece of this.pieces.sort((a,b)=>a.from-b.from)) {
      if (piece.from > this.checked+1 || piece.to > this.stopAt) break;
      if (piece.to > this.checked) {
        rows = piece.events.filter(e=>e.created_at>this.checked).concat(rows);
        this.checked = piece.to;
      }
    }
    this.done = this.checked >= this.now;
    this.blocked = !this.done && this.checked === this.stopAt;
    return rows;
  }
  // Only needed when a newest-first response starts too far ahead.
  narrow(events,incomplete,attempt,remaining) {
    const {high,low,checked,limit} = this;
    const floor = commonFloor(incomplete)?.created_at ?? high;
    this.ceiling = Math.min(this.ceiling,floor);
    if (floor<high) this.pieces.push({from:floor+1,to:high,events:events.filter(e=>e.created_at>floor)});
    const near = Math.max(checked,low);
    if (floor>near+1 && high>low) {
      const width = events[0]?.created_at - floor;
      const density = events.length>1 && width>0 ? width/(events.length-1) : 0;
      const capped = incomplete.filter(s=>s.count<limit);
      const budget = capped.length ? Math.min(...capped.map(s=>Math.max(1,s.count-1))) *
        Math.max(1,this.budget-attempt-2) : Infinity;
      const span = density ? Math.ceil(Math.min(remaining*1.25,budget)*density) : 1;
      this.high = Math.min(high-1,floor,near+Math.max(1,span));
      this.limit = bounded(Math.max(this.base,limit*(attempt?2:1)));
      this.previous = null;
    } else if (high>floor) {
      this.high = floor;
      this.limit = bounded(limit*(events[0]?.created_at===floor?4:2));
      this.previous = null;
    } else {
      // No finer time filter exists. Stop on a repeated capped prefix.
      const progress = new Map(incomplete.map((s,i)=>{
        const {limit:ignored,...filter} = s.filter ?? {};
        return [stableJSON([s.relay??i,filter]),s.count+'/'+s.oldest?.id];
      }));
      if (limit>=LIMITS.maxPageLimit || [...progress].some(([k,v])=>this.previous?.get(k)===v)) {
        this.blocked = true;
        return;
      }
      this.previous = progress;
      this.limit = bounded(limit*(this.now===low && !this.closed?2:4));
    }
  }
  advance(page,priorCount,events) {
    if (this.newer) {
      const next = this.pieces.find(p=>p.from>this.checked+1);
      const end = next ? Math.min(next.from-1,this.stopAt) : this.stopAt;
      const target = page.length>priorCount && this.checked>this.low
        ? this.low+Math.ceil((this.checked-this.low)*this.size*1.75/page.length) : end;
      this.high = Math.min(end,this.ceiling>this.checked?this.ceiling:end,target);
      if (this.high===this.ceiling) this.ceiling=this.now;
      this.limit=bounded(Math.max(this.base,this.limit*2));
      this.previous=null;
    } else if (page.length===priorCount) {
      if (this.limit===LIMITS.maxPageLimit) this.blocked=true;
      this.limit=bounded(this.limit*2);
    } else {
      this.cursor=page.at(-1);
      this.high=this.cursor.created_at;
      let prefix=0;
      for (const event of events) if (event.created_at===this.high && event.id<=this.cursor.id) prefix++;
      this.limit=bounded(this.size-page.length+prefix);
    }
  }
  continuation() {
    if (!this.anchor) return null;
    const state={anchor:this.anchor.id,limit:this.limit};
    if (this.blocked) return {...state,blocked:true,at:this.now};
    if (!this.newer) return state;
    // Rechecking only the anchor would discard the adjoining piece, then
    // expand back to now and repeat the same empty search on every click.
    // Save its upper bound as a hint. Never carry rows across operations.
    const adjacent=this.high===this.low && this.pieces.find(p=>p.from===this.low+1);
    return {...state,low:this.low,high:adjacent?.to??this.high,resume:true};
  }
}

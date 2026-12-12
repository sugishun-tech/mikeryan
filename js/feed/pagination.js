import { DEFAULTS, LIMITS } from '../core/config.js?v=1.3.8';
import { compareEvents, matchesFilter, nowSeconds, sortEvents, stableJSON } from '../core/utils.js?v=1.3.8';

const boundaryWarning = 'リレーの件数制限で同じ秒の境界を確認できません。未確認の範囲を飛ばさず停止しました。時間を置いて再試行するか「最新」で読み直してください。';
const partialWarning = '今回確認できた範囲だけを取得しました。同じボタンで続きを読み込めます。';
const maxLimit = LIMITS.maxPageLimit;

// A source which did not finish can only certify the prefix through its last
// event. Take the most recent such boundary across all relay/filter pairs.
function commonFloor(sources) {
  let floor = null;
  for (const source of sources) {
    if (!source.exhausted && source.oldest && (!floor || compareEvents(source.oldest, floor) < 0)) floor = source.oldest;
  }
  return floor;
}

/** Manual timeline. Keep the fetched set, including muted rows, independently
 * of the DOM. Locally authored inserts are not evidence of remote coverage. */
export class EventPager {
  constructor(query, baseFilters, size = DEFAULTS.batchSize) {
    this.query = query; this.baseFilters = baseFilters;
    this.size = Number.isFinite(size) ? Math.min(LIMITS.page, Math.max(1, Math.floor(size))) : DEFAULTS.batchSize;
    this.events = new Map(); this.localIds = new Set(); this.busy = null; this.warning = ''; this.complete = true;
    this.exhausted = false; this.search = null; this.downSearch = null;
    this.topClosed = false;
  }
  edge(direction) {
    let edge;
    for (const event of this.events.values()) {
      if (this.localIds.has(event.id)) continue;
      if (!edge || (direction === 'older' ? compareEvents(event,edge) > 0 : compareEvents(event,edge) < 0)) edge = event;
    }
    return edge;
  }
  insert(event) {
    if (!this.events.has(event.id)) this.localIds.add(event.id);
    this.events.set(event.id,event);
  }
  load(direction, anchor = null, now = nowSeconds()) {
    if (this.busy) return this.busy;
    if (!['older', 'newer', 'latest'].includes(direction)) return Promise.reject(new Error('読み込み方向が不正です'));
    if (direction !== 'latest') anchor ??= this.edge(direction);
    this.busy = this.perform(direction, anchor, Math.floor(now)).finally(() => { this.busy = null; });
    return this.busy;
  }
  older(anchor = null) { return this.load('older', anchor); }
  async request(range, limit) {
    const filters = this.baseFilters.map(f => ({...f, ...range, limit}));
    const result = await this.query(filters);
    this.complete = result.complete;
    if (!result.complete) this.warning = result.ignored?.length && !result.errors?.length
      ? 'この読み込みに対応するリレーから情報を取得できませんでした。現在位置は維持しています。'
      : '一部のリレーから取得できませんでした。現在位置は進めていません。';
    const events = sortEvents(result.events);
    const sources = result.sources ?? filters.map(filter => {
      const matched = events.filter(e => matchesFilter(e, filter));
      return {filter, count: matched.length, oldest: matched.at(-1), exhausted: matched.length < limit};
    });
    return {events, sources, complete: result.complete};
  }
  snapshot() {
    return {events: new Map(this.events), localIds: new Set(this.localIds), topClosed: this.topClosed,
      search: this.search && {...this.search}, downSearch: this.downSearch && {...this.downSearch},
      exhausted: this.exhausted, complete: this.complete, warning: this.warning};
  }
  restore(state) {
    this.events = new Map(state.events); this.localIds = new Set(state.localIds); this.topClosed = state.topClosed;
    this.search = state.search; this.downSearch = state.downSearch; this.exhausted = state.exhausted;
    this.complete = state.complete; this.warning = state.warning;
  }
  async perform(direction, anchor, now) {
    this.warning = ''; this.complete = true;
    const reset = direction === 'latest' || !anchor;
    const page = !reset && direction === 'newer'
      ? await this.above(anchor, now)
      : await this.descend(reset ? null : anchor, now);
    if (!this.complete) return [];
    if (reset) {
      this.events.clear(); this.localIds.clear(); this.search = null;
      // A latest page that ends inside its first second leaves the remaining
      // larger IDs to Down. Otherwise Up can pick up late IDs on either side.
      this.topClosed ||= this.exhausted || page[0]?.created_at !== page.at(-1)?.created_at;
    } else if (direction === 'newer' && page.some(e => e.created_at > anchor.created_at)) {
      this.topClosed = true;
    } else if (direction === 'older' && (this.exhausted || page.some(e => e.created_at < anchor.created_at))) {
      this.topClosed = true;
    }
    for (const event of page) { this.events.set(event.id, event); this.localIds.delete(event.id); }
    return page;
  }
  // Latest and Down use the same inclusive, newest-first scan. An early EOSE
  // or a short relay prefix may require more than one pass to fill a page.
  async descend(anchor, now) {
    let cursor = anchor, limit = anchor && this.downSearch?.anchor === anchor.id ? this.downSearch.limit : 0;
    const page = [];
    let prefix = 0, revisit = false, topClosed = false;
    if (anchor) for (const e of this.events.values()) {
      if (this.localIds.has(e.id)) continue;
      if (e.created_at > anchor.created_at) revisit = true;
      if (e.created_at === anchor.created_at && e.id <= anchor.id) prefix++;
    }
    let exhausted = false, blocked = false;
    for (let attempt = 0; attempt < LIMITS.downwardQueries; attempt++) {
      // A single lookahead tells whether Latest cut a tie even for size=1.
      // Never commit the lookahead as a fetched post or a cursor.
      limit ||= Math.min(maxLimit, this.size - page.length + prefix + (cursor ? 0 : 1));
      const result = await this.request({until: cursor ? cursor.created_at : now}, limit);
      if (!result.complete) return [];
      const floor = commonFloor(result.sources);
      if (!cursor && result.events.length) {
        const top = result.events[0].created_at;
        topClosed = (!floor || floor.created_at < top) && result.events[this.size]?.created_at !== top;
      }
      const start = page.length;
      for (const event of result.events) {
        if (floor && compareEvents(event, floor) > 0) break;
        if (cursor) {
          // At an already traversed bottom second, an unseen smaller ID
          // may have arrived late. Include it only on the first pass.
          if (cursor === anchor && revisit && event.created_at === cursor.created_at) {
            if (this.events.has(event.id) || event.id === cursor.id) continue;
          } else if (compareEvents(event,cursor) <= 0) continue;
          if (anchor && this.events.has(event.id)) continue;
        } else if (event.created_at > now) continue;
        page.push(event);
        if (page.length === this.size) break;
      }
      exhausted = !floor && page.length < this.size;
      if (page.length === this.size || exhausted) break;
      if (result.sources.some(s => s.blocked)) { blocked = true; break; }
      if (page.length === start) {
        if (limit === maxLimit) { blocked = true; break; }
        limit = Math.min(maxLimit, limit * 2);
        continue;
      }
      cursor = page.at(-1);
      prefix = 0;
      for (const event of result.events) if (event.created_at === cursor.created_at && event.id <= cursor.id) prefix++;
      limit = 0;
    }
    this.exhausted = exhausted;
    if (!anchor) this.topClosed = topClosed;
    this.downSearch = null;
    if (!exhausted && page.length < this.size) {
      if (!page.length && anchor) this.downSearch = {anchor: anchor.id, limit};
      this.warning = blocked ? boundaryWarning : partialWarning;
    }
    return page;
  }
  async above(anchor, now) {
    const low = anchor.created_at;
    if (low > now) { this.warning = '取得済みの最新投稿が端末の現在時刻より先にあります。端末の時計を確認してください。'; return []; }
    // Never promote wall-clock time to a cursor, even after an empty EOSE.
    // Relays may receive a late post, including within this very second.
    let known = 0, closed = this.topClosed, last = anchor;
    for (const event of this.events.values()) {
      if (this.localIds.has(event.id)) continue;
      if (event.created_at < low) closed = true;
      if (event.created_at === low) {
        known++;
        if (event.id > last.id) last = event;
      }
    }
    const eligible = e => (!this.events.has(e.id) || this.localIds.has(e.id)) && e.id !== anchor.id && e.created_at <= now &&
      (e.created_at > low || (e.created_at === low && (closed || e.id < last.id)));
    const base = Math.min(maxLimit, known + Math.max(32, Math.ceil(1.5 * this.size)));
    let limit = now === low && !closed ? Math.min(maxLimit,Math.max(this.size,known+1)) : base;
    let high = now, checked = low - 1, best = [], previous = null, ceiling = now;
    // Each discarded newest-first probe still certifies whole seconds above
    // its floor. Reuse them only within this click, after bridging every gap.
    const pieces = [];
    const prior = this.search;
    if (prior?.anchor === anchor.id && prior.resume) {
      high = Math.min(now,prior.high); limit = prior.limit;
    }
    if (prior?.blocked && prior.anchor === anchor.id && prior.at === now) {
      this.warning = boundaryWarning; return [];
    }
    this.search = null;
    let overlap = false;
    for (let attempt = 0; attempt < LIMITS.upwardQueries; attempt++) {
      const result = await this.request(overlap ? {until: high} : {since: low, until: high}, limit);
      if (!result.complete) return [];
      const incomplete = result.sources.filter(s => {
        if (s.exhausted) return false;
        if (!s.oldest || s.oldest.created_at > low) return true;
        if (s.oldest.created_at < low) return false;
        if (!closed) return compareEvents(s.oldest,last) < 0;
        // The relay supplied the known boundary in a short reply. A full
        // reply, however, might have cut off late, lexically larger IDs.
        return !s.boundaryUncertain || compareEvents(s.oldest,anchor) < 0;
      });
      if (incomplete.length) {
        if (!overlap && result.sources.length > 1 && incomplete.some(s=>s.boundaryUncertain)) {
          // Separate author filters and peers need not contain the anchor.
          // Request through the previous second to establish their own tail.
          overlap = true; previous = null; continue;
        }
        const floor = commonFloor(incomplete)?.created_at ?? high;
        ceiling = Math.min(ceiling, floor);
        if (floor < high) pieces.push({from:floor+1, to:high, events:result.events.filter(e=>e.created_at>floor && eligible(e))});
        const near = Math.max(checked,low);
        if (floor > near + 1 && high > low && floor > checked) {
          // Estimate the near interval from the observed rate. This affects
          // only the next query, never the acceptance/coverage decision.
          const width = result.events[0]?.created_at - floor;
          const density = result.events.length > 1 && width > 0 ? width / (result.events.length - 1) : 0;
          // A silent cap also bounds how many seconds can be joined within
          // the remaining attempts. Narrow earlier under a small hard cap.
          const capped = incomplete.filter(s=>s.count < limit);
          const budget = capped.length ? Math.min(...capped.map(s=>Math.max(1,s.count-1))) *
            Math.max(1,LIMITS.upwardQueries-attempt-2) : Infinity;
          const span = density ? Math.ceil(Math.min((this.size - best.length)*1.25, budget) * density) : 1;
          high = Math.min(high - 1, floor, near + Math.max(1,span));
          limit = Math.min(maxLimit, Math.max(base,limit * (attempt ? 2 : 1))); previous = null;
          continue;
        }
        if (high > floor) {
          high = floor; limit = Math.min(maxLimit, limit * (result.events[0]?.created_at === floor ? 4 : 2)); previous = null; continue;
        }
        // At one unresolved second there is no finer NIP-01 time filter.
        // Increase limit until the known boundary is reached or progress stops.
        const progress = new Map(incomplete.map((s,i) => {
          const {limit:ignored,...filter} = s.filter ?? {};
          return [stableJSON([s.relay ?? i, filter]), s.count + '/' + s.oldest?.id];
        }));
        if (limit >= maxLimit || [...progress].some(([k,v]) => previous?.get(k) === v)) {
          this.search = {anchor:anchor.id, low, high, limit, blocked:true, at:now};
          this.warning = boundaryWarning; return best;
        }
        previous = progress; limit = Math.min(maxLimit, limit * (now === low && !closed ? 2 : 4));
        continue;
      }
      checked = high;
      const candidates = result.events.filter(eligible);
      for (const piece of pieces.sort((a,b)=>a.from-b.from)) {
        if (piece.from > checked + 1) break;
        if (piece.to > checked) {
          candidates.push(...piece.events.filter(e => e.created_at > checked));
          checked = piece.to;
        }
      }
      const priorCount = best.length;
      const ordered = sortEvents(candidates);
      best = ordered.filter(e=>!this.localIds.has(e.id)).slice(-this.size);
      if (best.length === this.size || checked >= now) {
        // An authored note may be much newer than the remote page. Promote
        // its ID only once we have traversed the gap in front of it.
        if (this.localIds.size) for (const e of ordered) {
          if (best.length < this.size || compareEvents(e,best[0]) >= 0) this.localIds.delete(e.id);
        }
        return best;
      }
      // Fill any remaining rows in this click. The nearest untouched span
      // ends immediately before the next certified suffix, if one exists.
      const next = pieces.find(p=>p.from > checked+1);
      const end = next ? next.from - 1 : now;
      const target = best.length > priorCount && checked > low
        ? low + Math.ceil((checked - low) * this.size * 1.75 / best.length) : end;
      high = Math.min(end, ceiling > checked ? ceiling : end, target);
      if (high === ceiling) ceiling = now;
      limit = Math.min(maxLimit, Math.max(base, limit * 2)); previous = null;
    }
    if (!best.length) this.search = {anchor:anchor.id, low, high, limit, resume:true};
    this.warning = partialWarning;
    return best;
  }
}

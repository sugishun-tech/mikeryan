import { DEFAULTS, LIMITS } from '../core/config.js?v=1.3.12';
import { compareEvents, matchesFilter, nowSeconds, sortEvents } from '../core/utils.js?v=1.3.12';
import { PageRange } from './range.js?v=1.3.12';

const boundaryWarning = 'リレーの件数制限で同じ秒の境界を確認できません。未確認の範囲を飛ばさず停止しました。時間を置いて再試行するか「最新」で読み直してください。';
const partialWarning = '今回確認できた範囲だけを取得しました。同じボタンで続きを読み込めます。';

// Track both inclusive boundary seconds. Hidden posts count, local-only
// inserts do not. No list traversal is needed for the next ordinary click.
function extend(bounds,event) {
  const time=event.created_at;
  bounds.count++;
  if (!bounds.newest || time>bounds.newest.created_at) {
    bounds.newest=bounds.last=event; bounds.topCount=1;
  } else if (time===bounds.newest.created_at) {
    bounds.topCount++;
    if (event.id<bounds.newest.id) bounds.newest=event;
    if (event.id>bounds.last.id) bounds.last=event;
  }
  if (!bounds.oldest || time<bounds.oldest.created_at) {
    bounds.oldest=event; bounds.bottomCount=1;
  } else if (time===bounds.oldest.created_at) {
    bounds.bottomCount++;
    if (event.id>bounds.oldest.id) bounds.oldest=event;
  }
}

/** Manual timeline shared by every direction and the follower directory. */
export class EventPager {
  constructor(query, baseFilters, size = DEFAULTS.batchSize) {
    this.query = query; this.baseFilters = baseFilters;
    this.setPageSize(size);
    this.events = new Map(); this.localIds = new Set(); this.busy = null; this.warning = ''; this.complete = true;
    this.exhausted = false; this.search = null; this.downSearch = null;
    this.topClosed = false; this.bounds={count:0}; this.transaction=null;
  }
  setPageSize(size) {
    if(this.busy)return;
    const next=Number.isFinite(size) ? Math.min(LIMITS.page,Math.max(1,Math.floor(size))) : DEFAULTS.batchSize;
    if(next!==this.size){
      this.size=next;
      this.search=this.downSearch=null;
    }
  }
  boundaries() {
    // A restored or externally seeded timeline is indexed only once.
    if (this.bounds.count!==this.events.size-this.localIds.size) {
      this.bounds={count:0};
      for (const e of this.events.values()) if (!this.localIds.has(e.id)) extend(this.bounds,e);
    }
    return this.bounds;
  }
  edge(direction) {
    const b=this.boundaries();
    return direction==='older' ? b.oldest : b.newest;
  }
  boundary(anchor,newer) {
    if (!anchor) return {};
    const b=this.boundaries();
    if (newer && b.newest?.id===anchor.id)
      return {closed:this.topClosed || b.oldest.created_at<anchor.created_at,count:b.topCount,last:b.last};
    if (!newer && b.oldest?.id===anchor.id)
      return {closed:b.newest.created_at>anchor.created_at,count:b.bottomCount};
    // Callers can also supply an explicit cursor outside the retained edges.
    let count=0, last=anchor;
    for (const e of this.events.values()) {
      if (this.localIds.has(e.id) || e.created_at!==anchor.created_at) continue;
      if (newer || e.id<=anchor.id) count++;
      if (e.id>last.id) last=e;
    }
    return {count,last,closed:newer ? this.topClosed || b.oldest?.created_at<anchor.created_at : b.newest?.created_at>anchor.created_at};
  }
  insert(event) {
    if (!this.events.has(event.id)) {
      this.localIds.add(event.id);
      this.transaction?.before.localIds.add(event.id);
    }
    this.events.set(event.id,event);
    this.transaction?.inserts.set(event.id,event);
  }
  load(direction, anchor = null, now = nowSeconds()) {
    if (this.busy) return this.busy;
    if (!['older','newer','latest'].includes(direction)) return Promise.reject(new Error('読み込み方向が不正です'));
    anchor=direction==='latest'?null:anchor??this.edge(direction);
    this.busy = this.fetchPage(direction,anchor,Math.floor(now)).finally(()=>{this.busy=null;});
    return this.busy;
  }
  older(anchor = null) { return this.load('older', anchor); }

  async request(range) {
    const bounds=range.filter(),limit=range.limit;
    const filters=this.baseFilters.map(f=>({...f,...bounds,limit}));
    const result=await this.query(filters);
    this.complete=result.complete;
    if (!this.complete) {
      this.warning=result.ignored?.length && !result.errors?.length
        ? 'この読み込みに対応するリレーから情報を取得できませんでした。現在位置は維持しています。'
        : '一部のリレーから取得できませんでした。現在位置は進めていません。';
      return null;
    }
    // RelayPool has already sorted and deduplicated the signed events.
    // Custom query adapters can return arbitrary order and repeated IDs.
    const events=result.orderedUnique ? result.events : sortEvents(result.events);
    const sources=result.sources??filters.map(filter=>{
      const matched=events.filter(e=>matchesFilter(e,filter));
      return {filter,count:matched.length,oldest:matched.at(-1),exhausted:matched.length<limit};
    });
    return {events,sources};
  }

  // The only fetch loop. The range provides contiguous newest-first rows.
  // Walk them from the anchor outwards, then restore timeline order.
  async fetchPage(direction,anchor,now) {
    this.warning=''; this.complete=true;
    const newer=!!anchor && direction==='newer', reset=!anchor;
    const key=newer?'search':'downSearch';
    if (newer && anchor.created_at>now) {
      this.warning='取得済みの最新投稿が端末の現在時刻より先にあります。端末の時計を確認してください。';
      return [];
    }
    // Freeze the page budget before the first await. The relay may return
    // more rows for boundary checks. All accepted IDs, even muted ones,
    // consume one slot before the view checks display rules.
    const size=this.size;
    const range=new PageRange({anchor,newer,now,size,
      boundary:this.boundary(anchor,newer),prior:this[key]});
    const page=[], confirmed=[];
    for (let attempt=0; attempt<range.budget && !range.blocked; attempt++) {
      const result=await this.request(range);
      if (!result) return [];
      const rows=range.covered(result,attempt,size-page.length);
      if (!rows) continue;
      const before=page.length;
      // Expanding since..until covers the earlier partial slice again.
      // A descending continuation starts at the last accepted row instead.
      if (newer) { page.length=0; confirmed.length=0; }
      for (let i=0; i<rows.length && page.length<size; i++) {
        const event=rows[newer ? rows.length-1-i : i];
        if (!range.includes(event)) continue;
        if (!reset && this.events.has(event.id)) {
          if (this.localIds.has(event.id)) confirmed.push(event);
          continue;
        }
        page.push(event);
      }
      if (page.length===size || range.done || range.blocked) break;
      range.advance(page,before,result.events);
    }
    if (newer) page.reverse();
    const partial=page.length<size && !range.done;
    this[key]=partial && (!page.length || (newer && range.blocked)) ? range.continuation() : null;
    if (partial) this.warning=range.blocked?boundaryWarning:partialWarning;
    if (!newer) this.exhausted=range.done && page.length<size;
    if (reset) {
      this.search=null;
      this.topClosed=range.topClosed || this.exhausted || page[0]?.created_at!==page.at(-1)?.created_at;
    } else if ((!newer && this.exhausted) || page.some(e=>e.created_at!==anchor.created_at)) this.topClosed=true;

    const change={reset,page,confirmed};
    if (this.transaction) Object.assign(this.transaction,change);
    else this.apply(change);
    return page;
  }

  apply({reset,page,confirmed}) {
    if (reset) {
      this.events=new Map(); this.localIds=new Set(); this.bounds={count:0};
    }
    const bounds=this.boundaries();
    for (const event of confirmed) if (this.localIds.delete(event.id)) extend(bounds,event);
    for (const event of page) {
      if (!this.events.has(event.id) || this.localIds.delete(event.id)) extend(bounds,event);
      this.events.set(event.id,event);
    }
  }

  snapshot(copy=true) {
    return {events:copy?new Map(this.events):this.events,localIds:new Set(this.localIds),
      topClosed:this.topClosed,search:this.search && {...this.search},downSearch:this.downSearch && {...this.downSearch},
      exhausted:this.exhausted,complete:this.complete,warning:this.warning};
  }
  restore(state) {
    this.events=new Map(state.events); this.localIds=new Set(state.localIds); this.bounds={count:0};
    this.topClosed=state.topClosed; this.search=state.search; this.downSearch=state.downSearch;
    this.exhausted=state.exhausted; this.complete=state.complete; this.warning=state.warning;
  }
  // Feed reads stage just one page until metadata succeeds. Keep the
  // existing map by reference; only a failed render needs to reconstruct it.
  beginRead() {
    this.transaction={before:this.snapshot(false),inserts:new Map(),page:null,reset:false};
    return this.transaction;
  }
  commitRead() {
    const tx=this.transaction;
    this.transaction=null;
    if (!tx.page) return;
    this.apply(tx);
    if (tx.reset) for (const event of tx.inserts.values()) this.insert(event);
  }
  rollbackRead(tx) {
    this.transaction=null;
    if (tx.page && !tx.reset) {
      for (const event of tx.page) tx.before.events.delete(event.id);
    }
    this.restore(tx.before);
    for (const event of tx.inserts.values()) this.insert(event);
  }
}

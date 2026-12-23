'use client';
// Chat's Deliveroo price checker: one item at a time, type a price and see the margin as you type,
// then approve it into the pricing sheet. It never changes anything on Deliveroo.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PICKUP_FEE, breakdown, deliverooMargin, marginExample, money, parsePrice, percent, ROLE_LABEL, parseOffer } from '@/lib/price-checker/maths';
import { applyUpdate, cheapestExact, comparable, recommendFor } from '@/lib/price-checker/model';
import type { Board, Item, NearbyPrice, RowUpdate } from '@/lib/price-checker/types';
import { suggestFor, varietyGroups, varietyName, type Suggestion, type VarietyGroup } from '@/lib/price-checker/variety';

type Filter = 'review' | 'prefilled' | 'approved' | 'changed' | 'all' | 'removed';
type Toast = { kind: 'ok' | 'bad' | 'info'; text: string; action?: { label: string; run: () => void } } | null;
/** One sheet write waiting its turn. Writes go one at a time, in the order Chat made them, while he carries on. */
type Job = { key: string; run: () => Promise<void> };

const DRAFTS_KEY = 'coco-pc-typed-v1';
const PLACE_KEY = 'coco-pc-place-v2';   // v2: start at the top of the new price order once
const ADVANCE_KEY = 'coco-pc-advance-v1';
const REFRESH_MS = 90_000;

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'review', label: 'To approve' },
  { id: 'prefilled', label: 'Pre-filled' },
  { id: 'approved', label: 'Approved' },
  { id: 'changed', label: 'Changed in sheet' },
  { id: 'all', label: 'All' },
  { id: 'removed', label: 'Removed' },
];

type SortBy = 'price-desc' | 'price-asc' | 'sheet';
const SORTS: Array<{ id: SortBy; label: string }> = [
  { id: 'price-desc', label: 'Price: highest first' },
  { id: 'price-asc', label: 'Price: lowest first' },
  { id: 'sheet', label: 'Sheet order' },
];
const SORT_KEY = 'pc-sort-v1';
/** The price an item is sorted by: the price the list shows (approved, else the sheet's final price), else the Deliveroo export price. */
const sortPrice = (i: Item) => i.approvedPrice ?? i.final ?? i.deliveroo?.price ?? null;

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

const clock = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
};

const inFilter = (item: Item, f: Filter) =>
  f === 'removed' ? item.removed : item.removed ? false : f === 'all' ? true : f === 'approved' ? item.approval === 'approved' : f === 'changed' ? item.approval === 'changed' : item.approval !== 'approved';

const costIsSolid = (from: string) => /invoice/i.test(from) && !/no invoice/i.test(from);

const marginTone = (m: number | null) => (m === null ? 'none' : m < 0 ? 'bad' : m < 0.1 ? 'warn' : 'good');

const ERRORS: Record<string, string> = {
  not_set_up: 'The price checker isn’t linked to your sheet yet.',
  locked: 'The sheet link refused the request. The token may have changed.',
  unreachable: 'Couldn’t reach your sheet. Check your connection and try again.',
  timeout: 'Your sheet took too long to answer. Try again.',
  formula: 'That cell has a formula in your sheet, so it wasn’t changed. Edit it in the sheet.',
  row_moved: 'That row has changed in the sheet. Reloaded, please check and try again.',
  row_missing: 'That row isn’t in the sheet any more. Reloaded.',
  busy: 'The sheet is busy saving something else. Try again in a moment.',
  bad_action: 'Your sheet’s script needs the latest update before items can be removed.',
  signed_out: 'You’ve been signed out. Reload the page to sign in again.',
  nothing_to_undo: 'There’s no approval of this item to undo.',
  bad_price: 'That price isn’t valid.',
};

export default function PriceChecker() {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [filter, setFilter] = useState<Filter>('review');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('price-desc');
  const [currentKey, setCurrentKey] = useState<string>('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [advance, setAdvance] = useState(true);
  const [toast, setToast] = useState<Toast>(null);
  const [listOpen, setListOpen] = useState(false);
  const [notice, setNotice] = useState<Record<string, string>>({});
  const priceInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const queue = useRef<Job[]>([]);
  const pumping = useRef(false);
  const reloadAfter = useRef(false);
  const [pending, setPending] = useState<Record<string, number>>({});

  // ---------- loading ----------
  const load = useCallback(async (quiet = false) => {
    if (busy.current) return;
    // While saves are still going to the sheet, a fresh read would show the old values; read once they finish.
    if (queue.current.length) { reloadAfter.current = true; return; }
    busy.current = true;
    if (!quiet) setLoading(true);
    try {
      const res = await fetch('/api/price-checker/items', { cache: 'no-store' });
      if (res.status === 401) { window.location.href = '/chats-price-checker/unlock'; return; }
      const j = await res.json();
      if (!j.ok) throw new Error(ERRORS[j.error] ?? j.message ?? 'Couldn’t load your sheet.');
      setBoard(prev => {
        const next: Board = j.board;
        if (prev) {
          // Tell Chat when a price changed in the sheet while the page was open.
          const before = new Map(prev.items.map(i => [i.key, i.final]));
          const changed: Record<string, string> = {};
          for (const i of next.items) {
            const was = before.get(i.key);
            if (was !== undefined && was !== i.final) changed[i.key] = `Changed in your sheet from ${money(was)} to ${money(i.final)}.`;
          }
          if (Object.keys(changed).length) setNotice(n => ({ ...n, ...changed }));
        }
        return next;
      });
      setLoadError('');
      setCheckedAt(new Date().toISOString());
    } catch (err) {
      setLoadError((err as Error).message || 'Couldn’t load your sheet.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setTyped(readStore<Record<string, string>>(DRAFTS_KEY, {}));
    setAdvance(readStore<boolean>(ADVANCE_KEY, true));
    const savedSort = readStore<SortBy>(SORT_KEY, 'price-desc');
    if (SORTS.some(o => o.id === savedSort)) setSortBy(savedSort);
    load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') load(true); };
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(true); }, REFRESH_MS);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onFocus); window.removeEventListener('focus', onFocus); };
  }, [load]);

  // ---------- lists ----------
  const items = useMemo(() => board?.items ?? [], [board]);
  // Same product, different flavour: once one is approved, the rest are pre-filled with its price (see variety.ts).
  const groups = useMemo(() => varietyGroups(items), [items]);
  const suggestions = useMemo(() => {
    const out = new Map<string, Suggestion>();
    for (const i of items) {
      const s = suggestFor(i, groups.get(i.key), board?.fee ?? 0.35);
      if (s) out.set(i.key, s);
    }
    return out;
  }, [items, groups, board?.fee]);
  /** The pre-filled price an item shows, unless Chat has typed his own. */
  const prefillOf = useCallback((key: string) => {
    const s = suggestions.get(key);
    return s?.kind === 'fill' && typed[key] === undefined ? s : null;
  }, [suggestions, typed]);

  const counts = useMemo(() => ({
    prefilled: items.filter(i => prefillOf(i.key)).length,
    review: items.filter(i => inFilter(i, 'review')).length,
    approved: items.filter(i => inFilter(i, 'approved')).length,
    changed: items.filter(i => inFilter(i, 'changed')).length,
    all: items.filter(i => !i.removed).length,
    removed: items.filter(i => i.removed).length,
  }), [items, prefillOf]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter(i => (filter === 'prefilled' ? prefillOf(i.key) !== null : inFilter(i, filter)) && (!q || i.product.toLowerCase().includes(q) || String(i.num) === q || i.barcodes.some(b => b.includes(q))));
    if (sortBy === 'sheet') return list;
    const dir = sortBy === 'price-desc' ? -1 : 1;
    // Items with no price go last either way; ties keep sheet order.
    return list.map((i, at) => ({ i, at, p: sortPrice(i) })).sort((a, b) =>
      a.p === null ? (b.p === null ? a.at - b.at : 1) : b.p === null ? -1 : (a.p - b.p) * dir || a.at - b.at).map(x => x.i);
  }, [items, filter, query, sortBy, prefillOf]);

  // Pick up where Chat left off, else the best seller still to approve.
  useEffect(() => {
    if (!board || currentKey) return;
    const saved = readStore<string>(PLACE_KEY, '');
    const start = (saved && items.find(i => i.key === saved && inFilter(i, 'review'))) || visible.find(i => inFilter(i, 'review')) || items[0];
    if (start) setCurrentKey(start.key);
  }, [board, items, visible, currentKey]);

  // Changing the order jumps to the top of the newly ordered list.
  const jumpToTop = useRef(false);
  useEffect(() => {
    if (!jumpToTop.current || !visible.length) return;
    jumpToTop.current = false;
    setCurrentKey(visible[0].key);
    writeStore(PLACE_KEY, visible[0].key);
  }, [visible]);

  const item = useMemo(() => items.find(i => i.key === currentKey) ?? null, [items, currentKey]);
  const position = item ? visible.findIndex(i => i.key === item.key) : -1;

  const go = useCallback((key: string) => {
    setCurrentKey(key);
    writeStore(PLACE_KEY, key);
    setListOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const step = useCallback((dir: 1 | -1) => {
    if (!visible.length) return;
    const at = position < 0 ? (dir === 1 ? -1 : 0) : position;
    const next = visible[(at + dir + visible.length) % visible.length];
    if (next) go(next.key);
  }, [visible, position, go]);

  // Preload the next photo so the next item appears at once.
  useEffect(() => {
    const next = visible[position + 1];
    if (next?.photoId) { const img = new Image(); img.src = `/api/price-checker/photo/${next.photoId}`; }
  }, [visible, position]);

  // ---------- typing ----------
  const text = item ? typed[item.key] ?? (prefillOf(item.key)?.price ?? item.approvedPrice ?? item.final)?.toFixed(2) ?? '' : '';
  const setText = (value: string) => {
    if (!item) return;
    const next = { ...typed, [item.key]: value };
    setTyped(next);
    writeStore(DRAFTS_KEY, next);
  };
  const clearTyped = (key: string) => {
    setTyped(t => {
      const next = { ...t };
      delete next[key];
      writeStore(DRAFTS_KEY, next);
      return next;
    });
  };

  const fee = board?.fee ?? 0.35;
  const price = parsePrice(text);

  // ---------- approve / undo ----------
  const replaceItem = (key: string, u: RowUpdate) => setBoard(b => (b ? { ...b, items: b.items.map(i => (i.key === key ? applyUpdate(i, u) : i)) } : b));

  const setItem = (key: string, fn: (i: Item) => Item) => setBoard(b => (b ? { ...b, items: b.items.map(i => (i.key === key ? fn(i) : i)) } : b));

  // ---------- background saving ----------
  // Approving, undoing and removing update the page straight away and move on; the sheet write happens behind,
  // one at a time. If a write fails, the item goes back to how it was and a message says so.
  const pump = useCallback(async () => {
    if (pumping.current) return;
    pumping.current = true;
    while (queue.current.length) {
      const job = queue.current[0];
      try { await job.run(); } catch { /* each job reports its own failure */ }
      queue.current.shift();
      setPending(p => { const c = { ...p }; c[job.key] = (c[job.key] ?? 1) - 1; if (c[job.key] <= 0) delete c[job.key]; return c; });
    }
    pumping.current = false;
    if (reloadAfter.current) { reloadAfter.current = false; load(true); }
  }, [load]);

  const enqueue = (key: string, run: () => Promise<void>) => {
    queue.current.push({ key, run });
    setPending(p => ({ ...p, [key]: (p[key] ?? 0) + 1 }));
    pump();
  };
  const savingCount = Object.values(pending).reduce((a, b) => a + b, 0);

  // Warn before closing the page while something is still being saved.
  useEffect(() => {
    if (!savingCount) return;
    const onLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [savingCount]);

  const post = async (path: string, body: unknown) => {
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await res.json().catch(() => ({ ok: false, error: 'failed' }));
    } catch {
      return { ok: false, error: 'unreachable' };
    }
  };

  /** The next item to show after this one leaves the "to approve" list. */
  const nextAfter = (key: string) => {
    const rest = visible.filter(i => i.key !== key && (filter === 'removed' ? i.removed : inFilter(i, 'review')));
    return (rest[Math.max(0, position)] ?? rest[0])?.key ?? '';
  };

  // After an approval, the other flavours come up one after another (each once), then the list carries on from where it was.
  const run = useRef<{ group: string; back: string; shown: Set<string> } | null>(null);
  const nextAfterApproval = (key: string) => {
    const group = groups.get(key);
    if (!group || filter === 'approved' || filter === 'removed') return nextAfter(key);
    const inGroup = new Set(group.items.map(i => i.key));
    const waiting = [...visible.slice(position + 1), ...visible.slice(0, Math.max(0, position))].filter(i => i.key !== key && inFilter(i, 'review'));
    if (run.current?.group !== group.key) run.current = { group: group.key, back: waiting.find(i => !inGroup.has(i.key))?.key ?? '', shown: new Set() };
    const { back, shown } = run.current;
    shown.add(key);
    const flavour = waiting.find(i => inGroup.has(i.key) && !shown.has(i.key));
    if (flavour) { shown.add(flavour.key); return flavour.key; }
    run.current = null;
    return waiting.some(i => i.key === back) ? back : nextAfter(key);
  };

  /** How many other flavours will take this price once the item is approved. */
  const willFill = (target: Item, p: number) => {
    const group = groups.get(target.key);
    if (!group || !board) return 0;
    const approved: Item = { ...target, approval: 'approved', approvedPrice: p, approvedOn: new Date().toISOString() };
    const after = { ...group, items: group.items.map(i => (i.key === target.key ? approved : i)) };
    return after.items.filter(i => {
      const s = typed[i.key] === undefined ? suggestFor(i, after, board.fee) : null;
      return s?.kind === 'fill' && s.from.key === target.key;
    }).length;
  };

  const approve = () => {
    if (!item || !price || pending[item.key] || item.finalIsFormula) return;
    const target = item, p = price, typedText = typed[item.key];
    const nextKey = advance ? nextAfterApproval(target.key) : '';
    const filled = willFill(target, p);
    setNotice(n => { const c = { ...n }; delete c[target.key]; return c; });
    setItem(target.key, i => ({ ...i, final: p, finalSource: 'yours', approvedPrice: p, approvedOn: new Date().toISOString(), approval: 'approved' }));
    clearTyped(target.key);
    if (nextKey) go(nextKey);
    setToast({ kind: 'ok', text: filled
      ? `Approved #${target.num} at ${money(p)}. ${filled} other ${filled === 1 ? 'flavour' : 'flavours'} pre-filled, check and approve each.`
      : `Approved #${target.num} ${target.product} at ${money(p)}. Saving to your sheet in the background.`, action: { label: 'Undo', run: () => undo(target) } });
    enqueue(target.key, async () => {
      const j = await post('/api/price-checker/approve', { tab: target.tab, num: target.num, product: target.product, price: p, expected: target.final });
      if (j.ok) { replaceItem(target.key, j.row); return; }
      // Put the item back as it was, with the typed price, and say why.
      setItem(target.key, () => target);
      setTyped(t => { const next = { ...t, [target.key]: typedText ?? p.toFixed(2) }; writeStore(DRAFTS_KEY, next); return next; });
      const why = j.error === 'changed'
        ? `Your sheet now says ${money(j.current)} for this item (it changed after the page loaded). Nothing was saved. Check it, then approve again.`
        : ERRORS[j.error] ?? j.message ?? 'That didn’t save. Try again.';
      setNotice(n => ({ ...n, [target.key]: `Not saved: ${why}` }));
      setToast({ kind: 'bad', text: `#${target.num} ${target.product} wasn’t saved. ${why}`, action: { label: 'Show it', run: () => { setFilter('all'); go(target.key); } } });
      if (['changed', 'row_moved', 'row_missing'].includes(j.error)) reloadAfter.current = true;
    });
  };

  const [writingRecs, setWritingRecs] = useState(false);
  const writeRecs = async () => {
    setWritingRecs(true);
    try {
      const res = await fetch('/api/price-checker/recommend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await res.json().catch(() => ({ ok: false, error: 'failed' }));
      if (j.ok) setToast({ kind: 'ok', text: `Recommended prices written to your sheet for ${j.written} items (columns “Recommended price” and “Why recommended”). Your final prices weren’t changed.` });
      else setToast({ kind: 'bad', text: ERRORS[j.error] ?? j.message ?? 'Couldn’t write the recommended prices. Try again.' });
    } catch {
      setToast({ kind: 'bad', text: ERRORS.unreachable });
    } finally {
      setWritingRecs(false);
    }
  };

  const undo = (target: Item) => {
    setToast({ kind: 'info', text: `Undoing #${target.num} in your sheet…` });
    enqueue(target.key, async () => {
      const j = await post('/api/price-checker/undo', { tab: target.tab, num: target.num, product: target.product });
      if (j.ok) {
        replaceItem(target.key, j.row);
        setToast({ kind: 'info', text: `Approval undone. #${target.num} is back to ${money(j.row.final)} in your sheet.` });
      } else {
        setToast({ kind: 'bad', text: j.error === 'changed' ? `Not undone: your sheet now says ${money(j.current)} for this item.` : ERRORS[j.error] ?? 'Couldn’t undo that. Try again.' });
        if (j.error === 'changed') reloadAfter.current = true;
      }
    });
  };

  /** Takes an item off the checker (removed = true) or puts it back. The sheet keeps the row; Deliveroo isn't touched. */
  const setRemoved = (target: Item, removed: boolean) => {
    if (pending[target.key]) return;
    const nextKey = removed && target.key === currentKey ? nextAfter(target.key) : '';
    setItem(target.key, i => ({ ...i, removed }));
    if (nextKey) go(nextKey);
    setToast(removed
      ? { kind: 'info', text: `Removed #${target.num} ${target.product} from the checker.`, action: { label: 'Undo', run: () => setRemoved({ ...target, removed: true }, false) } }
      : { kind: 'ok', text: `#${target.num} ${target.product} is back on the checker.` });
    enqueue(target.key, async () => {
      const j = await post('/api/price-checker/remove', { tab: target.tab, num: target.num, product: target.product, removed });
      if (j.ok) return;
      setItem(target.key, i => ({ ...i, removed: !removed }));
      setToast({ kind: 'bad', text: `${removed ? 'Couldn’t remove' : 'Couldn’t put back'} #${target.num}. ${ERRORS[j.error] ?? j.message ?? 'Try again.'}` });
    });
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.action ? 9000 : 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inField = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); approve(); return; }
      if (inField) return;
      if (e.key === 'ArrowRight' || e.key === 'j') { e.preventDefault(); step(1); }
      if (e.key === 'ArrowLeft' || e.key === 'k') { e.preventDefault(); step(-1); }
      if (e.key === '/') { e.preventDefault(); document.getElementById('pc-search')?.focus(); }
      if (e.key === 'p') { e.preventDefault(); priceInput.current?.focus(); priceInput.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- render ----------
  if (!board) {
    return (
      <div className="pc-root pc-center">
        {loadError ? (
          <div className="pc-panel pc-load-error" role="alert">
            <h1>Couldn’t open your prices</h1>
            <p>{loadError}</p>
            <button className="pc-btn pc-btn-primary" onClick={() => load()}>Try again</button>
          </div>
        ) : (
          <div className="pc-loading" role="status"><span className="pc-spinner" aria-hidden /> Reading your pricing sheet…</div>
        )}
      </div>
    );
  }

  const progress = counts.all ? counts.approved / counts.all : 0;

  return (
    <div className="pc-root">
      <header className="pc-top">
        <div className="pc-brand">
          <span className="pc-logo" aria-hidden>C</span>
          <div>
            <h1>Chat’s price checker</h1>
            <p className="pc-muted pc-small">
              {board.mode === 'demo' ? 'Sample data, not your prices' : <>Linked to <a href={board.sheet.url} target="_blank" rel="noreferrer">{board.sheet.name}</a></>}
              {' · '}sheet changed {clock(board.sheet.updated)}{checkedAt && <> · checked {clock(checkedAt)}</>}
            </p>
          </div>
        </div>
        <div className="pc-progress" aria-label={`${counts.approved} of ${counts.all} approved`}>
          <div className="pc-progress-text"><strong>{counts.approved}</strong> of {counts.all} approved{counts.changed > 0 && <span className="pc-chip pc-chip-warn">{counts.changed} changed in sheet</span>}<span className={`pc-chip ${savingCount ? 'pc-chip-quiet' : 'pc-chip-good'} pc-saving`} role="status">{savingCount ? `Saving ${savingCount}…` : 'All saved'}</span></div>
          <div className="pc-bar"><span style={{ width: `${(progress * 100).toFixed(1)}%` }} /></div>
        </div>
        <div className="pc-top-actions">
          <button className="pc-btn pc-btn-ghost" onClick={writeRecs} disabled={writingRecs || board.mode === 'demo'} title="Fills the Recommended price and Why recommended columns in your sheet. Doesn’t change your final prices or Deliveroo.">{writingRecs ? 'Writing…' : 'Put recommended prices in the sheet'}</button>
          <button className="pc-btn pc-btn-ghost" onClick={() => load()} disabled={loading} aria-label="Read the sheet again">{loading ? 'Reading…' : 'Refresh'}</button>
          <form method="post" action="/api/price-checker/logout"><button className="pc-btn pc-btn-ghost" type="submit">Sign out</button></form>
        </div>
      </header>

      {board.mode === 'demo' && <p className="pc-banner pc-banner-info">This is a preview with made-up items. Nothing here is from your sheet, and approvals are not saved anywhere.</p>}
      {loadError && <p className="pc-banner pc-banner-bad" role="alert">{loadError} Showing what was loaded at {clock(checkedAt)}.</p>}

      <div className="pc-layout">
        <aside className={`pc-rail${listOpen ? ' is-open' : ''}`} aria-label="Items">
          <div className="pc-filters" role="tablist" aria-label="Show">
            {FILTERS.map(f => (
              <button key={f.id} role="tab" aria-selected={filter === f.id} className={`pc-filter${filter === f.id ? ' is-on' : ''}`} onClick={() => setFilter(f.id)}>
                {f.label} <span>{counts[f.id]}</span>
              </button>
            ))}
          </div>
          <label className="pc-search">
            <span className="pc-sr">Search items</span>
            <input id="pc-search" type="search" placeholder="Search name, # or barcode" value={query} onChange={e => setQuery(e.target.value)} />
          </label>
          <label className="pc-sort">
            <span>Order</span>
            <select value={sortBy} onChange={e => { const v = e.target.value as SortBy; jumpToTop.current = true; setSortBy(v); writeStore(SORT_KEY, v); }}>
              {SORTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <ol className="pc-list">
            {visible.map(i => (
              <li key={i.key}>
                <button className={`pc-list-item${i.key === currentKey ? ' is-current' : ''}`} onClick={() => go(i.key)} aria-current={i.key === currentKey ? 'true' : undefined}>
                  <span className={`pc-dot pc-dot-${prefillOf(i.key) ? 'prefilled' : i.approval}`} aria-hidden />
                  <span className="pc-list-num">#{i.num}</span>
                  <span className="pc-list-name">{i.product}</span>
                  <span className={`pc-list-price${prefillOf(i.key) ? ' is-prefilled' : ''}`}>{money(prefillOf(i.key)?.price ?? i.approvedPrice ?? i.final)}{prefillOf(i.key) && <span className="pc-list-prefilled">pre-filled</span>}{i.offer && <span className="pc-list-offer" title={i.offer}>offer</span>}</span>
                </button>
              </li>
            ))}
            {!visible.length && <li className="pc-empty">{filter === 'review' && !query ? 'Everything is approved. Nice work.' : filter === 'prefilled' && !query ? 'Nothing pre-filled. Approve one flavour and the matching ones show here.' : filter === 'removed' && !query ? 'Nothing removed. Items you remove show here, and you can put them back.' : 'Nothing matches.'}</li>}
          </ol>
        </aside>

        <main className="pc-main">
          <div className="pc-nav">
            <button className="pc-btn pc-btn-ghost pc-list-toggle" onClick={() => setListOpen(o => !o)} aria-expanded={listOpen}>{listOpen ? 'Close list' : 'All items'}</button>
            <button className="pc-btn pc-btn-ghost" onClick={() => step(-1)} disabled={!visible.length} aria-label="Previous item">← Previous</button>
            <span className="pc-muted pc-small">{position >= 0 ? `${position + 1} of ${visible.length} ${FILTERS.find(f => f.id === filter)?.label.toLowerCase()}` : 'Not in this list'}</span>
            <button className="pc-btn pc-btn-ghost" onClick={() => step(1)} disabled={!visible.length} aria-label="Next item">Next →</button>
            <label className="pc-advance"><input type="checkbox" checked={advance} onChange={e => { setAdvance(e.target.checked); writeStore(ADVANCE_KEY, e.target.checked); }} /> Next item after approving</label>
          </div>

          {item ? (
            <ItemCard
              key={item.key}
              item={item}
              board={board}
              fee={fee}
              text={text}
              price={price}
              setText={setText}
              priceInput={priceInput}
              saving={Boolean(pending[item.key])}
              notice={notice[item.key]}
              suggestion={suggestions.get(item.key) ?? null}
              prefilled={prefillOf(item.key) !== null}
              group={groups.get(item.key) ?? null}
              suggestions={suggestions}
              typed={typed}
              onOpen={go}
              onClearTyped={() => clearTyped(item.key)}
              onApprove={approve}
              onUndo={() => undo(item)}
              onRemove={() => setRemoved(item, true)}
              onRestore={() => setRemoved(item, false)}
              onOfferSaved={(offer: string) => setBoard(b => (b ? { ...b, items: b.items.map(i => (i.key === item.key ? { ...i, offer } : i)) } : b))}
            />
          ) : (
            <div className="pc-panel pc-center"><p>Pick an item from the list.</p></div>
          )}

          <Basis board={board} />
        </main>
      </div>

      {toast && (
        <div className={`pc-toast pc-toast-${toast.kind}`} role="status" aria-live="polite">
          <span>{toast.text}</span>
          {toast.action && <button className="pc-btn pc-btn-soft" onClick={() => { const a = toast.action!; setToast(null); a.run(); }}>{toast.action.label}</button>}
          <button className="pc-toast-x" onClick={() => setToast(null)} aria-label="Dismiss">×</button>
        </div>
      )}
    </div>
  );
}

// ---------- one item ----------

function ItemCard(props: {
  item: Item; board: Board; fee: number; text: string; price: number | null; setText: (v: string) => void;
  priceInput: React.RefObject<HTMLInputElement | null>; saving: boolean; notice?: string; onApprove: () => void; onUndo: () => void; onOfferSaved: (offer: string) => void;
  onRemove: () => void; onRestore: () => void;
  suggestion: Suggestion | null; prefilled: boolean; group: VarietyGroup | null; suggestions: Map<string, Suggestion>; typed: Record<string, string>;
  onOpen: (key: string) => void; onClearTyped: () => void;
}) {
  const { item, board, fee, text, price, setText, priceInput, saving, notice, onApprove, onUndo, onOfferSaved, onRemove, onRestore, suggestion, prefilled, group, suggestions, typed, onOpen, onClearTyped } = props;
  const hasCost = item.cost !== null && item.cost > 0;
  const margin = price !== null ? deliverooMargin(price, item.cost, item.vat, fee) : null;
  const pickupMargin = price !== null ? deliverooMargin(price, item.cost, item.vat, PICKUP_FEE) : null;
  const parts = price !== null && hasCost ? breakdown(price, item.cost!, item.vat, fee) : null;
  const ex10 = marginExample(0.1, item.cost, item.vat, fee);
  const ex20 = marginExample(0.2, item.cost, item.vat, fee);
  const breakEven = marginExample(0, item.cost, item.vat, fee);
  const cheapest = cheapestExact(item);
  const finalMargin = item.final !== null ? deliverooMargin(item.final, item.cost, item.vat, fee) : null;
  const changed14 = item.draft14 !== null && item.final !== null && Math.abs(item.draft14 - item.final) > 0.004;
  const typedDiffers = price !== null && item.final !== null && Math.abs(price - item.final) > 0.004;
  const aboveLabel = price !== null && item.packPrice !== null && price > item.packPrice + 0.004;
  const tone = marginTone(margin);
  const rec = recommendFor(item, fee);

  const picks: Array<{ label: string; price: number; hint: string }> = [];
  if (ex10) picks.push({ label: '10% margin', price: ex10.nice, hint: `lowest £${ex10.exact.toFixed(2)}` });
  if (ex20) picks.push({ label: '20% margin', price: ex20.nice, hint: `lowest £${ex20.exact.toFixed(2)}` });
  if (item.keepPrice !== null) picks.push({ label: 'Same profit as the shop', price: item.keepPrice, hint: 'sheet column I' });
  if (item.final !== null) picks.push({ label: item.finalSource === 'yours' ? 'Your sheet price' : 'Sheet draft price', price: item.final, hint: item.finalSource === 'yours' ? 'yellow in the sheet' : 'orange in the sheet' });
  if (item.deliveroo) picks.push({ label: 'On Deliveroo (export)', price: item.deliveroo.price, hint: item.deliveroo.label.replace('Menu Manager export, ', '') });
  if (cheapest) picks.push({ label: `Match ${shortShop(cheapest.shop)}`, price: cheapest.price, hint: `same pack, seen ${seenLabel(cheapest)}` });

  return (
    <article className="pc-card" aria-labelledby="pc-item-title">
      <section className="pc-hero">
        <Photo item={item} />
        <div className="pc-title">
          <p className="pc-kicker">#{item.num} · {item.tab}{item.category ? ` · ${item.category}` : ''}</p>
          <h2 id="pc-item-title">{item.product}</h2>
          <div className="pc-tags">
            {item.removed && <span className="pc-chip pc-chip-warn">Removed from the checker</span>}
            {item.approval === 'approved' && <span className="pc-chip pc-chip-good">Approved {money(item.approvedPrice)} · {clock(item.approvedOn)}</span>}
            {item.approval === 'changed' && <span className="pc-chip pc-chip-warn">Approved {money(item.approvedPrice)}, but the sheet now says {money(item.final)}</span>}
            {item.packPrice !== null && <span className="pc-chip pc-chip-warn">Price-marked pack: {money(item.packPrice)} on the label</span>}
            {item.packPrice === null && item.packNote && <span className="pc-chip pc-chip-warn" title={item.packNote}>Price-marked pack</span>}
            {!costIsSolid(item.costFrom) && <span className="pc-chip pc-chip-warn">Cost: {item.costFrom || 'unknown'}</span>}
            {item.barcodes.length > 0 && <span className="pc-chip pc-chip-quiet">Barcode {item.barcodes.join(', ')}</span>}
          </div>
          {item.draftNote && <p className="pc-small pc-muted">Sheet note: {item.draftNote}</p>}
        </div>
      </section>

      {notice && <p className="pc-banner pc-banner-warn" role="alert">{notice}</p>}

      <section className="pc-stats" aria-label="The numbers">
        <Stat label="Invoice cost (ex VAT)" value={money(item.cost)} sub={item.costFrom} tone={costIsSolid(item.costFrom) ? undefined : 'warn'} />
        <Stat label="Shop price (till)" value={money(item.shop)} sub={`VAT ${percent(item.vat)} · shop margin ${percent(item.shopMargin)}`} />
        <Stat label="In your sheet now" value={money(item.final)} sub={`${item.finalSource === 'yours' ? 'Your price (yellow)' : item.finalSource === 'draft' ? (changed14 ? 'Orange cell, changed since 14 Dec' : 'Draft (orange)') : 'Final price'} · margin ${percent(finalMargin)}${changed14 ? ` · was ${money(item.draft14)} on 14 Dec` : ''}`} />
        <Stat label="On Deliveroo" value={money(item.deliveroo?.price ?? null)} sub={item.deliveroo ? `${item.deliveroo.label}. An export, not a live check.` : 'Not in your latest Menu Manager export'} />
        <Stat label="14 Dec snapshot" value={money(item.onNow14)} sub="“On Deliveroo now” column. Not proof of today’s price." quiet />
      </section>

      <section className="pc-choose" aria-labelledby="pc-choose-title">
        <div className="pc-choose-main">
          <h3 id="pc-choose-title">Your Deliveroo price</h3>
          {suggestion && <PrefillNote item={item} suggestion={suggestion} prefilled={prefilled} price={price} setText={setText} onClearTyped={onClearTyped} />}
          <div className="pc-price-row">
            <label className={`pc-price-field${prefilled ? ' is-prefilled' : ''}`}>
              <span className="pc-sr">Your Deliveroo price in pounds</span>
              <span className="pc-pound" aria-hidden>£</span>
              <input ref={priceInput} inputMode="decimal" autoComplete="off" spellCheck={false} value={text}
                onChange={e => setText(e.target.value)} onFocus={e => e.target.select()} aria-describedby="pc-result" aria-invalid={text !== '' && price === null ? true : undefined} />
            </label>
            <div id="pc-result" className={`pc-result pc-tone-${tone}`} aria-live="polite">
              {!hasCost ? <span>No cost in the sheet, so no margin.</span> : price === null ? <span>Type a price like 2.49</span> : (
                <>
                  <strong>{percent(margin, 1)}</strong> margin
                  <span className="pc-result-sub">{parts && `${parts.profit >= 0 ? 'Profit' : 'Loss'} ${money(Math.abs(parts.profit))} per item`}</span>
                </>
              )}
            </div>
          </div>
          {parts && (
            <p className="pc-breakdown">
              {money(parts.price)} price − {money(parts.vat)} VAT − {money(parts.fee)} Deliveroo {Math.round(fee * 100)}% − {money(parts.cost)} cost = <strong>{parts.profit < 0 ? '−' : ''}{money(Math.abs(parts.profit))}</strong>
              {pickupMargin !== null && <span className="pc-muted"> · if collected (Pickup, 12%): {percent(pickupMargin)}</span>}
            </p>
          )}
          {aboveLabel && <p className="pc-small pc-warn-text">This is above the {money(item.packPrice)} printed on the pack.</p>}
          {cheapest && price !== null && <p className="pc-small pc-muted">{price <= cheapest.price + 0.004 ? 'At or below' : `${percent((price - cheapest.price) / cheapest.price)} above`} the cheapest same pack seen nearby ({shortShop(cheapest.shop)} {money(cheapest.price)}, {seenLabel(cheapest)}, {cheapest.historical ? 'historical check' : cheapest.source.toLowerCase()}).</p>}

          {rec && (
            <div className="pc-rec" aria-label="Recommended price">
              <div>
                <span className="pc-rec-label">Recommended</span>
                <strong className="pc-rec-price">{money(rec.price)}</strong>
                <span className={`pc-rec-margin pc-tone-${marginTone(deliverooMargin(rec.price, item.cost, item.vat, fee))}`}>{percent(deliverooMargin(rec.price, item.cost, item.vat, fee))} margin · {rec.action} · {ROLE_LABEL[rec.role]}</span>
              </div>
              <p className="pc-small">{rec.why} {cheapest ? `Rival prices are dated checks (cheapest seen ${seenLabel(cheapest)}), not live prices.` : ''}</p>
              <button className="pc-btn pc-btn-soft" onClick={() => setText(rec.price.toFixed(2))}>Use {money(rec.price)}</button>
            </div>
          )}

          <PriceLine item={item} fee={fee} price={price} onPick={p => setText(p.toFixed(2))} breakEven={breakEven?.exact ?? null} p10={ex10?.exact ?? null} p20={ex20?.exact ?? null} />

          <div className="pc-picks" aria-label="Example prices">
            {picks.map(p => {
              const m = deliverooMargin(p.price, item.cost, item.vat, fee);
              const on = price !== null && Math.abs(price - p.price) < 0.004;
              return (
                <button key={p.label} className={`pc-pick${on ? ' is-on' : ''}`} onClick={() => setText(p.price.toFixed(2))} title={p.hint}>
                  <span className="pc-pick-label">{p.label}</span>
                  <span className="pc-pick-price">{money(p.price)}</span>
                  <span className={`pc-pick-margin pc-tone-${marginTone(m)}`}>{percent(m)} · {p.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pc-approve">
          <button className={`pc-btn pc-btn-primary pc-btn-big${prefilled ? ' is-prefilled' : ''}`} onClick={onApprove} disabled={!price || saving || item.finalIsFormula}>
            {saving ? 'Saving to your sheet…' : price ? `Approve ${prefilled ? 'pre-filled ' : ''}${money(price)}` : 'Approve'}
          </button>
          <p className="pc-small pc-muted">
            {item.finalIsFormula ? 'This cell has a formula in the sheet, so it can only be changed there.' :
              typedDiffers ? `Writes ${money(price)} into “Final price” for this row (now ${money(item.final)}), marks it yellow as yours and notes the old price.` :
              'Writes this price into “Final price” for this row and marks it as approved.'}
            {' '}Deliveroo isn’t changed.
          </p>
          <div className="pc-approve-more">
            {(item.approval === 'approved' || item.approval === 'changed') && (
              <button className="pc-btn pc-btn-ghost" onClick={onUndo} disabled={saving}>Undo approval</button>
            )}
            {item.removed
              ? <button className="pc-btn pc-btn-ghost" onClick={onRestore} disabled={saving}>Put back on the checker</button>
              : <button className="pc-btn pc-btn-ghost pc-btn-remove" onClick={onRemove} disabled={saving} title="Hides this item from the checker and marks it in your sheet. Nothing is deleted, and Deliveroo isn’t changed.">Remove item</button>}
          </div>
        </div>
      </section>

      {group && <Flavours item={item} group={group} suggestions={suggestions} typed={typed} onOpen={onOpen} />}

      <OfferBox item={item} fee={fee} price={price ?? item.final} onSaved={onOfferSaved} />

      <Nearby item={item} price={price} shops={board.shops} />

      {(item.finalNote || item.photoNote) && (
        <section className="pc-notes">
          {item.finalNote && <p className="pc-small"><strong>Notes on the final price cell:</strong> {item.finalNote}</p>}
          {item.photoNote && <p className="pc-small pc-muted">Photo: {item.photoNote}</p>}
        </section>
      )}
    </article>
  );
}

// ---------- same product, other flavours ----------

/** Says where a pre-filled price came from, or offers it when something about this item is different. */
function PrefillNote({ item, suggestion, prefilled, price, setText, onClearTyped }: {
  item: Item; suggestion: Suggestion; prefilled: boolean; price: number | null; setText: (v: string) => void; onClearTyped: () => void;
}) {
  const from = <>#{suggestion.from.num} {varietyName(suggestion.from.product)}</>;
  if (prefilled) {
    return (
      <div className="pc-prefill">
        <p><strong>Pre-filled {money(suggestion.price)}</strong> from {from}, which you approved. This one isn’t approved yet.</p>
        {item.final !== null && Math.abs(item.final - suggestion.price) > 0.004 && <button className="pc-btn pc-btn-prefill" onClick={() => setText(item.final!.toFixed(2))}>Use the sheet’s {money(item.final)} instead</button>}
      </div>
    );
  }
  if (price !== null && Math.abs(price - suggestion.price) < 0.004) return null;
  return (
    <div className="pc-prefill is-offer">
      <p>You approved {from} at <strong>{money(suggestion.price)}</strong>.{suggestion.kind === 'check' && <> Not pre-filled here because {suggestion.why}.</>}</p>
      <button className="pc-btn pc-btn-prefill" onClick={() => (suggestion.kind === 'fill' ? onClearTyped() : setText(suggestion.price.toFixed(2)))}>Use {money(suggestion.price)}</button>
    </div>
  );
}

/** Every flavour in the group with its price and where it stands. Tap one to open it. */
function Flavours({ item, group, suggestions, typed, onOpen }: { item: Item; group: VarietyGroup; suggestions: Map<string, Suggestion>; typed: Record<string, string>; onOpen: (key: string) => void }) {
  const rows = group.items.map(i => {
    const s = suggestions.get(i.key);
    const own = parsePrice(typed[i.key] ?? '');
    if (i.approval === 'approved') return { i, state: 'approved', label: 'Approved', price: i.approvedPrice };
    if (own !== null) return { i, state: 'todo', label: 'Typed, not approved', price: own };
    if (s?.kind === 'fill') return { i, state: 'prefilled', label: 'Pre-filled', price: s.price };
    if (s?.kind === 'check') return { i, state: 'check', label: 'Not pre-filled, check it', price: i.final };
    return { i, state: 'todo', label: i.approval === 'changed' ? 'Changed in sheet' : 'To approve', price: i.final };
  });
  const count = (state: string) => rows.filter(r => r.state === state).length;
  const summary = [[count('approved'), 'approved'], [count('prefilled'), 'pre-filled'], [count('check'), 'to check'], [count('todo'), 'to approve']].filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(' · ');
  return (
    <details className="pc-flavours" open={rows.length <= 8}>
      <summary><strong>Same product: {group.label}</strong><span className="pc-small pc-muted">{rows.length} items · {summary}</span></summary>
      {!count('approved') && <p className="pc-small">Approve any one of these and the matching ones are pre-filled with its price. You still approve each one.</p>}
      <ul>
        {rows.map(({ i, state, label, price }) => (
          <li key={i.key}>
            <button className={`pc-flavour is-${state}`} onClick={() => onOpen(i.key)} disabled={i.key === item.key} aria-current={i.key === item.key ? 'true' : undefined}>
              <span className="pc-flavour-name">{varietyName(i.product)}</span>
              <span className="pc-flavour-price">{money(price)}</span>
              <span className="pc-flavour-state">{i.key === item.key ? `This one · ${label.toLowerCase()}` : label}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

// ---------- offer ----------

const OFFER_EXAMPLES = ['2 for £3', '3 for 2', 'BOGOF', 'Buy 2 get 1 free'];

function OfferBox({ item, fee, price, onSaved }: { item: Item; fee: number; price: number | null; onSaved: (offer: string) => void }) {
  const [text, setText] = useState(item.offer);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState('');
  useEffect(() => { setText(item.offer); setState('idle'); }, [item.key, item.offer]);
  const offer = parseOffer(text, price);
  const margin = offer ? deliverooMargin(offer.each, item.cost, item.vat, fee) : null;
  const restricted = /vape|e-?cig|tobacco|cigar/i.test(`${item.category} ${item.product}`);
  const dirty = text.trim() !== item.offer;
  const save = async (value: string) => {
    setState('saving'); setError('');
    try {
      const res = await fetch('/api/price-checker/offer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tab: item.tab, num: item.num, product: item.product, offer: value }),
      });
      const j = await res.json().catch(() => ({ ok: false, error: 'failed' }));
      if (j.ok) { onSaved(j.offer); setText(j.offer); setState('saved'); }
      else { setState('error'); setError(ERRORS[j.error] ?? j.message ?? 'Couldn’t save the offer.'); }
    } catch {
      setState('error'); setError(ERRORS.unreachable);
    }
  };
  return (
    <section className="pc-offer" aria-labelledby="pc-offer-title">
      <h3 id="pc-offer-title">Offer</h3>
      <div className="pc-offer-row">
        <input value={text} maxLength={60} placeholder="e.g. 2 for £3, 3 for 2, BOGOF" onChange={e => { setText(e.target.value); setState('idle'); }}
          onKeyDown={e => { if (e.key === 'Enter' && dirty) { e.preventDefault(); save(text); } }} aria-label="Offer for this item" />
        <button className="pc-btn pc-btn-soft" onClick={() => save(text)} disabled={!dirty || state === 'saving'}>{state === 'saving' ? 'Saving…' : 'Save offer'}</button>
        {item.offer && <button className="pc-btn pc-btn-ghost" onClick={() => save('')} disabled={state === 'saving'}>Clear</button>}
      </div>
      <div className="pc-offer-examples">
        {OFFER_EXAMPLES.map(x => <button key={x} className="pc-chip pc-chip-quiet" onClick={() => { setText(x); setState('idle'); }}>{x}</button>)}
      </div>
      {text.trim() && (offer ? (
        <p className="pc-small">
          {offer.label}: <strong>{money(offer.each)} each</strong> ({money(offer.total)} for {offer.qty}) · margin <span className={`pc-tone-${marginTone(margin)}`}><strong>{percent(margin, 1)}</strong></span>
          {margin !== null && margin < 0 && <span className="pc-warn-text"> · loses money on every one</span>}
        </p>
      ) : <p className="pc-small pc-muted">Saved as typed. Write it like “2 for £3” or “BOGOF” to see the margin.</p>)}
      {restricted && <p className="pc-small pc-warn-text">Deliveroo doesn’t allow offers on vapes or tobacco.</p>}
      {state === 'saved' && <p className="pc-small pc-ok-text">Saved to the Offer column in your sheet. Deliveroo isn’t changed.</p>}
      {state === 'error' && <p className="pc-small pc-warn-text" role="alert">{error}</p>}
    </section>
  );
}

function shortShop(shop: string) {
  return shop.split(/,| - /)[0].replace(/@.*$/, '').trim();
}

/** "18 Dec 17:02", or just "8 Dec" when only the day is known. */
function seenLabel(n: { seen: string; checked: string }) {
  if (!n.seen) return n.checked;
  const d = new Date(n.seen);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
  return n.seen.includes('T00:00:00') ? day : `${day} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}`;
}

function Stat({ label, value, sub, tone, quiet }: { label: string; value: string; sub?: string; tone?: 'warn'; quiet?: boolean }) {
  return (
    <div className={`pc-stat${tone ? ` pc-stat-${tone}` : ''}${quiet ? ' pc-stat-quiet' : ''}`}>
      <span className="pc-stat-label">{label}</span>
      <span className="pc-stat-value">{value}</span>
      {sub && <span className="pc-stat-sub">{sub}</span>}
    </div>
  );
}

function Photo({ item }: { item: Item }) {
  const [failed, setFailed] = useState(false);
  const initials = item.product.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return (
    <figure className="pc-photo">
      {item.photoId && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/price-checker/photo/${item.photoId}`} alt={item.product} onError={() => setFailed(true)} />
      ) : (
        <div className="pc-photo-none" aria-label="No photo yet"><span>{initials || '?'}</span><small>No photo yet</small></div>
      )}
    </figure>
  );
}

/** A number line of prices: margin zones, nearby shops, the shop price and the price being typed. Tap to try a price. */
function PriceLine({ item, fee, price, onPick, breakEven, p10, p20 }: {
  item: Item; fee: number; price: number | null; onPick: (p: number) => void; breakEven: number | null; p10: number | null; p20: number | null;
}) {
  const exact = item.nearby.filter(comparable);
  const points = [breakEven, p10, p20, item.shop, item.final, price, item.deliveroo?.price ?? null, ...exact.map(n => n.price)].filter((n): n is number => typeof n === 'number' && n > 0);
  if (points.length < 2 || breakEven === null) return null;
  const lo = Math.max(0, Math.min(...points) * 0.88);
  const hi = Math.max(...points) * 1.08;
  const x = (p: number) => `${(((p - lo) / (hi - lo)) * 100).toFixed(2)}%`;
  const pick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const p = lo + ((e.clientX - r.left) / r.width) * (hi - lo);
    onPick(Math.max(0.05, Math.round(p * 100) / 100));
  };
  const m = price !== null ? deliverooMargin(price, item.cost, item.vat, fee) : null;
  return (
    <div className="pc-line" aria-hidden>
      <div className="pc-line-track" onClick={pick} title="Tap to try a price">
        <span className="pc-zone pc-zone-bad" style={{ left: 0, width: x(breakEven) }} />
        {p10 !== null && <span className="pc-zone pc-zone-warn" style={{ left: x(breakEven), width: `calc(${x(p10)} - ${x(breakEven)})` }} />}
        {p10 !== null && <span className="pc-zone pc-zone-good" style={{ left: x(p10), right: 0 }} />}
        {[[breakEven, '0%'], [p10, '10%'], [p20, '20%']].map(([p, l]) => p !== null && <span key={String(l)} className="pc-tick" style={{ left: x(p as number) }}><em>{l as string}</em></span>)}
        {item.shop !== null && <span className="pc-mark pc-mark-shop" style={{ left: x(item.shop) }} title={`Shop ${money(item.shop)}`}><em>Shop</em></span>}
        {rivalGroups(exact, (hi - lo) * 0.06).map(g => (
          <span key={g.label} className="pc-mark pc-mark-rival" style={{ left: x(g.price) }} title={g.title}><em>{g.label}</em></span>
        ))}
        {price !== null && <span className={`pc-pin pc-tone-${marginTone(m)}`} style={{ left: x(price) }}><em>{money(price)}</em></span>}
      </div>
      <div className="pc-line-scale"><span>{money(lo)}</span><span>{money(hi)}</span></div>
    </div>
  );
}

/** Shops at (nearly) the same price share one mark on the price line, so their names don't overlap. */
function rivalGroups(rows: NearbyPrice[], gap: number) {
  const groups: Array<{ price: number; rows: NearbyPrice[] }> = [];
  for (const n of [...rows].sort((a, b) => a.price - b.price)) {
    const g = groups.find(g => Math.abs(g.price - n.price) <= gap);
    if (g) g.rows.push(n); else groups.push({ price: n.price, rows: [n] });
  }
  return groups.map(g => {
    const names = g.rows.map(n => shortShop(n.shop).split(' ')[0]);
    return {
      price: g.price,
      label: names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} +${names.length - 1}`,
      title: g.rows.map(n => `${n.shop} ${money(n.price)}, seen ${seenLabel(n)}`).join('\n'),
    };
  });
}

function Nearby({ item, price, shops }: { item: Item; price: number | null; shops: Board['shops'] }) {
  const rows = item.nearby.filter(n => !n.similar);
  const similar = item.nearby.filter(n => n.similar);
  const compared = rows.filter(comparable);
  // The checks behind these rows, with their caveats (from the Shops tab).
  const checks = shops.filter(s => item.nearby.some(n => n.shop === s.shop && n.seen === s.seen));
  return (
    <section className="pc-nearby" aria-labelledby="pc-nearby-title">
      <div className="pc-nearby-head">
        <h3 id="pc-nearby-title">Nearby shops</h3>
        <span className="pc-small pc-muted">Dated observations, not live prices. Partial coverage.</span>
      </div>
      {compared.length === 0 && (
        <p className="pc-banner pc-banner-quiet">No same-pack Deliveroo price from a nearby shop yet{rows.length ? '. The rows below are other packs, older checks or other apps, so they aren’t compared' : ''}. Spot-check it on Deliveroo if it matters.</p>
      )}
      {rows.length > 0 && (
        <div className="pc-table-wrap">
          <table className="pc-table">
            <thead><tr><th>Shop</th><th>Their item</th><th className="pc-num">Price</th><th className="pc-num">You vs them</th><th>Match</th><th>Seen</th></tr></thead>
            <tbody>
              {rows.map((n: NearbyPrice, i) => {
                const counts = comparable(n);
                const diff = counts && price !== null ? (price - n.price) / n.price : null;
                return (
                  <tr key={`${n.shop}-${n.seen}-${i}`} className={counts ? '' : 'is-loose'}>
                    <td>{n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.shop}</a> : n.shop}<span className="pc-small pc-muted"> · {n.platform}</span></td>
                    <td>
                      {n.item}{n.size ? ` · ${n.size}` : ''}
                      {n.offer ? <span className="pc-chip pc-chip-quiet">{n.offer}</span> : null}
                      {n.note ? <span className="pc-row-note">{n.note}</span> : null}
                    </td>
                    <td className="pc-num"><strong>{money(n.price)}</strong></td>
                    <td className={`pc-num ${diff === null ? '' : diff > 0.004 ? 'pc-warn-text' : 'pc-good-text'}`}>{diff === null ? '–' : `${diff > 0 ? '+' : ''}${(diff * 100).toFixed(0)}%`}</td>
                    <td><span className={`pc-chip ${n.exact ? 'pc-chip-good' : 'pc-chip-warn'}`}>{n.exact ? 'Same pack' : 'Other pack, not compared'}</span>{n.exact && n.latest && !counts ? <span className="pc-chip pc-chip-quiet">{n.platform}, not compared</span> : null}</td>
                    <td className="pc-small pc-seen">
                      {seenLabel(n)}
                      <span className={`pc-chip ${n.historical ? 'pc-chip-quiet' : 'pc-chip-info'}`}>{n.historical ? 'Historical' : n.source || 'Check'}</span>
                      {n.exact && !n.latest ? <span className="pc-chip pc-chip-quiet">Older</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {similar.length > 0 && <Similar rows={similar} price={price} />}
      {checks.length > 0 && (
        <ul className="pc-checks">
          {checks.map(c => (
            <li key={`${c.shop}-${c.seen}`} className="pc-small pc-muted">
              <strong>{shortShop(c.shop)}, {c.checked}</strong> ({c.source || c.platform}): {c.note}
            </li>
          ))}
        </ul>
      )}
      <p className="pc-small pc-muted">Only each Deliveroo shop’s newest same-pack price is compared. These are spot checks, not a complete or live list of nearby prices.</p>
    </section>
  );
}

/** Comparable alternatives, not the same product: kept in their own table so they can't be read as a same-pack price. */
function Similar({ rows, price }: { rows: NearbyPrice[]; price: number | null }) {
  const sorted = [...rows].sort((a, b) => a.price - b.price);
  return (
    <div className="pc-similar">
      <div className="pc-nearby-head">
        <h4>Similar products nearby <span className="pc-chip pc-chip-warn">Not the same item</span></h4>
        <span className="pc-small pc-muted">Another brand or wording of about the same size, or another flavour of the same vape. A guide only: never used as the cheapest same pack.</span>
      </div>
      <div className="pc-table-wrap">
        <table className="pc-table pc-table-similar">
          <thead><tr><th>Shop</th><th>Their product</th><th>Size</th><th className="pc-num">Price</th><th className="pc-num">Your price vs it</th><th>Seen</th></tr></thead>
          <tbody>
            {sorted.map((n, i) => {
              const diff = price !== null ? (price - n.price) / n.price : null;
              return (
                <tr key={`s-${n.shop}-${n.item}-${i}`}>
                  <td>{n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.shop}</a> : n.shop}<span className="pc-small pc-muted"> · {n.platform}</span></td>
                  <td>{n.item}{n.offer ? <span className="pc-chip pc-chip-quiet">{n.offer}</span> : null}{n.note && /flavour|pack not|may be the same/i.test(n.match) ? <span className="pc-small pc-muted"> {n.note}</span> : null}</td>
                  <td>{n.size || '–'}</td>
                  <td className="pc-num"><strong>{money(n.price)}</strong></td>
                  <td className="pc-num pc-muted">{diff === null ? '–' : `${diff > 0 ? '+' : ''}${(diff * 100).toFixed(0)}%`}</td>
                  <td className="pc-small pc-seen">{seenLabel(n)}<span className="pc-chip pc-chip-info">{n.source || 'Check'}</span><span className="pc-chip pc-chip-quiet">{/may be the same/i.test(n.match) ? 'Maybe the same: check' : /(other|another) flavour/i.test(n.match) ? 'Other flavour' : /pack not/i.test(n.match) ? 'Pack not stated' : 'Similar, not same pack'}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Basis({ board }: { board: Board }) {
  const pct = Math.round(board.fee * 100);
  return (
    <details className="pc-basis">
      <summary>How the margin is worked out</summary>
      <div className="pc-basis-body">
        <p><strong>The same maths as your sheet.</strong> Margin is profit divided by cost, like the margin columns in “{board.sheet.name}”.</p>
        <p className="pc-formula">Profit = price ÷ (1 + VAT) − {pct}% × price − cost &nbsp;·&nbsp; Margin = profit ÷ cost</p>
        <ul>
          <li><strong>{pct}% Deliveroo fee</strong> on delivery orders, taken on the price the customer pays including VAT (signed contract, 30 Nov 2026).{board.feeFromSheet ? ' The rate is read from your sheet’s own formula' : ' Your sheet’s formula couldn’t be read, so 35% is used'}{board.formulas?.finalMargin ? <>: <code>{board.formulas.finalMargin.replace(/^=IF\(AND\([^)]*\),/, '').replace(/,""\)$/, '')}</code></> : '.'}</li>
          <li><strong>VAT</strong> is the rate in column E for each item (0% for milk and most food, 20% for drinks, crisps, sweets, alcohol and household). It comes out of the price and goes to HMRC.</li>
          <li><strong>VAT on the fee:</strong> Deliveroo adds VAT to its commission. Thanes Ltd is VAT registered, so that VAT is claimed back and the fee costs {pct}%.</li>
          <li><strong>Cost</strong> is column C, “Cost now, ex VAT”: the latest invoice where there is one, otherwise the till record or a guess (flagged in amber).</li>
          <li><strong>10% and 20% prices</strong> are the lowest prices that reach that margin, then rounded up to end in 9 like your draft (.49 or .99 from £10).</li>
          <li><strong>Pickup</strong> (customer collects) has a 12% fee, shown as a second figure.</li>
          <li><strong>Not included:</strong> offers you fund (like 20% off), refunds or adjustments, the £299 joining fee, and the delivery and service fees customers pay Deliveroo.</li>
        </ul>
        <p className="pc-small pc-muted">Approving writes only to your sheet: the price into “Final price”, yellow like your own prices, a note with the old price, and “Approved price” and “Approved on” columns, plus a line in a “Price checker log” tab. Prices on Deliveroo only change when you or your dad change them in Menu Manager.</p>
        <p><strong>Nearby prices</strong> are dated observations from shops’ public menus: what a menu showed at the time given, with any offer noted, read without a delivery address. They are never live, and coverage is partial. A complete, regularly updated comparison would need an authorised data source.</p>
        {board.shops.length > 0 && (
          <ul>
            {board.shops.map(s => <li key={`${s.shop}-${s.seen}`}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.shop}</a> : s.shop} ({s.platform}), {s.checked}: {s.source}. {s.note}</li>)}
          </ul>
        )}
        {board.data && <p className="pc-small pc-muted">Photos, barcodes, pack prices, the Deliveroo export and nearby prices come from <a href={board.data.url} target="_blank" rel="noreferrer">{board.data.name}</a>.</p>}
      </div>
    </details>
  );
}

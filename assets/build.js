/* The auto-builder: many quick randomised attempts, keep the best one.
 * An attempt places the tightest lines first. When a class has no free place it moves up to two
 * others out of the way and finds each of them a new place, or puts everything back.
 * When not everything can fit it may also leave a little more out than the very best would.
 * It can miss a timetable that exists, so the page never says "impossible" because of this file;
 * only Timetable.impossible() may say that. */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(require("./timetable.js"));
  else root.Builder = make(root.Timetable);
})(this, function (T) {
  "use strict";

  /* Small seeded random generator (mulberry32), so a test can repeat a run. */
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* "scratch": only pinned classes stay. "repair": every class without a problem stays where it is. */
  function keepers(state, mode) {
    if (mode === "scratch") return state.sessions.filter((s) => s.pinned);
    let s = state;
    for (;;) {
      const hits = new Map();
      for (const p of T.check(s).problems) for (const id of p.sessions) hits.set(id, (hits.get(id) || 0) + 1);
      const worst = s.sessions.filter((x) => !x.pinned && hits.has(x.id)).sort((a, b) => hits.get(b.id) - hits.get(a.id) || b.id - a.id)[0];
      if (!worst) return s.sessions;
      s = { ...s, sessions: s.sessions.filter((x) => x !== worst) };
    }
  }

  function prepare(state, kept) {
    const places = T.placesOf(state);
    const overlap = (day, start, end) => places.flatMap((p, i) => (p.day === day && p.start < end && start < p.end ? [i] : []));
    places.forEach((p) => { p.hits = overlap(p.day, p.start, p.end); });
    const fixed = kept.map((s) => {
      const t = T.find(state, "slot", s.slot);
      return { fixed: true, row: s, course: s.course, batch: T.find(state, "course", s.course).batch, teacher: s.teacher, room: s.room, day: s.day, start: t.start, end: t.end, len: t.end - t.start, hits: overlap(s.day, t.start, t.end) };
    });
    const rooms = state.rooms.slice().sort((a, b) => (a.seats || 1e5) - (b.seats || 1e5));
    const courses = state.courses.map((c) => {
      const batch = T.find(state, "batch", c.batch), mine = fixed.filter((s) => s.course === c.id);
      let staff = T.teachersFor(state, c);
      // Classes that stay already have a teacher: the rest of the line goes to the same person.
      const same = staff.filter((t) => mine.some((s) => s.teacher === t.id));
      if (same.length) staff = same.slice(0, 1);
      const options = new Map(staff.map((t) => [t.id, places.flatMap((p, i) => (T.fits(batch.free, p.day, p.start, p.end) && T.fits(t.free, p.day, p.start, p.end) ? [i] : []))]));
      return { id: c.id, batch: c.batch, named: staff.length === 1, staff: staff.map((t) => t.id), need: c.target - T.sum(mine, (s) => s.len), options, rooms: rooms.filter((r) => r.seats === null || batch.size === null || r.seats >= batch.size).map((r) => r.id) };
    });
    return { places, fixed, courses, byId: new Map(courses.map((c) => [c.id, c])), target: new Map(state.teachers.map((t) => [t.id, t.target])) };
  }

  function attempt(ctx, rng) {
    const { places, courses, byId, target } = ctx;
    const work = new Set(), busy = new Map(), load = new Map([...target.keys()].map((t) => [t, 0])), reserved = new Map(load);
    let log = [], budget = 0;

    const grid = (k) => busy.get(k) || busy.set(k, new Int16Array(places.length)).get(k);
    const keys = (s) => ["b" + s.batch].concat(s.teacher === null ? [] : "t" + s.teacher, s.room === null ? [] : "r" + s.room);
    function mark(s, by) {
      for (const k of keys(s)) { const g = grid(k); for (const i of s.hits) g[i] += by; }
      if (s.teacher !== null) load.set(s.teacher, load.get(s.teacher) + by * s.len);
    }
    const add = (s) => { work.add(s); mark(s, 1); log.push([s, 1]); };
    const drop = (s) => { work.delete(s); mark(s, -1); log.push([s, -1]); };
    function rollback(to) {
      while (log.length > to) {
        const [s, by] = log.pop();
        if (by > 0) work.delete(s); else work.add(s);
        mark(s, -by);
      }
    }
    ctx.fixed.forEach(add);

    const make = (c, teacher, i, room) => { const p = places[i]; return { at: i, course: c.id, batch: c.batch, teacher, room, day: p.day, slot: p.slot, start: p.start, end: p.end, len: p.len, hits: p.hits }; };

    /* Lower is better: another day for the same subject first, then close to the batch's other classes. */
    function cost(c, p) {
      let same = 0, gap = 240, any = false;
      for (const s of work) {
        if (s.batch !== c.batch || s.day !== p.day) continue;
        any = true;
        if (s.course === c.id) same++;
        gap = Math.min(gap, s.start >= p.end ? s.start - p.end : p.start - s.end);
      }
      return same * 1000 + (any ? gap : 60) + rng() * 40;
    }
    const room = (c, i) => c.rooms.find((r) => !grid("r" + r)[i]);

    function direct(c, teacher, wanted) {
      const b = grid("b" + c.batch), t = grid("t" + teacher);
      let best = null;
      for (const i of c.options.get(teacher)) {
        if (b[i] || t[i] || !wanted(places[i].len)) continue;
        const r = room(c, i);
        if (r === undefined) continue;
        const k = cost(c, places[i]);
        if (!best || k < best.k) best = { k, i, r };
      }
      if (best) add(make(c, teacher, best.i, best.r));
      return !!best;
    }
    function force(c, teacher, wanted, depth) {
      if (direct(c, teacher, wanted)) return true;
      if (!depth) return false;
      for (const i of shuffle(c.options.get(teacher).filter((x) => wanted(places[x].len)), rng).slice(0, 12)) {
        const p = places[i], here = [...work].filter((s) => s.day === p.day && s.start < p.end && p.start < s.end);
        const people = here.filter((s) => s.batch === c.batch || s.teacher === teacher);
        if (people.length > 2 || people.some((s) => s.fixed)) continue;
        for (const r of shuffle(c.rooms, rng).slice(0, 4)) {
          if (budget-- <= 0) return false;
          const out = [...new Set(people.concat(here.filter((s) => s.room === r)))];
          if (out.length > 2 || out.some((s) => s.fixed)) continue;
          const back = log.length;
          out.forEach(drop);
          add(make(c, teacher, i, r));
          if (out.every((s) => force(byId.get(s.course), s.teacher, (len) => len === s.len, depth - 1))) return true;
          rollback(back);
        }
      }
      return false;
    }

    /* Places as much of a line as it can with one teacher. Returns the minutes still missing. */
    function place(c, teacher) {
      const lens = [...new Set(c.options.get(teacher).map((i) => places[i].len))];
      let left = c.need;
      while (left > 0) {
        const cap = Math.min(left, target.get(teacher) - load.get(teacher) - (c.named ? 0 : reserved.get(teacher)));
        if (cap <= 0) break;
        const reach = T.reachable(cap, lens);
        let goal = cap;
        while (!reach[goal]) goal--;
        const before = load.get(teacher);
        budget = 400;
        if (!force(c, teacher, (len) => len <= goal && reach[goal - len], 3) && !force(c, teacher, (len) => len <= cap, 2)) break;
        left -= load.get(teacher) - before;
      }
      return left;
    }

    for (const c of courses) if (c.named) reserved.set(c.staff[0], reserved.get(c.staff[0]) + Math.max(0, c.need));
    const slack = (c) => Math.max(0, ...c.staff.map((t) => T.sum(c.options.get(t), (i) => places[i].len))) / Math.max(1, c.need);
    const order = courses.filter((c) => c.need > 0 && c.staff.length).map((c) => ({ c, k: slack(c) * (0.7 + rng() * 0.6) })).sort((a, b) => a.k - b.k);
    for (const { c } of order) {
      if (c.named) reserved.set(c.staff[0], reserved.get(c.staff[0]) - c.need);
      const share = (t) => (load.get(t) + reserved.get(t) + c.need) / target.get(t);
      const staff = shuffle(c.staff, rng).sort((a, b) => share(a) - share(b));
      const back = log.length;
      let best = null;
      for (const t of staff) {
        const left = place(c, t);
        if (!left) { best = null; break; }
        if (!best || left < best.left) best = { left, t };
        rollback(back);
      }
      if (best) place(c, best.t);
    }
    level(ctx, work, grid, load, mark);
    return work;
  }

  /* Evens out the loads without moving any time: hands a whole line to another teacher of the
   * subject whenever that lowers sum(load^2 / weekly hours), which is smallest at equal shares. */
  function level(ctx, work, grid, load, mark) {
    for (let changed = true; changed;) {
      changed = false;
      for (const c of ctx.courses) {
        const mine = [...work].filter((s) => s.course === c.id);
        if (c.staff.length < 2 || !mine.length || mine.some((s) => s.fixed)) continue;
        const from = mine[0].teacher, len = T.sum(mine, (s) => s.len), a = load.get(from), ta = ctx.target.get(from);
        for (const to of c.staff) {
          const b = load.get(to), tb = ctx.target.get(to);
          if (to === from || b + len > tb) continue;
          if (((a - len) ** 2 - a ** 2) / ta + ((b + len) ** 2 - b ** 2) / tb > -1e-6) continue;
          if (!mine.every((s) => !grid("t" + to)[s.at] && c.options.get(to).includes(s.at))) continue;
          for (const s of mine) { mark(s, -1); s.teacher = to; mark(s, 1); }
          changed = true;
          break;
        }
      }
    }
  }

  function build(state, { mode = "scratch", seed = 1, tries = 150, ms = Infinity } = {}) {
    const kept = keepers(state, mode), ctx = prepare(state, kept), rng = random(seed), stop = Date.now() + ms;
    const wanted = T.sum(ctx.courses, (c) => Math.max(0, c.need));
    let best = null;
    for (let n = 0; n < tries; n++) {
      const work = attempt(ctx, rng), added = [...work].filter((s) => !s.fixed);
      const placed = T.sum(added, (s) => s.len);
      const uneven = T.sum([...ctx.target], ([t, max]) => T.sum([...work].filter((s) => s.teacher === t), (s) => s.len) ** 2 / max);
      if (!best || placed > best.placed || (placed === best.placed && uneven < best.uneven - 1e-6)) best = { added, placed, uneven };
      if ((best.placed === wanted && n >= 7) || Date.now() > stop) break;
    }
    let next = state.next;
    const fresh = best.added.sort((a, b) => a.day - b.day || a.start - b.start).map((s) => ({ id: next++, course: s.course, day: s.day, slot: s.slot, room: s.room, teacher: s.teacher, pinned: false }));
    return { state: { ...state, next, sessions: kept.concat(fresh) }, kept: kept.length, dropped: state.sessions.length - kept.length, added: fresh.length };
  }

  return { build, random };
});

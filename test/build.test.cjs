"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../assets/timetable.js");
const B = require("../assets/build.js");
const { centre } = require("./helpers.cjs");

const W = [0, 1, 2, 3, 4, 5];
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/* A small random centre, sometimes roomy and sometimes far too tight. Class times overlap on purpose. */
function randomCentre(rng, scale) {
  const subjects = ["Maths", "Physics", "English"].slice(0, scale.subjects);
  const free = ["4pm-9pm", "4pm-7pm", "6pm-9pm", "4pm-9pm"];
  const names = ["Asha", "Bela", "Chand", "Dev"].slice(0, scale.teachers);
  const batches = Array.from({ length: scale.batches }, (_, i) => "Batch " + "ABCDEF"[i]);
  return centre({
    slots: scale.slots.map((t) => [t, scale.days]),
    rooms: Array.from({ length: scale.rooms }, (_, i) => ["Room " + (i + 1), pick(rng, [null, 15, 30])]),
    subjects,
    teachers: names.map((n, i) => [n, [...new Set([subjects[i % subjects.length], pick(rng, subjects)])], pick(rng, scale.load), pick(rng, free)]),
    batches: batches.map((n) => [n, pick(rng, [null, 10, 20]), pick(rng, free)]),
    hours: batches.flatMap((b) => subjects.map((s) => [b, s, pick(rng, scale.hours)])),
  });
}

test("whatever is built, the separate checker finds no clash, no teacher over hours and no line over its hours", () => {
  const rng = B.random(715);
  let full = 0;
  for (let n = 0; n < 150; n++) {
    const c = randomCentre(rng, { subjects: 3, teachers: 4, batches: 4, rooms: 1 + (n % 3), days: W, slots: ["4pm-5pm", "4:30pm-6pm", "5pm-6pm", "6pm-7pm", "7pm-8:30pm"], load: [6, 10, 16], hours: [1, 2, 2.5, 4] });
    const r = T.check(B.build(c.s, { seed: n, tries: 4 }).state);
    assert.deepEqual(r.problems, []);
    assert.equal(r.over, 0);
    assert.deepEqual(r.loads.filter((l) => l.over), []);
    if (!r.short) full++;
  }
  assert.ok(full > 10 && full < 150, "the cases must include both full and short timetables, full: " + full);
});

/* Tries every teacher per line and every place per class. Only usable on tiny centres. */
function bestPossible(state) {
  const places = T.placesOf(state), total = T.sum(state.courses, (c) => c.target);
  let best = 0;
  const used = [], load = new Map(state.teachers.map((t) => [t.id, 0]));
  function line(n, placed, rest) {
    best = Math.max(best, placed);
    if (n === state.courses.length || best === total || placed + rest <= best) return;
    const c = state.courses[n], batch = T.find(state, "batch", c.batch);
    for (const t of T.teachersFor(state, c)) klass(n, c, batch, t, 0, 0, placed, rest - c.target);
    line(n + 1, placed, rest - c.target);
  }
  function klass(n, c, batch, t, from, got, placed, rest) {
    line(n + 1, placed + got, rest);
    if (best === total || placed + c.target + rest <= best) return;
    for (let i = from; i < places.length; i++) {
      const p = places[i];
      if (got + p.len > c.target || load.get(t.id) + p.len > t.target || !T.fits(batch.free, p.day, p.start, p.end) || !T.fits(t.free, p.day, p.start, p.end)) continue;
      const now = used.filter((u) => u.p.day === p.day && u.p.start < p.end && p.start < u.p.end);
      if (now.some((u) => u.batch === batch.id || u.teacher === t.id)) continue;
      for (const r of state.rooms) {
        if (now.some((u) => u.room === r.id) || (r.seats !== null && batch.size !== null && batch.size > r.seats)) continue;
        used.push({ p, batch: batch.id, teacher: t.id, room: r.id }); load.set(t.id, load.get(t.id) + p.len);
        klass(n, c, batch, t, i + 1, got + p.len, placed, rest);
        used.pop(); load.set(t.id, load.get(t.id) - p.len);
      }
    }
  }
  line(0, 0, total);
  return best;
}

test("against an exhaustive search of tiny centres: 'impossible' is never wrong, and the builder finds a full timetable when there is one", () => {
  const rng = B.random(42);
  let missed = 0, proven = 0, full = 0;
  for (let n = 0; n < 150; n++) {
    const c = randomCentre(rng, { subjects: 2, teachers: 2, batches: 2, rooms: 1 + (n % 2), days: [0, 1], slots: ["4pm-5pm", "5pm-6:30pm", "6pm-7pm"], load: [2, 4, 6], hours: [1, 1.5, 2, 2.5] });
    const best = bestPossible(c.s), total = T.sum(c.s.courses, (x) => x.target), proofs = T.impossible(c.s);
    const got = total - T.check(B.build(c.s, { seed: n, tries: 60 }).state).short;
    if (proofs.length) { proven++; assert.ok(best < total, "claimed impossible but a full timetable exists: " + proofs.join(" ")); }
    assert.ok(got <= best);
    if (best === total) { full++; if (got < best) missed++; }
    assert.ok(best - got <= 60, "left out " + (best - got) + " minutes more than the best");
  }
  assert.ok(full > 10 && proven > 10, full + " full, " + proven + " proven impossible");
  assert.equal(missed, 0, "full timetables the builder did not find");
});

test("loads are evened by share of weekly hours, not by raw hours", () => {
  const c = centre({
    slots: ["4pm-5pm", "5pm-6pm", "6pm-7pm", "7pm-8pm"].map((t) => [t, W]), rooms: [["Room 1", null], ["Room 2", null]], subjects: ["Maths"],
    teachers: [["Full", ["Maths"], 20, "4pm-8pm"], ["Part", ["Maths"], 10, "4pm-8pm"]],
    batches: ["A", "B", "C", "D", "E", "F"].map((n) => [n, null, "4pm-8pm"]), hours: ["A", "B", "C", "D", "E", "F"].map((n) => [n, "Maths", 4]),
  });
  const r = T.check(B.build(c.s).state);
  assert.equal(r.short, 0);
  assert.deepEqual(r.loads.map((l) => [l.name, l.placed / 60, l.share]), [["Full", 16, 80], ["Part", 8, 80]]);
});

function twoBatches() {
  return centre({
    slots: [["4pm-5pm", W], ["5pm-6pm", W]], rooms: [["Room 1", null], ["Room 2", null]], subjects: ["Maths"],
    teachers: [["Asha", ["Maths"], 10, "4pm-6pm"], ["Bela", ["Maths"], 10, "4pm-6pm"]],
    batches: [["A", null, "4pm-6pm"], ["B", null, "4pm-6pm"]], hours: [["A", "Maths", 3], ["B", "Maths", 3]],
  });
}

test("building again keeps pinned classes exactly and repairing keeps every class without a problem", () => {
  const c = twoBatches();
  const pinned = c.klass("A/Maths", 5, 1, "Room 2", "Bela", true);
  const loose = c.klass("B/Maths", 0, 0, "Room 1", "Asha", false);
  const scratch = B.build(c.s).state;
  assert.deepEqual(T.find(scratch, "session", pinned), T.find(c.s, "session", pinned));
  assert.equal(T.find(scratch, "session", loose), null);
  assert.deepEqual([...new Set(scratch.sessions.filter((s) => s.course === c.ids["A/Maths"]).map((s) => s.teacher))], [c.ids.Bela], "the rest of a pinned line stays with its teacher");

  const full = B.build(c.s, { mode: "repair" }).state;
  assert.deepEqual(T.find(full, "session", loose), T.find(c.s, "session", loose));
  const without = T.remove(full, "teacher", c.ids.Asha);
  const hit = full.sessions.filter((s) => s.teacher === c.ids.Asha).length;
  assert.equal(T.check(without).problems.filter((p) => p.kind === "no-teacher").length, hit);
  const fixed = B.build(without, { mode: "repair" });
  assert.equal(fixed.dropped, hit);
  assert.equal(T.headline(T.check(fixed.state)).level, "ok");
  for (const s of without.sessions.filter((x) => x.teacher !== null)) assert.deepEqual(T.find(fixed.state, "session", s.id), s);
});

test("repair takes out one of two double-booked classes, and never a pinned one", () => {
  const c = twoBatches();
  const stay = c.klass("A/Maths", 0, 0, "Room 1", "Asha", true), move = c.klass("B/Maths", 0, 0, "Room 1", "Bela", false);
  const r = B.build(c.s, { mode: "repair" }).state;
  assert.ok(T.find(r, "session", stay));
  assert.equal(T.find(r, "session", move), null);
  assert.deepEqual(T.check(r).problems, []);
  // Two pinned classes that clash are both kept and still reported.
  const both = T.put(c.s, "session", { ...T.find(c.s, "session", move), pinned: true });
  assert.equal(T.check(B.build(both, { mode: "repair" }).state).problems[0].kind, "room");
});

test("a line that cannot be made from the class lengths is left short, never rounded up", () => {
  const c = centre({ slots: [["4pm-5:30pm", W]], rooms: [["R", null]], subjects: ["Maths"], teachers: [["Asha", ["Maths"], 10, "4pm-6pm"]], batches: [["A", null, "4pm-6pm"]], hours: [["A", "Maths", 5]] });
  const r = T.check(B.build(c.s).state);
  assert.deepEqual([r.courses[0].placed, r.courses[0].short], [270, 30]);
  assert.match(T.impossible(c.s)[0], /cannot add up to that\. The nearest are 4 h 30 min and 6 h\./);
});

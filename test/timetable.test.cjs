"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../assets/timetable.js");
const { centre } = require("./helpers.cjs");

const W = [0, 1, 2, 3, 4, 5];
const kinds = (s) => T.check(s).problems.map((p) => p.kind).sort();
const demo = (over = {}) => centre({
  slots: [["4pm-5:30pm", W], ["5pm-6pm", W], ["5:30pm-7pm", W]],
  rooms: [["Room 1", 30], ["Room 2", 12]], subjects: ["Maths", "Physics"],
  teachers: [["Asha", ["Maths"], 12, "4pm-7pm"], ["Bela", ["Physics"], 12, "4pm-7pm"]],
  batches: [["A", 25, "4pm-7pm"], ["B", 10, "4pm-7pm"]],
  hours: [["A", "Maths", 3], ["A", "Physics", 3], ["B", "Maths", 3], ["B", "Physics", 3]], ...over,
});

/* ---- 1. a clash that is there but not shown ---- */
test("classes from two different class times that overlap are a clash; classes that only touch are not", () => {
  const c = demo();
  c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  c.klass("B/Maths", 0, 1, "Room 2", "Asha"); // 5:00 starts before 5:30 ends
  assert.deepEqual(kinds(c.s), ["teacher"]);
  assert.match(T.check(c.s).problems[0].text, /Monday: Asha is in two classes at once \(A Maths, 4:00 pm – 5:30 pm; B Maths, 5:00 pm – 6:00 pm\)/);
  const d = demo();
  d.klass("A/Maths", 0, 0, "Room 1", "Asha");
  d.klass("B/Maths", 0, 2, "Room 1", "Asha");
  assert.deepEqual(kinds(d.s), []);
});

test("teacher, room and batch double bookings are each reported, and other days are not", () => {
  const c = demo();
  c.klass("A/Maths", 1, 0, "Room 1", "Asha");
  const id = c.klass("A/Physics", 1, 0, "Room 1", "Bela");
  assert.deepEqual(kinds(c.s), ["batch", "room"]);
  assert.deepEqual(kinds(T.put(c.s, "session", { ...T.find(c.s, "session", id), day: 2 })), []);
});

test("every way one class can be wrong on its own is reported", () => {
  const c = demo();
  c.klass("A/Maths", 0, 0, "Room 2", "Bela");     // 25 students, 12 seats; Bela does not teach maths
  assert.deepEqual(kinds(c.s), ["seats", "teacher-subject"]);
  const d = demo({ hours: [["A", "Maths", 3, "Asha"]], teachers: [["Asha", ["Maths"], 12, "4pm-7pm"], ["Bela", ["Maths"], 12, "4pm-5pm"]], batches: [["A", 25, "5pm-7pm"]] });
  d.klass("A/Maths", 0, 0, null, "Bela");
  assert.deepEqual(kinds(d.s), ["batch-time", "no-room", "teacher-named", "teacher-time"]);
  const e = demo();
  e.klass("A/Maths", 6, 0, "Room 1", null);
  assert.deepEqual(kinds(e.s), ["batch-time", "day", "no-teacher"]);
});

/* ---- 2. a change elsewhere that quietly breaks classes already placed ---- */
test("changing availability, class times, seats or staff re-judges the classes already placed", () => {
  const c = demo();
  c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  c.klass("B/Physics", 0, 2, "Room 1", "Bela");
  assert.deepEqual(kinds(c.s), []);
  const edit = (kind, name, change) => kinds(T.put(c.s, kind, { ...T.find(c.s, kind, c.ids[name]), ...change }));
  assert.deepEqual(edit("teacher", "Asha", { free: T.WEEK.map(() => [[1020, 1140]]) }), ["teacher-time"]);
  assert.deepEqual(edit("batch", "B", { free: T.WEEK.map(() => []) }), ["batch-time"]);
  assert.deepEqual(edit("room", "Room 1", { seats: 20 }), ["seats"]);
  assert.deepEqual(edit("batch", "A", { size: 31 }), ["seats"]);
  assert.deepEqual(edit("slot", "slot0", { end: 1080 }), ["room"]); // 4:00-6:00 now runs into 5:30-7:00
  assert.deepEqual(edit("slot", "slot0", { days: [1] }), ["day"]);
  assert.deepEqual(kinds(T.remove(c.s, "room", c.ids["Room 1"])), ["no-room", "no-room"]);
  assert.deepEqual(kinds(T.remove(c.s, "teacher", c.ids.Asha)), ["no-teacher"]);
});

test("removing says beforehand what else changes, and a removed class time gives its hours back as missing", () => {
  const c = demo({ hours: [["A", "Maths", 3, "Asha"]] });
  c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  assert.match(T.removalEffect(c.s, "teacher", c.ids.Asha), /1 class\(es\) will stay .* no teacher .*any teacher/);
  assert.equal(T.remove(c.s, "teacher", c.ids.Asha).courses[0].teacher, null);
  assert.match(T.removalEffect(c.s, "slot", c.ids.slot0), /1 class\(es\) will come off/);
  assert.equal(T.check(T.remove(c.s, "slot", c.ids.slot0)).short, 180);
  assert.throws(() => T.remove(c.s, "subject", c.ids.Maths), /used in the weekly hours/);
  const none = T.remove(c.s, "batch", c.ids.A);
  assert.deepEqual([none.courses.length, none.sessions.length], [0, 0]);
});

/* ---- 3. "no clashes" read as "finished" ---- */
test("the top line is only good when there are no problems, no missing hours and nobody over", () => {
  const head = (s) => T.headline(T.check(s));
  assert.equal(head(T.empty()).level, "none");
  const c = demo({ hours: [["A", "Maths", 3]] });
  assert.equal(head(c.s).level, "warn");
  assert.match(head(c.s).text, /3 h a week is planned, and none of it is on the timetable yet/);
  c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  assert.equal(head(c.s).text, "No clashes in the classes placed so far. 1 h 30 min of the 3 h a week is not on the timetable.");
  c.klass("A/Maths", 1, 0, "Room 1", "Asha");
  assert.deepEqual(head(c.s), { level: "ok", text: "No clashes found, and all 3 h a week are on the timetable." });
  const tired = T.put(c.s, "teacher", { ...T.find(c.s, "teacher", c.ids.Asha), target: 120 });
  assert.deepEqual([head(tired).level, /1 teacher\(s\) are over/.test(head(tired).text)], ["warn", true]);
  c.klass("A/Maths", 2, 0, "Room 1", "Asha");
  assert.match(head(c.s).text, /1 h 30 min more than the weekly hours/);
  c.klass("A/Maths", 2, 1, "Room 1", "Asha");
  assert.equal(head(c.s).level, "bad");
});

test("one line over its hours does not hide another line that is short", () => {
  const c = demo({ hours: [["A", "Maths", 1.5], ["B", "Maths", 1.5]] });
  c.klass("A/Maths", 0, 0, "Room 1", "Asha"); c.klass("A/Maths", 1, 0, "Room 1", "Asha");
  const r = T.check(c.s);
  assert.deepEqual([r.short, r.over], [90, 90]);
});

test("what was not checked is always said, and more so when seats or sizes are blank", () => {
  const c = demo();
  assert.equal(T.check(c.s).unchecked.length, 1);
  const d = demo({ rooms: [["Room 1", null]], batches: [["A", null, "4pm-7pm"], ["B", 10, "4pm-7pm"]] });
  assert.match(T.check(d.s).unchecked.join(" "), /1 room\(s\) have no seat count.*1 batch\(es\) have no student count/);
});

/* ---- 4. one person entered twice, or a time read wrongly ---- */
test("the same name twice is refused, and names that look like one person are pointed out", () => {
  const c = demo();
  assert.throws(() => T.put(c.s, "teacher", { ...T.find(c.s, "teacher", c.ids.Asha), id: undefined, name: "  ASHA " }), /already a teacher/);
  const s = T.put(c.s, "teacher", { ...T.find(c.s, "teacher", c.ids.Asha), id: undefined, name: "Asha Rao" });
  assert.match(T.check(s).unchecked.join(" "), /“Asha” and “Asha Rao” are treated as two people/);
});

test("times: am/pm and 24-hour are read, unclear ones are refused", () => {
  assert.deepEqual(T.parseWindows("4pm-8pm, 7:30 am to 9 a.m."), [[450, 540], [960, 1200]]);
  assert.deepEqual(T.parseWindows("16:00–18:00; 18:00-20:00"), [[960, 1200]]);
  assert.deepEqual(T.parseWindows("12pm-12am"), [[720, 1440]]);
  assert.deepEqual(T.parseWindows(" "), []);
  for (const bad of ["4-8", "4-8pm", "8pm-4pm", "4pm", "25:00-26:00", "13pm-2pm", "4:70pm-5pm", "evening", "4pm-6pm-8pm", "16:00m-17:00"]) assert.throws(() => T.parseWindows(bad), /Write 4pm-8pm/, bad);
  assert.equal(T.span(0, 1440), "12:00 am – 12:00 am");
  assert.deepEqual(T.parseWindows(T.windowsText([[450, 540], [960, 1440]])), [[450, 540], [960, 1440]]);
});

test("hours are exact minutes", () => {
  assert.deepEqual(["4.5", "4:30", "0.25", "4.35", "12"].map((h) => T.parseHours(h, "Hours")), [270, 270, 15, 261, 720]);
  for (const bad of ["", "0", "-1", "4.33", "4:75", "169", "four", "1e2"]) assert.throws(() => T.parseHours(bad, "Hours"), /write hours as/, bad);
  assert.throws(() => T.put(T.empty(), "slot", { start: 1200, end: 60, days: [0] }), /cannot run past midnight/);
});

/* ---- 5. blaming the search for what the entries make impossible, and the reverse ---- */
test("impossible entries are named with the numbers that prove it", () => {
  const says = (over, text) => assert.match(T.impossible(demo(over).s).join("\n"), text);
  assert.deepEqual(T.impossible(demo().s), []);
  says({ teachers: [["Asha", ["Maths"], 12, "4pm-7pm"]] }, /A Physics .*no teacher is listed for Physics/);
  says({ teachers: [["Asha", ["Maths"], 12, "4pm-7pm"], ["Bela", ["Physics"], 12, { 0: "4pm-5:30pm" }]] }, /the batch and Bela are free together for at most 1 h 30 min/);
  says({ teachers: [["Asha", ["Maths"], 5, "4pm-7pm"], ["Bela", ["Physics"], 12, "4pm-7pm"]] }, /Maths needs 6 h a week but its teachers can give at most 5 h between them/);
  says({ teachers: [["Asha", ["Maths"], 12, { 0: "4pm-7pm", 1: "4pm-5:30pm" }], ["Bela", ["Physics"], 12, "4pm-7pm"]] }, /Maths needs 6 h a week but its teachers can give at most 4 h 30 min/);
  says({ batches: [["A", 40, "4pm-7pm"], ["B", 10, "4pm-7pm"]] }, /no room seats 40 students/);
  says({ batches: [["A", 25, { 0: "4pm-7pm" }], ["B", 10, "4pm-7pm"]] }, /A needs 6 h a week but can attend at most 3 h/);
  says({ rooms: [["Room 1", 30]], batches: [["A", 25, { 0: "4pm-7pm", 1: "4pm-7pm" }], ["B", 10, { 0: "4pm-7pm", 1: "4pm-7pm" }]] }, /All batches together need 12 h of room time a week, but the 1 room\(s\) that fit them give at most 6 h/);
});

test("overlapping class times count once in the most a person can do", () => {
  // Mon-Sat: 4:00-5:30 and 5:30-7:00 fit together, 5:00-6:00 overlaps both. 3 h a day, not 4 h.
  assert.equal(T.mostMinutes(T.placesOf(demo().s)), 6 * 180);
});

/* ---- 6. an old sheet still in students' hands ---- */
test("a handed-out sheet is reported once its classes change, and only then", () => {
  const c = demo();
  const id = c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  c.klass("B/Physics", 0, 0, "Room 2", "Bela");
  const r = T.check(c.s), sheets = [["batch", "A"], ["batch", "B"], ["teacher", "Asha"], ["room", "Room 2"]].map(([k, n]) => T.sheet(c.s, k, c.ids[n], r));
  const out = T.markPublished(c.s, sheets, 1);
  const names = (s) => T.outdated(s, T.check(s)).map((o) => o.name + (o.gone ? " gone" : ""));
  assert.deepEqual(names(out), []);
  const moved = T.put(out, "session", { ...T.find(out, "session", id), day: 3 });
  assert.deepEqual(names(moved), ["A", "Asha"]);
  assert.deepEqual(names(T.put(moved, "session", { ...T.find(moved, "session", id), day: 0 })), []);
  assert.deepEqual(names(T.put(out, "session", { ...T.find(out, "session", id), pinned: true })), []);
  assert.deepEqual(names(T.remove(out, "batch", c.ids.A)), ["A gone", "Asha"]);
  assert.deepEqual(names(T.parseState(JSON.stringify(moved))), ["A", "Asha"]);
});

test("a sheet lists its own classes in time order, marks bad ones, and says draft and missing hours", () => {
  const c = demo();
  c.klass("A/Physics", 0, 2, "Room 1", "Bela"); c.klass("A/Maths", 0, 0, "Room 1", "Asha"); c.klass("B/Maths", 0, 0, "Room 2", "Asha");
  const sheet = (k, n) => T.sheet(c.s, k, c.ids[n], T.check(c.s));
  const a = sheet("batch", "A");
  assert.deepEqual(a.days[0].items.map((i) => [i.when, i.subject, i.rest, i.bad]), [["4:00 pm – 5:30 pm", "Maths", ["Asha", "Room 1"], true], ["5:30 pm – 7:00 pm", "Physics", ["Bela", "Room 1"], false]]);
  assert.deepEqual([a.total, a.draft, a.days.length], [180, 1, 6]);
  assert.deepEqual(a.short, ["Maths: 1 h 30 min a week not placed yet", "Physics: 1 h 30 min a week not placed yet"]);
  assert.deepEqual(sheet("teacher", "Asha").days[0].items.map((i) => i.rest), [["A", "Room 1"], ["B", "Room 2"]]);
  assert.equal(sheet("room", "Room 1").total, 180);
});

/* ---- loads, moving, saved files ---- */
test("a load counts overlapping classes in full and shows named hours still waiting", () => {
  const c = demo({ hours: [["A", "Maths", 3, "Asha"], ["B", "Maths", 3]] });
  c.klass("A/Maths", 0, 0, "Room 1", "Asha"); c.klass("B/Maths", 2, 1, "Room 2", "Asha");
  const l = T.check(c.s).loads[0];
  assert.deepEqual([l.placed, l.waiting, l.days, l.share, l.over], [150, 90, 2, 21, 0]);
});

test("every free place offered is really free, and none is missed", () => {
  const c = demo();
  const id = c.klass("A/Maths", 0, 0, "Room 1", "Asha");
  c.klass("A/Physics", 1, 0, "Room 1", "Bela"); c.klass("B/Maths", 2, 2, "Room 2", "Asha");
  const s = T.find(c.s, "session", id), free = T.freePlaces(c.s, s);
  for (const p of free) assert.deepEqual(T.problemsFor(c.s, { ...s, day: p.day, slot: p.slot, room: p.room }), []);
  // 18 places, less its own, less Tue 4:00 and 5:00 (A busy), less Wed 5:00 and 5:30 (Asha busy).
  assert.equal(free.length, 18 - 1 - 2 - 2);
});

test("a saved file comes back the same, and a damaged one is refused", () => {
  const c = demo();
  c.klass("A/Maths", 0, 0, "Room 1", "Asha", true); c.klass("B/Physics", 0, 0, null, null);
  assert.deepEqual(T.parseState(JSON.stringify(c.s)), c.s);
  const bent = (f) => { const o = JSON.parse(JSON.stringify(c.s)); f(o); return () => T.parseState(JSON.stringify(o)); };
  assert.throws(() => T.parseState("{"), /not readable JSON/);
  assert.throws(() => T.parseState("null"), /not a file saved/);
  assert.throws(bent((o) => { o.sessions[0].teacher = 999; }), /Choose a teacher/);
  assert.throws(bent((o) => { o.sessions[0].id = o.rooms[0].id; }), /damaged/);
  assert.throws(bent((o) => { o.teachers[0].free = [[["4pm", 5]]]; }), /seven days/);
  assert.throws(bent((o) => { o.courses[0].target = "3 h"; }), /Weekly hours/);
  assert.throws(bent((o) => { o.slots = {}; }), /not a file saved/);
});

/* ---- 7. found in review ---- */
test("a line split by naming two teachers still loads after both teachers are removed", () => {
  const c = demo({ teachers: [["Asha", ["Maths"], 12, "4pm-7pm"], ["Bela", ["Maths"], 12, "4pm-7pm"]], hours: [["A", "Maths", 3, "Asha"], ["A", "Maths", 1.5, "Bela"]] });
  const s = T.remove(T.remove(c.s, "teacher", c.ids.Asha), "teacher", c.ids.Bela);
  assert.deepEqual(T.parseState(JSON.stringify(s)).courses, s.courses);
  assert.equal(T.put(s, "course", { ...s.courses[0], target: 60 }).courses[0].target, 60, "the hours of either line can still be edited");
  assert.throws(() => T.put(s, "course", { ...s.courses[0], id: undefined }), /already has a line/);
});

test("hours that two teachers can cover between them are not called impossible, and Why? says how", () => {
  const c = demo({ teachers: [["Asha", ["Maths"], 12, { 0: "4pm-7pm" }], ["Bela", ["Maths"], 12, { 1: "4pm-7pm" }]], hours: [["A", "Maths", 6]] });
  assert.deepEqual(T.impossible(c.s), []);
  assert.match(T.whyShort(c.s, c.ids["A/Maths"])[0], /No one teacher can give all 6 h.*Add a second line/);
  for (const [day, slot, who] of [[0, 0, "Asha"], [0, 2, "Asha"], [1, 0, "Bela"], [1, 2, "Bela"]]) c.klass("A/Maths", day, slot, "Room 1", who);
  assert.equal(T.headline(T.check(c.s)).level, "ok");
});

test("one room typed two ways and a teacher typed with an initial are pointed out, also beside the green line", () => {
  const c = demo({ rooms: [["Room 1", 30], ["Room1", 30]], teachers: [["A. Rao", ["Maths"], 12, "4pm-7pm"], ["Asha Rao", ["Maths"], 12, "4pm-7pm"], ["B. Rao", ["Maths"], 12, "4pm-7pm"]], hours: [["A", "Maths", 1.5]] });
  c.klass("A/Maths", 0, 0, "Room 1", "Asha Rao");
  const r = T.check(c.s), said = r.unchecked.join(" ");
  assert.match(said, /“Room 1” and “Room1” are treated as two\./);
  assert.match(said, /“A\. Rao” and “Asha Rao”/);
  assert.doesNotMatch(said, /B\. Rao/);
  assert.match(T.headline(r).text, /^No clashes found.*read “Not checked” on tab 4\.$/);
});

test("a new batch never takes over the printed sheet of a removed one", () => {
  const c = demo(), id = c.s.next;
  let s = T.put(c.s, "batch", { ...T.find(c.s, "batch", c.ids.A), id: undefined, name: "Old" });
  s = T.remove(T.markPublished(s, [T.sheet(s, "batch", id, T.check(s))], 1), "batch", id);
  s = T.put(T.parseState(JSON.stringify(s)), "batch", { ...T.find(c.s, "batch", c.ids.A), id: undefined, name: "New" });
  assert.deepEqual(T.outdated(s, T.check(s)).map((o) => [o.name, o.gone]), [["Old", true]]);
});

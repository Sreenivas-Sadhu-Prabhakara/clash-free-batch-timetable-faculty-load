/* The data, the checker and the published sheets. Pure functions, no DOM: node tests import this file.
 * Every time is whole minutes since midnight and every length is whole minutes. Day 0 is Monday.
 * check() works only from the classes themselves. It shares no state with the builder in build.js,
 * so a mistake in the builder shows up as a clash instead of being repeated here. */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.Timetable = make();
})(this, function () {
  "use strict";

  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const WEEK = [0, 1, 2, 3, 4, 5, 6];
  const LISTS = { slot: "slots", room: "rooms", subject: "subjects", teacher: "teachers", batch: "batches", course: "courses", session: "sessions" };

  const empty = () => ({ v: 1, centre: "", next: 1, slots: [], rooms: [], subjects: [], teachers: [], batches: [], courses: [], sessions: [], published: {} });
  const find = (state, kind, id) => state[LISTS[kind]].find((x) => x.id === id) || null;
  const key = (name) => String(name).normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const nameOf = (state, kind, id) => (find(state, kind, id) || { name: "(none)" }).name;
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);

  /* ---- time ---------------------------------------------------------------------------------- */
  function clock(min) {
    const h = Math.floor(min / 60) % 24, m = min % 60;
    return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " am" : " pm");
  }
  const span = (s, e) => clock(s) + " – " + clock(e);
  function hours(min) {
    const h = Math.floor(min / 60), m = min % 60;
    return h && m ? h + " h " + m + " min" : m ? m + " min" : h + " h";
  }

  /* "16:00" or "4pm". A bare "4" is refused: nobody can tell whether it is morning or evening. */
  function parseTime(text) {
    const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?(?:m\.?)?$/i.exec(text.trim());
    if (!m || (!m[2] && !m[3])) return null;
    let h = Number(m[1]);
    const min = Number(m[2] || 0);
    if (min > 59) return null;
    if (m[3]) {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    } else if (/m/i.test(text) || h > 24 || (h === 24 && min)) return null;
    return h * 60 + min;
  }

  /* "7am-9am, 16:00-20:00" -> [[420,540],[960,1200]]. Blank -> []. Touching windows are joined. */
  function parseWindows(text) {
    const out = [];
    for (const part of String(text).split(/[,;]/)) {
      if (!part.trim()) continue;
      const ends = part.split(/\s*(?:-|–|—|\bto\b)\s*/i);
      const s = ends.length === 2 ? parseTime(ends[0]) : null;
      let e = ends.length === 2 ? parseTime(ends[1]) : null;
      if (s === null || e === null) throw new Error("“" + part.trim() + "” is not a time range. Write 4pm-8pm or 16:00-20:00.");
      if (e === 0) e = 1440;
      if (e <= s) throw new Error("“" + part.trim() + "” ends before it starts. Write 4pm-8pm or 16:00-20:00.");
      out.push([s, e]);
    }
    return joinWindows(out);
  }
  function joinWindows(list) {
    const out = [];
    for (const [s, e] of list.slice().sort((a, b) => a[0] - b[0])) {
      const last = out[out.length - 1];
      if (last && s <= last[1]) last[1] = Math.max(last[1], e); else out.push([s, e]);
    }
    return out;
  }
  const windowsText = (list) => list.map(([s, e]) => clock(s) + " - " + clock(e)).join(", ");
  const fits = (free, day, s, e) => free[day].some((w) => w[0] <= s && e <= w[1]);

  /* "4.5" or "4:30" hours -> 270 minutes. */
  function parseHours(text, what) {
    const t = String(text).trim(), hm = /^(\d{1,3}):([0-5]\d)$/.exec(t);
    let min = NaN;
    if (hm) min = Number(hm[1]) * 60 + Number(hm[2]);
    else if (/^\d{1,3}(\.\d{1,2})?$/.test(t)) min = Math.round(Number(t) * 100) * 60 / 100;
    if (!Number.isInteger(min) || min <= 0 || min > 168 * 60) throw new Error(what + ": write hours as 4.5 or 4:30, more than 0 and at most 168.");
    return min;
  }

  /* ---- editing: every function returns a new state or throws a message for the user ---------- */
  const isId = (x) => Number.isInteger(x) && x > 0;
  function cleanName(state, kind, item) {
    const name = String(item.name == null ? "" : item.name).trim().replace(/\s+/g, " ");
    if (!name) throw new Error("Write a name for the " + kind + ".");
    if (name.length > 60) throw new Error("Keep the " + kind + " name to 60 characters.");
    if (state[LISTS[kind]].some((x) => x.id !== item.id && key(x.name) === key(name))) throw new Error("There is already a " + kind + " called “" + name + "”. Two entries for one " + kind + " would hide double bookings.");
    return name;
  }
  function count(x, what) {
    if (x === null || x === undefined || x === "") return null;
    const n = Number(x);
    if (!Number.isInteger(n) || n < 1 || n > 9999) throw new Error(what + " must be a whole number from 1 to 9999, or blank.");
    return n;
  }
  function cleanFree(free) {
    if (!Array.isArray(free) || free.length !== 7) throw new Error("Free times need one entry for each of the seven days.");
    return free.map((day) => {
      if (!Array.isArray(day) || day.some((w) => !Array.isArray(w) || w.length !== 2 || !w.every(Number.isInteger) || w[0] < 0 || w[1] > 1440 || w[1] <= w[0])) throw new Error("A free time range is not valid.");
      return joinWindows(day.map((w) => w.slice()));
    });
  }
  function minutes(x, what) {
    if (!Number.isInteger(x) || x <= 0 || x > 10080) throw new Error(what + " must be more than 0 and at most 168 hours.");
    return x;
  }
  const clean = {
    slot(state, x) {
      if (!Number.isInteger(x.start) || !Number.isInteger(x.end) || x.start < 0 || x.end > 1440) throw new Error("Fill in when the class starts and ends.");
      if (x.end <= x.start) throw new Error("The class ends before it starts. A class cannot run past midnight.");
      const days = WEEK.filter((d) => Array.isArray(x.days) && x.days.includes(d));
      if (!days.length) throw new Error("Tick at least one day for this class time.");
      if (state.slots.some((o) => o.id !== x.id && o.start === x.start && o.end === x.end)) throw new Error(span(x.start, x.end) + " is already in the list. Edit that one to change its days.");
      return { id: x.id, start: x.start, end: x.end, days };
    },
    room: (state, x) => ({ id: x.id, name: cleanName(state, "room", x), seats: count(x.seats, "Seats") }),
    subject: (state, x) => ({ id: x.id, name: cleanName(state, "subject", x) }),
    teacher(state, x) {
      const subjects = state.subjects.map((s) => s.id).filter((id) => Array.isArray(x.subjects) && x.subjects.includes(id));
      if (!subjects.length) throw new Error("Tick at least one subject this teacher takes.");
      return { id: x.id, name: cleanName(state, "teacher", x), subjects, free: cleanFree(x.free), target: minutes(x.target, "Weekly hours") };
    },
    batch: (state, x) => ({ id: x.id, name: cleanName(state, "batch", x), size: count(x.size, "Students"), free: cleanFree(x.free) }),
    course(state, x) {
      if (!find(state, "batch", x.batch)) throw new Error("Choose a batch.");
      if (!find(state, "subject", x.subject)) throw new Error("Choose a subject.");
      const teacher = x.teacher == null ? null : x.teacher;
      if (teacher !== null && !find(state, "teacher", teacher)) throw new Error("Choose a teacher from the list.");
      return { id: x.id, batch: x.batch, subject: x.subject, teacher, target: minutes(x.target, "Weekly hours") };
    },
    session(state, x) {
      if (!find(state, "course", x.course)) throw new Error("Choose the batch and subject.");
      const slot = find(state, "slot", x.slot);
      if (!slot || !WEEK.includes(x.day)) throw new Error("Choose a day and a class time.");
      if (x.room !== null && !find(state, "room", x.room)) throw new Error("Choose a room.");
      if (x.teacher !== null && !find(state, "teacher", x.teacher)) throw new Error("Choose a teacher.");
      return { id: x.id, course: x.course, day: x.day, slot: x.slot, room: x.room, teacher: x.teacher, pinned: x.pinned === true };
    },
  };

  function put(state, kind, item) {
    const isNew = !item.id, list = LISTS[kind];
    const row = clean[kind](state, isNew ? { ...item, id: state.next } : item);
    if (!isNew && !find(state, kind, item.id)) throw new Error("That " + kind + " is no longer there. It may have been removed in another tab.");
    // Refused here and not in clean(): removing teachers can leave two "any teacher" lines, and saved data must still open.
    const line = (c) => [c.batch, c.subject, c.teacher].join();
    if (kind === "course" && (isNew || line(find(state, kind, row.id)) !== line(row)) && state.courses.some((c) => c.id !== row.id && line(c) === line(row))) throw new Error("This batch already has a line for that subject and teacher. Edit that line.");
    return { ...state, next: state.next + (isNew ? 1 : 0), [list]: isNew ? state[list].concat(row) : state[list].map((x) => (x.id === row.id ? row : x)) };
  }

  /* What removing something does to the rest, in words, for the confirm box. "" = nothing else changes. */
  function removalEffect(state, kind, id) {
    const courses = state.courses.filter((c) => (kind === "batch" && c.batch === id) || (kind === "course" && c.id === id));
    const gone = state.sessions.filter((s) => (kind === "slot" && s.slot === id) || courses.some((c) => c.id === s.course)).length;
    const left = state.sessions.filter((s) => (kind === "room" && s.room === id) || (kind === "teacher" && s.teacher === id)).length;
    const named = kind === "teacher" ? state.courses.filter((c) => c.teacher === id).length : 0;
    const say = [];
    if (kind === "batch" && courses.length) say.push(courses.length + " weekly-hours line(s) will be removed.");
    if (gone) say.push(gone + " class(es) will come off the timetable.");
    if (left) say.push(left + " class(es) will stay on the timetable with no " + kind + " and be shown as a problem.");
    if (named) say.push(named + " weekly-hours line(s) that name this teacher will change to “any teacher”.");
    return say.join(" ");
  }
  function remove(state, kind, id) {
    if (kind === "subject" && state.courses.some((c) => c.subject === id)) throw new Error("This subject is used in the weekly hours. Remove those lines first.");
    const s = { ...state, [LISTS[kind]]: state[LISTS[kind]].filter((x) => x.id !== id) };
    if (kind === "subject") s.teachers = s.teachers.map((t) => ({ ...t, subjects: t.subjects.filter((x) => x !== id) }));
    if (kind === "batch") s.courses = s.courses.filter((c) => c.batch !== id);
    if (kind === "teacher") s.courses = s.courses.map((c) => (c.teacher === id ? { ...c, teacher: null } : c));
    if (kind === "room" || kind === "teacher") s.sessions = s.sessions.map((x) => (x[kind] === id ? { ...x, [kind]: null } : x));
    if (kind === "slot") s.sessions = s.sessions.filter((x) => x.slot !== id);
    if (kind === "batch" || kind === "course") s.sessions = s.sessions.filter((x) => s.courses.some((c) => c.id === x.course));
    return s;
  }

  /* Reads saved or imported text. Everything goes through the same checks as the forms. */
  function parseState(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error("This is not a timetable file (it is not readable JSON)."); }
    if (!raw || raw.v !== 1 || !Object.values(LISTS).every((l) => Array.isArray(raw[l]))) throw new Error("This is not a file saved by this tool.");
    let s = { ...empty(), centre: String(raw.centre || "").slice(0, 80) };
    const seen = new Set();
    for (const [kind, list] of Object.entries(LISTS)) {
      for (const x of raw[list]) {
        if (!x || !isId(x.id) || seen.has(x.id)) throw new Error("The file has a damaged " + kind + " entry.");
        seen.add(x.id);
        // A teacher whose only subject was removed is a state the forms can reach, so it must load.
        const lone = kind === "teacher" && Array.isArray(x.subjects) && !x.subjects.length;
        s = { ...s, [list]: s[list].concat(lone ? { ...x, subjects: [], name: cleanName(s, kind, x), free: cleanFree(x.free), target: minutes(x.target, "Weekly hours") } : clean[kind](s, x)) };
      }
    }
    for (const [k, p] of Object.entries(raw.published || {})) {
      if (/^(batch|room|teacher):\d+$/.test(k) && p && typeof p.sig === "string" && typeof p.name === "string" && Number.isFinite(p.at)) s.published[k] = { sig: p.sig, name: p.name, at: p.at };
    }
    // A removed batch may still have a sheet out: its id must not go to a new one.
    s.next = Math.max(0, ...seen, ...Object.keys(s.published).map((k) => Number(k.split(":")[1])).filter(Number.isSafeInteger)) + 1;
    return s;
  }

  /* ---- the checker --------------------------------------------------------------------------- */
  const where = (state, s) => { const t = find(state, "slot", s.slot); return DAYS[s.day] + " " + span(t.start, t.end); };
  function label(state, s) {
    const c = find(state, "course", s.course);
    return nameOf(state, "batch", c.batch) + " " + nameOf(state, "subject", c.subject);
  }

  /* What is wrong with one class on its own. */
  function alone(state, s) {
    const out = [], say = (kind, text) => out.push({ kind, sessions: [s.id], text: label(state, s) + ", " + where(state, s) + ": " + text });
    const c = find(state, "course", s.course), slot = find(state, "slot", s.slot), batch = find(state, "batch", c.batch);
    const t = find(state, "teacher", s.teacher), r = find(state, "room", s.room);
    if (!slot.days.includes(s.day)) say("day", "this class time does not run on " + DAYS[s.day] + ".");
    if (!fits(batch.free, s.day, slot.start, slot.end)) say("batch-time", batch.name + " cannot attend then.");
    if (!t) say("no-teacher", "no teacher.");
    else {
      if (!fits(t.free, s.day, slot.start, slot.end)) say("teacher-time", t.name + " is not available then.");
      if (!t.subjects.includes(c.subject)) say("teacher-subject", t.name + " is not listed for " + nameOf(state, "subject", c.subject) + ".");
      if (c.teacher !== null && c.teacher !== t.id) say("teacher-named", "the weekly hours name " + nameOf(state, "teacher", c.teacher) + ", but this class has " + t.name + ".");
    }
    if (!r) say("no-room", "no room.");
    else if (r.seats !== null && batch.size !== null && batch.size > r.seats) say("seats", batch.name + " has " + batch.size + " students and " + r.name + " seats " + r.seats + ".");
    return out;
  }

  /* What is wrong between two classes. Compares real start and end times, not the class-time entry,
   * because two different entries (4:00-5:30 and 5:00-6:00) can overlap. */
  function between(state, a, b) {
    if (a.day !== b.day) return [];
    const sa = find(state, "slot", a.slot), sb = find(state, "slot", b.slot);
    if (sa.start >= sb.end || sb.start >= sa.end) return [];
    const out = [], ba = find(state, "course", a.course).batch, bb = find(state, "course", b.course).batch;
    const both = " (" + label(state, a) + ", " + span(sa.start, sa.end) + "; " + label(state, b) + ", " + span(sb.start, sb.end) + ").";
    const say = (kind, text) => out.push({ kind, sessions: [a.id, b.id], text: DAYS[a.day] + ": " + text + both });
    if (a.teacher !== null && a.teacher === b.teacher) say("teacher", nameOf(state, "teacher", a.teacher) + " is in two classes at once");
    if (a.room !== null && a.room === b.room) say("room", nameOf(state, "room", a.room) + " is booked twice at once");
    if (ba === bb) say("batch", nameOf(state, "batch", ba) + " has two classes at once");
    return out;
  }
  const problemsFor = (state, s) => alone(state, s).concat(...state.sessions.filter((o) => o.id !== s.id).map((o) => between(state, s, o)));

  const length = (state, s) => { const t = find(state, "slot", s.slot); return t.end - t.start; };

  function check(state) {
    const problems = [], all = state.sessions;
    all.forEach((s, i) => {
      problems.push(...alone(state, s));
      for (let j = i + 1; j < all.length; j++) problems.push(...between(state, s, all[j]));
    });
    const courses = state.courses.map((c) => {
      const placed = sum(all.filter((s) => s.course === c.id), (s) => length(state, s));
      return { id: c.id, name: nameOf(state, "batch", c.batch) + " " + nameOf(state, "subject", c.subject), batch: c.batch, target: c.target, placed, short: Math.max(0, c.target - placed), over: Math.max(0, placed - c.target) };
    });
    const loads = state.teachers.map((t) => {
      const mine = all.filter((s) => s.teacher === t.id), placed = sum(mine, (s) => length(state, s));
      const waiting = sum(state.courses.filter((c) => c.teacher === t.id), (c) => courses.find((x) => x.id === c.id).short);
      return { id: t.id, name: t.name, target: t.target, placed, waiting, days: new Set(mine.map((s) => s.day)).size, share: Math.round((placed * 100) / t.target), over: Math.max(0, placed - t.target) };
    });
    const unchecked = [];
    const seats = state.rooms.filter((r) => r.seats === null).length, sizes = state.batches.filter((b) => b.size === null).length;
    if (seats) unchecked.push(seats + " room(s) have no seat count, so nobody has checked whether a batch fits in them.");
    if (sizes) unchecked.push(sizes + " batch(es) have no student count, so nobody has checked whether they fit their room.");
    state.teachers.forEach((a, i) => state.teachers.slice(i + 1).forEach((b) => {
      const x = key(a.name).split(/[ .]+/).filter(Boolean), y = key(b.name).split(/[ .]+/).filter(Boolean);
      const same = (v, w) => v === w || ((v.length === 1 || w.length === 1) && v[0] === w[0]); // "A. Rao" may be "Asha Rao"
      if (x.every((w) => y.some((v) => same(v, w))) || y.every((w) => x.some((v) => same(v, w)))) unchecked.push("“" + a.name + "” and “" + b.name + "” are treated as two people. If they are one person, double bookings between them are not found.");
    }));
    for (const [list, kind] of [["rooms", "room"], ["batches", "batch"]]) state[list].forEach((a, i) => state[list].slice(i + 1).forEach((b) => {
      const bare = (x) => key(x.name).replace(/[^\p{L}\p{M}\p{N}]/gu, "");
      if (bare(a) === bare(b)) unchecked.push("“" + a.name + "” and “" + b.name + "” are treated as two. If they are one " + kind + ", double bookings between them are not found.");
    }));
    unchecked.push("Students who belong to two batches, holidays, leave and one-off changes are never checked.");
    return { problems, courses, loads, unchecked, classes: all.length, target: sum(courses, (c) => c.target), short: sum(courses, (c) => c.short), over: sum(courses, (c) => c.over) };
  }

  /* The one line at the top of the page. "ok" needs all three: no clash, every hour placed, nobody over. */
  function headline(r) {
    if (!r.courses.length) return { level: "none", text: "No weekly hours entered yet, so there is nothing to check." };
    const loaded = r.loads.filter((l) => l.over).length, say = [];
    if (r.problems.length) say.push(r.problems.length + (r.problems.length === 1 ? " problem" : " problems") + " in the timetable.");
    if (r.short) say.push(hours(r.short) + " of the " + hours(r.target) + " a week " + (r.classes ? "is not on the timetable" : "is planned, and none of it is on the timetable yet") + ".");
    if (r.over) say.push(hours(r.over) + " more than the weekly hours is on the timetable.");
    if (loaded) say.push(loaded + " teacher(s) are over their weekly hours.");
    if (!say.length) return { level: "ok", text: "No clashes found, and all " + hours(r.target) + " a week are on the timetable." + (r.unchecked.length > 1 ? " Some things could not be checked: read “Not checked” on tab 4." : "") };
    if (!r.problems.length && r.classes) say.unshift("No clashes in the classes placed so far.");
    return { level: r.problems.length ? "bad" : "warn", text: say.join(" ") };
  }

  /* ---- what can never work as entered -------------------------------------------------------- */
  function placesOf(state) {
    return state.slots.flatMap((t) => t.days.map((day) => ({ day, slot: t.id, start: t.start, end: t.end, len: t.end - t.start })));
  }
  /* The most minutes one person or room can use out of a list of places that may overlap. Exact. */
  function mostMinutes(places) {
    return sum(WEEK, (day) => {
      const list = places.filter((p) => p.day === day).sort((a, b) => a.end - b.end), best = [0];
      list.forEach((p, i) => {
        let j = i;
        while (j > 0 && list[j - 1].end > p.start) j--;
        best.push(Math.max(best[i], best[j] + p.len));
      });
      return best[list.length];
    });
  }
  /* reach[m] is true when m minutes can be made up from classes of these lengths. */
  function reachable(max, lens) {
    const reach = new Uint8Array(max + 1);
    reach[0] = 1;
    for (let m = 1; m <= max; m++) reach[m] = lens.some((l) => l <= m && reach[m - l]) ? 1 : 0;
    return reach;
  }
  const teachersFor = (state, c) => state.teachers.filter((t) => t.subjects.includes(c.subject) && (c.teacher === null || c.teacher === t.id));

  /* Each line is a proof, not a guess: no timetable can meet the hours until the entry changes. */
  function impossible(state) {
    const out = [], places = placesOf(state);
    const open = (free) => places.filter((p) => fits(free, p.day, p.start, p.end));
    if (!state.courses.length) return out;
    if (!places.length) return ["No class times are entered."];
    if (!state.rooms.length) return ["No rooms are entered."];
    for (const c of state.courses) {
      const batch = find(state, "batch", c.batch), subject = nameOf(state, "subject", c.subject), who = batch.name + " " + subject + " (" + hours(c.target) + " a week): ";
      const staff = teachersFor(state, c), mine = open(batch.free);
      if (!mine.length) { out.push(who + "no class time fits the times this batch can attend."); continue; }
      if (!staff.length) { out.push(who + (c.teacher === null ? "no teacher is listed for " + subject + "." : nameOf(state, "teacher", c.teacher) + " is not listed for " + subject + ".")); continue; }
      // Over all its teachers together: a line can be split between them by hand.
      const most = mostMinutes(mine.filter((p) => staff.some((t) => fits(t.free, p.day, p.start, p.end))));
      if (most < c.target) out.push(who + "the batch and " + (staff.length === 1 ? staff[0].name : "its teachers") + " are free together for " + (most ? "at most " + hours(most) + " of class time." : "no class time at all."));
      else {
        const lens = [...new Set(mine.map((p) => p.len))], reach = reachable(c.target + 1440, lens);
        if (!reach[c.target]) {
          let lo = c.target, hi = c.target;
          while (!reach[lo]) lo--;
          while (!reach[hi]) hi++;
          out.push(who + "classes of " + lens.sort((a, b) => a - b).map(hours).join(" or ") + " cannot add up to that. The nearest are " + (lo ? hours(lo) + " and " : "") + hours(hi) + ".");
        }
      }
      if (batch.size !== null && !state.rooms.some((r) => r.seats === null || r.seats >= batch.size)) out.push(who + "no room seats " + batch.size + " students.");
    }
    for (const b of state.batches) {
      const need = sum(state.courses.filter((c) => c.batch === b.id), (c) => c.target), most = mostMinutes(open(b.free));
      if (most && need > most) out.push(b.name + " needs " + hours(need) + " a week but can attend at most " + hours(most) + " of class time.");
    }
    for (const t of state.teachers) {
      const need = sum(state.courses.filter((c) => c.teacher === t.id), (c) => c.target), most = mostMinutes(open(t.free));
      if (need > t.target) out.push(t.name + " is named for " + hours(need) + " a week, over the weekly hours of " + hours(t.target) + ".");
      if (need > most) out.push(t.name + " is named for " + hours(need) + " a week but is available for at most " + hours(most) + " of class time.");
    }
    for (const s of state.subjects) {
      const lines = state.courses.filter((c) => c.subject === s.id), need = sum(lines, (c) => c.target);
      const staff = state.teachers.filter((t) => t.subjects.includes(s.id) || lines.some((c) => c.teacher === t.id)), have = sum(staff, (t) => Math.min(t.target, mostMinutes(open(t.free))));
      if (staff.length && need > have) out.push(s.name + " needs " + hours(need) + " a week but its teachers can give at most " + hours(have) + " between them.");
    }
    for (const size of [...new Set(state.batches.map((b) => b.size || 0).concat(0))].sort((a, b) => a - b)) {
      const group = state.batches.filter((b) => (b.size || 0) >= size), rooms = state.rooms.filter((r) => r.seats === null || r.seats >= size).length;
      const need = sum(state.courses.filter((c) => group.some((b) => b.id === c.batch)), (c) => c.target);
      const have = rooms * mostMinutes(places.filter((p) => group.some((b) => fits(b.free, p.day, p.start, p.end))));
      if (rooms && have && need > have) { out.push((size ? "Batches of " + size + " or more need " : "All batches together need ") + hours(need) + " of room time a week, but the " + rooms + " room(s) that fit them give at most " + hours(have) + " while those batches can attend."); break; }
    }
    return out;
  }

  /* Why a line is still short, counted against the timetable as it stands now. */
  function whyShort(state, courseId) {
    const c = find(state, "course", courseId), batch = find(state, "batch", c.batch), staff = teachersFor(state, c), r = check(state);
    const placed = r.courses.find((x) => x.id === c.id);
    const shared = (t) => placesOf(state).filter((p) => fits(batch.free, p.day, p.start, p.end) && fits(t.free, p.day, p.start, p.end));
    const lines = staff.map((t) => {
      const both = shared(t);
      const n = { batch: 0, teacher: 0, room: 0, long: 0, open: 0 }, load = r.loads.find((l) => l.id === t.id);
      for (const p of both) {
        const probes = (state.rooms.length ? state.rooms : [{ id: null }]).map((room) => problemsFor(state, { id: 0, course: c.id, day: p.day, slot: p.slot, room: room.id, teacher: t.id }).map((x) => x.kind));
        if (probes.every((k) => k.includes("batch"))) n.batch++;
        else if (probes.every((k) => k.includes("teacher"))) n.teacher++;
        else if (probes.every((k) => k.length)) n.room++;
        else if (p.len > placed.short || p.len > t.target - load.placed) n.long++;
        else n.open++;
      }
      return t.name + ": free together at " + both.length + " class time(s)" + (both.length ? "; batch busy at " + n.batch + ", teacher busy at " + n.teacher + ", no room at " + n.room + ", too long for the hours left at " + n.long + ", still open " + n.open : "") + ".";
    });
    if (staff.length > 1 && staff.every((t) => Math.min(t.target, mostMinutes(shared(t))) < c.target)) lines.unshift("No one teacher can give all " + hours(c.target) + ", and building never splits a line. Add a second line and name a teacher on each, or add the classes by hand.");
    return lines.length ? lines : ["No teacher is listed for " + nameOf(state, "subject", c.subject) + "."];
  }

  /* Every day, time and room where this class would cause no problem, best-fitting room first. */
  function freePlaces(state, s) {
    const rooms = state.rooms.slice().sort((a, b) => (a.seats || 1e5) - (b.seats || 1e5));
    return placesOf(state).sort((a, b) => a.day - b.day || a.start - b.start).flatMap((p) => {
      const room = rooms.find((r) => !problemsFor(state, { ...s, day: p.day, slot: p.slot, room: r.id }).length);
      return room && !(p.day === s.day && p.slot === s.slot && room.id === s.room) ? [{ day: p.day, slot: p.slot, room: room.id, text: DAYS[p.day] + " " + span(p.start, p.end) + ", " + room.name }] : [];
    });
  }

  /* ---- published sheets ----------------------------------------------------------------------- */
  function sheet(state, kind, id, report) {
    const mine = state.sessions.filter((s) => (kind === "batch" ? find(state, "course", s.course).batch : s[kind]) === id);
    const days = WEEK.filter((d) => state.slots.some((t) => t.days.includes(d)) || mine.some((s) => s.day === d)).map((day) => ({
      day,
      items: mine.filter((s) => s.day === day).map((s) => {
        const c = find(state, "course", s.course), t = find(state, "slot", s.slot);
        const parts = { batch: nameOf(state, "batch", c.batch), teacher: s.teacher === null ? "No teacher yet" : nameOf(state, "teacher", s.teacher), room: s.room === null ? "No room yet" : nameOf(state, "room", s.room) };
        return { id: s.id, pinned: s.pinned, start: t.start, end: t.end, when: span(t.start, t.end), subject: nameOf(state, "subject", c.subject), rest: ["batch", "teacher", "room"].filter((k) => k !== kind).map((k) => parts[k]), bad: report.problems.some((p) => p.sessions.includes(s.id)) };
      }).sort((a, b) => a.start - b.start || a.id - b.id),
    }));
    const name = nameOf(state, kind, id);
    return {
      kind, id, name, days, total: sum(mine, (s) => length(state, s)),
      draft: report.problems.length, // any clash anywhere: fixing it can move this sheet's classes too
      short: kind === "batch" ? report.courses.filter((c) => c.batch === id && c.short).map((c) => c.name.slice(name.length + 1) + ": " + hours(c.short) + " a week not placed yet") : [],
      sig: JSON.stringify([name, days.filter((d) => d.items.length).map((d) => [d.day, d.items.map((i) => [i.when, i.subject, i.rest])])]),
    };
  }
  const markPublished = (state, sheets, at) => ({ ...state, published: { ...state.published, ...Object.fromEntries(sheets.map((s) => [s.kind + ":" + s.id, { sig: s.sig, name: s.name, at }])) } });
  /* Sheets that were printed or downloaded and no longer match the timetable. */
  function outdated(state, report) {
    return Object.entries(state.published).flatMap(([k, p]) => {
      const [kind, id] = k.split(":");
      if (!find(state, kind, Number(id))) return [{ kind, id: Number(id), name: p.name, at: p.at, gone: true }];
      return sheet(state, kind, Number(id), report).sig === p.sig ? [] : [{ kind, id: Number(id), name: p.name, at: p.at, gone: false }];
    });
  }

  return { DAYS, WEEK, empty, find, nameOf, sum, clock, span, hours, parseTime, parseWindows, windowsText, parseHours, fits, put, remove, removalEffect, parseState, problemsFor, check, headline, placesOf, mostMinutes, reachable, teachersFor, impossible, whyShort, freePlaces, sheet, markPublished, outdated };
});

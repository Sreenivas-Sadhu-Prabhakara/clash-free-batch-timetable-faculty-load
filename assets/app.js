/* The page: forms, storage and rendering. All judgement is in timetable.js and build.js.
 * Text from the user only ever goes in through textContent (h() below), never as HTML. */
(function () {
  "use strict";
  const T = window.Timetable, B = window.Builder, KEY = "omsme-clash-free-timetable/v1";
  const $ = (id) => document.getElementById(id);

  function h(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") n.className = v; else if (k === "on") n.addEventListener("click", v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.flat().filter((x) => x != null && x !== false));
    return n;
  }
  const bullets = (items) => h("ul", {}, items.map((t) => h("li", {}, t)));
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  const stamp = (at) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  /* ---- state and storage --------------------------------------------------------------------- */
  let state = T.empty(), undo = [], editing = {}, report = T.check(state);

  function notice(text, extra) { $("notice").replaceChildren(...(text ? [h("div", { class: "note bad" }, text, extra)] : [])); }
  function read() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
      state = raw ? T.parseState(raw) : T.empty();
      notice("");
    } catch (e) {
      state = T.empty();
      if (raw === null) notice("This browser does not allow saving, so everything you enter is lost when you close the page. Save a backup file from the last tab.");
      else {
        // Keep the unreadable text: the next save would overwrite the only copy.
        try { localStorage.setItem(KEY + "-unreadable", raw); } catch (e2) { /* the button below still has it */ }
        notice("The saved timetable could not be opened: " + e.message + " The page has started empty. ", h("button", { type: "button", class: "btn ghost small", on: () => save("timetable-unreadable.json", raw, "application/json") }, "Download the unreadable copy"));
      }
    }
  }
  function store() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch (e) {
      notice("NOT SAVED. This browser refused to store the last change, and it will be lost when you close the page. Save a backup file from the last tab.");
      return false;
    }
  }
  function commit(next, whole) {
    undo.push({ state, whole });
    if (undo.length > 30) undo.shift();
    state = next;
    store();
    render();
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    read();
    undo = [];
    if ($("editor").open) $("editor").close();
    render();
    if (!$("notice").firstChild) notice("The timetable was changed in another tab of this browser. This page now shows that version.");
  });
  $("undo").addEventListener("click", () => {
    if (!undo.length) return;
    const back = undo.pop();
    // What was handed out stays handed out, and a used id is never given to something else.
    state = back.whole ? back.state : { ...back.state, published: state.published, centre: state.centre, next: state.next };
    store();
    render();
  });

  function save(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type })), a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /* ---- form parts ------------------------------------------------------------------------------ */
  const ticks = (box, items, on) => box.replaceChildren(...items.map(([id, name]) => {
    const i = h("input", { type: "checkbox", value: id });
    i.checked = on.includes(id);
    return h("label", { class: "tick" }, i, name);
  }));
  const ticked = (box) => [...box.querySelectorAll("input:checked")].map((i) => Number(i.value));
  function options(sel, items, keep) {
    const was = keep === undefined ? sel.value : String(keep === null ? "" : keep);
    sel.replaceChildren(...items.map(([value, text]) => new Option(text, value)));
    sel.value = items.some(([v]) => String(v) === was) ? was : String(items.length ? items[0][0] : "");
  }
  const named = (list) => state[list].map((x) => [x.id, x.name]);
  const slotNames = () => state.slots.slice().sort((a, b) => a.start - b.start || a.end - b.end).map((s) => [s.id, T.span(s.start, s.end)]);
  const idOf = (sel) => (sel.value === "" ? null : Number(sel.value));

  /* Seven text boxes. Under each: what was understood, and whether any class time fits it. */
  const freeBoxes = {};
  document.querySelectorAll("[data-free]").forEach((box) => {
    const kind = box.dataset.free, rows = T.DAYS.map((day, d) => {
      const id = kind + "-free-" + d, input = h("input", { type: "text", id, autocomplete: "off", placeholder: d ? "" : "e.g. 7am-9am, 4pm-8pm", "aria-describedby": id + "-heard" });
      const heard = h("span", { class: "heard", id: id + "-heard" });
      input.addEventListener("input", () => hear(input, heard, d));
      box.append(h("div", { class: "freerow" }, h("label", { for: id }, day), input, heard));
      return { input, heard };
    });
    box.append(h("button", { type: "button", class: "btn ghost small", on: () => { rows.forEach((r, d) => { r.input.value = rows[0].input.value; hear(r.input, r.heard, d); }); } }, "Copy Monday to every day"));
    freeBoxes[kind] = {
      set: (free) => rows.forEach((r, d) => { r.input.value = free ? T.windowsText(free[d]) : ""; hear(r.input, r.heard, d); }),
      get: () => rows.map((r, d) => { try { return T.parseWindows(r.input.value); } catch (e) { r.input.focus(); throw new Error(T.DAYS[d] + ": " + e.message); } }),
      refresh: () => rows.forEach((r, d) => hear(r.input, r.heard, d)),
    };
  });
  function hear(input, heard, day) {
    let text = "", bad = false;
    try {
      const w = T.parseWindows(input.value), slots = state.slots.filter((s) => s.days.includes(day));
      if (w.length) {
        const n = slots.filter((s) => w.some(([a, b]) => a <= s.start && s.end <= b)).length;
        text = w.map(([a, b]) => T.span(a, b)).join(", ") + (state.slots.length ? " · " + (n ? plural(n, "class time fits", "class times fit") : "no class time fits this day") : "");
        bad = state.slots.length > 0 && !n;
      }
    } catch (e) { text = e.message; bad = true; }
    heard.textContent = text;
    heard.classList.toggle("bad", bad);
    input.setAttribute("aria-invalid", bad);
  }
  function clockValue(id) {
    const m = /^(\d\d):(\d\d)/.exec($(id).value);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  }
  const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  const plainHours = (min) => (min % 60 ? Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0") : String(min / 60));

  /* read: form -> item (may throw a message). fill: item or null -> form. */
  const forms = {
    slot: {
      read: () => { const start = clockValue("slot-start"), e = clockValue("slot-end"); return { start, end: e === 0 ? 1440 : e, days: ticked($("slot-days")) }; },
      fill(x) {
        $("slot-start").value = x ? hhmm(x.start) : ""; $("slot-end").value = x ? hhmm(x.end % 1440) : "";
        if (x || !$("slot-days").firstChild) ticks($("slot-days"), T.DAYS.map((n, d) => [d, n.slice(0, 3)]), x ? x.days : [0, 1, 2, 3, 4, 5]);
      },
    },
    room: { read: () => ({ name: $("room-name").value, seats: number("room-seats", "Seats") }), fill(x) { $("room-name").value = x ? x.name : ""; $("room-seats").value = x && x.seats !== null ? x.seats : ""; } },
    subject: { read: () => ({ name: $("subject-name").value }), fill(x) { $("subject-name").value = x ? x.name : ""; } },
    teacher: {
      read: () => ({ name: $("teacher-name").value, target: T.parseHours($("teacher-target").value, "Weekly hours"), subjects: ticked($("teacher-subjects")), free: freeBoxes.teacher.get() }),
      fill(x) { $("teacher-name").value = x ? x.name : ""; $("teacher-target").value = x ? plainHours(x.target) : ""; ticks($("teacher-subjects"), named("subjects"), x ? x.subjects : []); freeBoxes.teacher.set(x && x.free); },
    },
    batch: {
      read: () => ({ name: $("batch-name").value, size: number("batch-size", "Students"), free: freeBoxes.batch.get() }),
      fill(x) { $("batch-name").value = x ? x.name : ""; $("batch-size").value = x && x.size !== null ? x.size : ""; freeBoxes.batch.set(x && x.free); },
    },
    course: {
      read: () => ({ batch: idOf($("course-batch")), subject: idOf($("course-subject")), target: T.parseHours($("course-target").value, "Hours a week"), teacher: idOf($("course-teacher")) }),
      fill(x) { if (x) { $("course-batch").value = x.batch; $("course-subject").value = x.subject; courseTeachers(x.teacher); } $("course-target").value = x ? plainHours(x.target) : ""; },
    },
  };
  /* A number box hands back "" for text it cannot read; say so instead of saving it as blank. */
  function number(id, what) {
    if ($(id).validity.badInput) throw new Error(what + " must be a whole number, or blank.");
    return $(id).value;
  }
  function courseTeachers(keep) {
    const subject = idOf($("course-subject"));
    options($("course-teacher"), [["", "Any teacher who takes it"]].concat(state.teachers.filter((t) => t.subjects.includes(subject) || t.id === keep).map((t) => [t.id, t.name])), keep);
  }
  $("course-subject").addEventListener("change", () => courseTeachers());

  const addText = {};
  function edit(kind, id) {
    const form = $("f-" + kind), x = id ? T.find(state, kind, id) : null, submit = form.querySelector("[type=submit]");
    addText[kind] = addText[kind] || submit.textContent;
    editing[kind] = x ? id : null;
    forms[kind].fill(x);
    submit.textContent = x ? "Save changes" : addText[kind];
    form.querySelector("[data-cancel]").hidden = !x;
    form.querySelector(".error").textContent = "";
    if (x) { form.scrollIntoView({ block: "center" }); form.querySelector("input, select").focus({ preventScroll: true }); }
  }
  for (const kind of Object.keys(forms)) {
    const form = $("f-" + kind);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const next = T.put(state, kind, { ...forms[kind].read(), id: editing[kind] || undefined });
        commit(next);
        edit(kind, null);
        form.querySelector("input, select").focus();
      } catch (err) { form.querySelector(".error").textContent = err.message; }
    });
    form.querySelector("[data-cancel]").addEventListener("click", () => edit(kind, null));
  }

  function removeItem(kind, id, name) {
    const effect = T.removalEffect(state, kind, id);
    if (effect && !window.confirm("Remove " + name + "?\n\n" + effect)) return;
    try {
      const next = T.remove(state, kind, id);
      if (editing[kind] === id) edit(kind, null);
      commit(next);
    } catch (e) { window.alert(e.message); }
  }

  /* ---- lists ------------------------------------------------------------------------------------ */
  function list(kind, rows, none) {
    $("list-" + kind).replaceChildren(...(rows.length ? rows.map(({ id, name, meta, more }) => h("li", {},
      h("span", { class: "what" }, h("strong", {}, name), h("span", { class: "meta" }, meta)),
      h("button", { type: "button", class: "btn ghost small", "aria-label": "Edit " + name, on: () => edit(kind, id) }, "Edit"),
      h("button", { type: "button", class: "btn ghost small", "aria-label": "Remove " + name, on: () => removeItem(kind, id, name) }, "Remove"), more)) : [h("li", { class: "empty" }, none)]));
  }
  const dayList = (days) => days.map((d) => T.DAYS[d].slice(0, 3)).join(", ");
  /* Days with the same free times are named together: "Mon, Tue, Wed 4:00 pm – 8:00 pm". */
  function freeText(free) {
    const same = new Map();
    for (const d of T.WEEK) if (free[d].length) { const t = free[d].map(([s, e]) => T.span(s, e)).join(", "); same.set(t, (same.get(t) || []).concat(d)); }
    return [...same].map(([t, days]) => dayList(days) + " " + t).join(" · ") || "no free time entered";
  }

  function renderLists() {
    list("slot", state.slots.slice().sort((a, b) => a.start - b.start || a.end - b.end).map((s) => ({ id: s.id, name: T.span(s.start, s.end), meta: T.hours(s.end - s.start) + " · " + dayList(s.days) })), "No class times yet.");
    list("room", state.rooms.map((r) => ({ id: r.id, name: r.name, meta: r.seats === null ? "seats not entered" : plural(r.seats, "seat", "seats") })), "No rooms yet.");
    list("subject", state.subjects.map((s) => ({ id: s.id, name: s.name, meta: plural(state.teachers.filter((t) => t.subjects.includes(s.id)).length, "teacher", "teachers") })), "No subjects yet.");
    list("teacher", state.teachers.map((t) => ({ id: t.id, name: t.name, meta: T.hours(t.target) + " a week · " + (t.subjects.map((s) => T.nameOf(state, "subject", s)).join(", ") || "no subject") + " · " + freeText(t.free) })), state.subjects.length ? "No teachers yet." : "Add the subjects on the first tab, then the teachers here.");
    list("batch", state.batches.map((b) => ({ id: b.id, name: b.name, meta: (b.size === null ? "student count not entered" : plural(b.size, "student", "students")) + " · " + freeText(b.free) })), "No batches yet.");
    list("course", report.courses.slice().sort((a, b) => a.batch - b.batch).map((r) => {
      const c = T.find(state, "course", r.id);
      return { id: r.id, name: r.name, meta: T.hours(r.target) + " a week · " + (c.teacher === null ? "any teacher" : T.nameOf(state, "teacher", c.teacher)) + " · " + T.hours(r.placed) + " on the timetable" };
    }), state.batches.length && state.subjects.length ? "No weekly hours yet." : "Add a batch and a subject first.");
  }

  /* ---- timetable -------------------------------------------------------------------------------- */
  function week(sheet, onOpen) {
    return h("div", { class: "week" }, sheet.days.map((d) => h("section", {}, h(onOpen ? "h3" : "h4", {}, T.DAYS[d.day]), d.items.length
      ? h("ul", {}, d.items.map((i) => h("li", {}, h(onOpen ? "button" : "div", { class: "klass" + (i.bad ? " isbad" : ""), type: onOpen ? "button" : null, on: onOpen ? () => onOpen(i.id) : () => {} },
        h("span", {}, i.when), h("strong", {}, i.subject), i.rest.map((r) => h("span", {}, r)), i.bad && h("span", { class: "bad" }, "Problem"), onOpen && i.pinned && h("span", {}, "Pinned")))))
      : h("p", { class: "off" }, "No class"))));
  }
  const KINDS = { batch: "batches", room: "rooms", teacher: "teachers" };

  function renderWeek() {
    const kind = $("view-kind").value;
    options($("view-id"), named(KINDS[kind]).length ? named(KINDS[kind]) : [["", "None entered yet"]]);
    const id = idOf($("view-id"));
    $("view-week").replaceChildren(id ? week(T.sheet(state, kind, id, report), openEditor) : h("p", { class: "fine" }, "Nothing to show yet."));
    $("build").disabled = $("repair").disabled = $("add-class").disabled = !state.courses.length || !state.slots.length;

    const never = T.impossible(state), short = report.courses.filter((c) => c.short), over = report.courses.filter((c) => c.over), loaded = report.loads.filter((l) => l.over);
    const box = (cls, title, body) => h("div", { class: "note" + cls }, h("strong", {}, title), body);
    $("findings").replaceChildren(...[
      report.problems.length && box(" bad", plural(report.problems.length, "problem", "problems"), h("ul", {}, report.problems.map((p) => h("li", {}, p.text + " ", p.sessions.map((id2, n) => h("button", { type: "button", class: "btn ghost small", on: () => openEditor(id2) }, p.sessions.length > 1 ? "Open class " + (n + 1) : "Open class")))))),
      never.length && box(" bad", "Cannot be met as entered", bullets(never)),
      short.length && box("", "Hours not on the timetable", h("ul", {}, short.map((c) => {
        const why = h("details", {}, h("summary", {}, "Why?"));
        why.addEventListener("toggle", () => { if (why.open && why.children.length === 1) why.append(bullets(T.whyShort(state, c.id))); });
        return h("li", {}, c.name + ": " + T.hours(c.short) + " of " + T.hours(c.target) + " missing.", why);
      }))),
      over.length && box("", "More than the weekly hours", bullets(over.map((c) => c.name + ": " + T.hours(c.over) + " over."))),
      loaded.length && box("", "Teachers over their weekly hours", bullets(loaded.map((l) => l.name + ": " + T.hours(l.placed) + ", " + T.hours(l.over) + " over."))),
      report.courses.length && box("", "Not checked", bullets(report.unchecked)),
    ].filter(Boolean));
  }
  $("view-kind").addEventListener("change", renderWeek);
  $("view-id").addEventListener("change", renderWeek);

  function runBuild(mode) {
    const loose = state.sessions.filter((s) => !s.pinned).length;
    if (mode === "scratch" && loose && !window.confirm("Building plans the week again and replaces " + plural(loose, "class that is", "classes that are") + " not pinned. Undo brings the old week back.")) return;
    $("build-note").textContent = "Building…";
    $("build").disabled = $("repair").disabled = true;
    setTimeout(() => { // lets the browser paint "Building…" first
      const r = B.build(state, { mode, seed: Date.now(), ms: 5000 });
      commit(r.state);
      $("build-note").textContent = "Kept " + r.kept + ", took out " + r.dropped + ", placed " + r.added + "." +
        (report.short && !T.impossible(state).length ? " Some hours did not fit. That does not prove they cannot: build again, or give a teacher, batch or room more time." : "");
    }, 30);
  }
  $("build").addEventListener("click", () => runBuild("scratch"));
  $("repair").addEventListener("click", () => runBuild("repair"));

  /* ---- editing one class ------------------------------------------------------------------------ */
  let editId = 0, places = [];
  const draft = () => ({ id: editId, course: idOf($("ed-course")), day: Number($("ed-day").value), slot: idOf($("ed-slot")), room: idOf($("ed-room")), teacher: idOf($("ed-teacher")), pinned: $("ed-pin").checked });
  function judge() {
    const found = T.problemsFor(state, draft());
    $("ed-problems").replaceChildren(h("div", { class: "note" + (found.length ? " bad" : "") }, found.length ? [h("strong", {}, "This would cause " + plural(found.length, "problem", "problems")), bullets(found.map((p) => p.text))] : "No clash here."));
    $("ed-save").textContent = found.length ? "Save with the problem" : "Save";
  }
  function offer() {
    places = T.freePlaces(state, draft());
    options($("ed-free"), [["", places.length ? "Choose from " + places.length : "None for this teacher"]].concat(places.map((p, i) => [i, p.text])), null);
  }
  function openEditor(id) {
    const s = id ? T.find(state, "session", id) : null, first = T.placesOf(state)[0];
    if (id && !s) return;
    editId = id || 0;
    const course = s ? s.course : state.courses[0].id;
    $("ed-title").textContent = s ? "Edit class" : "Add a class";
    options($("ed-course"), state.courses.map((c, i) => [c.id, report.courses[i].name + (c.teacher === null ? "" : " (" + T.nameOf(state, "teacher", c.teacher) + ")")]), course);
    $("ed-course").disabled = !!s;
    options($("ed-day"), T.DAYS.map((n, d) => [d, n]), s ? s.day : first.day);
    options($("ed-slot"), slotNames(), s ? s.slot : first.slot);
    options($("ed-room"), [["", "No room"]].concat(named("rooms")), s ? s.room : state.rooms.length ? state.rooms[0].id : null);
    options($("ed-teacher"), [["", "No teacher"]].concat(named("teachers")), s ? s.teacher : null);
    $("ed-pin").checked = !!s && s.pinned;
    $("ed-remove").hidden = !s;
    $("f-session").querySelector(".error").textContent = "";
    if (!s) defaultTeacher();
    offer();
    judge();
    $("editor").showModal();
  }
  function defaultTeacher() {
    const c = T.find(state, "course", idOf($("ed-course"))), used = state.sessions.find((s) => s.course === c.id && s.teacher !== null), staff = T.teachersFor(state, c)[0];
    $("ed-teacher").value = c.teacher !== null ? c.teacher : used ? used.teacher : staff ? staff.id : "";
  }
  $("ed-course").addEventListener("change", () => { defaultTeacher(); offer(); judge(); });
  $("ed-teacher").addEventListener("change", () => { offer(); judge(); });
  for (const id of ["ed-day", "ed-slot", "ed-room"]) $(id).addEventListener("change", () => { $("ed-free").value = ""; judge(); });
  $("ed-free").addEventListener("change", () => {
    const p = places[$("ed-free").value];
    if (!p) return;
    $("ed-day").value = p.day; $("ed-slot").value = p.slot; $("ed-room").value = p.room;
    judge();
  });
  $("ed-cancel").addEventListener("click", () => $("editor").close());
  $("ed-remove").addEventListener("click", () => { $("editor").close(); commit(T.remove(state, "session", editId)); });
  $("add-class").addEventListener("click", () => openEditor(0));
  $("f-session").addEventListener("submit", (e) => {
    e.preventDefault();
    try { commit(T.put(state, "session", draft())); $("editor").close(); } catch (err) { $("f-session").querySelector(".error").textContent = err.message; }
  });

  /* ---- load --------------------------------------------------------------------------------------- */
  function renderLoad() {
    const l = report.loads.slice().sort((a, b) => b.share - a.share), low = l[l.length - 1];
    $("load-note").textContent = !l.length ? "No teachers yet." : (l.length > 1 && report.classes ? "Shares run from " + low.share + "% (" + low.name + ") to " + l[0].share + "% (" + l[0].name + "). " : "") +
      "Share is hours on the timetable against the weekly hours you entered. Building evens out only the lines set to “any teacher”." + (report.short ? " " + T.hours(report.short) + " a week is not on the timetable yet, so these loads are not final." : "");
    $("load-table").replaceChildren(l.length ? h("table", { class: "tbl" }, h("thead", {}, h("tr", {}, ["Teacher", "Share", "On timetable", "Weekly hours", "Left or over", "Named, not placed", "Days"].map((t, i) => h("th", { scope: "col", class: i > 1 ? "num" : null }, t)))),
      h("tbody", {}, l.map((x) => h("tr", {}, h("th", { scope: "row" }, x.name), h("td", {}, h("progress", { max: 100, value: Math.min(100, x.share), "aria-label": x.name + " share of weekly hours" }), x.share + "%"),
        [T.hours(x.placed), T.hours(x.target), x.over ? T.hours(x.over) + " over" : T.hours(x.target - x.placed) + " left", T.hours(x.waiting), String(x.days)].map((t) => h("td", { class: "num" }, t)))))) : "");
  }

  /* ---- print and share ------------------------------------------------------------------------------ */
  let sheets = [];
  function renderShare() {
    const kind = $("share-kind").value, items = named(KINDS[kind]);
    if (document.activeElement !== $("centre")) $("centre").value = state.centre;
    options($("share-id"), [["all", "All " + KINDS[kind]]].concat(items));
    const which = $("share-id").value;
    sheets = items.filter(([id]) => which === "all" || String(id) === which).map(([id]) => T.sheet(state, kind, id, report));
    const now = stamp(Date.now());
    $("sheets").replaceChildren(...sheets.map((s) => h("article", { class: "sheet" }, h("h3", {}, s.name),
      h("p", {}, (state.centre ? state.centre + " · " : "") + "Weekly timetable as of " + now + " · " + T.hours(s.total) + " a week. Ask the office whether there is a newer one."),
      s.draft ? h("p", { class: "draft" }, "DRAFT: " + plural(s.draft, "problem", "problems") + " in the centre's timetable still to fix. Classes may move.") : null,
      s.short.map((t) => h("p", {}, t + ".")), week(s))));
    $("print").disabled = $("download").disabled = !sheets.length;
    const old = T.outdated(state, report);
    $("stale").replaceChildren(...(old.length ? [h("div", { class: "note bad" }, h("strong", {}, "Changed since you last printed or downloaded them"), bullets(old.map((o) => o.name + " (" + o.kind + "), handed out " + stamp(o.at) + (o.gone ? ": no longer exists." : ": hand out a new sheet."))))] : []));
  }
  $("share-kind").addEventListener("change", renderShare);
  $("share-id").addEventListener("change", renderShare);
  $("centre").addEventListener("input", () => { state = { ...state, centre: $("centre").value }; store(); renderShare(); });
  function handOut() { state = T.markPublished(state, sheets, Date.now()); store(); renderShare(); }
  $("print").addEventListener("click", () => { handOut(); window.print(); });
  $("download").addEventListener("click", () => {
    handOut();
    const doc = document.implementation.createHTMLDocument((state.centre ? state.centre + " " : "") + "timetable");
    const meta = (a) => { const m = doc.createElement("meta"); for (const [k, v] of Object.entries(a)) m.setAttribute(k, v); return m; };
    const css = "body{font:16px/1.5 system-ui,sans-serif;margin:0 auto;padding:16px;max-width:1000px;color:#17161a;background:#fff}.sheet{margin:0 0 40px;break-after:page}h3{margin:0;font-size:1.3rem}p{margin:6px 0;font-size:.9rem}.draft,.bad{color:#b91c1c;font-weight:700}.week{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));margin-top:14px}h4{margin:0 0 6px;border-bottom:2px solid #4338ca}ul{list-style:none;margin:0;padding:0}.klass{border:1px solid #aaa;border-radius:8px;padding:8px;margin:0 0 6px;font-size:.88rem;overflow-wrap:anywhere}.klass span,.klass strong{display:block}@media(max-width:620px){.week{grid-template-columns:1fr}}";
    doc.head.prepend(meta({ charset: "utf-8" }), meta({ name: "viewport", content: "width=device-width, initial-scale=1" }));
    doc.documentElement.lang = "en";
    doc.body.append(...[...$("sheets").children].map((n) => doc.importNode(n, true)));
    const what = sheets.length === 1 ? sheets[0].name : KINDS[$("share-kind").value];
    save("timetable-" + (what.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "sheet") + ".html", "<!doctype html>\n" + doc.documentElement.outerHTML.replace("</head>", "<style>" + css + "</style></head>"), "text/html");
  });

  /* ---- backup ---------------------------------------------------------------------------------------- */
  $("export").addEventListener("click", () => { const d = new Date(); save("timetable-backup-" + d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + ".json", JSON.stringify(state, null, 1), "application/json"); });
  $("import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async () => {
    const file = $("import-file").files[0];
    $("import-file").value = "";
    if (!file) return;
    try {
      const next = T.parseState(await file.text());
      if ((state.next > 1) && !window.confirm("Replace everything on this page with the backup? Undo brings it back until you close the page.")) return;
      Object.keys(forms).forEach((k) => edit(k, null));
      commit(next, true);
      notice("");
    } catch (e) { window.alert("The backup was not opened, and nothing was changed.\n\n" + e.message); }
  });

  /* ---- tabs and drawing --------------------------------------------------------------------------------- */
  const tabs = [...document.querySelectorAll("[data-tab]")];
  function show(name) {
    for (const t of tabs) { const on = t.dataset.tab === name; t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1; $("panel-" + t.dataset.tab).hidden = !on; }
    render();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(t.dataset.tab));
    t.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      const to = tabs[(i + step + tabs.length) % tabs.length];
      to.focus();
      show(to.dataset.tab);
    });
  });

  function render() {
    report = T.check(state);
    const top = T.headline(report);
    $("status").dataset.level = top.level;
    $("status-text").textContent = top.text;
    $("undo").disabled = !undo.length;
    renderLists();
    // Refresh the choices inside the forms without losing what is half typed.
    ticks($("teacher-subjects"), named("subjects"), ticked($("teacher-subjects")));
    freeBoxes.teacher.refresh();
    freeBoxes.batch.refresh();
    options($("course-batch"), state.batches.length ? named("batches") : [["", "Add a batch first"]]);
    options($("course-subject"), state.subjects.length ? named("subjects") : [["", "Add a subject on tab 1 first"]]);
    courseTeachers();
    $("teacher-subjects").dataset.none = state.subjects.length ? "" : "Add subjects on tab 1 first.";
    if (!$("panel-week").hidden) renderWeek();
    if (!$("panel-load").hidden) renderLoad();
    if (!$("panel-share").hidden) renderShare();
  }

  read();
  Object.keys(forms).forEach((k) => edit(k, null));
  show(state.sessions.length ? "week" : "times");
})();

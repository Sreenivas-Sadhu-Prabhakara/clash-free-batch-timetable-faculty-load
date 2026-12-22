"use strict";
const T = require("../assets/timetable.js");

/* Builds a state through the same put() the page uses. Free times are text, as typed. */
function centre({ slots, rooms, subjects, teachers, batches, hours }) {
  let s = T.empty();
  const ids = {};
  const add = (kind, item, name) => { s = T.put(s, kind, item); ids[name] = s.next - 1; };
  const week = (text) => T.WEEK.map((d) => T.parseWindows(typeof text === "string" ? (d < 6 ? text : "") : text[d] || ""));
  slots.forEach(([text, days], i) => { const [[start, end]] = T.parseWindows(text); add("slot", { start, end, days }, "slot" + i); });
  rooms.forEach(([name, seats]) => add("room", { name, seats }, name));
  subjects.forEach((name) => add("subject", { name }, name));
  teachers.forEach(([name, teaches, target, free]) => add("teacher", { name, subjects: teaches.map((x) => ids[x]), target: target * 60, free: week(free) }, name));
  batches.forEach(([name, size, free]) => add("batch", { name, size, free: week(free) }, name));
  hours.forEach(([batch, subject, h, teacher]) => add("course", { batch: ids[batch], subject: ids[subject], target: h * 60, teacher: teacher ? ids[teacher] : null }, batch + "/" + subject));
  const klass = (line, day, slot, room, teacher, pinned) => { s = T.put(s, "session", { course: ids[line], day, slot: ids["slot" + slot], room: room ? ids[room] : null, teacher: teacher ? ids[teacher] : null, pinned }); return s.next - 1; };
  return { get s() { return s; }, set s(v) { s = v; }, ids, klass };
}
module.exports = { centre };

# Clash-free batch timetable and faculty-load planner

Builds a weekly timetable for many batches that share a few rooms and teachers, shows every clash the
moment something is edited, evens out teacher loads, and prints a sheet for each batch, room and teacher.
It is one static page. Part of **Open MSME**, free tools for micro and small businesses in India and the
Philippines: <https://sreenivas-sadhu-prabhakara.github.io/openmsme/>.

## What it does

1. You enter class times, rooms, subjects, teachers (subjects, free times, weekly hours), batches (free times)
   and the hours each batch needs of each subject.
2. **Build timetable** plans the week and keeps only the classes you pinned. **Repair and fill gaps** leaves every
   class without a problem where it is, takes out unpinned classes that have one, and places what is missing.
3. You can add, move, pin or remove any class by hand. The form lists the free places for that class and says what
   the change would break before you save. You may save a class with a problem; it stays marked.
4. The line at the top of every tab is judged again after every change, including changes to a teacher's free time,
   a class time or a room. It turns green only with no problems, every weekly hour placed and no teacher over.
5. **Teacher load** shows each teacher's hours against the weekly hours you set.
6. **Print & share** prints the sheets, or downloads them as one web page that opens on a phone. It lists the sheets
   that changed after you handed them out.

## Who it's for

Coaching, tuition and skilling centres with many batches, few classrooms and part-time teachers.

## The rules it implements

No law or official form is involved, and the tool prints none. These are the planning rules, all in
`assets/timetable.js`.

| Rule | How it is judged |
|------|------------------|
| No double booking of a teacher, room or batch | Real start and end minutes on the same day. Classes that only touch (5:00 end, 5:00 start) do not clash. |
| Free times | The whole class must lie inside one free period of the teacher and one of the batch. A blank day means not free. |
| Seats | The batch's student count must not exceed the room's seats. Not checked when either is blank, and the page says so. |
| Subject and teacher | The teacher must be listed for the subject, and must be the named one if the weekly hours name one. |
| Weekly hours of a batch | Placed minutes against the target. Missing and extra hours are counted separately and never offset each other. |
| Weekly hours of a teacher | The builder never goes over them. A manual edit can, and is then shown. |
| Even loads | Building lowers the sum of hours² ÷ weekly hours over all teachers, which is smallest when everyone has the same share. Lines that name a teacher are not moved to someone else. |
| "Cannot be met as entered" | Shown only when simple arithmetic on your entries proves it, even if a line is split between teachers; the numbers are printed. |

## Install and run

Nothing to install. Serve the folder and open it:

```sh
python3 -m http.server 8137
```

Then visit <http://localhost:8137/>. Tests need Node 20 or later: `node --test`.

## Scope and accuracy

- **One repeating week.** No dates, holidays, leave, exams or one-off substitutions.
- **Students in two batches are not known.** Two such batches can be placed at the same time.
- **No break or travel time** is added between classes, and there is no daily limit for a teacher or a batch.
- **The builder searches, it does not prove.** Hours it leaves out may still fit. The tests compare it with
  an exhaustive search on 150 tiny random centres: whenever a full timetable with one teacher per line existed, it found one. For real sizes
  there is no such check. When not everything can fit, it may leave out a little more than the best possible plan would.
- **Weekly hours are your figure.** The tool does not know any labour rule or contract.
- **"Handed out" means you pressed Print or Download.** The tool cannot know whether paper came out or who has it.
- **Nothing is sent.** Downloaded sheets do not update.

### Where the data is

Everything is in this browser's local storage on this device, unencrypted: teacher names, the hours they are free, and
batch names. Anyone who can use this browser profile can read it, and so can anyone you give a backup file.
Two tabs of the same browser stay in step; two devices do not. Clearing browser data deletes it, so save a backup file.

MIT licensed.

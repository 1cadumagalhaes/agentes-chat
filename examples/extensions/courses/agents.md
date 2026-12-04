# Courses

A library of video courses that comes with the extension, and each person's progress in it.

- Courses and lessons come with the extension: nobody adds, changes or removes them, agents included. Their ids are
  short keys (`storytelling`, `big-buck-bunny`), not UUIDs, and are what other records point at.
- A course's lessons are in order: `sequence` 1, 2, 3… A lesson's `course` is the id of its course.
- `video` is the lesson's address on YouTube, Vimeo or Loom, or a video file's (`.mp4`, `.m4v`). Give it as is when
  someone asks where to watch.
- Progress is one record per person and lesson: `lesson` and `course` are their ids, `position` is where the person
  stopped, in seconds; `percent` how much they watched, 0 to 100; `done` is true from 90% on, or when they marked the
  lesson as completed (on Loom only then: Loom doesn't tell the app where they stopped). Read it to answer who
  completed what; only the person watching writes it.

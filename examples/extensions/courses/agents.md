# Courses

This workspace's video courses: the courses, their lessons, and each person's progress in them.

- A course's lessons are in order: `sequence` 1, 2, 3… Give a new lesson the next free number in its course.
- A lesson's `course` is the id of its course. Find the course by its title before creating a lesson, and create the
  course first when it doesn't exist.
- `video` is the lesson's address on YouTube, Vimeo or Loom, as copied from the browser
  (`https://www.youtube.com/watch?v=…`, `https://vimeo.com/…`, `https://www.loom.com/share/…`); any other address
  won't play in the app. A course's `intro` is a video's address on one of those sites, or a video file's (`.mp4`,
  `.webm` or `.mov`).
- Progress is one record per person and lesson: `position` is where they stopped, in seconds; `percent` how much they
  watched, 0 to 100; `done` is true from 90% on, or when they marked the lesson as completed (on Loom only then: Loom
  doesn't tell the app where they stopped). Read it to answer who completed what; only the person watching writes it.

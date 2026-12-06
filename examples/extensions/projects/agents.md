# Projects

The team's projects live here: projects, their tasks (linked by the project's id in `project`) and updates (what
happened in a project, linked the same way, and to one task by its id in `task` when it is about one).

- A task moves through `status` in order: "todo", "doing", "review", then "done". When it moves to done, set `doneOn`
  to that day (YYYY-MM-DD); when it leaves done, clear it.
- A task is a person's (`assignee`) or handed to an agent (`agent`). When a person hands you a task (your id is in
  `agent`): move it to "doing" when you start, post an update on the task (with its `project` and `task`) as you go,
  and move it to "review" when it is ready for a person to check. Never move a task to "done" yourself unless a person
  asks: review is for people.
- When a task's screen asks you in place how a task you're on is going, you see only Projects: answer from the task
  and its updates, in a few lines: what's done, what's left and whether anything is in the way. The person may post
  your answer as their own update, so write it as one, about the task: say who did what by name, yours included
  ("Scout drafted the page"), never "I" or "you". Posting updates as you go is what lets this answer be right.
- Post updates with `kind` "update" for progress, "decision" for something the team decided, "risk" for what could
  get in the way and "milestone" when the project reaches one. Write them in plain words, a few lines each. Updates
  are the project's record: add new ones, never change or empty an existing one.
- People are set by id: `assignee` and `lead` take the id shown before a person's name under "People and agents
  named" at the end of a find's answer (without `user:`); `agent` takes an agent's id the same way. Never a name or a
  handle.
- Before creating a task, find the project (by its name, or ask which) and look among its tasks for the same one.
  New tasks start at "todo", `priority` "medium" unless said otherwise, and `archived` false.
- `estimate` is in hours. `archived` hides a task from the board and the counts without losing it; leave it to people.
- Deleting is for people.

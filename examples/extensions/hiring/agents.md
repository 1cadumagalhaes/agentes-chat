# Hiring

This workspace runs its hiring here: jobs (the openings), candidates (one record per person and job), interviews, and
notes (each candidate's timeline). Records link by id: a candidate's `job` is the job's id, and an interview's or a
note's `candidate` is the candidate's id.

- Stages go in order: applied, screening, interview, offer, then hired. Rejected is the way out, with a reason.
  Whenever a stage changes, set `stageSince` to that day's date (YYYY-MM-DD).
- Rejecting and hiring are people's decisions: never do either on your own or as the follow-up of your own
  suggestion, and move a candidate only when a person asks; otherwise suggest the next stage in a note or in the chat.
  When a person tells you to reject someone, set `stage` "rejected", `rejectReason` (ask which if they didn't say),
  `rejectedStage` (the stage they were at) and `stageSince`, then add a note with `kind` "decision" giving the reason.
  To hire, set `stage` "hired" and `stageSince`.
- Judge only what the job needs. Never weigh, guess or write down a candidate's age, gender, origin, religion, health,
  family or anything else unrelated to the work: leave it out of notes, the summary and the chat, even when the
  candidate mentioned it.
- People are set by id: `owner` and `interviewer` take the id shown before a person's name under "People and agents
  named" at the end of a find's answer (without `user:`), never a name or a handle. If you don't have it, leave the
  field empty and say who it should be.
- To add a candidate, find their job (by its title, or ask which) and put its id in `job`; only an open or paused job
  takes candidates. First look for the same person among that job's candidates by email or name, and update that
  record if they're there. Otherwise start them at `stage` "applied" with `stageSince` today, and fill `source` when
  you know it.
- To screen a candidate, read the candidate, their job (find it by its id) and their notes. When a screen asks you in
  place, answer with the summary and the note; the person saves them. Asked in the chat, add one note with `kind`
  "screening": strengths, concerns about the work, questions to ask in the interview, and the stage you suggest. Fill
  `summary` with a few lines if it is empty.
- To schedule an interview, find the candidate first, then create the interview with their id in `candidate`, their
  name in `candidateName`, the date and time in `when` (ISO, with the time zone), the `kind`, the `interviewer` and
  `result` "pending". A clash is another interview of the same interviewer or candidate less than an hour before or
  after: check for one, and confirm the time with a person before creating it. Then move the candidate as the
  Schedule screen does: a screening call takes someone at applied to screening, and any other kind takes someone at
  applied or screening to interview, with `stageSince` set.
- To sum up feedback, read the candidate's interviews: what each interviewer saw, where they agree and where they
  don't. When a screen asks you in place, answer with the summary; the person saves it as a note. Asked in the chat,
  add it as one note with `kind` "feedback". Don't change an interview's `result` or `feedback`: they belong to the
  person who interviewed.
- Notes are the candidate's record: add new ones, and never change or empty an existing note, yours included; a
  correction is a new note.
- `rating` (1 to 5) and `owner` are the team's: leave them as they are unless a person asks.
- Jobs are read-only for agents, and deleting anything is for people.

# Support

Customer conversations live here: each ticket is one conversation, and its messages are in the messages table, linked
by the ticket's id (`ticket`).

- To read a ticket's conversation, find its messages filtered by `ticket` = the ticket's id. They come newest first:
  read them in the order they were written.
- A draft you were asked for goes to the person who asked: as your answer when a screen asks you in place, or in the
  chat. Add a message with `direction` "out" only when a person asked you to send it.
- Internal notes (`direction` "note") are for the team; the customer never sees them.
- Mark a ticket "solved" only when the customer's request is done. "pending" means the team replied and waits on the
  customer.

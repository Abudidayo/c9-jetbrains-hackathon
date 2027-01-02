# Working on a game together

How two or more people work on one game at the same time (D-068). The shapes are in `service/scouter/sharing.py`, and
the web app's types are generated from them. This page says how they are used.

## Words

- **Share**: the button, and its pop-up. **Invite**: what it sends.
- **Can view** and **Can edit**: the only two choices. The person who shared the game is its owner.
- **Bubble**: a small round mark with the first letter of someone's name, in their colour.
- **Take control**: seeing what someone else sees, by clicking their bubble.

## Who may do what

| | Owner | Can edit | Can view |
| --- | --- | --- | --- |
| See the game, the drawings and the evaluation | yes | yes | yes |
| Cursor, bubble, take control | yes | yes | yes |
| Draw, erase, write in the evaluation, take snapshots, lock in | yes | yes | no |
| Ask little homie, privately | as today | as today | as today |
| Invite, change or remove people | yes | no | no |

The service checks every one of these. The web app only hides what someone can't use.

## Rooms

A shared game is a *room* in the code, never on screen. A person has at most one room of their own for a game.

- **On the coach's computer** the room's work is the game's saved work in `data/coach-work`, so there is one copy, and
  one room for a game. Rooms and their members are kept in the same folder. Someone who only has Can view in a game is
  refused on the older `/work/games/{id}/...` saves of that game too, and a save there tells the room.
- **On the hosted site** the room keeps its own copy in memory, started from what the owner's tab sends. Other rooms for
  the same sample game are separate. Nothing is written to disk.
- **After a restart of the hosted site** the web app sends its signed `grant` to `/rooms/restore` with the work its tab
  has. The first editor or owner to arrive fills an empty room; after that the room's own copy wins. Only the owner's
  member list is taken, once, and anyone not on it is taken out. Someone back before the owner gets in on their grant
  until then. An invite accepted after a restart starts the room again, empty, in the same way.
- **Limits on the hosted site:** 20 people a game, 10 shared games for each owner, 300 in all, 2 MB for each document
  and 150 MB of work in all. A game nobody has used for a day goes.
- **Someone invited on the coach's computer** reaches only the games they are in, and never changes the coach's team or
  removes work. Whoever signs in there without an invite is the coach, as before.

`/rooms/{id}/evaluation` and `/rooms/{id}/drawings` work like the older routes: whole documents, `ETag`, `If-Match`, and
412 when someone else saved first. The web app then reads, merges by block or drawing ID, and saves again. Each save
sends `work` with the new ETag to everyone in the room, and a page that doesn't have that version reads it again.

## Invites

- The link is `{site}/invite#{token}`. The token is after the `#`, so it never reaches a server log.
- The token is signed, names the room, the email and the role, and lasts 14 days. Accepting needs a sign-in with that
  same email. A removed person's token stops working while the room is known.
- The email says who invited them and has one button. It never names the match.
- The email goes out through Brevo's HTTPS API, as the free Render plan blocks SMTP. Without `BREVO_API_KEY` and
  `SCOUTER_MAIL_FROM`, nothing is sent, `sent` is false and the web app copies the link for the owner instead.

## The live connection

1. `POST /rooms/{id}/ticket` gives a ticket that works once, for 30 seconds.
2. The page opens the WebSocket (`url`, or `/api/live` on its own address) and sends `hello` with the ticket. Nothing
   else is accepted before that.
3. The service answers `welcome` with everyone who is there, and passes on what changes.

- The page sends `spot` when something in it changes: another tab, another round, play, pause, a seek, a filter, the
  evaluation opening, the zoom. Not on every tick of the clock: `seconds`, `playing` and `speed` are enough to run on.
- `cursor` goes out at most 20 times a second, `sketch` at most 15, and `ping` every 25 seconds. The service drops a
  connection that sends far more, or a message over 64 KB (`sketch`: 200 KB).
- A page that loses the connection tries again after 1, 2, 4, 8 and then every 15 seconds, with a new ticket.
- Someone with the game open in two tabs is one person: the tab used last counts.
- The service closes the connection after a minute with nothing from the page, and refuses a page from another site.
  Close codes of its own: 4401 the ticket doesn't work (get a new one), 4403 taken out of the game (don't connect
  again), 4408 a minute with nothing, 4409 too far behind, 4429 too fast, 1009 too big, 1003 a message it can't read.
- The service runs as one process: rooms, tickets and connections are in its memory.
- **Little homie is private.** Questions, answers, what the pencil highlights, little homie's marks on the map, and
  whether Ask is open are never sent. An answer reaches others only when it is added to the evaluation. While the
  pointer is over Ask, the cursor is sent as null. On the coach's computer someone invited keeps their own list of
  questions, and when little homie is busy with someone else's question they are only told it is busy.

## On screen

- **Places.** A drawing belongs to where it was drawn: `place` is `Replay:7` for round 7 on the Replay, and `Utility`,
  `Heatmap` or `Stats` for the other tabs. A drawing from before has no `place` and shows everywhere, as it did.
- **Who sees whose cursor.** Only people at the same place: the same tab, and on the Replay the same round. A cursor over
  the evaluation shows to those who have it open.
- **Bubbles** are at the right of the top bar, beside Share. On the round player, the bubble of someone in the same round
  sits on the line at their moment and moves with it, right beside your own handle when you are at the same moment. In
  the list of rounds, bubbles sit on the round each person is in, and in the evaluation beside the note they are writing.
  Every one of them can be clicked to take control. A phone shows one bubble in the top bar and the rest behind "+2".
- **Take control** puts your page where theirs is and keeps it there: tab, round, moment, play and pause, filters, zoom,
  and the evaluation closed, open or full page. A thin frame in their colour goes round the page. Pointing at their
  bubble then shows an X, and clicking it, pressing Escape, or going somewhere else yourself ends it. Drawing, erasing,
  writing, and opening or closing the evaluation yourself don't.
- **Colours of people** are never the teams' teal or red, or little homie's purple.

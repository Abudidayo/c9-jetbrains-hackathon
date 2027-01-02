# Working on a game together

How two or more people work on one game at the same time (D-068). The shapes are in `service/scouter/sharing.py`, and
the web app's types are generated from them. This page says how they are used.

## Words

- **Share**: the button, and its pop-up. **Invite**: what it sends.
- **Can view** and **Can edit**: the only two choices. The person who shared the game is its owner.
- **Bubble**: a small round mark with the first letter of someone's name, in their colour. Two letters when someone else
  in the game, the person looking included, starts with the same one, so everyone sees the same letters.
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
  has. Each kind of work, the evaluation and the drawings, is filled on its own, only by an owner or editor who brings
  it. Until someone saves that kind after the restart, the newest copy by `updated_at` wins; after a save the room's
  copy wins. The answer's `not_taken` names what the tab brought that the room didn't take, so the tab reads it again and
  merges. When the room takes a copy, everyone connected is sent `work`.
- Only the owner's member list is taken, once, and anyone not on it is taken out. Someone back before the owner gets in
  on their grant until then, with the role it names. When the owner's list arrives, whatever kind of work someone it no
  longer lets edit filled or saved since the restart is replaced by the owner's copy, or taken away when the owner's tab
  has none. An invite accepted after a restart starts the room again, empty, in the same way.
- **Limits on the hosted site:** 20 people a game besides the owner, 10 shared games for each owner, 300 in all, 2 MB
  for each document, 300,000 values in its free-form content, and 150 MB of work in all. Of that, one owner's games hold
  up to 12 MB, and the games opened from one computer up to 40 MB and 60 games. A save that makes the work smaller
  always goes in.
- **A body** is at most 4.5 MB on the room routes, about two full documents, and 256 KB on the others. Nothing of it is
  read before the person is signed in, where the route needs that. Of those over 64 KB, 12 are taken in at a time and 4
  from one computer (503 past that), each in a minute at most (408), and then read one after another.
- **A game nobody has used for a day is forgotten** on the hosted site, with its work, once nobody has it open. Opening
  it after that is the same as after a restart: the tabs that still have it bring it back.
- **Someone invited on the coach's computer** reaches only the games they are in (below). Whoever signs in there
  without an invite is the coach, as before.

## What someone invited reaches on the coach's computer

A signed-in account is a guest when it came in through an invite, or its email has an invite, also one not yet
accepted, unless it is the owner of a shared game. One gate in `service/scouter/guests.py` decides, for every route;
anything not listed here answers 403, so a new route is closed to guests until it is added.

| Route | For a guest |
| --- | --- |
| `/auth/session`, `/auth/sign-out`, `/invites/open`, `/invites/accept` | As for anyone |
| `/rooms` and `/rooms/...` | As for anyone; the rooms check the person's place. A guest can't share a game. |
| `GET /games`, `POST /library/games`, `GET /work/evaluation-statuses` | Only the games they have joined |
| `GET /games/{id}`, its rounds and its stats; `GET /stats/...` | Only for games they have joined |
| `GET /teams/lineups` | Only the games they have joined, for the Heatmap's games picker |
| `POST /games/{id}/ask` and `/snapshot-note` | Only for games they have joined, and little homie looks only across those |
| `GET`, `PUT /work/games/{id}/evaluation`, `/drawings` | Only for games they have joined; saves only with Can edit |
| `GET`, `PUT /work/games/{id}/questions` | Only for games they have joined; a list of their own |
| `GET /work/my-team` | Yes, so each team has the same colour for everyone |

Everything else, such as the other `/teams` routes, adding games to the Library, `PUT /work/my-team` and removing a
game's work, is the coach's alone. A save checks the person's place again at the moment it is written, so someone taken
out or made a viewer meanwhile saves nothing.

Games someone else added to the Heatmap, as the owner a guest takes control of, stay out of the guest's picture when
they can't open them: their page asks only for the games in their Library, and says what it was counted over.

`/rooms/{id}/evaluation` and `/rooms/{id}/drawings` work like the older routes: whole documents, `ETag`, `If-Match`, and
412 when someone else saved first. The web app then reads, merges by block or drawing ID (two people's words in one note
are both kept), and saves again. Each save
sends `work` with the new ETag to everyone in the room, and a page that doesn't have that version reads it again. The
ETag is empty when the work was taken away. A page reads one version at a time. When `work` comes during a read, or
during a save of its own, it reads once more after it, as the answer on its way can be older than that `work`.

The Library is not in a room, so it hears no `work`. While the person shares a game or was invited to one, it reads its
cards' evaluation states again every 5 seconds the page is in sight, and when the page comes back into sight. On the
hosted site a game shared with the person is a card of its own, searched, filtered, sorted and counted with the rest.
Once they are taken out of it, its card goes.

## Invites

- Inviting someone already on the list sends their invite again. They keep the access they have, unless the owner
  picked one in the form. The service decides this (`keep`), as another tab's list can be older than the last change.
- The list follows what the owner changes in another tab: the service sends `members` to each of the owner's tabs when
  it connects and after each invite, change, removal or join. Only the owner is sent it.
- The link is `{site}/invite#{token}`. The token is after the `#`, so it never reaches a server log.
- The token is signed, names the room, the email and the role, and lasts 14 days. Accepting needs a sign-in with that
  same email, compared in ASCII lower case; an email with other letters is refused. A removed person's token stops
  working while the room is known.
- On the hosted site no account is made for a judge's email (`SCOUTER_ASK_EMAILS`), as sign-up doesn't confirm an email.
  New accounts, password resets and invite emails are counted for each computer, under a higher limit for the site.
- The email says who invited them and has one button. It never names the match.
- The email goes out through Brevo's HTTPS API, as the free Render plan blocks SMTP. Without `BREVO_API_KEY` and
  `SCOUTER_MAIL_FROM`, nothing is sent, `sent` is false and the web app copies the link for the owner instead.

## The live connection

1. `POST /rooms/{id}/ticket` gives a ticket that works once, for 30 seconds.
2. The page opens the WebSocket (`url`, or `/api/live` on its own address) and sends `hello` with the ticket. Nothing
   else is accepted before that.
3. The service answers `welcome` with everyone who is there and the person's own name, and passes on what changes.

- The page sends `spot` when something in it changes: another tab, another round, play, pause, a seek, a filter, the
  evaluation opening, the zoom. Not on every tick of the clock: `seconds`, `playing` and `speed` are enough to run on.
  In `welcome` and `person`, each person has `spot_age`, the milliseconds since the service received their spot, or null
  without one, and so does `spot`, where it is more than none when the person went back to another tab. A page joining
  during play, or following someone back to another tab, runs the clock from then. Without the field it runs from
  receipt as before.
  A spot sent again, after a drop or when take control starts or ends, has its clock run on to now.
- Over a block of the evaluation or a row of the panel, `cursor` has `item`: which one, and where in it from 0 to 1,
  so it lands on the same one in a window laid out otherwise. A row is named with its place in the list and a few
  letters for the list itself, made from each row's first words, leaving out letters that stand in for a picture, and
  whether it is the last answer still shown while the next one loads. Of a row inside another, as a player's
  abilities, only its place counts. A page showing another list, or without that row, shows no cursor there rather
  than one on another row. `y` still gives the pixels down the panel, for a page from before `item`, and a cursor
  without `item` is shown by them as before.
- `cursor` goes out at most 20 times a second, `sketch` at most 15, and `ping` every 25 seconds. The service drops a
  connection that sends far more, or a message over 64 KB (`sketch`: 200 KB).
- A page that loses the connection tries again after 1, 2, 4, 8 and then every 15 seconds, with a new ticket. On every
  `welcome` it reads the evaluation and the drawings again and merges, so nothing saved meanwhile is missed, also after
  a restart that kept someone else's copy. What it could not save meanwhile goes out then too. When the browser says the
  internet is back, it tries at once. While it can't connect and the page is in sight, it reads them again every 5
  seconds and merges the same way, one read at a time. When the service itself doesn't answer, only the tries go on.
- The connection can stay up while the page's requests fail. So a save that failed is tried again also when someone
  else's save arrives, when the browser says the internet is back, back on the tab, and after a wait that grows from 5
  seconds to a minute. A save the service refused for good, a 4xx other than 408, 409, 412, 425 or
  429, waits for the person.
- Someone with the game open in two tabs is one person: the tab used last counts. When that one closes, they are where
  the other tab is. When they use the other one, they are where it is before anything it sends shows, and the first
  one's cursor goes. A `cursor`, `typing` or `sketch` of null is no use of a tab, as a page sends it by itself when the
  pointer leaves or a line is left alone: it takes away only what that same tab showed. What a tab showed goes when it
  closes.
- The service closes the connection after two and a half minutes with nothing from the page, as a browser lets a tab out
  of sight ping only once a minute, and refuses a page from another site.
  The hosted site on Render takes only pages from `SCOUTER_PUBLIC_URL`; off Render, and on the coach's computer, pages
  on this computer are taken too. A connection without an `Origin` has only its ticket to go on, as any other client.
- One person keeps at most 4 connections in a game: a fifth closes the one they used longest ago. The service keeps at
  most 400 in all, 40 from one computer, and 10 from one computer that haven't said `hello` yet. One more is refused
  before it opens, as is a page from another site, so the page only sees that it could not connect, and tries again.
- Close codes of its own: 4401 the ticket doesn't work (get a new one), 4403 taken out of the game (don't connect
  again), 4408 nothing for too long, 4409 too far behind, 4410 the same person opened more tabs (connect again when the
  person is back on this one), 4429 too fast, 1009 too big, 1003 a message it can't read.
- The service runs as one process: rooms, tickets and connections are in its memory.
- **Little homie is private.** Questions, answers, what the pencil highlights, little homie's marks on the map, and
  whether Ask is open are never sent. An answer reaches others only when it is added to the evaluation. While the
  pointer is over Ask, or over the top bar, the cursor is sent as null. On the coach's computer someone invited keeps
  their own list of questions, and when little homie is busy with someone else's question they are only told it is busy.
  Signing out takes the conversation out of the tab, so the next person there doesn't find it. So does someone else
  signing in after a session ended.
- **Signing out** first sends what was typed or drawn last, and waits up to three seconds for it. What can't be saved
  stays in the page for the same person, also a note they were still writing.
- **Someone else signing in** on a page that stays open starts fresh, also when it happens inside Ask after a session
  ended. Nothing of the person before them is shown or sent, and what that person hadn't saved is dropped. On the
  hosted site a person's own work on a sample game is put away in the tab until they are back. Work made before anyone
  signed in goes to the first who does.
- **Back in their own shared game** on the hosted site, what the owner wrote and drew in the tab while signed out is
  added to it before the game opens (`web/src/share/tabWork.ts`), and also when they sign in on the open game, at Share
  or at little homie. Nothing in the shared game is taken out or written over, and a title both changed stays the shared
  game's, with the other as a heading. When it is locked in, or the two together are too much, the game opens and says
  what isn't saved. What was in the tab when someone else signed in is never added, as it can be theirs. An answer that
  comes once someone else has signed in keeps nothing in the tab.
- **Two tabs share one sign-in.** When someone signs in in one tab, a tab that still has someone else's work asks the
  service again who is here, and so does a signed-out tab, also when the same person signs in again. A question
  waiting there for a sign-in is not taken along.

## On screen

- **Places.** A drawing belongs to where it was drawn: `place` is `Replay:7` for round 7 on the Replay, and `Utility`,
  `Heatmap` or `Stats` for the other tabs. A drawing from before has no `place` and shows everywhere, as it did.
- **Undo** at a place takes back only what was done there, also for a drawing from before places: Clear on round 5
  stays cleared when round 4's Undo runs.
- **Copies of the work.** Someone's own work on a game and each shared game of it are separate copies, even on the
  hosted site where the owner's own work moves into their shared game. The web app keeps what it could not save yet for
  each copy, and sends it only to the copy it was made in, whenever the save runs: after the typing pause, on a retry,
  or on a later visit.
- **Taken out** of someone else's game, what the page could not save there yet is dropped, and nothing more is sent
  there. A note the person was still writing in the note bar while on another page stays in their tab, unsent, and is
  there again if they are invited back: it is only their own words.
- **Changed to Can view**, what was written or drawn just before is sent if the service still takes it. Otherwise the
  saved evaluation or drawings come back with "Not saved: you can only view now.", and it is never sent later. A note
  sent from the note bar goes back into the bar, unsent. Without the live connection, a save refused as Can view is how
  the page finds out.
- **A drawing someone is carrying** shows where they carry it, and is erased there. It then drops from their hand, and
  letting go brings nothing back. Nobody else can pick it up meanwhile.
- **Who sees whose cursor.** Only people at the same place: the same tab, and on the Replay the same round. A cursor
  over the evaluation shows to those who have it open. Over the tabs, the round player, the map's zoom and drawing
  tools and other controls the arrow shows without the name, which would cover them. At the window's right or bottom
  edge the name goes to the left of the arrow or above it.
- **Bubbles** are at the right of the top bar, beside Share. On the round player, the bubble of someone in the same
  round sits on the line at their moment and moves with it, right beside your own handle when you are at the same
  moment. In the list of rounds, bubbles sit on the round each person is in, and in the evaluation beside the note they
  are writing. Every one of them can be clicked to take control. Someone arriving is said to a screen reader, not
  those already there as the game opens, nor someone back from a refresh. A phone shows one bubble in the top bar and
  the rest behind "+2", where a long name is cut short, with all of it in its tip, and the round always shows. Beside a
  note two show, and the rest as a number.
- **Take control** puts your page where theirs is and keeps it there: tab, round, moment, play and pause, filters,
  zoom, and the evaluation closed, open or full page, which a phone shows open under the map, with the map still in
  use. The filters are the ones asked for, also while their picture is still counted. When the evaluation closes, a
  phone brings the map back into view. A thin frame in their colour goes round the page. Pointing at their bubble then
  shows an X, and clicking it, pressing Escape, or going somewhere else yourself ends it, also for the one who stays
  where they are when take control goes round in a circle. Where the top bar has scrolled away, as on a phone, that
  bubble stays in the frame's corner, on a slim bar across the top, so it lies on nothing that can be tapped. What the
  page scrolls into view comes out below it. Drawing, erasing, writing, and opening or closing the evaluation yourself
  don't. When the other person refreshes their page or drops out for a moment, it goes on once they are back. After
  five seconds it ends, and says they left.
- **Colours of people** are never the teams' teal or red, or little homie's purple.

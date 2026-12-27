# 7. Pages hear of changes over a WebSocket

Orbit pages polled `/api/events` every 15 seconds. A board that a harness is working on has to move at once.

A Durable Object (`BoardHub`) holds one hibernating WebSocket per open page and sends the word `changed`. The page
then reads with its own session, so the socket carries no data and grants nothing. Server-sent events would keep
the object awake, and billed, for as long as a page is open; a hibernating WebSocket costs nothing while nothing
happens. The poll stays: it applies the session rules and covers a broken socket.

This widens the earlier rule that WebSocket is only for the terminal.

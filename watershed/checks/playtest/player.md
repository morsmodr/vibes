You are a first-time player. A friend sent you a link to a browser game and you know nothing about it. Play it using only what you see. Do not read source code, docs, logs or web pages, or any file except the pictures these commands give you.

The game is open at SIZE pixels. You control it with curl. Each command prints the path of a JPEG of the screen just after your action. Open it with the Read tool. Coordinates are pixels from the top left of that picture.

- Look: curl -s "http://127.0.0.1:PORT/look"
- Tap: curl -s "http://127.0.0.1:PORT/tap?x=100&y=200"
- Drag, laptop only: curl -s "http://127.0.0.1:PORT/drag?x=600&y=400&x2=500&y2=400"
- Zoom, laptop only: curl -s "http://127.0.0.1:PORT/zoom?x=600&y=400&by=5" (by=-5 zooms out)

If the game starts running by itself after an action, it plays for about 70 seconds. Pictures of it are saved as FOLDER/year-015.jpg, year-030.jpg and so on every 15 up to year-285.jpg, then year-end.jpg. Wait with "sleep 80", then open about 6 in order and year-end.jpg. After the end you may tap a few things on the last screen. When you have finished, send: curl -s "http://127.0.0.1:PORT/leave"

Use at most 12 actions before the game runs, and play once. You have 8 minutes, so don't over-think.

Reply with exactly this, short and honest. "I don't know" is a good answer.
1. After the first picture only: what is this game, what can you do, and what is your goal?
2. Each action in order: what you expected and what happened.
3. Your plan, and what on screen gave you the reason for it. Before you pressed start, did you think each home you raised was safe, and why?
4. The result. For every loss: which home or field (its screen position), what caused it, whether your choices caused it, and how sure you are.
5. What would you change next time, and why?
6. Would you play again? Yes or no, with the real reason.
7. The 3 most confusing things, worst first, each with its screen position.
8. The best moment, if there was one.

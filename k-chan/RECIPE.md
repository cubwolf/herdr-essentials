# k-chan

A character on your desktop that tells you when an agent is done. When a terminal's agent goes from working (or blocked) to done, a small always-on-top window pops up in the corner: the character waves and says a line out loud. Click it to go to that terminal, or type to it to send text there.

First version. Design and what comes next: `doc/k-chan-design.md`.

## What you see

- A borderless, always-on-top window, 260 × 340, bottom-right of the screen the first time, then wherever you last dragged it.
- Top line: a status dot, the terminal's name, 🔊 (mute), – (fold into a 64px round button with the character's face), ✕.
- A speech bubble with the line, and "還有 N 個也做完了" when more than one finished.
- The character pops in, waves, and talks: its own voice file if the character has one, otherwise a babble made from the line (the webview has no text-to-speech).
- Below: a text box. Enter sends the text to that terminal (`hc send`).

## How it behaves

- Already-done terminals stay quiet when the watcher starts; only new finishes pop up.
- Click the character: Herdr shows that agent (`herdr-app do agent.focus`) and the window goes.
- Look at the terminal some other way (its status goes done → idle) and the window goes by itself.
- Drag the character to move the window (a release without moving is a click).

## Built from

- **The watcher**, `tools/k-chan/watch.mjs` (Node 18+, no packages): follows `hc events`, re-reads `hc ls --json` on every change (and every 15 s), and writes the k-float window spec `<App home>/data/k-float/windows/k-chan.json`. Reads that window's events for clicks and typing. Logic it can test without the outside world is in `lib.mjs` (`tests/k-chan.test.js`).
- **The page**, `tools/k-chan/page.html`: the placeholder character (SVG), the wave, the babble voice (WebAudio).
- **k-float**: the helper must be built (`./install.sh` does it).

```sh
node <App home>/tools/k-chan/watch.mjs start     # background; stop / run (foreground) / show NAME (try it once)
```

## Your character

`<App home>/data/k-chan/config.json`: `{ "character": "<id>", "voice": { "volume": 0.8, "when": "all" | "mute" } }`.
`<App home>/data/k-chan/characters/<id>/character.json`: for now only `states.done.lines` (`{name}` is the terminal) and `states.done.voice` (files in that folder) are used. Keep characters and voices out of this repo unless their license allows it.

## Watch out

- Not a mod yet: nothing starts the watcher for you.
- The character is a placeholder drawing; VRM comes when there is a model.
- Windows: written for it, not tried there.

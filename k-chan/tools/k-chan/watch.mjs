#!/usr/bin/env node
// k-chan watcher (herdr-essentials, Tide #300): when an agent finishes (herdr-core status
// working/blocked → done), a character pops up on the desktop in a k-float window, waves and
// says a line. Click it to go to that terminal, type to it to send text there.
//
//   watch.mjs start            run in the background (no-op if one is running); prints started|running
//   watch.mjs run              run here, in the foreground
//   watch.mjs stop             stop the background one
//   watch.mjs show [NAME]      pop up once as if NAME had just finished (to try it; no terminal)
//
// Works from files only, like k-float: the window is <App home>/data/k-float/windows/k-chan.json.
// Its own files are under <App home>/data/k-chan/:
//   config.json   { "character": "<id>", "voice": { "volume": 0.8, "when": "all" | "mute" } }
//   characters/<id>/character.json (+ voice files)   see doc/k-chan-design.md
//   place.json    where the window was last put
//   watch.pid, watch.log
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, execFile } from "node:child_process";
import * as L from "./lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
const D = path.join(HOME, "data", "k-chan");
const FD = path.join(HOME, "data", "k-float");
const SPEC = path.join(FD, "windows", "k-chan.json");
const EVENTS = path.join(FD, "events", "k-chan.jsonl");
const EXE = process.platform === "win32" ? "k-float.exe" : "k-float";
const KFLOAT = process.env.K_CHAN_KFLOAT || path.join(HOME, "tools", "k-float", "target", "release", EXE);
const HC = process.env.K_CHAN_HC || "hc";
const APP = process.env.K_CHAN_APP || "herdr-app";
const POLL = Number(process.env.K_CHAN_POLL) || 15000;   // fallback re-read when no events arrive

// Children don't inherit the session they were started from (CLAUDE.md: hc in scripts).
const ENV = { ...process.env };
delete ENV.TMUX; delete ENV.CLAUDECODE;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const readJSON = (p, dflt = null) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return dflt; } };
function writeJSON(p, v) {                                  // whole file at once: the helper never reads half of it
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
  fs.renameSync(tmp, p);
}
const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { env: ENV, timeout: 15000, maxBuffer: 64 << 20, windowsHide: true },
  (err, stdout, stderr) => res({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || err?.message || "") })));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ---------------------------------------------------------------- the character and settings
function config() { return readJSON(path.join(D, "config.json"), {}) || {}; }
function character(cfg) {
  if (!cfg.character) return { dir: null, def: null };
  const dir = path.join(D, "characters", String(cfg.character).replace(/[^\w.-]/g, ""));
  return { dir, def: readJSON(path.join(dir, "character.json")) };
}
const MIME = { ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4" };
function voiceURL(dir, rel) {                                // a data: URL, since the page has no file access
  if (!dir || !rel) return null;
  const p = path.resolve(dir, rel);
  if (!p.startsWith(path.resolve(dir) + path.sep)) return null;
  try {
    const buf = fs.readFileSync(p);
    if (buf.length > 4 << 20) { log("voice file too big (>4 MB):", p); return null; }
    return `data:${MIME[path.extname(p).toLowerCase()] || "audio/wav"};base64,${buf.toString("base64")}`;
  } catch { log("voice file missing:", p); return null; }
}

// ---------------------------------------------------------------- the window
let shown = null;                                            // address the window is about, or null
const queue = [];                                            // other finished terminals not looked at yet

async function screenSize() {
  if (process.platform !== "linux") return null;
  const r = await run("xdpyinfo", []);
  const m = r.ok && /dimensions:\s+(\d+)x(\d+)/.exec(r.stdout);
  if (!m) return null;
  // k-float places windows in logical pixels: divide by the desktop's scale (Xft.dpi 192 = 2×).
  const x = await run("xrdb", ["-query"]);
  const dpi = x.ok && /Xft\.dpi:\s*([\d.]+)/.exec(x.stdout);
  const scale = Number(process.env.GDK_SCALE) || (dpi ? Math.max(1, Math.round(+dpi[1] / 96)) : 1);
  return { width: Math.floor(+m[1] / scale), height: Math.floor(+m[2] / scale) };
}

async function show(t) {
  const name = L.labelOf(t);
  const cfg = config();
  const { dir, def } = character(cfg);
  const muted = cfg.voice?.when === "mute";
  const others = queue.filter((a) => a !== t.address);
  const data = {
    seq: Date.now(), state: "done", name, address: t.address,
    line: L.pickLine("done", name, def),
    more: others.length ? `還有 ${others.length} 個也做完了` : "",
    voice: muted ? null : voiceURL(dir, L.pickVoice("done", def)),
    volume: Number.isFinite(cfg.voice?.volume) ? cfg.voice.volume : 0.8,
    muted,
  };
  const old = readJSON(SPEC);
  const place = readJSON(path.join(D, "place.json")) || L.cornerPlace(await screenSize());
  writeJSON(SPEC, L.nextSpec(old, { html: fs.readFileSync(path.join(HERE, "page.html"), "utf8"), data, place }));
  shown = t.address;
  const r = await run(KFLOAT, ["start", FD]);
  if (!r.ok) log("k-float start failed:", r.stderr.trim(), "(is the helper built? ./install.sh)");
  log("show", t.address, name);
}

function dismiss() {
  shown = null;
  try { fs.unlinkSync(SPEC); } catch {}
}

// ---------------------------------------------------------------- what you did in the window
let evOffset = 0;
function readEvents() {
  let st; try { st = fs.statSync(EVENTS); } catch { evOffset = 0; return []; }
  if (st.size < evOffset) evOffset = 0;                      // the helper started a new file
  if (st.size === evOffset) return [];
  const fd = fs.openSync(EVENTS, "r");
  const buf = Buffer.alloc(st.size - evOffset);
  fs.readSync(fd, buf, 0, buf.length, evOffset); fs.closeSync(fd);
  const text = buf.toString("utf8");
  const end = text.lastIndexOf("\n");
  if (end < 0) return [];
  evOffset += Buffer.byteLength(text.slice(0, end + 1));
  return text.slice(0, end).split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

async function onEvent(e) {
  if (e.type === "moved" || e.type === "collapsed" || e.type === "expanded") {
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) writeJSON(path.join(D, "place.json"), { x: e.x, y: e.y });
  } else if (e.type === "closed") {
    shown = null;
  } else if (e.type === "message" && e.data) {
    const m = e.data;
    if (m.act === "go" && m.address) {
      const r = await run(APP, ["do", "agent.focus", "--terminal", m.address]);
      if (!r.ok) log("agent.focus failed:", r.stderr.trim());
      dismiss();
    } else if (m.act === "send" && m.address && m.text) {
      const r = await run(HC, ["send", m.address, String(m.text)]);
      if (!r.ok) log("hc send failed:", r.stderr.trim());
    } else if (m.act === "close") {
      dismiss();
    } else if (m.act === "mute") {
      const cfg = config();
      cfg.voice = { ...(cfg.voice || {}), when: m.on ? "mute" : "all" };
      writeJSON(path.join(D, "config.json"), cfg);
    }
  }
}

// ---------------------------------------------------------------- watching herdr-core
let prev = null, busy = false, again = false;
async function refresh() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    const r = await run(HC, ["ls", "--json"]);
    if (!r.ok) { log("hc ls failed:", r.stderr.trim()); return; }
    let list; try { list = JSON.parse(r.stdout); } catch { return; }
    if (!Array.isArray(list)) list = list.terminals || [];
    const { next, changes } = L.diffStatus(prev, list);
    prev = next;
    for (const c of changes) {
      if (L.isFinish(c)) {
        if (!queue.includes(c.address)) queue.push(c.address);
        await show(c.terminal);
      } else if (L.isSeen(c)) {
        const i = queue.indexOf(c.address);
        if (i >= 0) queue.splice(i, 1);
        if (shown === c.address) dismiss();             // you went and looked: no need to wave any more
      }
    }
  } finally {
    busy = false;
    if (again) { again = false; setTimeout(refresh, 200); }
  }
}

function follow() {                                          // hc events: any change → re-read the list
  const p = spawn(HC, ["events", "--json"], { env: ENV, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  let timer = null;
  p.stdout.on("data", () => { clearTimeout(timer); timer = setTimeout(refresh, 300); });
  p.on("exit", () => { log("hc events ended; again in 5 s"); setTimeout(follow, 5000); });
}

async function main() {
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, "watch.pid"), String(process.pid));
  try { evOffset = fs.statSync(EVENTS).size; } catch {}
  log("k-chan watching", HOME);
  await refresh();                                           // seeds: what is already done stays quiet
  follow();
  setInterval(refresh, POLL);
  setInterval(async () => { for (const e of readEvents()) await onEvent(e); }, 400);
}

// ---------------------------------------------------------------- commands
const [cmd, ...rest] = process.argv.slice(2);
const PID = path.join(D, "watch.pid");
if (cmd === "run") {
  await main();
} else if (cmd === "start") {
  const pid = Number(readJSON(PID));
  if (pid && alive(pid)) { console.log("running"); process.exit(0); }
  fs.mkdirSync(D, { recursive: true });
  const out = fs.openSync(path.join(D, "watch.log"), "a");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run"], { env: ENV, detached: true, stdio: ["ignore", out, out], windowsHide: true });
  child.unref();
  console.log("started");
} else if (cmd === "stop") {
  const pid = Number(readJSON(PID));
  if (pid && alive(pid)) { process.kill(pid); console.log("stopped"); } else console.log("not running");
  try { fs.unlinkSync(PID); } catch {}
} else if (cmd === "show") {
  const name = rest[0] || "my-app";
  await show({ address: rest[1] || "t0", name });
  console.log("shown");
} else {
  console.error("usage: watch.mjs start|run|stop|show [NAME [ADDRESS]]");
  process.exit(2);
}

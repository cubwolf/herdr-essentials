// Tests for the k-chan watcher's logic (run: node --test tests/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { ROOT } from "./paths.js";

const L = await import(join(ROOT, "k-chan", "tools", "k-chan", "lib.mjs"));
const t = (address, state, extra = {}) => ({ address, state: "live", status: { app: "claude-code", state }, ...extra });

test("the first read only seeds: what is already done does not pop up", () => {
  const { next, changes } = L.diffStatus(null, [t("t1", "done"), t("t2", "working")]);
  assert.deepEqual(changes, []);
  assert.equal(next.get("t1"), "done");
});

test("working → done is a finish; idle → done is not", () => {
  let { next } = L.diffStatus(null, [t("t1", "working"), t("t2", "idle"), t("t3", "blocked")]);
  const { changes } = L.diffStatus(next, [t("t1", "done"), t("t2", "done"), t("t3", "done")]);
  assert.deepEqual(changes.filter(L.isFinish).map((c) => c.address), ["t1", "t3"]);
});

test("done → idle (you looked) is seen; done → done is no change", () => {
  const { next } = L.diffStatus(null, [t("t1", "done"), t("t2", "done")]);
  const { changes } = L.diffStatus(next, [t("t1", "idle"), t("t2", "done")]);
  assert.deepEqual(changes.map((c) => [c.address, L.isSeen(c)]), [["t1", true]]);
});

test("finished terminals and ones without a status are left out; plain-string status works", () => {
  const { next } = L.diffStatus(null, [
    { address: "t1", state: "finished", status: { state: "done" } },
    { address: "t2", state: "live", status: null },
    { address: "t3", state: "live", status: "working" },
  ]);
  assert.deepEqual([...next.keys()], ["t3"]);
});

test("lines: the character's own, else the defaults, with {name} filled in", () => {
  assert.equal(L.pickLine("done", "my-app", { states: { done: { lines: ["{name} ok"] } } }), "my-app ok");
  assert.match(L.pickLine("done", "my-app", null, () => 0), /^my-app /);
  assert.equal(L.pickVoice("done", null), null);
  assert.equal(L.pickVoice("done", { states: { done: { voice: ["voice/a.ogg"] } } }), "voice/a.ogg");
});

test("labels: name, else the folder, else the address", () => {
  assert.equal(L.labelOf({ address: "t1", name: "api" }), "api");
  assert.equal(L.labelOf({ address: "t1", cwd: "/home/me/proj/site" }), "site");
  assert.equal(L.labelOf({ address: "t1" }), "t1");
});

test("the spec keeps the place the helper wrote back, pops open, never takes the keyboard", () => {
  const first = L.nextSpec(null, { html: "<p>", data: { seq: 1 }, place: { x: 10, y: 20 } });
  assert.deepEqual([first.x, first.y, first.width, first.height, first.topmost, first.frame, first.focus], [10, 20, 260, 340, true, false, false]);
  const again = L.nextSpec({ ...first, x: 500, y: 600, collapsed: true, minimized: true }, { html: "<p>", data: { seq: 2 }, place: { x: 0, y: 0 } });
  assert.deepEqual([again.x, again.y, again.collapsed, again.minimized, again.data.seq], [500, 600, false, false, 2]);
});

test("the page shows the watcher's data as text, not markup", () => {
  const page = readFileSync(join(ROOT, "k-chan", "tools", "k-chan", "page.html"), "utf8");
  assert.doesNotMatch(page, /\.innerHTML\s*=\s*[^;]*\bd\./, "data from the watcher goes through textContent");
});

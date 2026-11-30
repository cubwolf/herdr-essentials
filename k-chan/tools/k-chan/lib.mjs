// k-chan: the parts of the watcher that don't touch the outside world (tested in tests/k-chan.test.js).

/** A terminal's agent status as a plain word, or null when its program reports none. */
export function statusOf(t) {
  const s = t?.status;
  if (!s) return null;
  return typeof s === "string" ? s : s.state ?? null;
}

/**
 * Compares the last statuses with a fresh `hc ls --json` list.
 * Returns { next, changes }: next maps address → status for the live terminals that report one;
 * changes lists { address, from, to, terminal } for those whose status changed since `prev`.
 * The first call (prev = null) only seeds: nothing that was already done pops up at start.
 */
export function diffStatus(prev, list) {
  const next = new Map();
  const changes = [];
  for (const t of list || []) {
    if (t.state && t.state !== "live") continue;
    const to = statusOf(t);
    if (!to) continue;
    next.set(t.address, to);
    if (!prev) continue;
    const from = prev.get(t.address) ?? null;
    if (from !== to) changes.push({ address: t.address, from, to, terminal: t });
  }
  return { next, changes };
}

/** A change that should make k-chan pop up: an agent that was working (or asking) is now done. */
export const isFinish = (c) => c.to === "done" && (c.from === "working" || c.from === "blocked");

/** The shown terminal was looked at (done → idle) or picked up again: the window can go. */
export const isSeen = (c) => c.from === "done" && c.to !== "done";

/** What to call a terminal in the bubble: its name, else the folder it runs in, else its address. */
export function labelOf(t) {
  if (t?.name) return t.name;
  const cwd = t?.cwd || t?.foreground?.cwd;
  if (cwd) return cwd.split(/[\\/]/).filter(Boolean).pop() || t.address;
  return t?.address ?? "?";
}

export const DEFAULT_LINES = {
  done: ["{name} 做完了~ 來看看吧!", "報告!{name} 完成囉!", "{name} 好了,換你了~"],
};

/** Picks a line for the state (the character's own, else the defaults) and fills in {name}. */
export function pickLine(state, name, character, rand = Math.random) {
  const own = character?.states?.[state]?.lines;
  const lines = Array.isArray(own) && own.length ? own : DEFAULT_LINES[state] || ["{name}"];
  const line = lines[Math.floor(rand() * lines.length) % lines.length];
  return String(line).replaceAll("{name}", name);
}

/** Picks one of the character's voice files for the state (relative to its folder), or null. */
export function pickVoice(state, character, rand = Math.random) {
  const v = character?.states?.[state]?.voice;
  if (!Array.isArray(v) || !v.length) return null;
  return v[Math.floor(rand() * v.length) % v.length];
}

/**
 * The window spec to write: keeps what the helper wrote back (place, size, collapsed) from the
 * old spec, pops it open again (not collapsed, not minimized), and never takes the keyboard.
 */
export function nextSpec(old, { html, data, place }) {
  const spec = { ...(old || {}) };
  spec.title = "k-chan";
  spec.html = html;
  spec.data = data;
  spec.topmost = true;
  spec.frame = false;
  spec.focus = false;
  spec.collapsed = false;
  spec.minimized = false;
  if (!old) {
    spec.width = 260;
    spec.height = 340;
    if (place && Number.isFinite(place.x) && Number.isFinite(place.y)) { spec.x = place.x; spec.y = place.y; }
  }
  return spec;
}

/** Bottom-right corner of a screen of the given size, with a margin. */
export function cornerPlace(screen, w = 260, h = 340, margin = 24) {
  if (!screen || !(screen.width > w) || !(screen.height > h)) return null;
  return { x: screen.width - w - margin, y: screen.height - h - margin - 40 };
}

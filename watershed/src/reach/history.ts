// Pure history & share helpers with zero levels.json dependency so main.ts and
// hud/river.ts never wait behind the 203 kB full level pool during startup.
import { compare, valid, type Match, type Score, type Start } from "./plan.ts";

export type Entry = { record: Start; score: Score };
type History = { first: Entry; best: Entry };
type Store = Pick<Storage, "getItem" | "setItem">;

const key = (m: Match) => "watershed:one-dam:" + m.id;
function good(m: Match, e: Entry) {
  const score = e?.score;
  return (
    valid(m, e?.record) &&
    !!score &&
    Number.isInteger(score.homesSaved) &&
    score.homesSaved >= 0 &&
    score.homesSaved <= 5 &&
    Number.isFinite(score.harvest) &&
    score.harvest >= 0
  );
}
function parse(m: Match, raw: string | null): History | null {
  if (!m.daily) return null;
  try {
    const h = JSON.parse(raw ?? "null");
    if (good(m, h?.first))
      return {
        first: h.first,
        best: good(m, h.best) && compare(h.best.score, h.first.score) < 0 ? h.best : h.first,
      };
  } catch {
    /* Unknown or unreadable history never becomes a score. */
  }
  return null;
}
export function historyFor(m: Match, store: Store): History | null {
  try {
    return m.daily ? parse(m, store.getItem(key(m))) : null;
  } catch {
    return null;
  }
}
export function save(m: Match, store: Store, entry: Entry) {
  if (!m.daily || !good(m, entry)) return;
  try {
    const raw = store.getItem(key(m));
    const old = parse(m, raw);
    if (old && compare(old.best.score, entry.score) <= 0) return;
    store.setItem(key(m), JSON.stringify({ first: old?.first ?? entry, best: entry }));
  } catch {
    /* Full or disabled storage leaves a shareable session. */
  }
}
export function comparison(score: Score, other?: Score | null) {
  if (other === undefined) return "Checking the valley left alone…";
  if (!other) return "Left-alone comparison unavailable";
  const h = score.homesSaved - other.homesSaved,
    d = score.harvest - other.harvest;
  const grain =
    d === 0
      ? "same grain"
      : (Math.abs(d) < 0.01 ? "<0.01" : Math.abs(d).toFixed(2)) + (d > 0 ? " more grain" : " less grain");
  return (
    (h === 0
      ? "Same home count"
      : Math.abs(h) + (h > 0 ? " more" : " fewer") + " home" + (Math.abs(h) === 1 ? "" : "s")) +
    " · " +
    grain +
    " vs left alone"
  );
}
export function share(m: Match, score: Score, other?: Score | null) {
  const name = m.daily ? "Year " + m.daily.year : "practice valley " + m.level.seed;
  return [
    "Watershed, " + name,
    score.homesSaved + "/5 homes · " + score.harvest.toFixed(2) + " grain",
    other ? comparison(score, other) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

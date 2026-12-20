/** Capture the UTC challenge once at the start of a scored run. */
export interface Challenge {
  day: string;
  year: number; // "Watershed, Year N": 1 on 2026-12-20 UTC, one more each UTC day
  seed: number;
  n: 256;
  backend: "cpu";
}

const YEAR_ONE = Date.UTC(2026, 11, 20);
const DAY_MS = 86_400_000;

export interface Score {
  homesSaved: number;
  harvest: number;
  earthUsed: number;
}

export interface Result extends Score {
  day: string; // the challenge's UTC day, or "practice"
  year: number; // the challenge's Year N, or 0 for practice
  seed: number;
  seasons: readonly [string, string, string]; // one symbol a season: 🟢 nothing lost, 🟡 a field lost, 🔴 a home lost
  leftAlone?: number; // homes the same valley keeps if nobody acts (leftAlone in src/year.ts), once known
}

export interface DayRecord {
  first: Result;
  best: Result;
}

export function challengeAt(utcMs: number): Challenge {
  const day = new Date(utcMs).toISOString().split("T")[0];
  const year = Math.floor((Date.parse(day) - YEAR_ONE) / DAY_MS) + 1;
  // YYYYMMDD gives each day a distinct, nonzero seed independent of local time.
  return { day, year, seed: Number(day.replaceAll("-", "")), n: 256, backend: "cpu" };
}

/** The daily challenge this seed belongs to (seeds are YYYYMMDD from Year 1 on), or null for a practice seed. */
export function challengeOfSeed(seed: number): Challenge | null {
  if (!Number.isInteger(seed) || seed < 20261220 || seed > 99991231) return null;
  const text = String(seed), day = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}`;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms) || challengeAt(ms).day !== day ? null : challengeAt(ms);
}

/** Sort best first. Only the share text rounds fractional scores. */
export function compareScores(a: Score, b: Score): number {
  return b.homesSaved - a.homesSaved || b.harvest - a.harvest || a.earthUsed - b.earthUsed;
}

function isResult(value: unknown, day: string): value is Result {
  if (!value || typeof value !== "object") return false;
  const { day: savedDay, year, seed, homesSaved, harvest, earthUsed, seasons, leftAlone } = value as Partial<Result>;
  return savedDay === day
    && typeof year === "number" && Number.isInteger(year) && year >= 0
    && typeof seed === "number" && Number.isFinite(seed)
    && typeof homesSaved === "number" && Number.isInteger(homesSaved) && homesSaved >= 0 && homesSaved <= 5
    && typeof harvest === "number" && Number.isFinite(harvest) && harvest >= 0
    && typeof earthUsed === "number" && Number.isFinite(earthUsed) && earthUsed >= 0
    && Array.isArray(seasons) && seasons.length === 3 && seasons.every((s) => typeof s === "string")
    && (leftAlone === undefined || (Number.isInteger(leftAlone) && leftAlone >= 0 && leftAlone <= 5));
}

function parseRecord(raw: string | null, day: string): DayRecord | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (!isResult(saved?.first, day)) return null;
    const { first, best } = saved;
    return { first, best: isResult(best, day) && compareScores(best, first) < 0 ? best : first };
  } catch {
    return null;
  }
}

/** Call on completion with the original challenge day, even if midnight has passed. */
export function recordResult(store: Pick<Storage, "getItem" | "setItem">, result: Result): DayRecord {
  const key = `watershed:daily:v1:${result.day}`;
  let saved: DayRecord | null;
  try {
    saved = parseRecord(store.getItem(key), result.day);
  } catch {
    // Don't overwrite a previous record we couldn't read.
    return { first: result, best: result };
  }

  if (saved && compareScores(result, saved.best) >= 0) return saved;
  const record = { first: saved?.first ?? result, best: result };
  try {
    store.setItem(key, JSON.stringify(record));
  } catch {
    // Even with a full or disabled store the player can still share this run.
  }
  return record;
}

/** The share text: the year, the three scores and a symbol a season. Never where or what the weather was. */
/** How the player's homes compare with the valley left alone, as words: "2 more than left alone". */
export function homesVsLeftAlone(homesSaved: number, leftAlone: number): string {
  const d = homesSaved - leftAlone;
  return d === 0 ? "as many as left alone" : `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than left alone`;
}

export function formatResult(result: Result): string {
  const { year, seed, homesSaved, harvest, earthUsed, seasons, leftAlone } = result;
  return [
    year > 0 ? `Watershed, Year ${year}` : `Watershed, practice valley ${seed}`,
    `🏡 ${homesSaved}/5 homes${leftAlone === undefined ? "" : ` (${homesVsLeftAlone(homesSaved, leftAlone)})`} · 🌾 ${Number(harvest.toFixed(2))} harvest · ⛏️ ${Number(earthUsed.toFixed(2))} earth moved`,
    seasons.join(" "),
  ].join("\n");
}

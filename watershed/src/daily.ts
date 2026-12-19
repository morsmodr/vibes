/** Capture the UTC challenge once at the start of a scored run. */
export interface Challenge {
  day: string;
  seed: number;
  n: 256;
  backend: "cpu";
}

export interface Score {
  homesSaved: number;
  harvest: number;
  earthUsed: number;
}

export interface Result extends Score {
  day: string;
  seasons: readonly [string, string, string];
}

export interface DayRecord {
  first: Result;
  best: Result;
}

export function challengeAt(utcMs: number): Challenge {
  const day = new Date(utcMs).toISOString().split("T")[0];
  // YYYYMMDD gives each day a distinct, nonzero seed independent of local time.
  return { day, seed: Number(day.replaceAll("-", "")), n: 256, backend: "cpu" };
}

/** Sort best first. Only the share text rounds fractional scores. */
export function compareScores(a: Score, b: Score): number {
  return b.homesSaved - a.homesSaved || b.harvest - a.harvest || a.earthUsed - b.earthUsed;
}

function isResult(value: unknown, day: string): value is Result {
  if (!value || typeof value !== "object") return false;
  const { day: savedDay, homesSaved, harvest, earthUsed, seasons } = value as Partial<Result>;
  return savedDay === day
    && typeof homesSaved === "number" && Number.isInteger(homesSaved) && homesSaved >= 0 && homesSaved <= 5
    && typeof harvest === "number" && Number.isFinite(harvest) && harvest >= 0
    && typeof earthUsed === "number" && Number.isFinite(earthUsed) && earthUsed >= 0
    && Array.isArray(seasons) && seasons.length === 3 && seasons.every((s) => typeof s === "string");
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

export function formatResult(result: Result): string {
  const { day, homesSaved, harvest, earthUsed, seasons } = result;
  return [
    `Watershed · ${day}`,
    `🏡 ${homesSaved}/5 homes · 🌾 ${Number(harvest.toFixed(2))} harvest · ⛏️ ${Number(earthUsed.toFixed(2))} earth moved`,
    seasons.join(" "),
  ].join("\n");
}

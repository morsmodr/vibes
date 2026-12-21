/**
 * Server-only API client for the Milky Way FastAPI service.
 * Keep API_BASE_URL here so route modules do not hard-code the backend host.
 */

import { solarSystemSchema } from "./astronomy/system";

export const API_BASE_URL =
  process.env.API_BASE_URL ?? "http://127.0.0.1:8000";

const HEALTH_TIMEOUT_MS = 5_000;
const GAIA_TIMEOUT_MS = 60_000;

export async function fetchSolarSystem(signal: AbortSignal) {
  try {
    const response = await fetch(`${API_BASE_URL}/solar-system`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    if (!response.ok) {
      return { error: `Solar System data unavailable (HTTP ${response.status}).` } as const;
    }
    const result = solarSystemSchema.safeParse(await response.json());
    if (!result.success) {
      return { error: "The API returned an incomplete or invalid Solar System." } as const;
    }
    return { system: result.data } as const;
  } catch (error) {
    if (signal.aborted) throw error;
    return { error: "Could not load the Solar System. Check that the Milky Way API is running." } as const;
  }
}

export type HealthOk = { ok: true; status: string };
export type HealthError = { ok: false; error: string };
export type HealthResult = HealthOk | HealthError;

export type GaiaStar = {
  source_id: string;
  ra: number;
  dec: number;
};

export type GaiaSampleOk = {
  ok: true;
  release: string;
  table: string;
  stars: GaiaStar[];
};

export type GaiaSampleError = {
  ok: false;
  error: string;
  message: string;
};

export type GaiaSampleResult = GaiaSampleOk | GaiaSampleError;

function formatFetchFailure(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") {
      return "Request timed out contacting the API.";
    }
    return err.message || fallback;
  }
  return fallback;
}

async function readErrorBody(
  response: Response,
): Promise<{ error?: string; message?: string }> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "detail" in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === "string") {
        return { message: detail };
      }
      if (detail && typeof detail === "object") {
        const d = detail as { error?: unknown; message?: unknown };
        return {
          error: typeof d.error === "string" ? d.error : undefined,
          message: typeof d.message === "string" ? d.message : undefined,
        };
      }
    }
  } catch {
    // Non-JSON error bodies are fine; fall through to status text.
  }
  return {};
}

export async function fetchHealth(): Promise<HealthResult> {
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return {
        ok: false,
        error: `API returned HTTP ${response.status} ${response.statusText}.`,
      };
    }

    const data: unknown = await response.json();
    if (
      !data ||
      typeof data !== "object" ||
      !("status" in data) ||
      data.status !== "ok"
    ) {
      return { ok: false, error: "API did not report a healthy status." };
    }

    return { ok: true, status: data.status };
  } catch (err) {
    return {
      ok: false,
      error: formatFetchFailure(err, "Could not reach the API."),
    };
  }
}

export async function fetchGaiaSample(): Promise<GaiaSampleResult> {
  try {
    const response = await fetch(`${API_BASE_URL}/gaia/sample`, {
      signal: AbortSignal.timeout(GAIA_TIMEOUT_MS),
    });

    if (!response.ok) {
      const { error, message } = await readErrorBody(response);
      const kind =
        error === "timeout"
          ? "timeout"
          : error === "service_failure"
            ? "service_failure"
            : "request_failed";

      return {
        ok: false,
        error: kind,
        message:
          message ??
          `Gaia sample request failed (${response.status} ${response.statusText}).`,
      };
    }

    const data: unknown = await response.json();
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { release?: unknown }).release !== "string" ||
      typeof (data as { table?: unknown }).table !== "string" ||
      !Array.isArray((data as { stars?: unknown }).stars)
    ) {
      return {
        ok: false,
        error: "invalid_response",
        message: "API returned an unexpected Gaia sample payload.",
      };
    }

    const payload = data as {
      release: string;
      table: string;
      stars: Array<{ source_id?: unknown; ra?: unknown; dec?: unknown }>;
    };

    const stars: GaiaStar[] = [];
    for (const star of payload.stars) {
      if (
        typeof star.source_id !== "string" &&
        typeof star.source_id !== "number"
      ) {
        continue;
      }
      if (typeof star.ra !== "number" || typeof star.dec !== "number") {
        continue;
      }
      stars.push({
        source_id: String(star.source_id),
        ra: star.ra,
        dec: star.dec,
      });
    }

    return {
      ok: true,
      release: payload.release,
      table: payload.table,
      stars,
    };
  } catch (err) {
    return {
      ok: false,
      error: "unreachable",
      message: formatFetchFailure(err, "Could not reach the API."),
    };
  }
}

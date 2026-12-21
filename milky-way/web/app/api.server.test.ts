import { afterEach, expect, it, vi } from "vitest";
import { API_BASE_URL, fetchSolarSystem } from "./api.server";

afterEach(() => vi.unstubAllGlobals());

it("rejects an incomplete catalogue instead of rendering a local fallback", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ planets: [] }));
  vi.stubGlobal("fetch", fetch);
  const result = await fetchSolarSystem(new AbortController().signal);
  expect(fetch).toHaveBeenCalledWith(`${API_BASE_URL}/solar-system`, expect.anything());
  expect(result.error).toContain("incomplete");
  expect(result.system).toBeUndefined();
});

it("propagates a source outage without exposing the upstream response body", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("internal details", { status: 503 })));
  const result = await fetchSolarSystem(new AbortController().signal);
  expect(result.error).toContain("503");
  expect(result.error).not.toContain("internal details");
});

// Optional contract check against the running service. Normal CI stays offline.
it.runIf(process.env.TEST_SOLAR_API === "1")("hydrates the viewer from the real API", async () => {
  const { system, error } = await fetchSolarSystem(new AbortController().signal);
  expect(error).toBeUndefined();
  expect(system?.planets).toHaveLength(8);
  const earth = system?.planets.find((p) => p.id === "earth");
  expect(earth?.orbit.at.semiMajorAxisAu).toBeCloseTo(1, 3);
  expect(earth?.physical.radiusKm).toBeCloseTo(6371, 0);
  expect(earth?.appearance.reflectanceRgb).toHaveLength(3);
}, 65_000);

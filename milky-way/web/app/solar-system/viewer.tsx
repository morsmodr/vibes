import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

import { enlargement, hostDisplayRadius, planetDisplayRadius } from "../astronomy/display";
import { length, sunToGalacticCentre } from "../astronomy/frames";
import { dateFromJulian, julianDate, positionAt } from "../astronomy/kepler";
import type { PlanetarySystem } from "../astronomy/system";
import { CompactControls, useCompactControls, type Panel } from "./compact-controls";
import { PanHint } from "./pan-hint";
import {
  clampJd, SPEEDS, type CameraInput, type CameraView, type SimulationClock,
} from "./simulation";

const SolarSystemScene = lazy(() => import("./scene"));

type Support = "checking" | "supported" | "unsupported";

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function Viewer({ system, breadcrumb }: { system: PlanetarySystem; breadcrumb: React.ReactNode }) {
  const galacticCentre = sunToGalacticCentre(system.host.galactocentricPc);
  const [from, to] = system.validRangeJd.map((jd) => dateFromJulian(jd).getUTCFullYear());
  const [support, setSupport] = useState<Support>("checking");
  const clock = useRef<SimulationClock>({
    jd: 0,
    daysPerSecond: SPEEDS[0].daysPerSecond,
    paused: false,
    rangeJd: system.validRangeJd,
  });
  const input = useRef<CameraInput>({ roll: 0, level: 0, north: "ecliptic" });
  const levelTo = (north: CameraInput["north"]) => {
    input.current.north = north;
    input.current.level += 1;
  };
  const [ready, setReady] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const compact = useCompactControls();
  const [panel, setPanel] = useState<Panel | null>(null);
  const mac = ready && /Mac/i.test(navigator.platform);
  const [view, setView] = useState<CameraView>({ selectedId: "host", mode: "free" });
  const { selectedId } = view;
  const [readout, setReadout] = useState<{ jd: number; paused: boolean; daysPerSecond: number }>({
    jd: 0,
    paused: false,
    daysPerSecond: SPEEDS[0].daysPerSecond,
  });

  useEffect(() => {
    clock.current.jd = clampJd(clock.current, julianDate(new Date()));
    setReady(true);
    setSupport(detectWebGL() ? "supported" : "unsupported");
    const update = () => {
      const { jd, paused, daysPerSecond } = clock.current;
      setReadout({ jd, paused, daysPerSecond });
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const held = new Set<-1 | 1>();
    const apply = () => {
      input.current.roll = held.size === 1 ? [...held][0] : 0;
    };
    const direction = (event: KeyboardEvent) =>
      event.code === "KeyQ" ? -1 : event.code === "KeyE" ? 1 : 0;
    const typing = (event: KeyboardEvent) => {
      const target = event.target;
      return target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    };
    const down = (event: KeyboardEvent) => {
      const roll = direction(event);
      if (!roll || typing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      held.add(roll);
      apply();
    };
    const up = (event: KeyboardEvent) => {
      const roll = direction(event);
      if (!roll) return;
      held.delete(roll);
      apply();
    };
    const stop = () => {
      held.clear();
      apply();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", stop);
      stop();
    };
  }, []);

  const select = useCallback((id: string, mode: CameraView["mode"] = "free") => {
    setView({ selectedId: id, mode });
    setPanel(compact && mode === "free" ? "body" : null);
  }, [compact]);

  const release = useCallback((request: CameraView) => {
    // A finishing flight must not cancel a newer selection.
    setView((current) => current === request ? { ...current, mode: "free" } : current);
  }, []);

  const setPaused = (paused: boolean) => {
    clock.current.paused = paused;
    setReadout((r) => ({ ...r, paused }));
  };
  const setSpeed = (daysPerSecond: number) => {
    clock.current.daysPerSecond = daysPerSecond;
    setReadout((r) => ({ ...r, daysPerSecond }));
  };
  const jumpToToday = () => {
    clock.current.jd = clampJd(clock.current, julianDate(new Date()));
    setReadout((r) => ({ ...r, jd: clock.current.jd }));
  };

  const date = ready ? dateFormat.format(dateFromJulian(readout.jd)) : "—";
  const hint = support === "supported" && <PanHint surface={surface} mac={mac} />;
  const details = <SelectedPanel system={system} view={view} jd={readout.jd} onSelect={select} compact={compact} />;
  const scale = <p className="text-xs font-medium text-amber-200/90">Distances to scale · Bodies enlarged · Approximate orbits</p>;
  const location = (
    <p className={compact ? "" : "hidden text-xs text-gray-400 sm:block"}>
      Sun → Galactic centre {Math.round(galacticCentre.distanceLy).toLocaleString("en-US")} ly (
      {(galacticCentre.distancePc / 1000).toFixed(3)} kpc) · {galacticCentre.heightAboveMidplanePc} pc
      above the midplane
    </p>
  );
  const sources = (
    <>
      <p>Retrieved {new Date(system.fetchedAt).toISOString().slice(0, 16).replace("T", " ")} UTC</p>
      {system.sources.map(({ name, url }) => (
        <a key={url} href={url} target="_blank" rel="noreferrer"
          className="block text-sky-200 underline underline-offset-4 hover:text-white">
          {name}
        </a>
      ))}
      <p>Earth follows the Earth–Moon barycentre. Base colours approximate measured reflectance in three wavelength bands. Cloud patterns and ring shading are illustrative.</p>
    </>
  );
  const attribution = <span>JPL orbits, {from}–{to} · Spectrum-based colours · Illustrative textures</span>;
  const camera = (
    <div role="group" aria-label="Camera roll" className="flex flex-wrap gap-1">
      <RollButton label="Roll left" keys="Q" roll={-1} input={input.current}>↺</RollButton>
      <button
        type="button"
        onClick={() => levelTo("ecliptic")}
        title="Level the camera so the planets' orbits run left to right"
        className="rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20 pointer-coarse:px-3 pointer-coarse:py-2.5"
      >
        Level
      </button>
      <RollButton label="Roll right" keys="E" roll={1} input={input.current}>↻</RollButton>
      <button
        type="button"
        onClick={() => levelTo("galactic")}
        title="Turn the view so Galactic north is up. The planets' orbits tilt about 60° to the Milky Way's disc."
        className="rounded-md bg-white/10 px-2 py-1 text-xs text-amber-100 hover:bg-white/20 pointer-coarse:px-3 pointer-coarse:py-2.5"
      >
        Galactic north
      </button>
    </div>
  );

  const controls = compact ? (
    <CompactControls
      system={system} breadcrumb={breadcrumb} view={view} select={select}
      panel={panel} setPanel={setPanel} details={details} camera={camera} hint={hint}
      info={<>{scale}{location}{attribution}{sources}</>}
      date={date} paused={readout.paused} togglePlayback={() => setPaused(!readout.paused)}
      speed={readout.daysPerSecond} setSpeed={setSpeed} today={jumpToToday}
    />
  ) : (
    <>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="pointer-events-auto max-w-md space-y-1 rounded-lg bg-black/55 px-4 py-3 backdrop-blur-sm">
          <p className="text-xs uppercase tracking-[0.2em] text-gray-400">
            {breadcrumb}
          </p>
          <h1 className="text-xl font-semibold tracking-tight">{system.name}</h1>
          {scale}
          {location}
        </div>
        {details}
      </header>

      <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-30 space-y-2 p-4">
        {hint}
        <nav aria-label="Bodies" className="pointer-events-auto flex flex-wrap gap-1.5">
          {[{ id: "host", name: system.host.name }, ...system.planets].map((body) => (
            <button
              key={body.id}
              type="button"
              onClick={() => select(body.id)}
              onDoubleClick={() => select(body.id, "focus")}
              aria-pressed={selectedId === body.id}
              className={`rounded-full px-3 py-1 text-xs backdrop-blur-sm transition-colors ${
                selectedId === body.id
                  ? "bg-sky-300/90 text-gray-950"
                  : "bg-white/10 text-gray-200 hover:bg-white/20"
              }`}
            >
              {body.name}
            </button>
          ))}
        </nav>
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg bg-black/55 px-3 py-2 text-sm backdrop-blur-sm">
          <button
            type="button"
            onClick={() => setPaused(!readout.paused)}
            className="w-20 rounded-md bg-white/15 px-3 py-1 font-medium hover:bg-white/25"
          >
            {readout.paused ? "Play" : "Pause"}
          </button>
          <div role="group" aria-label="Speed of time" className="flex flex-wrap gap-1">
            {SPEEDS.map((speed) => (
              <button
                key={speed.label}
                type="button"
                onClick={() => setSpeed(speed.daysPerSecond)}
                aria-pressed={readout.daysPerSecond === speed.daysPerSecond}
                className={`rounded-md px-2 py-1 text-xs ${
                  readout.daysPerSecond === speed.daysPerSecond
                    ? "bg-white/80 text-gray-950"
                    : "bg-white/10 hover:bg-white/20"
                }`}
              >
                {speed.label}
              </button>
            ))}
          </div>
          <span className="min-w-28 font-mono text-sm tabular-nums" aria-live="off">
            {date}
          </span>
          <button type="button" onClick={jumpToToday} className="rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20">
            Today
          </button>
          {camera}
          <button
            type="button"
            onClick={() => select("host", "home")}
            className="ml-auto rounded-md bg-amber-200/90 px-3 py-1 text-xs font-medium text-gray-950 hover:bg-amber-100"
          >
            Return to the Sun
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-400">
          <details className="pointer-events-auto relative">
            <summary className="cursor-pointer rounded text-sky-200 hover:text-white focus-visible:outline">
              Data sources
            </summary>
            <div className="absolute bottom-full mb-2 max-h-[55dvh] w-72 max-w-[85vw] space-y-2 overflow-auto rounded-lg border border-white/20 bg-gray-950 p-4 text-sm text-gray-200">
              {sources}
            </div>
          </details>
          {system.stale && <span role="status" className="text-amber-200">Refresh failed · Showing last good data</span>}
          {attribution}
          <span>
            {view.mode === "free" ? `Drag to look · ${mac ? "Option" : "Alt"} + drag to orbit` : "Drag to orbit"}
            {" · "}{mac ? "⌘" : "Ctrl"} + drag or right-drag to pan · Scroll to zoom · Click to select · Double-click to focus · Q/E to roll
          </span>
        </div>
      </footer>
    </>
  );

  return (
    <main className="fixed inset-x-0 top-0 h-dvh overflow-hidden bg-black text-gray-100">
      <div ref={surface} className="absolute inset-0" onPointerDownCapture={() => setPanel(null)}>
        {support === "supported" && ready ? (
          <Suspense fallback={<CenteredNote>Loading the Solar System…</CenteredNote>}>
            <SolarSystemScene
              system={system}
              compact={compact}
              clock={clock.current}
              view={view}
              onSelect={select}
              onRelease={release}
              input={input.current}
            />
          </Suspense>
        ) : null}
        {support === "checking" ? <CenteredNote>Preparing the view…</CenteredNote> : null}
        {support === "unsupported" ? (
          <CenteredNote>
            This view needs WebGL, which this browser or device has turned off or doesn't support.
          </CenteredNote>
        ) : null}
      </div>
      {controls}
      {compact && system.stale && (
        <span role="status" className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+54px)] z-30 text-center text-xs text-amber-200">
          Refresh failed · Showing last good data
        </span>
      )}
    </main>
  );
}

function RollButton({ label, keys, roll, input, children }: {
  label: string;
  keys: string;
  roll: -1 | 1;
  input: CameraInput;
  children: React.ReactNode;
}) {
  const stop = () => {
    if (input.roll === roll) input.roll = 0;
  };
  useEffect(() => () => {
    if (input.roll === roll) input.roll = 0;
  }, [input, roll]);
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (hold ${keys})`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        input.roll = roll;
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={(event) => {
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          input.roll = roll;
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") stop();
      }}
      onBlur={stop}
      className="touch-none select-none rounded-md bg-white/10 px-2.5 py-1 text-sm leading-none hover:bg-white/20 pointer-coarse:px-4 pointer-coarse:py-2.5"
    >
      {children}
    </button>
  );
}

function SelectedPanel({ system, view, jd, onSelect, compact }: {
  system: PlanetarySystem;
  view: CameraView;
  jd: number;
  compact: boolean;
  onSelect: (id: string, mode: CameraView["mode"]) => void;
}) {
  const { selectedId, mode } = view;
  const planet = system.planets.find((p) => p.id === selectedId);
  const name = planet?.name ?? system.host.name;
  const following = mode === "follow";
  const rows: Array<[string, string]> = [];

  if (planet) {
    const distanceAu = length(positionAt(planet.orbit, jd));
    const a = planet.orbit.at.semiMajorAxisAu;
    rows.push(
      ["Distance from Sun", jd ? `${distanceAu.toFixed(3)} AU` : "—"],
      ["Semi-major axis (J2000)", `${a.toFixed(3)} AU`],
      ["Orbital period", `${planet.physical.siderealOrbitYears.toFixed(2)} years`],
      ["Radius", `${Math.round(planet.physical.radiusKm).toLocaleString("en-US")} km`],
      [
        "Drawn larger by",
        `×${Math.round(enlargement(planet.physical.radiusKm, planetDisplayRadius(planet.physical.radiusKm))).toLocaleString("en-US")}`,
      ],
      ["Geometric albedo", planet.appearance.geometricAlbedo.toString()],
    );
  } else {
    const galacticCentre = sunToGalacticCentre(system.host.galactocentricPc);
    rows.push(
      ["Type", "Host star"],
      ["Radius", `${system.host.radiusKm.toLocaleString("en-US")} km`],
      [
        "Drawn larger by",
        `×${Math.round(enlargement(system.host.radiusKm, hostDisplayRadius())).toLocaleString("en-US")}`,
      ],
      ["Galactic centre", `${Math.round(galacticCentre.distanceLy).toLocaleString("en-US")} ly`],
    );
  }

  const facts = (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-gray-400">{label}</dt>
          <dd className="whitespace-nowrap text-right font-mono tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <section
      aria-label="Selected body"
      className={compact ? "[&_button]:min-h-11" : "pointer-events-auto w-64 rounded-lg bg-black/55 px-4 py-3 text-xs backdrop-blur-sm"}
    >
      <h2 className="mb-2 text-base font-semibold">
        {name}
        {planet && (
          <span className="ml-2 text-xs font-normal text-gray-400">
            {planet.status === "confirmed" ? "Confirmed planet" : "Candidate"}
          </span>
        )}
      </h2>
      {!compact && facts}
      <div className={`flex flex-wrap items-center gap-1.5 border-white/15 ${compact ? "border-b pb-2" : "mt-2 border-t pt-2"}`}>
        <span role="status" className={`mr-auto ${following ? "text-sky-200" : "text-gray-300"}`}>
          {following ? `Following ${name}` : mode === "focus" ? `Focusing ${name}…` : "Free Camera"}
        </span>
        <button
          type="button"
          onClick={() => onSelect(selectedId, "focus")}
          className="rounded-md bg-white/10 px-2 py-2 font-medium hover:bg-white/20 focus-visible:outline"
        >
          Focus
        </button>
        {planet && (
          <button
            type="button"
            onClick={() => onSelect(selectedId, following ? "free" : "follow")}
            className="rounded-md bg-sky-200 px-2 py-2 font-medium text-gray-950 hover:bg-sky-100 focus-visible:outline"
          >
            {following ? "Stop following" : "Follow"}
          </button>
        )}
      </div>
      {compact && (
        <details key={selectedId}>
          <summary className="cursor-pointer py-3 text-sky-200">
            {planet ? `Planet details · ${rows[0][1]} from Sun` : "Sun details"}
          </summary>
          {facts}
        </details>
      )}
    </section>
  );
}

export function CenteredNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-gray-400">
      <p className="max-w-sm">{children}</p>
    </div>
  );
}

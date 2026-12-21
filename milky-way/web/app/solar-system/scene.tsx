import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import {
  eclipticToScene,
  hostDisplayRadius,
  planetDisplayRadius,
  planetScenePosition,
} from "../astronomy/display";
import { DEGREES, ECLIPTIC_TO_SCENE, sunToGalacticCentre } from "../astronomy/frames";
import { orbitPath } from "../astronomy/kepler";
import type { Planet, PlanetarySystem, RingSystem } from "../astronomy/system";
import {
  cameraMove, eclipticNorth, homePosition, levelCamera, levelError, lookDrag, rollCamera,
} from "./camera";
import { placeMarker, type MarkerBox } from "./marker-layout";
import { advance, type CameraInput, type CameraView, type SimulationClock } from "./simulation";
import { bandedTexture, glowTexture, ringTexture } from "./textures";

type SceneProps = {
  system: PlanetarySystem;
  compact: boolean;
  clock: SimulationClock;
  view: CameraView;
  onSelect: (id: string, mode?: "free" | "focus") => void;
  onRelease: (view: CameraView) => void;
  input: CameraInput;
};

type Controls = {
  target: THREE.Vector3;
  minDistance: number;
  domElement?: HTMLElement;
  enableRotate: boolean;
  update(): void;
};

const HOST_OVERVIEW_DISTANCE = 160;
const GALACTIC_CENTRE_GUIDE_LENGTH = 420;
const ROLL_RATE = (60 * Math.PI) / 180;

const eclipticQuaternion = (() => {
  const m = ECLIPTIC_TO_SCENE;
  const matrix = new THREE.Matrix4().set(
    m[0][0], m[0][1], m[0][2], 0,
    m[1][0], m[1][1], m[1][2], 0,
    m[2][0], m[2][1], m[2][2], 0,
    0, 0, 0, 1,
  );
  return new THREE.Quaternion().setFromRotationMatrix(matrix);
})();

function focusDistance(system: PlanetarySystem, target: string): number {
  const planet = system.planets.find((p) => p.id === target);
  if (!planet) return hostDisplayRadius() * 8;
  const multiple = planet.appearance.rings ? 14 : 8;
  return planetDisplayRadius(planet.physical.radiusKm) * multiple;
}

function minimumDistance(system: PlanetarySystem, target: string): number {
  const planet = system.planets.find((p) => p.id === target);
  const radius = planet ? planetDisplayRadius(planet.physical.radiusKm) : hostDisplayRadius();
  return radius * 1.6;
}

function initialCameraPosition(): THREE.Vector3 {
  return homePosition(HOST_OVERVIEW_DISTANCE);
}

type MarkerRegistry = Map<string, HTMLElement>;

function SolarSystemScene(props: SceneProps) {
  const position = useMemo(initialCameraPosition, []);
  const up = useMemo(eclipticNorth, []);
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const gesture = useRef({ x: 0, y: 0, suppressClick: false });
  const markers = useMemo<MarkerRegistry>(() => new Map(), []);
  const register = (id: string) => (element: HTMLElement | null) => {
    if (element) markers.set(id, element);
    else markers.delete(id);
  };
  const { distanceLy } = sunToGalacticCentre(props.system.host.galactocentricPc);
  const bodies = [{ id: "host", name: props.system.host.name }, ...props.system.planets];

  return (
    <div
      ref={setSurface}
      className="relative h-full w-full select-none"
      onPointerDownCapture={(event) => {
        gesture.current = {
          x: event.clientX,
          y: event.clientY,
          suppressClick: !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey,
        };
      }}
      onPointerMoveCapture={(event) => {
        if (!event.buttons || gesture.current.suppressClick) return;
        const { x, y } = gesture.current;
        if (Math.hypot(event.clientX - x, event.clientY - y) > 4) gesture.current.suppressClick = true;
      }}
      onClickCapture={(event) => {
        // A drag can end with a click on the mesh or its HTML label. Keep keyboard activation.
        if (event.detail !== 0 && gesture.current.suppressClick) event.stopPropagation();
      }}
      onDoubleClickCapture={(event) => {
        if (gesture.current.suppressClick) event.stopPropagation();
      }}
    >
      <Canvas
        camera={{ position, up, fov: 45, near: 0.001, far: 20_000 }}
        gl={{ antialias: true, logarithmicDepthBuffer: true }}
        dpr={[1, 2]}
      >
        <color attach="background" args={["#000000"]} />
        <ClockDriver clock={props.clock} />
        <ambientLight intensity={0.05} />
        <pointLight position={[0, 0, 0]} intensity={3} decay={0} />
        <Host onSelect={props.onSelect} />
        {props.system.planets.map((planet) => (
          <OrbitPath
            key={`orbit-${planet.id}`}
            planet={planet}
            jd={props.clock.jd}
            selected={props.view.selectedId === planet.id}
          />
        ))}
        {props.system.planets.map((planet) => (
          <PlanetBody key={planet.id} planet={planet} clock={props.clock} onSelect={props.onSelect} />
        ))}
        <GalacticCentreGuide />
        {surface && (
          <OrbitControls
            makeDefault
            domElement={surface}
            enablePan
            screenSpacePanning
            enableDamping={false}
            maxDistance={6_000}
            onStart={() => { surface.style.cursor = "grabbing"; }}
            onEnd={() => { surface.style.cursor = ""; }}
          />
        )}
        <CameraRig
          system={props.system}
          clock={props.clock}
          view={props.view}
          onRelease={props.onRelease}
          input={props.input}
        />
        <MarkerProjector system={props.system} clock={props.clock} markers={markers}
          compact={props.compact} selectedId={props.view.selectedId} />
      </Canvas>

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {bodies.map((body) => (
          <div key={body.id} ref={register(body.id)} className="invisible absolute left-0 top-0">
            <Marker
              name={body.name}
              compact={props.compact}
              selected={props.view.selectedId === body.id}
              onSelect={(mode) => props.onSelect(body.id, mode)}
            />
          </div>
        ))}
        <div ref={register(GALACTIC_CENTRE_MARKER)} className="invisible absolute left-0 top-0 w-max">
          <div className="ml-2 -translate-y-1/2 whitespace-nowrap text-xs text-amber-200/80">
            Galactic centre → {Math.round(distanceLy).toLocaleString("en-US")} ly
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(SolarSystemScene);

const GALACTIC_CENTRE_MARKER = "galactic-centre";

/** Positions the DOM labels over their bodies each frame, without React renders. */
function MarkerProjector({
  system,
  clock,
  markers,
  compact,
  selectedId,
}: {
  system: PlanetarySystem;
  clock: SimulationClock;
  markers: MarkerRegistry;
  compact: boolean;
  selectedId: string;
}) {
  const point = useMemo(() => new THREE.Vector3(), []);
  // Reserve space for the selection first. Hidden bodies remain available in the strip.
  const order = useMemo(() => [
    selectedId,
    ...["host", ...system.planets.map((planet) => planet.id)].filter((id) => id !== selectedId),
    GALACTIC_CENTRE_MARKER,
  ], [system, selectedId]);
  const widths = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (!compact) return;
    const measure = () => {
      for (const [id, element] of markers) widths.current.set(id, element.offsetWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of markers.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [compact, markers]);
  useFrame(({ camera, size }) => {
    const placed: MarkerBox[] = [];
    for (const id of order) {
      const element = markers.get(id);
      if (!element) continue;
      const planet = system.planets.find((p) => p.id === id);
      if (planet) point.set(...planetScenePosition(planet.orbit, clock.jd));
      else if (id === GALACTIC_CENTRE_MARKER) point.set(GALACTIC_CENTRE_GUIDE_LENGTH, 0, 0);
      else point.set(0, 0, 0);
      point.project(camera);
      let onScreen = point.z > -1 && point.z < 1 && Math.abs(point.y) <= 1;
      const x = ((point.x + 1) / 2) * size.width;
      const y = ((1 - point.y) / 2) * size.height;
      if (compact && onScreen) {
        const side = placeMarker(placed, x, y, widths.current.get(id) ?? 85, size.width, id !== GALACTIC_CENTRE_MARKER);
        onScreen = side !== null;
        element.classList.toggle("marker-left", side === "left");
      }
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      element.style.visibility = onScreen ? "visible" : "hidden";
    }
  });
  return null;
}

function ClockDriver({ clock }: { clock: SimulationClock }) {
  useFrame((_, delta) => advance(clock, delta));
  return null;
}

function Host({ onSelect }: Pick<SceneProps, "onSelect">) {
  const radius = hostDisplayRadius();
  const glow = useMemo(() => glowTexture("white"), []);
  useEffect(() => () => glow.dispose(), [glow]);

  return (
    <group>
      <mesh
        onClick={(event) => {
          event.stopPropagation();
          onSelect("host");
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          onSelect("host", "focus");
        }}
      >
        <sphereGeometry args={[radius, 64, 32]} />
        <meshBasicMaterial toneMapped={false} />
      </mesh>
      <sprite scale={[radius * 9, radius * 9, 1]}>
        <spriteMaterial
          map={glow}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          transparent
          toneMapped={false}
        />
      </sprite>
    </group>
  );
}

function PlanetBody({
  planet,
  clock,
  onSelect,
}: {
  planet: Planet;
  clock: SimulationClock;
  onSelect: SceneProps["onSelect"];
}) {
  const group = useRef<THREE.Group>(null);
  const spinner = useRef<THREE.Group>(null);
  const radius = planetDisplayRadius(planet.physical.radiusKm);
  const { appearance } = planet;

  const colour = useMemo(() => new THREE.Color(...appearance.reflectanceRgb), [appearance]);
  // In Sol the four ringed planets are the giants. The neutral cloud pattern
  // modulates the measured spectral tint, never supplies a planet palette.
  const surface = useMemo(
    () => (appearance.hasRings ? bandedTexture(planet.id) : null),
    [appearance.hasRings, planet.id],
  );
  useEffect(() => () => surface?.dispose(), [surface]);

  useFrame((_, delta) => {
    if (!group.current || !spinner.current) return;
    const [x, y, z] = planetScenePosition(planet.orbit, clock.jd);
    group.current.position.set(x, y, z);
    // Spin follows simulated time but is capped, so fast playback stays legible.
    const revolutionsPerSecond = clock.paused
      ? 0
      : Math.min((clock.daysPerSecond * 24) / planet.physical.siderealRotationHours, 0.4);
    spinner.current.rotation.y += revolutionsPerSecond * 2 * Math.PI * Math.min(delta, 0.1);
  });

  return (
    <group ref={group}>
      <group quaternion={eclipticQuaternion}>
        {/* Illustrative orientation: tilt about a shared axis, not a measured pole direction. */}
        <group rotation-x={-planet.physical.obliquityDeg * DEGREES}>
          <group rotation-x={Math.PI / 2}>
            <group ref={spinner}>
              <mesh
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(planet.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onSelect(planet.id, "focus");
                }}
              >
                <sphereGeometry args={[radius, 64, 32]} />
                <meshStandardMaterial color={colour} map={surface} roughness={0.85} metalness={0} />
              </mesh>
            </group>
            {appearance.rings ? (
              <Rings planet={planet} rings={appearance.rings} />
            ) : null}
          </group>
        </group>
      </group>
    </group>
  );
}

function Rings({
  planet,
  rings,
}: {
  planet: Planet;
  rings: RingSystem;
}) {
  const scale = planetDisplayRadius(planet.physical.radiusKm) / planet.physical.radiusKm;
  const inner = rings.innerKm * scale;
  const outer = rings.outerKm * scale;

  const geometry = useMemo(() => {
    const ring = new THREE.RingGeometry(inner, outer, 160, 1);
    const positions = ring.attributes.position;
    const uv = ring.attributes.uv;
    for (let i = 0; i < positions.count; i++) {
      const r = Math.hypot(positions.getX(i), positions.getY(i));
      uv.setXY(i, (r - inner) / (outer - inner), 0.5);
    }
    return ring;
  }, [inner, outer]);
  const texture = useMemo(() => ringTexture(rings), [rings]);
  useEffect(
    () => () => {
      geometry.dispose();
      texture.dispose();
    },
    [geometry, texture],
  );

  return (
    <mesh geometry={geometry} rotation-x={-Math.PI / 2}>
      {/* Unlit, so the rings stay visible from their shadowed face. */}
      <meshBasicMaterial map={texture} color="#b8ad94" side={THREE.DoubleSide} transparent depthWrite={false} />
    </mesh>
  );
}

function OrbitPath({ planet, jd, selected }: { planet: Planet; jd: number; selected: boolean }) {
  // Mean elements drift slowly, so the path for the opening date stays valid on screen.
  const points = useMemo(
    () => orbitPath(planet.orbit, jd, 512).map((p) => new THREE.Vector3(...eclipticToScene(p))),
    [planet.orbit],
  );
  return (
    <Line
      points={points}
      color={selected ? "#9ec5ff" : "#7d8aa3"}
      lineWidth={selected ? 1.6 : 1}
      transparent
      opacity={selected ? 0.75 : 0.28}
      depthWrite={false}
    />
  );
}

function GalacticCentreGuide() {
  const points = useMemo(
    () => [new THREE.Vector3(0, 0, 0), new THREE.Vector3(GALACTIC_CENTRE_GUIDE_LENGTH, 0, 0)],
    [],
  );
  return (
    <Line points={points} color="#f0b86e" lineWidth={1} dashed dashSize={4} gapSize={4} transparent opacity={0.45} />
  );
}

function Marker({ name, selected, compact, onSelect }: {
  name: string;
  selected: boolean;
  compact: boolean;
  onSelect: (mode: "free" | "focus") => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect("free")}
      onDoubleClick={() => onSelect("focus")}
      className={`pointer-events-auto flex -translate-x-[7px] -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded text-xs transition-colors ${
        compact ? "h-10 [.marker-left_&]:translate-x-[calc(7px-100%)] [.marker-left_&]:flex-row-reverse" : "px-0.5"
      } ${
        selected ? "text-sky-200" : "text-gray-400 hover:text-gray-100"
      }`}
    >
      <span
        aria-hidden
        className={`block size-3.5 rounded-full border ${selected ? "border-sky-300" : "border-gray-500/70"}`}
      />
      <span className="ml-1">{name}</span>
    </button>
  );
}

function CameraRig({
  system,
  clock,
  view,
  onRelease,
  input,
}: Omit<SceneProps, "onSelect" | "compact">) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as unknown as Controls | null;
  const move = useRef<ReturnType<typeof cameraMove> | null>(null);
  const body = useMemo(() => new THREE.Vector3(), []);
  const planet = system.planets.find((p) => p.id === view.selectedId);

  useEffect(() => {
    const surface = controls?.domElement;
    if (!surface || !controls || view.mode !== "free") return;
    let endDrag: (() => void) | undefined;

    const start = (down: PointerEvent) => {
      if (down.pointerType !== "mouse" || down.button !== 0 || down.altKey ||
          down.ctrlKey || down.metaKey || down.shiftKey) return;

      // Run before OrbitControls sees this press. Modified drags, touch and
      // Follow mode keep their normal orbit, pan and zoom bindings.
      endDrag?.();
      const turn = lookDrag(camera.position, controls.target, camera.up, surface.clientHeight);
      controls.enableRotate = false;
      surface.style.cursor = "grabbing";
      const drag = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return;
        turn(event.clientX - down.clientX, event.clientY - down.clientY);
        controls.update();
      };
      const end = () => {
        controls.enableRotate = true;
        surface.style.cursor = "";
        window.removeEventListener("pointermove", drag);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("blur", end);
        endDrag = undefined;
      };
      endDrag = end;
      window.addEventListener("pointermove", drag);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      window.addEventListener("blur", end);
    };
    surface.addEventListener("pointerdown", start, true);
    return () => {
      endDrag?.();
      surface.removeEventListener("pointerdown", start, true);
    };
  }, [camera, controls, view.mode]);

  useLayoutEffect(() => {
    move.current = null;
    if (!controls || view.mode === "free") return;
    controls.minDistance = minimumDistance(system, view.selectedId);
    if (view.mode === "home") {
      controls.target.set(0, 0, 0);
      camera.position.copy(initialCameraPosition());
      camera.up.copy(eclipticNorth());
      controls.update();
      camera.updateMatrixWorld();
      onRelease(view);
      return;
    }
    move.current = cameraMove(
      camera.position, controls.target, focusDistance(system, view.selectedId), view.mode,
    );
  }, [camera, controls, system, view, onRelease]);

  const levelling = useRef(false);
  const seenLevel = useRef(input.level);
  const poles = useMemo(() => ({ ecliptic: eclipticNorth(), galactic: new THREE.Vector3(0, 1, 0) }), []);

  useFrame((_, delta) => {
    if (input.level !== seenLevel.current) {
      seenLevel.current = input.level;
      levelling.current = true;
    }
    if (controls && (input.roll !== 0 || levelling.current)) {
      const step = Math.min(delta, 0.1);
      if (input.roll !== 0) {
        levelling.current = false;
        rollCamera(camera.up, camera.position, controls.target, input.roll * ROLL_RATE * step);
      } else {
        const north = poles[input.north];
        const error = levelError(camera.up, camera.position, controls.target, north);
        if (Math.abs(error) < 1e-3) {
          levelCamera(camera.up, camera.position, controls.target, north);
          levelling.current = false;
        } else {
          rollCamera(camera.up, camera.position, controls.target, error * (1 - Math.exp(-step * 10)));
        }
      }
      controls.update();
    }
    if (move.current) {
      if (planet) body.set(...planetScenePosition(planet.orbit, clock.jd));
      else body.set(0, 0, 0);
      if (!move.current(body, delta)) {
        move.current = null;
        onRelease(view);
      }
    }
    // Project HTML markers with this frame's camera, not the previous frame's.
    camera.updateMatrixWorld();
  });

  return null;
}

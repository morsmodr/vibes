import { size, width } from "./domain.ts";

// One private Wasm instance per catchment. All fields are views into
// the same fixed memory, so the JS spill controls, edits and runoff
// diagnostics see exactly the state advanced by the compiled kernel.
export function kernel(module: WebAssembly.Module, survey = false) {
  const instance = new WebAssembly.Instance(module).exports;
  const start = instance.start as (width: number) => number;
  const memory = instance.memory as WebAssembly.Memory;
  let offset = start(width);
  // Both sizes reserve the same State layout. Expose only the live prefix.
  function take(length: number) {
    const used = survey ? (length === cells ? size ** 2 : (size + 2) ** 2) : length;
    const view = new Float32Array(memory.buffer, offset, used);
    offset += length * 4;
    return view;
  }
  const cells = width * width,
    padded = (width + 2) ** 2;
  let packed: Uint8Array | undefined;
  return {
    sealed: !survey,
    pack: survey ? undefined : (target: Uint8Array) => {
      const address = (instance.pack as () => number)();
      packed ??= new Uint8Array(memory.buffer, address, target.length);
      target.set(packed);
    },
    terrain: take(cells),
    depth: take(cells),
    surface: take(padded),
    fluxL: take(padded),
    fluxR: take(padded),
    fluxT: take(padded),
    fluxB: take(padded),
    step: (survey ? instance.survey_step : instance.step) as (dt: number, gain: number) => number,
  };
}
export type Kernel = ReturnType<typeof kernel>;

export function kernelsFromModule(module: WebAssembly.Module) {
  return { survey: kernel(module, true), live: kernel(module) };
}

export async function loadKernels(precompiled?: WebAssembly.Module) {
  try {
    if (precompiled) return kernelsFromModule(precompiled);
    const bytes = await fetch(new URL("./pipes.wasm", import.meta.url)).then((r) => r.arrayBuffer());
    const module = await WebAssembly.compile(bytes);
    return kernelsFromModule(module);
  } catch (error) {
    console.warn("Using JavaScript reach solver", error);
    return undefined;
  }
}

import { width } from "./domain.ts";

// One private Wasm instance per catchment. All fields are views into
// the same fixed memory, so the JS spill controls, edits and runoff
// diagnostics see exactly the state advanced by the compiled kernel.
export function kernel(module: WebAssembly.Module) {
  const instance = new WebAssembly.Instance(module).exports;
  const start = instance.start as (width: number) => number;
  const memory = instance.memory as WebAssembly.Memory;
  let offset = start(width);
  function take(length: number) {
    const view = new Float32Array(memory.buffer, offset, length);
    offset += length * 4;
    return view;
  }
  const cells = width * width,
    padded = (width + 2) ** 2;
  return {
    terrain: take(cells),
    depth: take(cells),
    surface: take(padded),
    fluxL: take(padded),
    fluxR: take(padded),
    fluxT: take(padded),
    fluxB: take(padded),
    step: instance.step as (dt: number, gain: number) => number,
  };
}
export type Kernel = ReturnType<typeof kernel>;

export async function loadKernel() {
  try {
    const bytes = await fetch(new URL("./pipes.wasm", import.meta.url)).then((r) => r.arrayBuffer());
    return kernel(await WebAssembly.compile(bytes));
  } catch (error) {
    console.warn("Using JavaScript reach solver", error);
    return undefined;
  }
}

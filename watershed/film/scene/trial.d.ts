import type { Scene } from 'three/webgpu';
export function prepare(v:{scene:Scene;depth:Float32Array}):(r:Record<string,number>)=>void;

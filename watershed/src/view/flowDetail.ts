import { riverWaves, writeWaves } from "./river-waves.ts";
import { wakeField, type Body, type Flow } from "./high-water/wake.ts";
import type { Site } from "../reach/plan.ts";
import { SEASON_STEPS } from "../tuning.ts";
import { STEPS_PER_SECOND } from "../game.ts";

export const interval = STEPS_PER_SECOND / 30;
export type Detail = { tick: number; waves: Uint32Array; wake: Uint32Array };
// At 240 Hz this samples every other gameplay rule tick. The worker keeps
// only the newest packet, independent of the renderer's buffer returns.
export function surface(n:number, seed:number, bodies:Body[], gate:Site) {
  const waves = riverWaves(n,seed);
  const wake = wakeField(n,seed,bodies,gate);
  return (frame:Flow, tick:number): Detail => {
    const fraction = Math.min(1, Math.max(0, (tick - 2*SEASON_STEPS + 1)/108));
    return {tick, waves:waves.advance(frame,1), wake:wake.advance(frame,1,false,fraction)};
  };
}

// Merge once at each supported texel, including where consecutive packets
// overlap. Reject dry neighbours at the actual displayed waterline.
export function mergeWake(pixels:Uint8Array, bubbles:Uint8Array, packet:Uint32Array,
                          d:Float32Array, width:number) {
  const side = width*2-1;
  for (const code of packet) {
    const p=code&524287, i=p*2, x=p%side, z=Math.floor(p/side), j=(x>>1)+width*(z>>1);
    if(d[j]<.08||((x&1)&&d[j+1]<.08)||((z&1)&&d[j+width]<.08)||((x&z&1)&&d[j+width+1]<.08))bubbles[i+1]=0;
    else pixels[i]=Math.min(246,Math.max(10,pixels[i]+bubbles[i]-128));
    bubbles[i]=128;
  }
}
export function unpack(pixels:Uint8Array, bubbles:Uint8Array, p:Detail, d:Float32Array, n:number) {
  writeWaves(pixels,p.waves,p.waves,0);
  writeWaves(bubbles,p.wake,p.wake,0);
  mergeWake(pixels,bubbles,p.wake,d,n);
}

// Unit-area version of WaterSim.stepOnce for the survey and live river. Keep JS expression
// order, f64 arithmetic and f32 stores, including at wet/dry transitions.
// Each instance owns its state. No allocator, memory growth or frame copies.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const N: usize = 288;
const W: usize = N + 2;
const M: usize = N * N;
const P: usize = W * W;
#[repr(C)]
struct State {
    bed: [f32; M],
    depth: [f32; M],
    surface: [f32; P],
    l: [f32; P],
    r: [f32; P],
    t: [f32; P],
    b: [f32; P],
}
static mut GRID: State = State {
    bed: [0.; M],
    depth: [0.; M],
    surface: [0.; P],
    l: [0.; P],
    r: [0.; P],
    t: [0.; P],
    b: [0.; P],
};
#[no_mangle]
pub fn start(n: usize) -> usize {
    assert!(n == N);
    unsafe { (*core::ptr::addr_of_mut!(GRID)).surface.fill(f32::INFINITY) }
    core::ptr::addr_of!(GRID) as usize
}

use core::arch::wasm32::*;

// Pair two neighbouring cells. Pair loads and stores never cross the
// ghost ring. Keep the force, limiter and balance in double precision.
#[inline(always)]
fn pair(a: &[f32], i: usize) -> v128 {
    debug_assert!(i + 1 < a.len());
    unsafe { f64x2_promote_low_f32x4(v128_load64_zero(a.as_ptr().add(i).cast())) }
}
#[inline(always)]
fn put(a: &mut [f32], i: usize, v: v128) {
    debug_assert!(i + 1 < a.len());
    unsafe { v128_store64_lane::<0>(f32x4_demote_f64x2_zero(v), a.as_mut_ptr().add(i).cast()) }
}
#[inline(always)]
fn flow(pipe: v128, level: v128, adjacent: v128, k: v128) -> v128 {
    let v = f64x2_add(
        f64x2_mul(pipe, f64x2_splat(0.995)),
        f64x2_mul(k, f64x2_sub(level, adjacent)),
    );
    f64x2_pmax(f64x2_splat(0.), v)
}

#[no_mangle]
pub fn step(dt: f64, gain: f64) -> f64 {
    advance::<N, W, true>(dt, gain)
}

// The original open valley determines the homes and dry mask. Give it
// its own instance and stride so the sealed receiver never sees its flux.
#[no_mangle]
pub fn survey_step(dt: f64, gain: f64) -> f64 {
    advance::<256, 258, false>(dt, gain)
}

fn advance<const N: usize, const W: usize, const SEALED: bool>(dt: f64, gain: f64) -> f64 {
    let State {
        bed,
        depth,
        surface: s,
        l,
        r,
        t,
        b,
    } = unsafe { &mut *core::ptr::addr_of_mut!(GRID) };
    // Vectorize surface = bed + depth (f32 + f32, bit-exact across 4 lanes; N is 256 or 288).
    let bed_ptr = bed.as_ptr();
    let dep_ptr = depth.as_ptr();
    let s_ptr = s.as_mut_ptr();
    for y in 0..N {
        let src_row = y * N;
        let dst_row = (y + 1) * W + 1;
        for x in (0..N).step_by(4) {
            unsafe {
                let b4 = v128_load(bed_ptr.add(src_row + x).cast());
                let d4 = v128_load(dep_ptr.add(src_row + x).cast());
                v128_store(s_ptr.add(dst_row + x).cast(), f32x4_add(b4, d4));
            }
        }
    }
    if !SEALED {
        for i in 0..N {
            s[(i + 1) * W] = bed[i * N];
            s[(i + 2) * W - 1] = bed[i * N + N - 1];
            s[1 + i] = bed[i];
            s[(N + 1) * W + 1 + i] = bed[(N - 1) * N + i];
        }
    }
    let k = f64x2_splat(dt * 9.81);
    let dt = f64x2_splat(dt);
    let zero = f64x2_splat(0.);
    for y in 0..N {
        for x in (0..N).step_by(2) {
            let p = (y + 1) * W + 1 + x;
            let d = pair(depth, y * N + x);
            if !v128_any_true(d) {
                // Skip dirtying L1/L2 cache lines when all 4 outgoing flux pairs are already zero.
                // Derive fresh shared pointers locally so no raw pointer crosses a &mut reborrow.
                let dirty = unsafe {
                    l.as_ptr().add(p).cast::<u64>().read_unaligned()
                        | r.as_ptr().add(p).cast::<u64>().read_unaligned()
                        | t.as_ptr().add(p).cast::<u64>().read_unaligned()
                        | b.as_ptr().add(p).cast::<u64>().read_unaligned()
                };
                if dirty != 0 {
                    put(l, p, zero);
                    put(r, p, zero);
                    put(t, p, zero);
                    put(b, p, zero);
                }
                continue;
            }
            let h = pair(s, p);
            let left = flow(pair(l, p), h, pair(s, p - 1), k);
            let right = flow(pair(r, p), h, pair(s, p + 1), k);
            let top = flow(pair(t, p), h, pair(s, p - W), k);
            let bottom = flow(pair(b, p), h, pair(s, p + W), k);
            let out = f64x2_mul(
                f64x2_add(f64x2_add(f64x2_add(left, right), top), bottom),
                dt,
            );
            let scale = v128_bitselect(f64x2_div(d, out), f64x2_splat(1.), f64x2_gt(out, d));
            put(l, p, f64x2_mul(left, scale));
            put(r, p, f64x2_mul(right, scale));
            put(t, p, f64x2_mul(top, scale));
            put(b, p, f64x2_mul(bottom, scale));
        }
    }
    let mut deficit = 0.;
    let gain_nonpos = gain <= 0.;
    let gain_v = f64x2_splat(gain);
    let r_ptr = r.as_ptr();
    let l_ptr = l.as_ptr();
    let b_ptr = b.as_ptr();
    let t_ptr = t.as_ptr();
    for y in 0..N {
        for x in (0..N).step_by(2) {
            let i = y * N + x;
            let p = (y + 1) * W + 1 + x;
            if gain_nonpos {
                // When dry with zero incoming flux and gain <= 0 (all 1,200 warmup steps + calm/drought
                // gameplay), Pass 2 already zeroed outgoing fluxes: net == 0, depth stays +0.0, and
                // two scalar subtractions preserve the exact IEEE-754 deficit order (0 ULP exact).
                let active = unsafe {
                    (depth.as_ptr().add(i).cast::<u64>().read_unaligned()
                        | r_ptr.add(p - 1).cast::<u64>().read_unaligned()
                        | l_ptr.add(p + 1).cast::<u64>().read_unaligned()
                        | b_ptr.add(p - W).cast::<u64>().read_unaligned()
                        | t_ptr.add(p + W).cast::<u64>().read_unaligned())
                        & 0x7fff_ffff_7fff_ffff
                };
                if active == 0 {
                    if gain < 0. {
                        deficit -= gain;
                        deficit -= gain;
                    }
                    continue;
                }
            }
            let incoming = f64x2_add(
                f64x2_add(f64x2_add(pair(r, p - 1), pair(l, p + 1)), pair(b, p - W)),
                pair(t, p + W),
            );
            let net = f64x2_sub(
                f64x2_sub(
                    f64x2_sub(f64x2_sub(incoming, pair(l, p)), pair(r, p)),
                    pair(t, p),
                ),
                pair(b, p),
            );
            let d = f64x2_add(
                f64x2_add(pair(depth, i), f64x2_mul(dt, net)),
                gain_v,
            );
            put(depth, i, f64x2_pmax(zero, d));
            // Scalar reduction preserves the precise evaporation audit order.
            let loss = f64x2_pmin(zero, d);
            deficit -= f64x2_extract_lane::<0>(loss);
            deficit -= f64x2_extract_lane::<1>(loss);
        }
    }
    deficit
}

// Match reach/frame.ts, channel.ts and current.ts in one pass. These
// arrays are display-only. No optical adjustment can enter the solve.
const COLS: usize = N / 8;
#[repr(C)]
struct Frame {
    river: [f32; M],
    bed: [f32; M],
    current: [u8; 2 * M],
    tiles: [u8; COLS * COLS],
}
static mut FRAME: Frame = Frame {
    river: [0.; M],
    bed: [0.; M],
    current: [0; 2 * M],
    tiles: [0; COLS * COLS],
};

#[no_mangle]
pub fn pack() -> usize {
    let g = unsafe { &*core::ptr::addr_of!(GRID) };
    let f = unsafe { &mut *core::ptr::addr_of_mut!(FRAME) };
    f.river.copy_from_slice(&g.depth);
    f.bed.copy_from_slice(&g.bed);
    f.tiles.fill(0);
    f.current.fill(128);
    for y in 0..N {
        for x in 0..N {
            let i = y * N + x;
            let d = g.depth[i] as f64;
            if d <= 0.012 {
                continue;
            }
            let p = (y + 1) * W + 1 + x;
            let left = g.r[p - 1] as f64 - g.l[p] as f64;
            let right = g.l[p + 1] as f64 - g.r[p] as f64;
            let top = g.b[p - W] as f64 - g.t[p] as f64;
            let bottom = g.t[p + W] as f64 - g.b[p] as f64;
            if d <= 0.18 && x > 0 && y > 0 && x + 1 < N && y + 1 < N {
                let mut incoming = 0.0_f64;
                let mut outgoing = 0.0_f64;
                for (j, q) in [(i - 1, left), (i + 1, right), (i - N, top), (i + N, bottom)] {
                    if g.depth[j] as f64 > 0.012 {
                        incoming = incoming.max(q);
                        outgoing = outgoing.max(-q);
                    }
                }
                let flow = incoming.min(outgoing);
                if flow > 0.15 {
                    let film = d.max(0.064 + 0.116 * (1.0_f64).min((flow - 0.15) / 0.28));
                    f.river[i] = film as f32;
                    f.bed[i] = (g.bed[i] as f64 + (d - film)) as f32;
                }
            }
            if d > 0.06 {
                let u = left - right;
                let v = top - bottom;
                let speed = f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(u * u + v * v)));
                let gain = 127. / (2. * d.max(0.14) * 2.7 + speed);
                f.current[i * 2] = byte(128. + u * gain);
                f.current[i * 2 + 1] = byte(128. + v * gain);
            }
            if f.river[i] as f64 > 0.06 {
                // The tile to the left or above also owns this boundary.
                let k = (y / 8) * COLS + x / 8;
                f.tiles[k] = 1;
                let edge = x > 0 && x % 8 == 0;
                if edge {
                    f.tiles[k - 1] = 1;
                }
                if y > 0 && y % 8 == 0 {
                    f.tiles[k - COLS] = 1;
                    if edge {
                        f.tiles[k - COLS - 1] = 1;
                    }
                }
            }
        }
    }
    core::ptr::addr_of!(FRAME) as usize
}

// Math.round for nonnegative values, without a second rounding at 0.5.
fn byte(v: f64) -> u8 {
    let i = v as u8;
    i + ((v - i as f64) >= 0.5) as u8
}

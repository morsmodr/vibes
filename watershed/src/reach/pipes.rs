// Sealed, unit-area version of WaterSim.stepOnce. Keep JS expression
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
    let State {
        bed,
        depth,
        surface: s,
        l,
        r,
        t,
        b,
    } = unsafe { &mut *core::ptr::addr_of_mut!(GRID) };
    for y in 0..N {
        for x in 0..N {
            let i = y * N + x;
            s[(y + 1) * W + 1 + x] = bed[i] + depth[i];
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
                put(l, p, zero);
                put(r, p, zero);
                put(t, p, zero);
                put(b, p, zero);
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
    for y in 0..N {
        for x in (0..N).step_by(2) {
            let i = y * N + x;
            let p = (y + 1) * W + 1 + x;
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
                f64x2_splat(gain),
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

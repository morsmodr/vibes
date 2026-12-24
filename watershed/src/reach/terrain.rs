// Bit-exact (0 ULP) WASM SIMD128 terrain generator matching src/terrain.ts + src/drainage.ts.
// Preserves exact IEEE-754 f64 evaluation order, f32 TypedArray stores, and min-heap tie-breaking.
// Eliminates per-cell WASM->JS crossings by batching Basin sin per row (1024 calls vs 1M),
// computing droplet softness once in JS alongside pow(t, 1.4), and batching incision log1p in 1 call.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

use core::arch::wasm32::*;

const MAX_N: usize = 1024;
const MAX_CELLS: usize = MAX_N * MAX_N;
const DIR_SIZE: usize = 32768;
const MAX_WEIGHTS: usize = 512;
const MAX_ROWS: usize = 64;

#[link(wasm_import_module = "env")]
extern "C" {
    fn fill_dir(h: u32, idx: u32);
    fn sin_row(len: usize);
    fn log1p_batch(len: usize);
}

#[repr(C)]
struct TerrainState {
    // Public shared views (all 8-byte aligned, zero padding):
    h: [f32; MAX_CELLS],          // 0
    dir_cos: [f64; DIR_SIZE],     // 4 MiB
    dir_sin: [f64; DIR_SIZE],     // +256 KiB
    k_weights: [f64; MAX_WEIGHTS],// +256 KiB
    k_rows: [i32; MAX_ROWS * 3],  // +4 KiB  ([dy, x0, len] per circular-kernel row)
    seeds: [i32; 16],             // +768 B  (warpX(3), warpY(3), ridge(5), hill(5))
    minmax: [f64; 2],             // +64 B
    row_trig: [f64; MAX_N],       // +16 B   (batched Basin sin(7*wy + seed%11) per row)
    softness: [f64; MAX_CELLS],   // +8 KiB  (JS fills 0.7 + 0.3 * cos(h[i] * 1.9); reused as order/next & log1p_batch)
    // Internal scratch (zero-initialized in .bss):
    dir_tags: [u32; DIR_SIZE],
    bedrock: [f32; MAX_CELLS],    // reused as incision during post-drainage incision pass
    bed078: [f64; MAX_CELLS],     // reused as heap (first 4 MiB) + area (second 4 MiB)
    level: [f32; MAX_CELLS],
    seen: [u8; MAX_CELLS],
}

static mut STATE: TerrainState = TerrainState {
    h: [0.0; MAX_CELLS],
    dir_cos: [0.0; DIR_SIZE],
    dir_sin: [0.0; DIR_SIZE],
    k_weights: [0.0; MAX_WEIGHTS],
    k_rows: [0; MAX_ROWS * 3],
    seeds: [0; 16],
    minmax: [0.0; 2],
    row_trig: [0.0; MAX_N],
    softness: [0.0; MAX_CELLS],
    dir_tags: [0; DIR_SIZE],
    bedrock: [0.0; MAX_CELLS],
    bed078: [0.0; MAX_CELLS],
    level: [0.0; MAX_CELLS],
    seen: [0; MAX_CELLS],
};

static mut DIR_READY: bool = false;

#[no_mangle]
pub fn state_ptr() -> usize {
    unsafe {
        if !DIR_READY {
            DIR_READY = true;
            let st = &mut *core::ptr::addr_of_mut!(STATE);
            st.dir_cos.fill(1.0);
        }
    }
    core::ptr::addr_of!(STATE) as usize
}

#[inline(always)]
fn floor_f64(x: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_floor(f64x2_splat(x)))
}

#[inline(always)]
fn ceil_f64(x: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_ceil(f64x2_splat(x)))
}

#[inline(always)]
fn sqrt_f64(x: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(x)))
}

#[inline(always)]
fn abs_f64(x: f64) -> f64 {
    f64x2_extract_lane::<0>(f64x2_abs(f64x2_splat(x)))
}

// Exact ECMAScript Math.round(x) for finite x >= 0 (half toward +infinity).
#[inline(always)]
fn round_pos(x: f64) -> f64 {
    let f = floor_f64(x);
    if x - f >= 0.5 { f + 1.0 } else { f }
}

#[inline(always)]
fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let raw = (x - a) / (b - a);
    let t0 = if raw > 0.0 { raw } else { 0.0 };
    let t = if t0 < 1.0 { t0 } else { 1.0 };
    (t * t) * (3.0 - 2.0 * t)
}

#[inline(always)]
fn hash(ix: i32, iy: i32, seed: i32) -> u32 {
    let mut h = (ix.wrapping_mul(0x27d4eb2d_u32 as i32)
        ^ iy.wrapping_mul(0x165667b1_u32 as i32)
        ^ seed.wrapping_mul(0x9e3779b9_u32 as i32)) as u32;
    h = (h ^ (h >> 15)).wrapping_mul(0x85ebca6b);
    h = (h ^ (h >> 13)).wrapping_mul(0xc2b2ae35);
    h ^ (h >> 16)
}

#[cold]
#[inline(never)]
unsafe fn fill_dir_cold(st: *mut TerrainState, h: u32, i: usize) {
    (*st).dir_tags[i] = h;
    fill_dir(h, i as u32);
}

#[inline(always)]
unsafe fn direction(st: *mut TerrainState, ix: i32, iy: i32, seed: i32) -> (f64, f64) {
    let h = hash(ix, iy, seed);
    let i = (h as usize) & (DIR_SIZE - 1);
    if (*st).dir_tags[i] != h {
        fill_dir_cold(st, h, i);
    }
    ((*st).dir_cos[i], (*st).dir_sin[i])
}

struct Field<const OCTAVES: usize, const RIDGED: bool> {
    seeds: [i32; OCTAVES],
    g: [f64; 40],
    x0: [i32; OCTAVES],
    y0: [i32; OCTAVES],
}

impl<const OCTAVES: usize, const RIDGED: bool> Field<OCTAVES, RIDGED> {
    #[inline(always)]
    fn new(seeds: &[i32]) -> Self {
        let mut s = [0i32; OCTAVES];
        let mut i = 0;
        while i < OCTAVES {
            s[i] = seeds[i];
            i += 1;
        }
        Self {
            seeds: s,
            g: [0.0; 40],
            x0: [0x7fffffff; OCTAVES],
            y0: [0x7fffffff; OCTAVES],
        }
    }

    #[inline(always)]
    unsafe fn sample(&mut self, st: *mut TerrainState, x: f64, y: f64) -> f64 {
        let mut sum = 0.0_f64;
        let mut amp = 0.5_f64;
        let mut freq = 1.0_f64;
        let mut o = 0;
        while o < OCTAVES {
            let sx = x * freq;
            let sy = y * freq;
            let ix = floor_f64(sx) as i32;
            let iy = floor_f64(sy) as i32;
            let base = o * 8;
            if ix != self.x0[o] || iy != self.y0[o] {
                self.x0[o] = ix;
                self.y0[o] = iy;
                let s = self.seeds[o];
                let (c0, s0) = direction(st, ix, iy, s);
                let (c1, s1) = direction(st, ix + 1, iy, s);
                let (c2, s2) = direction(st, ix, iy + 1, s);
                let (c3, s3) = direction(st, ix + 1, iy + 1, s);
                self.g[base] = c0;
                self.g[base + 1] = s0;
                self.g[base + 2] = c1;
                self.g[base + 3] = s1;
                self.g[base + 4] = c2;
                self.g[base + 5] = s2;
                self.g[base + 6] = c3;
                self.g[base + 7] = s3;
            }
            let fx = sx - (ix as f64);
            let fy = sy - (iy as f64);
            let u = ((fx * fx) * fx) * (fx * (fx * 6.0 - 15.0) + 10.0);
            let v = ((fy * fy) * fy) * (fy * (fy * 6.0 - 15.0) + 10.0);
            let fx1 = fx - 1.0;
            let fy1 = fy - 1.0;
            let a = self.g[base] * fx + self.g[base + 1] * fy;
            let b = self.g[base + 2] * fx1 + self.g[base + 3] * fy;
            let c = self.g[base + 4] * fx + self.g[base + 5] * fy1;
            let d = self.g[base + 6] * fx1 + self.g[base + 7] * fy1;
            let value = ((a + (b - a) * u) + (c - a) * v) + (((((a - b) - c) + d) * u) * v);
            if RIDGED {
                let r = 1.0 - abs_f64(value * 1.4);
                sum += (amp * r) * r;
            } else {
                sum += amp * value;
            }
            amp *= 0.5;
            freq *= 2.0;
            o += 1;
        }
        sum
    }
}

#[no_mangle]
pub fn relief_raw(n: usize, basin: u32, seed_mod11: f64) {
    assert!(n <= MAX_N);
    let st = core::ptr::addr_of_mut!(STATE);
    unsafe {
        let seeds = core::ptr::read(core::ptr::addr_of!((*st).seeds));
        let mut warp_x = Field::<3, false>::new(&seeds[0..3]);
        let mut warp_y = Field::<3, false>::new(&seeds[3..6]);
        let mut ridge = Field::<5, true>::new(&seeds[6..11]);
        let mut hill = Field::<5, false>::new(&seeds[11..16]);

        let inv_n = n as f64;
        let is_basin = basin != 0;
        let mut min_v = f64::INFINITY;
        let mut max_v = f64::NEG_INFINITY;

        if !is_basin {
            for y in 0..n {
                let v = (y as f64) / inv_n;
                let row = y * n;
                for x in 0..n {
                    let u = (x as f64) / inv_n;
                    let wx = u + 0.18 * warp_x.sample(st, u * 2.0 + 5.2, v * 2.0 + 1.3);
                    let wy = v + 0.18 * warp_y.sample(st, u * 2.0 + 8.7, v * 2.0 + 2.8);
                    let back = 1.0 - wy;
                    let mountains = ridge.sample(st, wx * 3.0, wy * 3.0) * smoothstep(0.2, 0.9, back);
                    let hills = hill.sample(st, wx * 5.0, wy * 5.0);
                    let value = (back * 0.45 + mountains * 0.5) + hills * 0.22;
                    (*st).h[row + x] = value as f32;
                    if value < min_v { min_v = value; }
                    if value > max_v { max_v = value; }
                }
            }
        } else {
            // Batch sin(7*wy + seed%11) across each row (1024 calls total vs 1,048,576).
            let mut row_wx = [0.0_f64; MAX_N];
            let mut row_wy = [0.0_f64; MAX_N];
            for y in 0..n {
                let v = (y as f64) / inv_n;
                let row = y * n;
                for x in 0..n {
                    let u = (x as f64) / inv_n;
                    let wx = u + 0.18 * warp_x.sample(st, u * 2.0 + 5.2, v * 2.0 + 1.3);
                    let wy = v + 0.18 * warp_y.sample(st, u * 2.0 + 8.7, v * 2.0 + 2.8);
                    row_wx[x] = wx;
                    row_wy[x] = wy;
                    (*st).row_trig[x] = 7.0 * wy + seed_mod11;
                }
                sin_row(n);
                for x in 0..n {
                    let wx = row_wx[x];
                    let wy = row_wy[x];
                    let back = 1.0 - wy;
                    let mountains = ridge.sample(st, wx * 3.0, wy * 3.0) * smoothstep(0.2, 0.9, back);
                    let hills = hill.sample(st, wx * 5.0, wy * 5.0);
                    let wash = abs_f64((wx - 0.5) - 0.115 * (*st).row_trig[x]);
                    let shelf = smoothstep(0.09, 0.29, wash) * smoothstep(0.06, 0.52, back);
                    let rock = ((hills + mountains * 0.25) + shelf * 0.42) + back * 0.12;
                    let mesa = (0.18 * smoothstep(0.2, 0.31, rock) + 0.19 * smoothstep(0.4, 0.52, rock))
                        + 0.13 * smoothstep(0.59, 0.69, rock);
                    let flat = 1.0 - smoothstep(0.32, 0.69, back);
                    let value = (((((0.3 + 0.08 * flat) * (1.0 - v))
                        + ((0.105 * (1.0 - 0.8 * flat)) * hills))
                        + (0.055 * mountains))
                        + (mesa * smoothstep(0.13, 0.33, back)))
                        + (0.08 * wash);
                    (*st).h[row + x] = value as f32;
                    if value < min_v { min_v = value; }
                    if value > max_v { max_v = value; }
                }
            }
        }
        (*st).minmax[0] = min_v;
        (*st).minmax[1] = max_v;
    }
}

#[no_mangle]
pub fn erode_full(n: usize, rng_seed: u32, radius: f64, weight_sum: f64, row_count: usize) {
    assert!(n <= MAX_N && row_count <= MAX_ROWS);
    let st = core::ptr::addr_of_mut!(STATE);
    let m = n * n;
    let scale = (n as f64) / 256.0;
    let scale2 = scale * scale;

    // 1. Copy bedrock and compute exact bed078 = bedrock[i] * 0.78.
    //    (st.softness[0..m] was pre-filled by JS in the pow(t, 1.4) pass, so zero extern calls in droplet loop!)
    let h_ptr = unsafe { core::ptr::addr_of_mut!((*st).h) as *mut f32 };
    let bed_ptr = unsafe { core::ptr::addr_of_mut!((*st).bedrock) as *mut f32 };
    let bed078_ptr = unsafe { core::ptr::addr_of_mut!((*st).bed078) as *mut f64 };
    let soft_ptr = unsafe { core::ptr::addr_of_mut!((*st).softness) as *mut f64 };
    let w_ptr = unsafe { core::ptr::addr_of!((*st).k_weights) as *const f64 };
    let r_ptr = unsafe { core::ptr::addr_of!((*st).k_rows) as *const i32 };
    let level_ptr = unsafe { core::ptr::addr_of_mut!((*st).level) as *mut f32 };
    let seen_ptr = unsafe { core::ptr::addr_of_mut!((*st).seen) as *mut u8 };

    unsafe {
        core::ptr::copy_nonoverlapping(h_ptr, bed_ptr, m);
    }
    let f078 = f64x2_splat(0.78);
    let mut idx = 0;
    while idx + 2 <= m {
        unsafe {
            let b = f64x2_promote_low_f32x4(v128_load64_zero(bed_ptr.add(idx).cast()));
            v128_store(bed078_ptr.add(idx).cast(), f64x2_mul(b, f078));
        }
        idx += 2;
    }
    while idx < m {
        unsafe {
            *bed078_ptr.add(idx) = (*bed_ptr.add(idx) as f64) * 0.78;
        }
        idx += 1;
    }

    // 2. Run 21,000 erosion droplets with f64x2 SIMD over contiguous kernel rows (0 extern calls!).
    let mut s = if rng_seed == 0 { 1 } else { rng_seed };
    let margin = ceil_f64(radius) + 1.0;
    let hi_bound = (n as f64) - margin;
    let nf = n as f64;
    let ni = n as isize;
    let four_v = f64x2_splat(4.0);
    let scale2_v = f64x2_splat(scale2);
    let weight_v = f64x2_splat(weight_sum);

    for _drop in 0..21000 {
        s ^= s << 13; s ^= s >> 17; s ^= s << 5;
        let mut x = ((s as f64) / 4294967296.0) * nf;
        s ^= s << 13; s ^= s >> 17; s ^= s << 5;
        let mut y = ((s as f64) / 4294967296.0) * nf;
        let mut vx = 0.0_f64;
        let mut vy = 0.0_f64;
        let mut load = 0.0_f64;
        let mut water = 1.0_f64;

        for _k in 0..36 {
            if !(x >= margin && x < hi_bound && y >= margin && y < hi_bound) {
                break;
            }
            let ix = floor_f64(x) as usize;
            let iy = floor_f64(y) as usize;
            let i = iy * n + ix;
            let u = x - (ix as f64);
            let v = y - (iy as f64);
            let (a, b, c, d, softness) = unsafe {
                (
                    *h_ptr.add(i) as f64,
                    *h_ptr.add(i + 1) as f64,
                    *h_ptr.add(i + n) as f64,
                    *h_ptr.add(i + n + 1) as f64,
                    *soft_ptr.add(i),
                )
            };
            let dx = ((a - b) * (1.0 - v) + (c - d) * v) * scale;
            let dy = ((a - c) * (1.0 - u) + (b - d) * u) * scale;
            vx = 0.24 * vx + dx;
            vy = 0.24 * vy + dy;
            let speed = sqrt_f64(vx * vx + vy * vy);
            if speed < 0.0001 {
                break;
            }
            vx /= speed;
            vy /= speed;
            let dot = vx * dx + vy * dy;
            let slope = if dot > 0.0 { dot } else { 0.0 };
            let cap_raw = slope * 3.6;
            let capacity = (if cap_raw < 2.3 { cap_raw } else { 2.3 }) * water;
            let cut = if capacity > load {
                ((capacity - load) * 0.29) * softness
            } else {
                (capacity - load) * 0.36
            };
            let cut_v = f64x2_splat(cut);
            let centre = (round_pos(y) as isize) * ni + (round_pos(x) as isize);
            let mut moved = 0.0_f64;
            let mut w_off = 0usize;

            for r in 0..row_count {
                let (rdy, rx0, rlen) = unsafe {
                    (*r_ptr.add(r * 3) as isize, *r_ptr.add(r * 3 + 1) as isize, *r_ptr.add(r * 3 + 2) as usize)
                };
                let mut cell = (centre + rdy * ni + rx0) as usize;
                let mut rem = rlen;
                while rem >= 2 {
                    unsafe {
                        let hi = f64x2_promote_low_f32x4(v128_load64_zero(h_ptr.add(cell).cast()));
                        let b78 = v128_load(bed078_ptr.add(cell).cast());
                        let bed = f64x2_promote_low_f32x4(v128_load64_zero(bed_ptr.add(cell).cast()));
                        let wv = v128_load(w_ptr.add(w_off).cast());
                        let l1 = f64x2_sub(hi, b78);
                        let l2 = f64x2_add(f64x2_sub(hi, bed), four_v);
                        let desired = f64x2_div(f64x2_mul(f64x2_mul(cut_v, wv), scale2_v), weight_v);
                        let lim = v128_bitselect(l1, l2, f64x2_lt(l1, l2));
                        let amount = v128_bitselect(lim, desired, f64x2_lt(lim, desired));
                        v128_store64_lane::<0>(f32x4_demote_f64x2_zero(f64x2_sub(hi, amount)), h_ptr.add(cell).cast());
                        moved += f64x2_extract_lane::<0>(amount);
                        moved += f64x2_extract_lane::<1>(amount);
                    }
                    cell += 2;
                    w_off += 2;
                    rem -= 2;
                }
                if rem == 1 {
                    unsafe {
                        let hi = *h_ptr.add(cell) as f64;
                        let l1 = hi - *bed078_ptr.add(cell);
                        let l2 = (hi - (*bed_ptr.add(cell) as f64)) + 4.0;
                        let desired = ((cut * *w_ptr.add(w_off)) * scale2) / weight_sum;
                        let lim = if l1 < l2 { l1 } else { l2 };
                        let amount = if lim < desired { lim } else { desired };
                        *h_ptr.add(cell) = (hi - amount) as f32;
                        moved += amount;
                    }
                    w_off += 1;
                }
            }
            load += moved / scale2;
            x += vx * scale;
            y += vy * scale;
            water *= 0.965;
        }
    }

    // 3. Priority-flood drainage (reusing softness[8 MiB] for next[4 MiB] + order[4 MiB],
    //    and bed078[8 MiB] for heap[4 MiB] + area[4 MiB]).
    let next_ptr = soft_ptr as *mut i32;
    let order_ptr = unsafe { next_ptr.add(MAX_CELLS) };
    let heap_ptr = bed078_ptr as *mut i32;
    let area_ptr = unsafe { (bed078_ptr as *mut f32).add(MAX_CELLS) };
    let inc_ptr = bed_ptr;

    unsafe {
        core::slice::from_raw_parts_mut(next_ptr, m).fill(-1);
        core::slice::from_raw_parts_mut(seen_ptr, m).fill(0);
    }

    let mut heap_size: usize = 0;

    #[inline(always)]
    unsafe fn heap_push(heap_ptr: *mut i32, level_ptr: *const f32, size: &mut usize, i: i32) {
        let mut c = *size;
        *size = c + 1;
        let li = *level_ptr.add(i as usize);
        while c > 0 {
            let p = (c - 1) >> 1;
            let hp = *heap_ptr.add(p);
            if *level_ptr.add(hp as usize) <= li {
                break;
            }
            *heap_ptr.add(c) = hp;
            c = p;
        }
        *heap_ptr.add(c) = i;
    }

    #[inline(always)]
    unsafe fn heap_pop(heap_ptr: *mut i32, level_ptr: *const f32, size: &mut usize) -> i32 {
        let top = *heap_ptr;
        let ns = *size - 1;
        *size = ns;
        let last = *heap_ptr.add(ns);
        let l_last = *level_ptr.add(last as usize);
        let mut c = 0usize;
        while (c << 1) + 1 < ns {
            let l = (c << 1) + 1;
            let r = l + 1;
            let m_idx = if r < ns && *level_ptr.add(*heap_ptr.add(r) as usize) < *level_ptr.add(*heap_ptr.add(l) as usize) {
                r
            } else {
                l
            };
            let hm = *heap_ptr.add(m_idx);
            if *level_ptr.add(hm as usize) >= l_last {
                break;
            }
            *heap_ptr.add(c) = hm;
            c = m_idx;
        }
        *heap_ptr.add(c) = last;
        top
    }

    #[inline(always)]
    unsafe fn visit(
        i: usize,
        c: i32,
        lc: f64,
        h_ptr: *const f32,
        level_ptr: *mut f32,
        next_ptr: *mut i32,
        seen_ptr: *mut u8,
        heap_ptr: *mut i32,
        heap_size: &mut usize,
    ) {
        if *seen_ptr.add(i) != 0 {
            return;
        }
        *seen_ptr.add(i) = 1;
        let hi = *h_ptr.add(i) as f64;
        *level_ptr.add(i) = (if hi > lc { hi } else { lc }) as f32;
        *next_ptr.add(i) = c;
        heap_push(heap_ptr, level_ptr, heap_size, i as i32);
    }

    unsafe {
        for i in ((n - 1) * n)..m {
            *level_ptr.add(i) = *h_ptr.add(i);
            *seen_ptr.add(i) = 1;
            heap_push(heap_ptr, level_ptr, &mut heap_size, i as i32);
        }
        let mut k = 0usize;
        let n_minus_1 = n - 1;
        while heap_size > 0 {
            let c = heap_pop(heap_ptr, level_ptr, &mut heap_size);
            let cu = c as usize;
            *order_ptr.add(k) = c;
            k += 1;
            let cx = cu % n;
            let cy = cu / n;
            let lc = (*level_ptr.add(cu) as f64) + 1e-3;
            if cx > 0 && cx < n_minus_1 && cy > 0 && cy < n_minus_1 {
                visit(cu - n - 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu - n, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu - n + 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu - 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu + 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu + n - 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu + n, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                visit(cu + n + 1, c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
            } else {
                let mut dy = -1isize;
                while dy <= 1 {
                    let yy = (cy as isize) + dy;
                    if yy >= 0 && yy < ni {
                        let row = (yy as usize) * n;
                        let mut dx = -1isize;
                        while dx <= 1 {
                            let xx = (cx as isize) + dx;
                            if xx >= 0 && xx < ni {
                                visit(row + (xx as usize), c, lc, h_ptr, level_ptr, next_ptr, seen_ptr, heap_ptr, &mut heap_size);
                            }
                            dx += 1;
                        }
                    }
                    dy += 1;
                }
            }
        }

        // 4. Reverse priority-flood area accumulation + 1-shot batched log1p + radial incision stamp.
        //    After drainage, heap_ptr[0..m] (4 MiB) is dead -> reuse as cand_idx[0..c] & cand_slope[0..c] via level_ptr!
        let init_area = (1.0_f64 / scale2) as f32;
        core::slice::from_raw_parts_mut(area_ptr, m).fill(init_area);
        core::slice::from_raw_parts_mut(inc_ptr, m).fill(0.0);

        let cand_idx = heap_ptr; // dead heap (4 MiB = 1M i32s)
        let mut cand_count = 0usize;

        let mut kk = m;
        while kk > 0 {
            kk -= 1;
            let i = *order_ptr.add(kk) as usize;
            let to = *next_ptr.add(i);
            if to < 0 {
                continue;
            }
            let tou = to as usize;
            let ai = *area_ptr.add(i) as f64;
            *area_ptr.add(tou) = ((*area_ptr.add(tou) as f64) + ai) as f32;
            let hi = *h_ptr.add(i) as f64;
            if (*level_ptr.add(i) as f64) - hi > 0.05 {
                continue;
            }
            // Fast provable skip: when ai < 0.85, log1p(ai/9) * 1.28 <= 0.1155 < 0.12.
            if ai < 0.85 || hi * 0.16 < 0.12 {
                continue;
            }
            *cand_idx.add(cand_count) = i as i32;
            cand_count += 1;
        }

        // level_ptr and order_ptr are now dead: save cand_to[c] = next[i] into level_ptr (4 MiB),
        // freeing all 8 MiB (1M f64s) of st.softness for one-shot batched Math.log1p(ai / 9).
        let cand_to = level_ptr as *mut i32;
        for c in 0..cand_count {
            let i = *cand_idx.add(c) as usize;
            *cand_to.add(c) = *next_ptr.add(i);
        }
        let log_ptr = soft_ptr;
        for c in 0..cand_count {
            let i = *cand_idx.add(c) as usize;
            *log_ptr.add(c) = (*area_ptr.add(i) as f64) / 9.0;
        }
        if cand_count > 0 {
            log1p_batch(cand_count);
        }

        for c in 0..cand_count {
            let i = *cand_idx.add(c) as usize;
            let tou = *cand_to.add(c) as usize;
            let hi = *h_ptr.add(i) as f64;
            let dh = (hi - (*h_ptr.add(tou) as f64)) * scale;
            let slope = if dh > 0.0 { dh } else { 0.0 };
            let slope_c = if slope < 1.0 { slope } else { 1.0 };
            let p1 = hi * 0.16;
            let p2 = (*log_ptr.add(c)) * (0.28 + slope_c);
            let mut power = 2.6_f64;
            if p1 < power { power = p1; }
            if p2 < power { power = p2; }
            if power < 0.12 {
                continue;
            }
            let ai = *area_ptr.add(i) as f64;
            let r_raw = 1.6 + sqrt_f64(ai) * 0.14;
            let r = (if r_raw < 5.0 { r_raw } else { 5.0 }) * scale;
            let r2 = r * r;
            let x = (i % n) as isize;
            let y = (i / n) as isize;
            let v0_f = ceil_f64((y as f64) - r) as isize;
            let v1_f = floor_f64((y as f64) + r) as isize;
            let v0 = if v0_f > 0 { v0_f } else { 0 };
            let v1 = if v1_f < (n_minus_1 as isize) { v1_f } else { n_minus_1 as isize };
            let mut v = v0;
            while v <= v1 {
                let dy = y - v;
                let dy2 = (dy * dy) as f64;
                if dy2 < r2 {
                    let dx_max = floor_f64(sqrt_f64(r2 - dy2)) as isize;
                    let u0 = if x - dx_max > 0 { x - dx_max } else { 0 };
                    let u1 = if x + dx_max < (n_minus_1 as isize) { x + dx_max } else { n_minus_1 as isize };
                    let row = (v as usize) * n;
                    let mut u = u0;
                    while u <= u1 {
                        let dx = x - u;
                        let t = 1.0 - (((dx * dx) as f64) + dy2) / r2;
                        if t > 0.0 {
                            let val = (power * t) * t;
                            let j = row + (u as usize);
                            if val > (*inc_ptr.add(j) as f64) {
                                *inc_ptr.add(j) = val as f32;
                            }
                        }
                        u += 1;
                    }
                }
                v += 1;
            }
        }

        // Subtract incision from heights in f64 -> f32.
        for i in 0..m {
            let diff = (*h_ptr.add(i) as f64) - (*inc_ptr.add(i) as f64);
            *h_ptr.add(i) = (if diff > 0.0 { diff } else { 0.0 }) as f32;
        }
    }
}

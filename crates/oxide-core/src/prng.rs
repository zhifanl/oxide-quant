/// Deterministic SplitMix64 + Xoshiro256** PRNG.
/// Guarantees bit-exact synthetic markets and Monte Carlo simulations across
/// native multi-core servers (`x86_64` / `aarch64`) and Browser WebAssembly (`wasm32`).
#[derive(Debug, Clone)]
pub struct DeterministicRng {
    s: [u64; 4],
}

impl DeterministicRng {
    pub fn from_seed(seed: u64) -> Self {
        let mut sm = seed.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut s = [0_u64; 4];
        for slot in &mut s {
            sm = sm.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = sm;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            *slot = z ^ (z >> 31);
        }
        Self { s }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let result = (self.s[1].wrapping_mul(5)).rotate_left(7).wrapping_mul(9);
        let t = self.s[1] << 17;

        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];

        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        result
    }

    /// Uniform float in `(0.0, 1.0)`.
    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        let bits = (self.next_u64() >> 11) as f64 * (1.0 / ((1_u64 << 53) as f64));
        bits.clamp(1e-12, 1.0 - 1e-12)
    }

    #[inline]
    pub fn next_bool(&mut self, probability: f64) -> bool {
        self.next_f64() < probability
    }

    #[inline]
    pub fn next_usize(&mut self, upper_exclusive: usize) -> usize {
        if upper_exclusive <= 1 {
            0
        } else {
            (self.next_u64() % (upper_exclusive as u64)) as usize
        }
    }

    /// Standard normal `N(0, 1)` sample via Box-Muller transform.
    #[inline]
    pub fn next_gaussian(&mut self) -> f64 {
        let u1 = self.next_f64();
        let u2 = self.next_f64();
        (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos()
    }
}

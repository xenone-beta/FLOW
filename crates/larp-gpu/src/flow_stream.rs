//! Optional streaming headroom. No additional device queries on submission.
const MIB: u64 = 1 << 20;
pub(crate) fn enabled() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("FLOW_STREAMING").is_some_and(|s| s == "1"))
}

// Smooth transitions: a fluctuating budget must not produce a sudden step
// in the target. At 8, 12 and 16 GiB reserve an extra 192, 256 and 320 MiB.
pub(crate) fn extra(budget: u64) -> u64 {
    (64 * MIB + budget / 64).min(320 * MIB).min(budget / 32)
}

// Automatic in-world background compilation only. Never raise a stricter
// vendor, memory or user limit and never change shader preparation.
pub(crate) fn workers(old: usize, cores: usize, free: Option<u64>) -> usize {
    let by_cpu = (cores / 3).clamp(1, 6);
    let by_ram = free.map_or(6, |b| (b.saturating_sub(2 << 30) / (1536 * MIB)).clamp(1, 6) as usize);
    old.min(by_cpu).min(by_ram)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streaming_limits() {
        for (gb,mb) in [(0,0),(8,192),(12,256),(16,320),(24,320)] {
            assert_eq!(extra(gb << 30), mb * MIB);
        }
        let mut last = 0;
        for mb in 0..=32768 {
            let b = mb * MIB;
            let target = b.saturating_sub((b/32).max(160*MIB) + extra(b));
            assert!(target >= last && target <= b);
            last = target;
        }
        assert_eq!(workers(8,12,Some(5 << 30)),2);
        assert_eq!(workers(8,12,None),4);
        assert_eq!(workers(1,16,Some(32 << 30)),1);
        assert_eq!(workers(8,2,Some(0)),1);
    }
}

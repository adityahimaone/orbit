//! The values of the System Management Controller, which holds the sensors and the fans. Apple
//! documents none of it, so every read checks its type and every number its range.

/// A key is four letters.
pub fn key(name: &str) -> u32 {
    name.bytes().take(4).fold(0, |a, b| (a << 8) | u32::from(b))
}

pub fn name(key: u32) -> String {
    key.to_be_bytes().iter().map(|&b| b as char).collect()
}

/// A number, whichever of the ways this Mac writes it in.
pub fn decode(kind: &str, data: &[u8]) -> Option<f32> {
    let two = || data.get(..2).map(|d| u16::from_be_bytes([d[0], d[1]]));
    match kind {
        "flt " => data.get(..4).map(|d| f32::from_le_bytes([d[0], d[1], d[2], d[3]])),
        "fpe2" => two().map(|v| f32::from(v) / 4.0),
        "sp78" => two().map(|v| f32::from(v as i16) / 256.0),
        "ui8 " | "flag" => data.first().map(|&v| f32::from(v)),
        "ui16" => two().map(f32::from),
        "ui32" => data.get(..4).map(|d| u32::from_be_bytes([d[0], d[1], d[2], d[3]]) as f32),
        _ => None,
    }
    .filter(|v| v.is_finite())
}

pub fn encode(kind: &str, value: f32) -> Option<Vec<u8>> {
    match kind {
        "flt " => Some(value.to_le_bytes().to_vec()),
        "fpe2" => Some(((value * 4.0) as u16).to_be_bytes().to_vec()),
        "ui8 " | "flag" => Some(vec![value as u8]),
        _ => None,
    }
}

/// Whether a key is a temperature of the processor or of the graphics. Apple renames the sensors
/// with each chip, so they are found by their first letters and not by a list.
pub fn sensor(key: &str) -> Option<Part> {
    // The charger sits next to the battery, not on the processor.
    if key == "TCHP" {
        return None;
    }
    match key.get(..2)? {
        "Tp" | "Te" | "TC" => Some(Part::Cpu),
        "Tg" | "TG" => Some(Part::Gpu),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Part {
    Cpu,
    Gpu,
}

/// Values outside this are a sensor that does not work, not a temperature.
pub fn plausible(t: f32) -> bool {
    (10.0..=125.0).contains(&t)
}

/// What the SMC lets us do. The real one is `mac::Smc`; tests use a made-up one.
pub trait Keys {
    /// Type and bytes. None when the Mac has no such key.
    fn read(&self, key: &str) -> Option<(String, Vec<u8>)>;
    /// False when the SMC refuses.
    fn write(&self, key: &str, data: &[u8]) -> bool;

    fn number(&self, key: &str) -> Option<f32> {
        let (kind, data) = self.read(key)?;
        decode(&kind, &data)
    }

    fn set(&self, key: &str, value: f32) -> bool {
        self.read(key).and_then(|(kind, _)| encode(&kind, value)).is_some_and(|d| self.write(key, &d))
    }
}

pub fn fans(smc: &dyn Keys) -> Vec<crate::sample::Fan> {
    let n = smc.number("FNum").unwrap_or(0.0).clamp(0.0, 4.0) as u8;
    let at = |i: u8, s: &str| smc.number(&format!("F{i}{s}")).filter(|v| (0.0..20_000.0).contains(v)).map_or(0, |v| v as u32);
    (0..n).map(|i| crate::sample::Fan { rpm: at(i, "Ac"), min: at(i, "Mn"), max: at(i, "Mx"), target: at(i, "Tg"), forced: smc.number(&format!("F{i}Md")) == Some(1.0) }).collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{cell::RefCell, collections::HashMap};

    /// A Mac with one fan. `locked` acts like the newer chips, which want `Ftst` first.
    #[derive(Default)]
    pub struct Fake {
        pub values: RefCell<HashMap<String, (String, Vec<u8>)>>,
        pub locked: bool,
    }

    impl Fake {
        pub fn new() -> Fake {
            let f = Fake::default();
            for (k, kind, v) in [("FNum", "ui8 ", 1.0), ("F0Ac", "flt ", 0.0), ("F0Mn", "flt ", 1200.0), ("F0Mx", "flt ", 6000.0), ("F0Tg", "flt ", 0.0), ("F0Md", "ui8 ", 0.0), ("Ftst", "ui8 ", 0.0)]
            {
                f.values.borrow_mut().insert(k.into(), (kind.into(), encode(kind, v).unwrap()));
            }
            f
        }
    }

    impl Keys for Fake {
        fn read(&self, key: &str) -> Option<(String, Vec<u8>)> {
            self.values.borrow().get(key).cloned()
        }
        fn write(&self, key: &str, data: &[u8]) -> bool {
            if self.locked && key.ends_with("Md") && data == [1] && self.number("Ftst") != Some(1.0) {
                return false;
            }
            match self.values.borrow_mut().get_mut(key) {
                Some(v) => {
                    v.1 = data.to_vec();
                    true
                }
                None => false,
            }
        }
    }

    #[test]
    fn numbers_in_both_ways_of_writing() {
        for kind in ["flt ", "fpe2", "ui8 "] {
            assert_eq!(decode(kind, &encode(kind, 200.0).unwrap()), Some(200.0), "{kind}");
        }
        assert_eq!(decode("sp78", &[0x36, 0x80]), Some(54.5));
        assert_eq!(decode("flt ", &[1, 2]), None);
        assert_eq!(decode("ch8*", &[1]), None);
        assert_eq!(name(key("F0Ac")), "F0Ac");
        assert_eq!((sensor("Tp09"), sensor("Tg05"), sensor("TB0T"), sensor("F")), (Some(Part::Cpu), Some(Part::Gpu), None, None));
        assert!(!plausible(0.0) && !plausible(f32::NAN) && plausible(54.0));
    }

    #[test]
    fn reads_the_fans() {
        let f = fans(&Fake::new());
        assert_eq!((f.len(), f[0].min, f[0].max, f[0].forced), (1, 1200, 6000, false));
        assert!(fans(&Fake::default()).is_empty());
    }
}

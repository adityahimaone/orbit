//! Talks to the AppleSMC service. Reading works for anyone, writing only for root.
use super::iokit::{IOIteratorNext, IOObjectRelease, IOServiceGetMatchingServices, IOServiceMatching};
use crate::smc::{Keys, Part, decode, key, name, plausible, sensor};
use std::ffi::c_void;

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOServiceOpen(service: u32, task: u32, kind: u32, connect: *mut u32) -> i32;
    fn IOServiceClose(connect: u32) -> i32;
    fn IOConnectCallStructMethod(connect: u32, selector: u32, input: *const c_void, input_size: usize, output: *mut c_void, output_size: *mut usize) -> i32;
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Version {
    major: u8,
    minor: u8,
    build: u8,
    reserved: u8,
    release: u16,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Limits {
    version: u16,
    length: u16,
    cpu: u32,
    gpu: u32,
    mem: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Info {
    size: u32,
    kind: u32,
    attributes: u8,
}

/// The one message of the service. Its layout is 80 bytes.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Message {
    key: u32,
    version: Version,
    limits: Limits,
    info: Info,
    result: u8,
    status: u8,
    command: u8,
    number: u32,
    bytes: [u8; 32],
}
const _: () = assert!(size_of::<Message>() == 80);

const HANDLE: u32 = 2;
const READ: u8 = 5;
const WRITE: u8 = 6;
const BY_INDEX: u8 = 8;
const ABOUT: u8 = 9;

pub struct Smc(u32);

impl Smc {
    pub fn open() -> Option<Smc> {
        unsafe {
            let mut iterator = 0;
            if IOServiceGetMatchingServices(0, IOServiceMatching(c"AppleSMC".as_ptr()), &mut iterator) != 0 {
                return None;
            }
            let service = IOIteratorNext(iterator);
            IOObjectRelease(iterator);
            if service == 0 {
                return None;
            }
            let mut connect = 0;
            let opened = IOServiceOpen(service, libc::mach_task_self(), 0, &mut connect);
            IOObjectRelease(service);
            (opened == 0).then_some(Smc(connect))
        }
    }

    fn call(&self, send: &Message) -> Option<Message> {
        let mut got = Message::default();
        let mut size = size_of::<Message>();
        let done = unsafe { IOConnectCallStructMethod(self.0, HANDLE, (send as *const Message).cast(), size_of::<Message>(), (&raw mut got).cast(), &mut size) };
        (done == 0 && got.result == 0).then_some(got)
    }

    fn info(&self, key: u32) -> Option<Info> {
        self.call(&Message { key, command: ABOUT, ..Default::default() }).map(|m| m.info).filter(|i| i.size > 0 && i.size <= 32)
    }

    /// The names of the temperature sensors this Mac has. Takes a moment, so ask once.
    pub fn sensors(&self) -> Vec<(String, Part)> {
        let count = self.number("#KEY").unwrap_or(0.0).clamp(0.0, 10_000.0) as u32;
        (0..count)
            .filter_map(|number| {
                let m = self.call(&Message { command: BY_INDEX, number, ..Default::default() })?;
                let n = name(m.key);
                let part = sensor(&n)?;
                let (kind, data) = self.read(&n)?;
                // Its value does not count yet: the graphics of an M1 reads nothing while it sleeps.
                decode(&kind, &data).filter(|_| kind == "flt " || kind == "sp78")?;
                Some((n, part))
            })
            .collect()
    }

    /// The hottest sensor of a part.
    pub fn hottest(&self, sensors: &[(String, Part)], part: Part) -> Option<f32> {
        sensors.iter().filter(|s| s.1 == part).filter_map(|s| self.number(&s.0)).filter(|&t| plausible(t)).reduce(f32::max)
    }
}

impl Drop for Smc {
    fn drop(&mut self) {
        unsafe { IOServiceClose(self.0) };
    }
}

impl Keys for Smc {
    fn read(&self, name_: &str) -> Option<(String, Vec<u8>)> {
        let k = key(name_);
        let info = self.info(k)?;
        let m = self.call(&Message { key: k, info, command: READ, ..Default::default() })?;
        Some((name(info.kind), m.bytes[..info.size as usize].to_vec()))
    }

    fn write(&self, name_: &str, data: &[u8]) -> bool {
        let k = key(name_);
        let Some(info) = self.info(k) else { return false };
        if data.len() != info.size as usize {
            return false;
        }
        let mut m = Message { key: k, info, command: WRITE, ..Default::default() };
        m.bytes[..data.len()].copy_from_slice(data);
        self.call(&m).is_some()
    }
}

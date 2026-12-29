//! The little of IOKit and CoreFoundation that is needed to read the registry: the battery, the
//! graphics and the disks tell about themselves there.
use std::ffi::{CStr, c_char, c_void};

pub type Ref = *const c_void;
pub type Object = u32;

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    pub fn IOServiceMatching(name: *const c_char) -> Ref;
    pub fn IOServiceGetMatchingServices(port: u32, matching: Ref, iterator: *mut Object) -> i32;
    pub fn IOIteratorNext(iterator: Object) -> Object;
    pub fn IOObjectRelease(object: Object) -> i32;
    fn IORegistryEntryCreateCFProperties(entry: Object, properties: *mut Ref, allocator: Ref, options: u32) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: Ref);
    fn CFGetTypeID(cf: Ref) -> usize;
    fn CFDictionaryGetTypeID() -> usize;
    fn CFNumberGetTypeID() -> usize;
    fn CFBooleanGetTypeID() -> usize;
    fn CFDictionaryGetValue(dict: Ref, key: Ref) -> Ref;
    fn CFNumberGetValue(number: Ref, kind: isize, value: *mut c_void) -> u8;
    fn CFBooleanGetValue(boolean: Ref) -> u8;
    fn CFStringCreateWithCString(allocator: Ref, s: *const c_char, encoding: u32) -> Ref;
}

const UTF8: u32 = 0x0800_0100;
const INT64: isize = 4;

/// The properties of one entry of the registry. Freed when dropped.
pub struct Properties(Ref);

impl Drop for Properties {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

fn value(dict: Ref, key: &CStr) -> Option<Ref> {
    unsafe {
        let name = CFStringCreateWithCString(std::ptr::null(), key.as_ptr(), UTF8);
        if name.is_null() {
            return None;
        }
        let v = CFDictionaryGetValue(dict, name);
        CFRelease(name);
        (!v.is_null()).then_some(v)
    }
}

fn number(v: Ref) -> Option<i64> {
    unsafe {
        if CFGetTypeID(v) == CFBooleanGetTypeID() {
            return Some(i64::from(CFBooleanGetValue(v)));
        }
        if CFGetTypeID(v) != CFNumberGetTypeID() {
            return None;
        }
        let mut out = 0i64;
        (CFNumberGetValue(v, INT64, (&raw mut out).cast()) != 0).then_some(out)
    }
}

impl Properties {
    pub fn number(&self, key: &CStr) -> Option<i64> {
        number(value(self.0, key)?)
    }
    /// A number inside a dictionary inside this one.
    pub fn inner(&self, dict: &CStr, key: &CStr) -> Option<i64> {
        let d = value(self.0, dict)?;
        if unsafe { CFGetTypeID(d) != CFDictionaryGetTypeID() } {
            return None;
        }
        number(value(d, key)?)
    }
}

/// Calls `each` for every service of a class.
pub fn each(class: &CStr, each: &mut dyn FnMut(Properties)) {
    unsafe {
        let mut iterator = 0;
        // The matching dictionary is taken over by this call.
        if IOServiceGetMatchingServices(0, IOServiceMatching(class.as_ptr()), &mut iterator) != 0 {
            return;
        }
        loop {
            let object = IOIteratorNext(iterator);
            if object == 0 {
                break;
            }
            let mut p: Ref = std::ptr::null();
            if IORegistryEntryCreateCFProperties(object, &mut p, std::ptr::null(), 0) == 0 && !p.is_null() {
                each(Properties(p));
            }
            IOObjectRelease(object);
        }
        IOObjectRelease(iterator);
    }
}

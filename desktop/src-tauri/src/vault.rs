//! What stays when the app quits: the last Today and Hub, what waits to be sent and the timer.
//! It is one encrypted file. Windows holds the key for this user; on a Mac it is in the Keychain,
//! read with macOS's own tool as orbit-link does, because the Keychain would ask again after each
//! update of an app that Apple did not sign.
use crate::os;
use std::{fs, path::PathBuf};

pub trait Vault: Send + Sync {
    fn load(&self) -> Option<Vec<u8>>;
    fn save(&self, plain: &[u8]) -> bool;
    fn clear(&self);
}

pub struct File(pub PathBuf);

impl Vault for File {
    fn load(&self) -> Option<Vec<u8>> {
        os::unseal(&fs::read(&self.0).ok()?)
    }
    fn save(&self, plain: &[u8]) -> bool {
        // Without a way to encrypt it, nothing is written.
        let Some(sealed) = os::seal(plain) else { return false };
        let new = self.0.with_extension("new");
        fs::write(&new, sealed).and_then(|_| fs::rename(new, &self.0)).is_ok()
    }
    fn clear(&self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Encryption with a key that the caller keeps. Used on the Mac, tested everywhere.
#[cfg(any(target_os = "macos", test))]
pub mod sealed {
    use chacha20poly1305::{
        KeyInit, XChaCha20Poly1305, XNonce,
        aead::{Aead, Generate},
    };
    const NONCE: usize = 24;

    pub fn new_key() -> [u8; 32] {
        chacha20poly1305::Key::generate().into()
    }
    pub fn seal(key: &[u8; 32], plain: &[u8]) -> Option<Vec<u8>> {
        let nonce = XNonce::generate();
        let mut out = nonce.to_vec();
        out.extend(XChaCha20Poly1305::new(key.into()).encrypt(&nonce, plain).ok()?);
        Some(out)
    }
    pub fn unseal(key: &[u8; 32], sealed: &[u8]) -> Option<Vec<u8>> {
        let (nonce, rest) = sealed.split_at_checked(NONCE)?;
        XChaCha20Poly1305::new(key.into()).decrypt(&XNonce::try_from(nonce).ok()?, rest).ok()
    }
    pub fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }
    pub fn unhex(s: &str) -> Option<[u8; 32]> {
        if s.len() != 64 || !s.is_ascii() {
            return None;
        }
        let v: Option<Vec<u8>> = (0..32).map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()).collect();
        v?.try_into().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_key_opens_it() {
        let key = sealed::new_key();
        let a = sealed::seal(&key, b"Secret plan").unwrap();
        assert!(!a.windows(6).any(|w| w == b"Secret"));
        assert_ne!(a, sealed::seal(&key, b"Secret plan").unwrap());
        assert_eq!(sealed::unseal(&key, &a).unwrap(), b"Secret plan");
        assert_eq!(sealed::unseal(&sealed::new_key(), &a), None);
        let mut broken = a.clone();
        *broken.last_mut().unwrap() ^= 1;
        assert_eq!(sealed::unseal(&key, &broken), None);
        assert_eq!(sealed::unseal(&key, b"short"), None);
        assert_eq!(sealed::unhex(&sealed::hex(&key)), Some(key));
        assert_eq!(sealed::unhex("zz"), None);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_no_file() {
        let f = File(std::env::temp_dir().join(format!("orbit-vault-{}", std::process::id())));
        assert_eq!(f.load(), None);
        assert!(f.save(b"x"));
        assert_eq!(f.load().unwrap(), b"x");
        assert_ne!(std::fs::read(&f.0).unwrap(), b"x");
        std::fs::write(&f.0, b"damaged").unwrap();
        assert_eq!(f.load(), None);
        f.clear();
        assert!(!f.0.exists());
    }
}

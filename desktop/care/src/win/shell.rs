//! What Explorer does for us: the Recycle Bin.
use std::{io, path::Path};
use windows::{
    Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHEmptyRecycleBinW, SHFILEOPSTRUCTW, SHFileOperationW},
    core::PCWSTR,
};

/// Moves a file or folder into the Recycle Bin. When it is too big for the bin, Windows asks
/// before it would delete it for good.
pub fn recycle(path: &Path) -> io::Result<()> {
    if !path.is_absolute() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    // A list of names, so it ends with two zeros.
    let mut from = super::wide(path);
    from.push(0);
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_SILENT | FOF_NOERRORUI).0 as u16,
        ..Default::default()
    };
    let code = unsafe { SHFileOperationW(&mut op) };
    if code == 0 && !op.fAnyOperationsAborted.as_bool() && std::fs::symlink_metadata(path).is_err() {
        Ok(())
    } else {
        Err(io::ErrorKind::Other.into())
    }
}

/// Empties the Recycle Bin of every drive. An empty one is no error to the owner.
pub fn empty_bin() {
    let _ = unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND) };
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_goes_to_the_bin() {
        let dir = crate::clean::tests::temp("bin");
        let f = crate::clean::tests::file(&dir, "gone.txt", 10);
        super::recycle(&f).unwrap();
        assert!(!f.exists());
        assert!(super::recycle(std::path::Path::new("relative")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

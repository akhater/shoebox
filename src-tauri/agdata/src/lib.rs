//! What an Argentum sidecar (`.agdata`) says about its photo's edit: none, an
//! edit, or an edit with a film look on (Argentum's two marks), and a
//! fingerprint of the edit that changes only when the edit does.
//!
//! The answer is Argentum's own: the same rule its library uses to show a photo
//! as edited (see the README for how that is kept true), with Argentum's
//! default settings. Written from the sidecar format; it contains no Argentum
//! code.
//!
//! ```
//! let sidecar = br#"{"version":1,"rating":0,"adjustments":{"exposure":0.5}}"#;
//! let status = agdata::status(sidecar, true).unwrap();
//! assert_eq!(status.kind, agdata::Kind::Edit);
//! ```
//!
//! The sidecar is read without being built: of its edit, only the values the
//! rule asks for are.

mod edited;
mod fingerprint;
mod mark;
mod name;
mod raw;
mod read;

use std::fmt;

pub use fingerprint::Fingerprint;
pub use mark::rule_mark;
pub use name::{EXTENSION, SidecarName, parse_sidecar_name, sidecar_name};
pub use raw::is_raw;

/// The version of Argentum's edited rule this crate answers by. It goes up
/// each time [`status`] may answer differently for the same sidecar, so a
/// caller that keeps answers knows to ask again for those it got before.
///
/// 1: Argentum's rule at 772b1b28 (2026-11-03). 2: at ea7fc370 (2026-12-10):
/// Lens Blur, Relight and Fog, Camera Look and the Fuji-ish looks, curves
/// thinned to 16 points, grain on provider looks.
pub const RULE_VERSION: u32 = 2;

/// How Argentum marks a photo in its library.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    /// No mark: no edit, or one that leaves the photo as it was.
    None,
    /// The edit mark (sliders).
    Edit,
    /// The film mark: an edit with a provider look on.
    Film,
}

/// What a sidecar says about its photo's edit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Status {
    pub kind: Kind,
    /// Changes when the edit changes; stays when only the rest of the sidecar
    /// (rating, tags, EXIF copy, history, snapshots) does.
    pub fingerprint: Fingerprint,
}

/// A sidecar that does not read as one: not UTF-8 text, or not a JSON object.
/// Argentum shows its photo unedited.
#[derive(Debug)]
pub struct Error;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the sidecar is not a JSON object in UTF-8 text")
    }
}

impl std::error::Error for Error {}

/// What the sidecar `bytes` says about its photo's edit. `is_raw`: whether the
/// photo is a RAW file, which changes what an untouched edit renders as. It
/// must be Argentum's own answer: [`is_raw`] of the photo's name, or true for a
/// `.tif`/`.tiff` that is a camera's RAW; see the README.
pub fn status(bytes: &[u8], is_raw: bool) -> Result<Status, Error> {
    let edit = read::edit(bytes)?;
    Ok(Status { kind: edited::kind(&edit.facts, is_raw), fingerprint: edit.fingerprint })
}

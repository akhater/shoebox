//! The rule mark: a word Argentum writes at the top of a photo's own sidecar
//! (key `agHighlights`, beside the rating, outside the edit) naming the
//! decode rule the photo renders by. An edit keeps the rule it was made with,
//! so the mark is part of what a render of the photo, or of one of its
//! virtual copies, looks like; the edit's fingerprint does not cover it.
//!
//! Read without building the sidecar: a sidecar that does not hold the key's
//! name is passed at once, and one that does is checked as JSON with its
//! top-level values kept as slices of its text.

use std::collections::HashMap;

use serde_json::value::RawValue;

/// The key the mark is kept under.
const KEY: &str = "agHighlights";

/// The rule mark of a photo's own sidecar `bytes`, as it is written there
/// (a word this crate does not judge). None when the sidecar holds no mark,
/// holds something other than text under its key, or does not read as a JSON
/// object in UTF-8 text: Argentum renders such a photo by its oldest rule.
///
/// Only a photo's own sidecar carries the rule; a virtual copy's mark, if it
/// has one, is not what its render follows.
pub fn rule_mark(bytes: &[u8]) -> Option<String> {
    if !contains(bytes, KEY.as_bytes()) {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    // Of a key given twice, the later counts.
    let top: HashMap<String, &RawValue> = serde_json::from_str(text).ok()?;
    serde_json::from_str::<String>(top.get(KEY)?.get()).ok()
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::rule_mark;

    #[test]
    fn the_mark_is_read_from_the_top_of_the_sidecar() {
        let marked = br#"{"version":1,"rating":2,"adjustments":{"exposure":0.5},"agHighlights":"pull-shadows"}"#;
        assert_eq!(rule_mark(marked).as_deref(), Some("pull-shadows"));
        // Wherever it stands among the others, whatever the layout.
        let first = b"{\n  \"agHighlights\" : \"later-rule\",\n  \"adjustments\": null\n}";
        assert_eq!(rule_mark(first).as_deref(), Some("later-rule"));
    }

    #[test]
    fn no_mark_is_none() {
        assert_eq!(rule_mark(br#"{"version":1,"rating":0,"adjustments":{"exposure":0.5}}"#), None);
        // The word inside the edit, or as a value elsewhere, is not the mark.
        assert_eq!(rule_mark(br#"{"adjustments":{"agHighlights":"pull"}}"#), None);
        assert_eq!(rule_mark(br#"{"tags":["agHighlights"]}"#), None);
        // Not text under the key.
        assert_eq!(rule_mark(br#"{"agHighlights":null}"#), None);
        assert_eq!(rule_mark(br#"{"agHighlights":3}"#), None);
        assert_eq!(rule_mark(br#"{"agHighlights":{"rule":"pull"}}"#), None);
    }

    #[test]
    fn a_sidecar_that_does_not_read_has_no_mark() {
        assert_eq!(rule_mark(b"{\"agHighlights\":\"pull\""), None, "cut short");
        assert_eq!(rule_mark(b"[\"agHighlights\",\"pull\"]"), None, "not an object");
        assert_eq!(rule_mark(b"{\"agHighlights\":\"pull\",\"x\":\"\xff\"}"), None, "not UTF-8");
        assert_eq!(rule_mark(b""), None);
    }

    #[test]
    fn the_later_of_a_key_given_twice_counts() {
        assert_eq!(
            rule_mark(br#"{"agHighlights":"pull","agHighlights":"pull-shadows"}"#).as_deref(),
            Some("pull-shadows")
        );
    }

    #[test]
    fn a_mark_after_a_long_history_is_found() {
        let history = format!("[{}]", vec![r#"{"exposure":0.25,"note":"x"}"#; 50_000].join(","));
        let text =
            format!(r#"{{"version":1,"rating":0,"adjustments":{{}},"agHistory":{history},"agHighlights":"pull"}}"#);
        assert!(text.len() > 1_000_000);
        assert_eq!(rule_mark(text.as_bytes()).as_deref(), Some("pull"));
    }
}

//! Preserve XML entity semantics when quick-xml emits a separate GeneralRef event.
pub(crate) fn reference_text(
    reference: &quick_xml::events::BytesRef<'_>,
) -> Result<String, String> {
    let name = reference.decode().map_err(|e| e.to_string())?;
    quick_xml::escape::unescape(&format!("&{name};"))
        .map(|text| text.into_owned())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn predefined_numeric_and_unknown_references() {
        for (name, text) in [("amp", "&"), ("lt", "<"), ("#32", " "), ("#x1F600", "😀")] {
            assert_eq!(
                reference_text(&quick_xml::events::BytesRef::new(name)).unwrap(),
                text
            );
        }
        assert!(reference_text(&quick_xml::events::BytesRef::new("unknown")).is_err());
    }
}

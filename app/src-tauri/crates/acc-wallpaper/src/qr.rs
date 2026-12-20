//! QR codes as SVG, made here: neither the upload address nor the Wi-Fi password leaves the PC.

use qrcodegen::{QrCode, QrCodeEcc};

/// Light modules around the code; scanners need four.
const QUIET_ZONE: i32 = 4;

/// Black on white in every theme, so that it always scans. `None` when the text is too long.
pub fn svg(text: &str) -> Option<String> {
    let code = QrCode::encode_text(text, QrCodeEcc::Medium).ok()?;
    let size = code.size();
    let mut path = String::new();
    for y in 0..size {
        for x in (0..size).filter(|x| code.get_module(*x, y)) {
            path.push_str(&format!("M{} {}h1v1h-1z", x + QUIET_ZONE, y + QUIET_ZONE));
        }
    }
    let side = size + 2 * QUIET_ZONE;
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {side} {side}\" \
         shape-rendering=\"crispEdges\"><path fill=\"#fff\" d=\"M0 0h{side}v{side}H0z\"/>\
         <path fill=\"#000\" d=\"{path}\"/></svg>"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_a_quiet_zone_and_no_reference_to_the_text() {
        let svg = svg("WIFI:T:WPA;S:Store;P:12345678;;").unwrap();
        assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 "));
        // The finder pattern's corner is the first dark module, four in from each side.
        assert!(svg.contains("d=\"M4 4h1v1h-1z"));
        assert!(!svg.contains("12345678"));
    }

    #[test]
    fn a_text_beyond_the_largest_code_is_refused() {
        assert_eq!(svg(&"x".repeat(5000)), None);
    }
}

use serde::{Deserialize, Serialize};

/// How Windows places the photo on the monitor (Settings › Personalization › Background).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FitMode {
    #[default]
    Fill,
    Fit,
    Stretch,
    Center,
    Tile,
    Span,
}

/// `HKCU\Control Panel\Desktop`: `WallpaperStyle` and `TileWallpaper`, `None` when the value is absent.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryStyle {
    pub wallpaper_style: Option<String>,
    pub tile_wallpaper: Option<String>,
}

impl FitMode {
    pub fn registry_style(self) -> RegistryStyle {
        let (style, tile) = match self {
            Self::Fill => ("10", "0"),
            Self::Fit => ("6", "0"),
            Self::Stretch => ("2", "0"),
            Self::Center => ("0", "0"),
            Self::Tile => ("0", "1"),
            Self::Span => ("22", "0"),
        };
        RegistryStyle {
            wallpaper_style: Some(style.to_owned()),
            tile_wallpaper: Some(tile.to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_each_mode_to_its_registry_values() {
        for (fit, style, tile) in [
            (FitMode::Fill, "10", "0"),
            (FitMode::Fit, "6", "0"),
            (FitMode::Stretch, "2", "0"),
            (FitMode::Center, "0", "0"),
            (FitMode::Tile, "0", "1"),
            (FitMode::Span, "22", "0"),
        ] {
            let values = fit.registry_style();
            assert_eq!(values.wallpaper_style.as_deref(), Some(style), "{fit:?}");
            assert_eq!(values.tile_wallpaper.as_deref(), Some(tile), "{fit:?}");
        }
    }

    #[test]
    fn defaults_to_fill_and_serializes_in_camel_case() {
        assert_eq!(FitMode::default(), FitMode::Fill);
        assert_eq!(
            serde_json::to_string(&FitMode::Center).unwrap(),
            "\"center\""
        );
    }
}

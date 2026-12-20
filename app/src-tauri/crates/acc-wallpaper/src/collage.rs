//! 1–6 photos → one picture of exactly the monitor's size, edge to edge.

use image::imageops::{self, FilterType};
use image::RgbImage;
use serde::Deserialize;

use crate::{photo, Monitor, WallpaperError};

pub const MAX_PHOTOS: usize = 6;

/// Photos per row, top to bottom, for 1 to 6 photos. Every row fills the width and all rows are
/// equally high, so five photos are three above two wider ones. The phone page gets this table.
pub const LAYOUTS: [&[u32]; MAX_PHOTOS] = [&[1], &[2], &[3], &[2, 2], &[3, 2], &[3, 3]];

/// One cell in monitor pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// The part of a photo to show, as fractions of its upright size.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Crop {
    /// Inside the photo, allowing for the phone's rounding.
    fn is_valid(&self) -> bool {
        const SLACK: f64 = 1e-3;
        let side = |at: f64, size: f64| {
            at.is_finite() && size > 0.0 && at >= -SLACK && at + size <= 1.0 + SLACK
        };
        side(self.x, self.w) && side(self.y, self.h)
    }

    /// The crop in photo pixels, narrowed around its centre to the cell's shape so nothing is
    /// stretched, and at least one pixel.
    fn pixels(&self, photo: (u32, u32), cell: &Cell) -> Cell {
        let (photo_width, photo_height) = (f64::from(photo.0), f64::from(photo.1));
        let aspect = f64::from(cell.width) / f64::from(cell.height);
        let (mut width, mut height) = (self.w * photo_width, self.h * photo_height);
        let centre = (
            self.x * photo_width + width / 2.0,
            self.y * photo_height + height / 2.0,
        );
        if width > height * aspect {
            width = height * aspect;
        } else {
            height = width / aspect;
        }
        let side = |centre: f64, size: f64, limit: u32| {
            let length = (size.round() as u32).clamp(1, limit);
            let start = (centre - f64::from(length) / 2.0).round().max(0.0) as u32;
            (start.min(limit - length), length)
        };
        let (x, width) = side(centre.0, width, photo.0);
        let (y, height) = side(centre.1, height, photo.1);
        Cell {
            x,
            y,
            width,
            height,
        }
    }
}

/// The cells for `count` photos. Neighbours share their rounded edge, so there is never a gap or
/// an overlap, and the outer edges are the monitor's.
pub fn cells(count: usize, monitor: Monitor) -> Vec<Cell> {
    let rows = LAYOUTS[count - 1];
    let edge = |index: u32, of: u32, length: u32| {
        ((f64::from(length) * f64::from(index)) / f64::from(of)).round() as u32
    };
    let mut cells = Vec::with_capacity(count);
    for (row, &columns) in (0u32..).zip(rows) {
        let top = edge(row, rows.len() as u32, monitor.height);
        let bottom = edge(row + 1, rows.len() as u32, monitor.height);
        for column in 0..columns {
            let left = edge(column, columns, monitor.width);
            cells.push(Cell {
                x: left,
                y: top,
                width: edge(column + 1, columns, monitor.width) - left,
                height: bottom - top,
            });
        }
    }
    cells
}

/// Puts the photos (encoded, in cell order) together. Decodes them one at a time.
pub fn compose(slots: &[(&[u8], Crop)], monitor: Monitor) -> Result<RgbImage, WallpaperError> {
    if slots.is_empty() || slots.len() > MAX_PHOTOS {
        return Err(WallpaperError::Collage("1 to 6 photos are needed"));
    }
    if slots.iter().any(|(_, crop)| !crop.is_valid()) {
        return Err(WallpaperError::Collage("a crop is outside its photo"));
    }
    let mut canvas = RgbImage::new(monitor.width, monitor.height);
    for ((bytes, crop), cell) in slots.iter().zip(cells(slots.len(), monitor)) {
        let photo = photo::decode_any(bytes)?;
        let part = crop.pixels(photo.dimensions(), &cell);
        let cut = imageops::crop_imm(&photo, part.x, part.y, part.width, part.height).to_image();
        let scaled = imageops::resize(&cut, cell.width, cell.height, FilterType::Lanczos3);
        imageops::replace(&mut canvas, &scaled, cell.x.into(), cell.y.into());
    }
    Ok(canvas)
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use image::{ImageFormat, Rgb};

    use super::*;

    const FULL: Crop = Crop {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };
    const COLORS: [[u8; 3]; MAX_PHOTOS] = [
        [250, 10, 10],
        [10, 250, 10],
        [10, 10, 250],
        [250, 250, 10],
        [250, 10, 250],
        [10, 250, 250],
    ];

    fn png(width: u32, height: u32, pixel: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        RgbImage::from_fn(width, height, |x, y| Rgb(pixel(x, y)))
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    fn monitor(width: u32, height: u32) -> Monitor {
        Monitor { width, height }
    }

    fn rect(x: u32, y: u32, width: u32, height: u32) -> Cell {
        Cell {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn layouts_on_a_full_hd_monitor() {
        let hd = monitor(1920, 1080);
        assert_eq!(cells(1, hd), [rect(0, 0, 1920, 1080)]);
        assert_eq!(
            cells(2, hd),
            [rect(0, 0, 960, 1080), rect(960, 0, 960, 1080)]
        );
        assert_eq!(cells(3, hd)[2], rect(1280, 0, 640, 1080));
        assert_eq!(cells(4, hd)[3], rect(960, 540, 960, 540));
        assert_eq!(
            cells(5, hd),
            [
                rect(0, 0, 640, 540),
                rect(640, 0, 640, 540),
                rect(1280, 0, 640, 540),
                rect(0, 540, 960, 540),
                rect(960, 540, 960, 540),
            ]
        );
        assert_eq!(cells(6, hd)[5], rect(1280, 540, 640, 540));
    }

    /// Sizes that do not divide evenly are where a one-pixel gap would show.
    #[test]
    fn every_pixel_belongs_to_exactly_one_cell() {
        for size in [
            (1920, 1080),
            (1366, 768),
            (2561, 1441),
            (1079, 1919),
            (101, 67),
        ] {
            for count in 1..=MAX_PHOTOS {
                let mut covered = vec![0u8; (size.0 * size.1) as usize];
                for cell in cells(count, monitor(size.0, size.1)) {
                    for y in cell.y..cell.y + cell.height {
                        for x in cell.x..cell.x + cell.width {
                            covered[(y * size.0 + x) as usize] += 1;
                        }
                    }
                }
                assert!(
                    covered.iter().all(|times| *times == 1),
                    "{count} on {size:?}"
                );
            }
        }
    }

    #[test]
    fn composed_photos_touch_and_fill_the_monitor_exactly() {
        for size in [(1366, 768), (641, 361)] {
            for count in 1..=MAX_PHOTOS {
                let photos: Vec<Vec<u8>> =
                    (0..count).map(|i| png(40, 30, |_, _| COLORS[i])).collect();
                let slots: Vec<_> = photos.iter().map(|p| (p.as_slice(), FULL)).collect();
                let image = compose(&slots, monitor(size.0, size.1)).unwrap();

                assert_eq!(image.dimensions(), size, "{count} photos");
                // Each pixel is its own cell's colour: no black seam, margin or blended edge.
                for (index, cell) in cells(count, monitor(size.0, size.1)).iter().enumerate() {
                    for y in cell.y..cell.y + cell.height {
                        for x in cell.x..cell.x + cell.width {
                            assert_eq!(
                                image.get_pixel(x, y).0,
                                COLORS[index],
                                "{count} photos, cell {index}, ({x}, {y})"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn shows_the_cropped_part_only() {
        // Four coloured quarters; the crop asks for the bottom right one.
        let quarters = png(200, 200, |x, y| COLORS[(x / 100 + 2 * (y / 100)) as usize]);
        let crop = Crop {
            x: 0.55,
            y: 0.55,
            w: 0.4,
            h: 0.4,
        };
        let image = compose(&[(&quarters, crop)], monitor(64, 64)).unwrap();
        assert!(image.pixels().all(|pixel| pixel.0 == COLORS[3]));
    }

    #[test]
    fn a_crop_of_another_shape_is_narrowed_not_stretched() {
        let cell = rect(0, 0, 100, 100);
        assert_eq!(FULL.pixels((400, 200), &cell), rect(100, 0, 200, 200));
        assert_eq!(FULL.pixels((200, 400), &cell), rect(0, 100, 200, 200));
        let tiny = Crop {
            x: 1.0,
            y: 1.0,
            w: 1e-9,
            h: 1e-9,
        };
        assert_eq!(tiny.pixels((400, 200), &cell), rect(399, 199, 1, 1));
    }

    #[test]
    fn refuses_impossible_requests() {
        let photo = png(4, 4, |_, _| COLORS[0]);
        let at = |x, w| Crop { x, w, ..FULL };
        let one = monitor(64, 64);
        for crop in [
            at(-0.1, 1.0),
            at(0.5, 0.6),
            at(0.0, 0.0),
            at(f64::NAN, 1.0),
            at(0.0, f64::INFINITY),
        ] {
            assert!(
                matches!(
                    compose(&[(&photo, crop)], one),
                    Err(WallpaperError::Collage(_))
                ),
                "{crop:?}"
            );
        }
        assert!(compose(&[], one).is_err());
        assert!(compose(&vec![(photo.as_slice(), FULL); 7], one).is_err());
        assert!(matches!(
            compose(&[(b"not a photo", FULL)], one),
            Err(WallpaperError::UnsupportedFormat)
        ));
    }
}

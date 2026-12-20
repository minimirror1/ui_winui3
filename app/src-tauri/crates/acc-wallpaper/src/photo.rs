//! One photo file → the bytes to store and a small preview.

use std::fs;
use std::io::{self, Cursor, Read};
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::error::ImageError;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, RgbImage};

use crate::WallpaperError;

/// Larger files are refused before they are read into memory.
pub const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024;
/// Per side. Panoramas fit; the decoded size is bounded by [`MAX_DECODED_BYTES`].
pub const MAX_SIDE: u32 = 30_000;
/// A 108-megapixel phone photo decodes to about 324 MB.
pub const MAX_DECODED_BYTES: u64 = 512 * 1024 * 1024;

const JPEG_QUALITY: u8 = 92;
/// High, so that the hard edges between photos stay clean.
const COLLAGE_QUALITY: u8 = 95;
const PREVIEW_QUALITY: u8 = 82;
const PREVIEW_SIZE: (u32, u32) = (1280, 720);

#[derive(Debug)]
pub struct Photo {
    /// What Windows gets: the original bytes, or a JPEG when it needs converting.
    pub bytes: Vec<u8>,
    pub extension: &'static str,
    /// Upright size in pixels.
    pub width: u32,
    pub height: u32,
    /// A JPEG that fits in 1280×720.
    pub preview: Vec<u8>,
}

/// Reads and fully decodes `path`. The format comes from the content, not the file name.
///
/// An upright JPEG, PNG or BMP is kept byte for byte. WebP (which the Windows wallpaper does not
/// reliably take) and photos with an EXIF rotation (which it ignores) become an upright JPEG.
pub fn load(path: &Path) -> Result<Photo, WallpaperError> {
    let bytes = read_limited(path)?;
    let format = image::guess_format(&bytes).map_err(|_| WallpaperError::UnsupportedFormat)?;
    let extension = match format {
        ImageFormat::Jpeg => "jpg",
        ImageFormat::Png => "png",
        ImageFormat::Bmp => "bmp",
        ImageFormat::WebP => "webp",
        _ => return Err(WallpaperError::UnsupportedFormat),
    };

    let (image, orientation) = decode(&bytes, format)?;
    let (width, height) = (image.width(), image.height());
    let preview = preview_of(&image)?;

    let keep = format != ImageFormat::WebP && orientation == Orientation::NoTransforms;
    let (bytes, extension) = if keep {
        (bytes, extension)
    } else {
        (encode_jpeg(&image, JPEG_QUALITY)?, "jpg")
    };
    Ok(Photo {
        bytes,
        extension,
        width,
        height,
        preview,
    })
}

/// A composed collage, ready to store.
pub fn from_collage(collage: RgbImage) -> Result<Photo, WallpaperError> {
    let image = DynamicImage::from(collage);
    Ok(Photo {
        bytes: encode_jpeg(&image, COLLAGE_QUALITY)?,
        extension: "jpg",
        width: image.width(),
        height: image.height(),
        preview: preview_of(&image)?,
    })
}

/// A photo from the phone, upright. The page sends JPEG; the others are for older browsers.
pub fn decode_any(bytes: &[u8]) -> Result<RgbImage, WallpaperError> {
    Ok(flatten(&decode(bytes, phone_format(bytes)?)?.0))
}

/// The format of an uploaded photo, by its content.
pub fn phone_format(bytes: &[u8]) -> Result<ImageFormat, WallpaperError> {
    image::guess_format(bytes)
        .ok()
        .filter(|format| {
            matches!(
                format,
                ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP
            )
        })
        .ok_or(WallpaperError::UnsupportedFormat)
}

fn preview_of(image: &DynamicImage) -> Result<Vec<u8>, WallpaperError> {
    if image.width() > PREVIEW_SIZE.0 || image.height() > PREVIEW_SIZE.1 {
        encode_jpeg(
            &image.thumbnail(PREVIEW_SIZE.0, PREVIEW_SIZE.1),
            PREVIEW_QUALITY,
        )
    } else {
        encode_jpeg(image, PREVIEW_QUALITY)
    }
}

fn read_limited(path: &Path) -> Result<Vec<u8>, WallpaperError> {
    let file = fs::File::open(path).map_err(WallpaperError::Read)?;
    if !file.metadata().map_err(WallpaperError::Read)?.is_file() {
        return Err(WallpaperError::Read(io::Error::new(
            io::ErrorKind::InvalidInput,
            "not a file",
        )));
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(WallpaperError::Read)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(WallpaperError::TooLarge(format!(
            "over {} MB",
            MAX_FILE_BYTES / 1024 / 1024
        )));
    }
    Ok(bytes)
}

fn decode(
    bytes: &[u8],
    format: ImageFormat,
) -> Result<(DynamicImage, Orientation), WallpaperError> {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_DECODED_BYTES);

    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(decode_error)?;
    // `into_decoder` leaves the output buffer out of `max_alloc`.
    if decoder.total_bytes() > MAX_DECODED_BYTES {
        let (width, height) = decoder.dimensions();
        return Err(WallpaperError::TooLarge(format!("{width}x{height}")));
    }
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(decoder).map_err(decode_error)?;
    image.apply_orientation(orientation);
    Ok((image, orientation))
}

fn decode_error(error: ImageError) -> WallpaperError {
    match error {
        ImageError::Limits(error) => WallpaperError::TooLarge(error.to_string()),
        other => WallpaperError::Decode(other.to_string()),
    }
}

fn encode_jpeg(image: &DynamicImage, quality: u8) -> Result<Vec<u8>, WallpaperError> {
    let mut out = Vec::new();
    flatten(image)
        .write_with_encoder(JpegEncoder::new_with_quality(&mut out, quality))
        .map_err(|error| WallpaperError::Decode(error.to_string()))?;
    Ok(out)
}

/// JPEG has no alpha: transparent parts become black, like the desktop behind a wallpaper.
fn flatten(image: &DynamicImage) -> RgbImage {
    if !image.color().has_alpha() {
        return image.to_rgb8();
    }
    let rgba = image.to_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let over_black = |channel: u8| (u16::from(channel) * u16::from(a) / 255) as u8;
        image::Rgb([over_black(r), over_black(g), over_black(b)])
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::path::PathBuf;

    use image::{Rgb, Rgba, RgbaImage};

    use super::*;

    pub(crate) fn encoded(format: ImageFormat, width: u32, height: u32) -> Vec<u8> {
        // Left half red, right half blue, so a rotation shows.
        let image = RgbImage::from_fn(width, height, |x, _| {
            if x < width / 2 {
                Rgb([250, 0, 0])
            } else {
                Rgb([0, 0, 250])
            }
        });
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, format).expect("an encode");
        out.into_inner()
    }

    fn file(dir: &tempfile::TempDir, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.path().join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    fn with_exif_orientation(jpeg: &[u8], orientation: u8) -> Vec<u8> {
        let mut exif = b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        exif.extend([orientation, 0, 0, 0, 0, 0, 0, 0]);
        let mut out = jpeg[..2].to_vec();
        out.extend([0xFF, 0xE1]);
        out.extend((exif.len() as u16 + 2).to_be_bytes());
        out.extend(exif);
        out.extend(&jpeg[2..]);
        out
    }

    /// A BMP header with no pixels behind it.
    fn bmp_header(width: i32, height: i32) -> Vec<u8> {
        let mut out = b"BM".to_vec();
        out.extend(54u32.to_le_bytes());
        out.extend([0; 4]);
        out.extend(54u32.to_le_bytes());
        out.extend(40u32.to_le_bytes());
        out.extend(width.to_le_bytes());
        out.extend(height.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.extend(24u16.to_le_bytes());
        out.extend([0; 24]);
        out
    }

    #[test]
    fn keeps_jpeg_png_and_bmp_bytes_and_names_them_by_content() {
        let dir = tempfile::tempdir().unwrap();
        for (format, extension) in [
            (ImageFormat::Jpeg, "jpg"),
            (ImageFormat::Png, "png"),
            (ImageFormat::Bmp, "bmp"),
        ] {
            let bytes = encoded(format, 40, 20);
            let photo = load(&file(&dir, "misnamed.dat", &bytes)).expect("a photo");
            assert_eq!(photo.extension, extension);
            assert_eq!(photo.bytes, bytes);
            assert_eq!((photo.width, photo.height), (40, 20));
        }
    }

    #[test]
    fn converts_webp_to_jpeg() {
        let dir = tempfile::tempdir().unwrap();
        let photo = load(&file(&dir, "a.webp", &encoded(ImageFormat::WebP, 40, 20))).unwrap();
        assert_eq!(photo.extension, "jpg");
        assert_eq!(
            image::guess_format(&photo.bytes).unwrap(),
            ImageFormat::Jpeg
        );
        assert_eq!((photo.width, photo.height), (40, 20));
    }

    #[test]
    fn turns_a_rotated_photo_upright() {
        let dir = tempfile::tempdir().unwrap();
        // Orientation 6: rotate 90° clockwise to view, so the left (red) half ends up on top.
        let bytes = with_exif_orientation(&encoded(ImageFormat::Jpeg, 64, 32), 6);
        let photo = load(&file(&dir, "phone.jpg", &bytes)).unwrap();

        assert_eq!((photo.width, photo.height), (32, 64));
        let upright = image::load_from_memory(&photo.bytes).unwrap().to_rgb8();
        assert_eq!(upright.dimensions(), (32, 64));
        assert!(upright.get_pixel(16, 8).0[0] > 200, "red on top");
        assert!(upright.get_pixel(16, 56).0[2] > 200, "blue at the bottom");
    }

    #[test]
    fn preview_fits_1280x720_and_never_enlarges() {
        let dir = tempfile::tempdir().unwrap();
        for (size, expected) in [((2560, 1000), (1280, 500)), ((64, 32), (64, 32))] {
            let bytes = encoded(ImageFormat::Jpeg, size.0, size.1);
            let photo = load(&file(&dir, "a.jpg", &bytes)).unwrap();
            let preview = image::load_from_memory(&photo.preview).unwrap();
            assert_eq!((preview.width(), preview.height()), expected);
        }
    }

    #[test]
    fn flattens_transparency_onto_black() {
        let image = RgbaImage::from_pixel(1, 1, Rgba([200, 100, 50, 0]));
        assert_eq!(flatten(&image.into()).get_pixel(0, 0).0, [0, 0, 0]);
    }

    #[test]
    fn rejects_other_formats() {
        let dir = tempfile::tempdir().unwrap();
        for (name, bytes) in [
            ("a.gif", b"GIF89a\x01\0\x01\0\0\0\0;".as_slice()),
            ("a.heic", b"\0\0\0\x18ftypheic\0\0\0\0mif1heic"),
            ("a.jpg", b"just text, not a photo"),
            ("empty.png", b""),
        ] {
            let error = load(&file(&dir, name, bytes)).unwrap_err();
            assert!(
                matches!(error, WallpaperError::UnsupportedFormat),
                "{name}: {error}"
            );
        }
    }

    #[test]
    fn rejects_corrupt_photos() {
        let dir = tempfile::tempdir().unwrap();
        for format in [ImageFormat::Png, ImageFormat::Bmp, ImageFormat::WebP] {
            let bytes = encoded(format, 64, 64);
            let error = load(&file(&dir, "cut", &bytes[..bytes.len() / 2])).unwrap_err();
            assert!(
                matches!(error, WallpaperError::Decode(_)),
                "{format:?}: {error}"
            );
        }
        let error = load(&file(&dir, "cut.jpg", &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16])).unwrap_err();
        assert!(matches!(error, WallpaperError::Decode(_)), "{error}");
    }

    #[test]
    fn rejects_a_huge_photo_by_its_header_alone() {
        let dir = tempfile::tempdir().unwrap();
        for (width, height) in [(20_000, 20_000), (40_000, 10)] {
            let error = load(&file(&dir, "a.bmp", &bmp_header(width, height))).unwrap_err();
            assert!(
                matches!(error, WallpaperError::TooLarge(_)),
                "{width}x{height}: {error}"
            );
        }
    }

    #[test]
    fn rejects_a_missing_file_and_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        for path in [dir.path().join("none.jpg"), dir.path().to_path_buf()] {
            assert!(matches!(load(&path), Err(WallpaperError::Read(_))));
        }
    }
}

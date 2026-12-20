// The page's arithmetic, without the DOM. `cells` is the same formula as `collage::cells` in
// `acc-wallpaper`, over the layout table the PC sends, so the preview is what the PC makes.

export const MAX_PHOTOS = 6;
export const MAX_ZOOM = 4;
/** Longest side of an uploaded photo; also keeps every canvas under the iOS limit of 16.7 MP. */
export const MAX_EDGE = 4096;

/** Cells for `rows` (photos per row) in a `width`×`height` picture. Neighbours share their edge. */
export function cells(rows, width, height) {
  const edge = (index, of, length) => Math.round((length * index) / of);
  return rows.flatMap((columns, row) =>
    Array.from({ length: columns }, (_, column) => {
      const x = edge(column, columns, width);
      const y = edge(row, rows.length, height);
      return {
        x,
        y,
        width: edge(column + 1, columns, width) - x,
        height: edge(row + 1, rows.length, height) - y,
      };
    }),
  );
}

/** "3×2", or "3+2" when the rows differ. */
export function layoutName(rows) {
  return rows.every((columns) => columns === rows[0]) ? `${rows[0]}×${rows.length}` : rows.join("+");
}

/** "1.19:1" */
export function aspectName(cell) {
  return `${(cell.width / cell.height).toFixed(2)}:1`;
}

/** What part of a photo a cell shows: zoom 1 fills the cell; `x`/`y` is the centre, 0 to 1. */
export const START_VIEW = { zoom: 1, x: 0.5, y: 0.5 };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Size of the visible part as fractions of the photo. */
function visible(photo, cell, zoom) {
  const ratio = cell.width / cell.height / (photo.width / photo.height);
  return { w: Math.min(1, ratio) / zoom, h: Math.min(1, 1 / ratio) / zoom };
}

/** Keeps the zoom in range and the visible part inside the photo, so there is never a blank bar. */
export function clampView(view, photo, cell) {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const { w, h } = visible(photo, cell, zoom);
  return { zoom, x: clamp(view.x, w / 2, 1 - w / 2), y: clamp(view.y, h / 2, 1 - h / 2) };
}

/** The crop the PC gets, as fractions of the photo. */
export function cropOf(view, photo, cell) {
  const { zoom, x, y } = clampView(view, photo, cell);
  const { w, h } = visible(photo, cell, zoom);
  return { x: x - w / 2, y: y - h / 2, w, h };
}

/**
 * The view after a finger moved from `from` to `to` while zooming by `factor`: the point of the
 * photo under the finger stays under it. Coordinates are frame fractions from the frame's centre.
 */
export function moveView(view, photo, cell, from, to, factor = 1) {
  const before = clampView(view, photo, cell);
  const zoom = clamp(before.zoom * factor, 1, MAX_ZOOM);
  const old = visible(photo, cell, before.zoom);
  const now = visible(photo, cell, zoom);
  return clampView(
    {
      zoom,
      x: before.x + from.x * old.w - to.x * now.w,
      y: before.y + from.y * old.h - to.y * now.h,
    },
    photo,
    cell,
  );
}

/** Longest side the PC needs of this photo to fill its cell pixel for pixel. */
export function neededEdge(view, photo, cell) {
  const { w } = cropOf(view, photo, cell);
  const scale = cell.width / (w * photo.width);
  const longest = Math.max(photo.width, photo.height);
  return Math.min(MAX_EDGE, longest, Math.ceil(longest * scale));
}

/** Whether the photo has (nearly) a pixel for every pixel of its cell. */
export function isSharp(view, photo, cell) {
  return cropOf(view, photo, cell).w * photo.width >= cell.width * 0.9;
}

/** A photo id no other photo has: the PC keeps one photo per id. */
export function freeId(photos) {
  return Array.from({ length: MAX_PHOTOS }, (_, id) => id).find(
    (id) => !photos.some((photo) => photo.id === id),
  );
}

export function swapped(list, a, b) {
  const copy = [...list];
  [copy[a], copy[b]] = [copy[b], copy[a]];
  return copy;
}

/** "09:42" */
export function clock(seconds) {
  const two = (value) => String(value).padStart(2, "0");
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

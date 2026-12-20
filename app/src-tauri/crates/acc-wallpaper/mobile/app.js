// The phone's side of the wallpaper collage. No framework and no build step: the PC serves these
// files as they are, and they ask nothing of any other server.
//
// `state` is the whole page; `render` draws the current screen from it. Photos stay on the phone
// until "바탕화면으로 적용", then go to the PC scaled to what their cells need.

import {
  MAX_PHOTOS,
  MAX_ZOOM,
  START_VIEW,
  aspectName,
  cells,
  clampView,
  clock,
  cropOf,
  freeId,
  isSharp,
  layoutName,
  moveView,
  neededEdge,
  swapped,
} from "./logic.js";
import { pickLanguage, translate } from "./strings.js";

const language = pickLanguage(navigator.languages ?? [navigator.language]);
const t = (key, values) => translate(language, key, values);
document.documentElement.lang = language === "zh" ? "zh-CN" : language;
document.title = t("title");

/** Longest side of the copies drawn on this screen. */
const PREVIEW_EDGE = 1600;
const STORAGE_KEY = `acc-collage:${location.pathname}`;

const root = document.getElementById("root");
const picker = document.getElementById("picker");

const state = {
  /** loading | landing | collage | crop | uploading | done | error */
  screen: "loading",
  session: null,
  endsAt: 0,
  /** { id, name, width, height, view, canvas, file, sentEdge } in cell order. */
  photos: [],
  count: 0,
  opening: false,
  /** null, or { first: index | null } */
  swap: null,
  /** null, or { index, view } */
  crop: null,
  upload: null,
  doneAt: null,
  error: null,
  announcement: "",
};

// ── small DOM helpers ──

const ICONS = {
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  images: '<path d="M18 22H4a2 2 0 0 1-2-2V6"/><path d="m22 13-1.296-1.296a2.41 2.41 0 0 0-3.408 0L11 18"/><circle cx="12" cy="8" r="2"/><rect width="16" height="16" x="6" y="2" rx="2"/>',
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  done: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  move: '<path d="M12 2v20"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/>',
  pinch: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
};

function icon(name, size = 16, className = "") {
  const box = document.createElement("template");
  box.innerHTML = `<svg class="ic ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return box.content.firstChild;
}

/** `on…` props are listeners, `class` and `aria-…` attributes; text children are never markup. */
function h(tag, props, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, "");
    else if (value !== false && value != null) element.setAttribute(key, value);
  }
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}

const button = (className, onclick, children, props) =>
  h("button", { type: "button", class: className, onclick, ...props }, children);

const size = ({ width, height }) => `${width}×${height}`;

// ── session ──

const secondsLeft = () => Math.max(0, Math.round((state.endsAt - Date.now()) / 1000));

class ApiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function api(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    throw error.name === "AbortError" ? error : new ApiError("network");
  }
  if (response.ok) return response;
  const { error } = await response.json().catch(() => ({}));
  throw new ApiError(error ?? "network");
}

const post = (path, body, signal) =>
  api(path, { method: "POST", body: JSON.stringify(body), signal });

/** An error that ends the session gets its own screen; returns whether it did. */
function endedBy(error) {
  if (error.code !== "expired" && error.code !== "busy") return false;
  show("error", { error: error.code === "busy" ? "errBusy" : "errExpired" });
  return true;
}

async function connect() {
  show("loading");
  try {
    const session = await (await api("api/session")).json();
    state.session = session;
    state.endsAt = Date.now() + session.secondsLeft * 1000;
    await restore(session.stored);
    show(state.photos.length > 0 ? "collage" : "landing");
  } catch (error) {
    if (!endedBy(error)) show("error", { error: "errNetwork" });
  }
}

setInterval(() => {
  if (!state.session || state.screen === "error" || state.screen === "loading") return;
  if (secondsLeft() === 0) {
    // While the PC composes, its answer decides.
    if (state.screen !== "done" && !state.upload?.composing) show("error", { error: "errExpired" });
    return;
  }
  for (const element of document.querySelectorAll("[data-clock]")) {
    element.textContent = t("timeLeft", { time: clock(secondsLeft()) });
  }
}, 1000);

const timeLeft = () =>
  h("span", { class: "num", "data-clock": true }, t("timeLeft", { time: clock(secondsLeft()) }));

/** What a reload needs to go on; the photos themselves are on the PC once uploaded. */
function remember() {
  const photos = state.photos.map(({ id, name, width, height, view, sentEdge }) => ({
    id,
    name,
    width,
    height,
    view,
    sentEdge,
  }));
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ count: state.count, photos }));
  } catch {
    // Private mode without storage: a reload starts over.
  }
}

async function restore(stored) {
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    return;
  }
  if (!saved) return;
  for (const photo of saved.photos) {
    if (photo.sentEdge === 0 || !stored.includes(photo.id)) continue;
    const blob = await (await api(`api/photos/${photo.id}`)).blob();
    const { canvas } = await open(blob);
    state.photos.push({ ...photo, canvas, file: null });
  }
  state.count = Math.min(saved.count, state.photos.length);
}

// ── photos ──

/** Decodes a photo upright and returns its size and a copy for this screen. */
async function open(blob, edge = PREVIEW_EDGE) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(1, edge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    // JPEG has no transparency: the same black the PC would put there.
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { width, height, canvas };
  } finally {
    URL.revokeObjectURL(url);
  }
}

picker.addEventListener("change", async () => {
  const files = [...picker.files];
  picker.value = "";
  if (files.length === 0) return;
  const room = MAX_PHOTOS - state.photos.length;
  let error = files.length > room ? "errMax" : null;
  update({ opening: true, error: null });
  for (const file of files.slice(0, room)) {
    try {
      const { width, height, canvas } = await open(file);
      const id = freeId(state.photos);
      state.photos.push({ id, name: file.name, width, height, view: START_VIEW, canvas, file, sentEdge: 0 });
    } catch {
      error = /\.hei[cf]$/i.test(file.name) || /hei[cf]/.test(file.type) ? "errHeic" : "errOpen";
    }
  }
  state.opening = false;
  if (state.photos.length === 0) return show("landing", { error });
  setCount(Math.max(state.count, state.photos.length));
  show("collage", { error });
});

const rows = (count = state.count) => state.session.layouts[count - 1];

const monitorCells = (count = state.count) =>
  cells(rows(count), state.session.monitor.width, state.session.monitor.height);

function setCount(count) {
  state.count = count;
  remember();
  // Only for the PC's screen; nothing here depends on it.
  post("api/editing", { count }).catch(() => {});
}

function removePhoto(index) {
  state.photos.splice(index, 1);
  if (state.photos.length === 0) return startOver();
  setCount(Math.min(state.count, state.photos.length));
  render();
}

function startOver() {
  state.photos = [];
  state.count = 0;
  remember();
  show("landing");
}

// ── drawing ──

/** Draws the collage with the PC's formula on whole canvas pixels, so cells always touch. */
function drawCollage(canvas) {
  const { monitor } = state.session;
  const scale = Math.min(1, (canvas.clientWidth * devicePixelRatio) / monitor.width);
  canvas.width = Math.max(1, Math.round(monitor.width * scale));
  canvas.height = Math.max(1, Math.round(monitor.height * scale));
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  const real = monitorCells();
  cells(rows(), canvas.width, canvas.height).forEach((cell, index) => {
    const photo = state.photos[index];
    if (!photo) return;
    const crop = cropOf(photo.view, photo, real[index]);
    const { width, height } = photo.canvas;
    context.drawImage(
      photo.canvas,
      crop.x * width,
      crop.y * height,
      crop.w * width,
      crop.h * height,
      cell.x,
      cell.y,
      cell.width,
      cell.height,
    );
  });
}

function collage(overlay) {
  const { monitor } = state.session;
  const canvas = h("canvas", { role: "img", "aria-label": t("preview", { n: state.count }) });
  const box = h("div", { class: "collage" }, canvas, overlay ? monitorCells().map(overlay) : []);
  box.style.aspectRatio = `${monitor.width} / ${monitor.height}`;
  afterRender.push(() => drawCollage(canvas));
  return box;
}

function place(element, cell) {
  const { monitor } = state.session;
  element.style.left = `${(cell.x / monitor.width) * 100}%`;
  element.style.top = `${(cell.y / monitor.height) * 100}%`;
  element.style.width = `${(cell.width / monitor.width) * 100}%`;
  element.style.height = `${(cell.height / monitor.height) * 100}%`;
  return element;
}

// ── screens ──

let afterRender = [];

function update(patch) {
  Object.assign(state, patch);
  render();
}

function show(screen, patch = {}) {
  update({ screen, swap: null, crop: null, error: null, announcement: "", ...patch });
  scrollTo(0, 0);
}

function render() {
  afterRender = [];
  const screens = { loading, landing, collage: grid, crop, uploading, done, error: failed };
  root.replaceChildren(screens[state.screen]());
  for (const draw of afterRender) draw();
}

const header = (title, sub, right) =>
  h("header", { class: "head" }, h("div", { class: "grow" }, h("h1", null, title), h("div", { class: "sub" }, sub)), right);

const sessionLine = () => [
  state.session.pc && `${state.session.pc} · `,
  `${size(state.session.monitor)} · `,
  timeLeft(),
];

const errorNote = () =>
  state.error && h("div", { class: "px" }, h("div", { class: "note error", role: "alert" }, icon("alert"), h("span", null, t(state.error))));

function loading() {
  return h(
    "div",
    { class: "page" },
    header(t("title"), t("landingSub")),
    h("main", { class: "body" }, h("div", { class: "hero", role: "status" }, h("div", { class: "circle" }, icon("loader", 34, "spin")), h("p", null, t("loading")))),
  );
}

function failed() {
  const retry = state.error === "errNetwork";
  return h(
    "div",
    { class: "page" },
    header(t("title"), t("landingSub")),
    h("main", { class: "body" }, h("div", { class: "hero", role: "alert" }, h("div", { class: "circle bad" }, icon("alert", 34)), h("h2", null, t(state.error)))),
    retry &&
      h("footer", { class: "foot" }, button("btn lg primary", () => location.reload(), [icon("refresh", 18), t("retry")])),
  );
}

function landing() {
  const { pc, monitor } = state.session;
  const step = (n) =>
    h("li", null, h("span", { class: "n" }, n), h("div", null, t(`step${n}`), h("div", { class: "d" }, t(`step${n}Text`))));
  return h(
    "div",
    { class: "page" },
    header(t("title"), t("landingSub")),
    h(
      "main",
      { class: "body airy" },
      errorNote(),
      h("div", { class: "hero" }, h("div", { class: "circle" }, icon("wifi", 34)), h("h2", null, t("landingHead")), h("p", null, t("landingText"))),
      h(
        "div",
        { class: "px" },
        h(
          "dl",
          { class: "card facts" },
          pc && [h("dt", null, t("pc")), h("dd", null, pc)],
          h("dt", null, t("monitor")),
          h("dd", { class: "num" }, size(monitor)),
          h("dt", null, t("session")),
          h("dd", null, timeLeft(), ` · ${t("onePhone")}`),
        ),
      ),
      h("div", { class: "px" }, h("ol", { class: "card steps" }, [1, 2, 3, 4].map(step))),
    ),
    h(
      "footer",
      { class: "foot" },
      button(
        "btn lg primary",
        () => picker.click(),
        state.opening ? [icon("loader", 18, "spin"), t("opening")] : [icon("images", 18), t("pick")],
        { disabled: state.opening },
      ),
      h("p", { class: "fine" }, t("privacy")),
    ),
  );
}

function grid() {
  const { photos, count, swap, opening } = state;
  const missing = count - photos.length;
  return h(
    "div",
    { class: "page" },
    header(t("title"), sessionLine(), !swap && button("btn sm ghost", startOver, t("startOver"))),
    h(
      "main",
      { class: "body" },
      swap ? swapBanner() : countSelector(),
      collage(slotButton),
      h("p", { class: "px hint" }, icon("info", 14), h("span", null, t("hint"))),
      errorNote(),
      h(
        "div",
        { class: "px row" },
        button(
          "btn outline grow",
          () => picker.click(),
          [icon(opening ? "loader" : "plus", 16, opening ? "spin" : ""), t("add", { n: photos.length })],
          { disabled: photos.length >= MAX_PHOTOS || opening },
        ),
        button("btn outline grow", () => update({ swap: swap ? null : { first: null }, announcement: "" }), [icon("swap"), t("swap")], {
          disabled: Math.min(count, photos.length) < 2,
          "aria-pressed": swap ? "true" : "false",
        }),
      ),
      h("div", { class: "px" }, h("ul", { class: "card photos" }, photos.map(photoRow))),
      h("p", { class: "px hint", role: "status" }, state.announcement),
    ),
    h(
      "footer",
      { class: "foot" },
      button("btn lg primary", apply, [icon("monitor", 18), t("apply")], { disabled: missing > 0 || opening }),
      h("p", { class: "fine" }, missing > 0 ? t("applyMissing", { n: missing }) : t("applyNote")),
    ),
  );
}

function countSelector() {
  const layout = layoutName(rows());
  const all = monitorCells();
  const [top, bottom] = [all[0], all[all.length - 1]].map(aspectName);
  return h(
    "div",
    { class: "px stack" },
    h(
      "div",
      { class: "label" },
      h("b", null, t("count")),
      h("span", { class: "sub" }, icon("grid", 12), " ", top === bottom ? t("layout", { layout, aspect: top }) : t("layoutTwo", { layout, top, bottom })),
    ),
    h(
      "div",
      { class: "segs", role: "group", "aria-label": t("count") },
      Array.from({ length: MAX_PHOTOS }, (_, index) => index + 1).map((n) =>
        button(
          "",
          () => {
            setCount(n);
            render();
          },
          String(n),
          { "aria-pressed": String(n === state.count), "aria-label": t("countOption", { n }) },
        ),
      ),
    ),
  );
}

function swapBanner() {
  const { first } = state.swap;
  return h(
    "div",
    { class: "px" },
    h(
      "div",
      { class: "note", role: "status" },
      icon("swap"),
      h("span", null, h("b", null, `${t("swap")}: `), first === null ? t("swapHelp") : t("swapFirst", { n: first + 1 })),
      button("btn sm outline", () => update({ swap: null }), t("cancel")),
    ),
  );
}

function slotButton(cell, index) {
  const n = index + 1;
  const photo = state.photos[index];
  if (!photo) {
    return place(button("slot empty", () => picker.click(), icon("plus", 22), { "aria-label": t("slotEmpty", { n }), disabled: Boolean(state.swap) }), cell);
  }
  const first = state.swap?.first;
  const className = !state.swap || first === null ? "" : first === index ? "first" : "target";
  const onclick = () => {
    if (!state.swap) return editCrop(index);
    if (first === null) return update({ swap: { first: index } });
    if (first === index) return update({ swap: { first: null } });
    state.photos = swapped(state.photos, first, index);
    remember();
    update({ swap: null, announcement: t("swapDone", { a: first + 1, b: n }) });
  };
  return place(
    button(
      `slot ${className}`,
      onclick,
      [
        h("span", { class: "badge" }, n),
        photo.view.zoom >= 1.05 && h("span", { class: "zoom num" }, `${photo.view.zoom.toFixed(1)}×`),
        className === "first" && h("span", { class: "tag" }, t("swapFirstTag")),
      ],
      { "aria-label": t(state.swap ? "slotSwap" : "slot", { n }) },
    ),
    cell,
  );
}

function photoRow(photo, index) {
  const n = index + 1;
  const used = index < state.count;
  const thumb = h("canvas", { class: "thumb", width: 90, height: 90, "aria-hidden": "true" });
  const { width, height } = photo.canvas;
  const side = Math.min(width, height);
  thumb.getContext("2d").drawImage(photo.canvas, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 90, 90);
  return h(
    "li",
    null,
    thumb,
    h("span", { class: `name ${used ? "" : "off"}` }, h("b", null, n), ` · ${photo.name}`),
    h("span", { class: "size num" }, used ? `${size(photo)} · ${photo.view.zoom.toFixed(1)}×` : t("unused")),
    h(
      "span",
      { class: "row" },
      used && button("", () => editCrop(index), icon("crop"), { "aria-label": t("cropPhoto", { n }) }),
      button("", () => removePhoto(index), icon("trash"), { "aria-label": t("deletePhoto", { n }) }),
    ),
  );
}

// ── crop editor ──

function editCrop(index) {
  show("crop", { crop: { index, view: state.photos[index].view } });
}

function crop() {
  const { index } = state.crop;
  const photo = state.photos[index];
  const cell = monitorCells()[index];
  const aspect = aspectName(cell);

  const canvas = h("canvas", null);
  const ratio = h("span", { class: "ratio" }, t("cropTag", { aspect }));
  const stage = h(
    "div",
    { class: "stage", role: "group", "aria-label": t("cropStage") },
    canvas,
    ratio,
    h("div", { class: "gesture" }, icon("move", 14), t("cropDrag"), h("span", { class: "muted" }, "|"), icon("pinch", 14), t("cropPinch")),
  );
  const quality = h("span", null);
  const zoomText = h("b", { class: "num" });
  const slider = h("input", {
    type: "range",
    min: 1,
    max: MAX_ZOOM,
    step: 0.05,
    "aria-label": t("zoom"),
    oninput: () => setZoom(Number(slider.value)),
  });

  /** The frame in stage pixels, as large as fits. */
  let frame = null;
  const layout = () => {
    const { clientWidth, clientHeight } = stage;
    const room = { width: clientWidth - 32, height: clientHeight - 96 };
    const width = Math.min(room.width, room.height * (cell.width / cell.height));
    const height = width * (cell.height / cell.width);
    frame = { x: (clientWidth - width) / 2, y: (clientHeight - height) / 2 - 6, width, height };
    canvas.width = Math.round(clientWidth * devicePixelRatio);
    canvas.height = Math.round(clientHeight * devicePixelRatio);
    ratio.style.left = `${frame.x}px`;
    ratio.style.top = `${frame.y - 28}px`;
    draw();
  };

  const draw = () => {
    const { view } = state.crop;
    const part = cropOf(view, photo, cell);
    const context = canvas.getContext("2d");
    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    context.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
    const width = frame.width / part.w;
    const height = frame.height / part.h;
    context.imageSmoothingQuality = "high";
    context.drawImage(photo.canvas, frame.x - part.x * width, frame.y - part.y * height, width, height);
    // Darkens everything but the frame.
    context.fillStyle = "rgb(0 0 0 / 0.62)";
    context.beginPath();
    context.rect(0, 0, stage.clientWidth, stage.clientHeight);
    context.rect(frame.x, frame.y, frame.width, frame.height);
    context.fill("evenodd");
    context.strokeStyle = "rgb(255 255 255 / 0.4)";
    context.lineWidth = 1;
    context.beginPath();
    for (const third of [1 / 3, 2 / 3]) {
      context.moveTo(frame.x + frame.width * third, frame.y);
      context.lineTo(frame.x + frame.width * third, frame.y + frame.height);
      context.moveTo(frame.x, frame.y + frame.height * third);
      context.lineTo(frame.x + frame.width, frame.y + frame.height * third);
    }
    context.stroke();
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.strokeRect(frame.x + 1, frame.y + 1, frame.width - 2, frame.height - 2);

    const sharp = isSharp(view, photo, cell);
    quality.className = `quality ${sharp ? "" : "soft"}`;
    quality.replaceChildren(icon(sharp ? "check" : "alert", 12), t(sharp ? "sharp" : "soft"));
    zoomText.textContent = `${view.zoom.toFixed(1)}×`;
    slider.value = view.zoom;
    slider.setAttribute("aria-valuetext", zoomText.textContent);
    slider.style.setProperty("--filled", `${((view.zoom - 1) / (MAX_ZOOM - 1)) * 100}%`);
  };

  const setView = (view) => {
    state.crop.view = clampView(view, photo, cell);
    draw();
  };
  const setZoom = (zoom) => setView({ ...state.crop.view, zoom });

  // One finger drags, two pinch around the point between them.
  const fingers = new Map();
  const hold = () => {
    const points = [...fingers.values()];
    const centre = {
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    };
    const box = stage.getBoundingClientRect();
    return {
      x: (centre.x - box.left - frame.x) / frame.width - 0.5,
      y: (centre.y - box.top - frame.y) / frame.height - 0.5,
      spread: points.length < 2 ? 0 : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
    };
  };
  stage.addEventListener("pointerdown", (event) => {
    if (fingers.size >= 2) return;
    stage.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  stage.addEventListener("pointermove", (event) => {
    if (!fingers.has(event.pointerId)) return;
    const from = hold();
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const to = hold();
    const factor = from.spread > 0 ? to.spread / from.spread : 1;
    state.crop.view = moveView(state.crop.view, photo, cell, from, to, factor);
    draw();
  });
  for (const end of ["pointerup", "pointercancel"]) {
    stage.addEventListener(end, (event) => fingers.delete(event.pointerId));
  }

  afterRender.push(layout);
  const finish = () => {
    photo.view = state.crop.view;
    remember();
    show("collage");
  };
  return h(
    "div",
    { class: "page fixed" },
    header(
      t("cropTitle", { n: index + 1 }),
      `${t("cropSub", { layout: layoutName(rows()), size: size(cell), aspect })} · ${photo.name}`,
      quality,
    ),
    stage,
    h(
      "div",
      { class: "px row" },
      button("square", () => setZoom(state.crop.view.zoom - 0.1), icon("minus", 18), { "aria-label": t("zoomOut") }),
      slider,
      button("square", () => setZoom(state.crop.view.zoom + 0.1), icon("plus", 18), { "aria-label": t("zoomIn") }),
    ),
    h(
      "div",
      { class: "px label" },
      h("span", null, `${t("zoom")} `, zoomText, " ", h("span", { class: "muted" }, t("zoomNote"))),
      button("btn sm ghost", () => setView(START_VIEW), [icon("refresh", 13), t("reset")]),
    ),
    h("p", { class: "px hint" }, icon("info", 14), h("span", null, t("cropNote", { photo: size(photo), size: size(cell) }))),
    h(
      "footer",
      { class: "foot" },
      h(
        "div",
        { class: "row" },
        button("btn lg outline grow", () => show("collage"), t("cancel")),
        button("btn lg primary grow", finish, [icon("check", 18), t("done")]),
      ),
    ),
  );
}

addEventListener("resize", () => {
  if (state.screen === "crop" || document.querySelector(".collage")) render();
});

// ── apply ──

/** Sends one photo, unless the PC already has it at least this large. */
async function send(photo, cell, signal, onProgress) {
  const edge = neededEdge(photo.view, photo, cell);
  if (photo.sentEdge >= edge || !photo.file) return;
  const { canvas } = await open(photo.file, edge);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  // iOS frees canvas memory late unless told.
  canvas.width = 0;
  if (!blob) throw new ApiError("upload");
  signal.throwIfAborted();
  // fetch cannot report upload progress.
  await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", `api/photos/${photo.id}`);
    request.upload.onprogress = (event) => onProgress(event.loaded / event.total);
    request.onerror = () => reject(new ApiError("network"));
    request.onabort = () => reject(signal.reason);
    request.onload = () => {
      if (request.status === 204) return resolve();
      let code = "upload";
      try {
        code = JSON.parse(request.responseText).error;
      } catch {
        // Not from our server; the general message will do.
      }
      reject(new ApiError(code));
    };
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(blob);
  });
  photo.sentEdge = edge;
  remember();
}

async function apply() {
  const photos = state.photos.slice(0, state.count);
  const real = monitorCells();
  const abort = new AbortController();
  const upload = { index: 0, part: 0, composing: false, abort };
  show("uploading", { upload });
  const sendAll = async () => {
    for (const [index, photo] of photos.entries()) {
      Object.assign(upload, { index, part: 0 });
      render();
      await send(photo, real[index], abort.signal, (part) => {
        upload.part = part;
        drawProgress();
      });
      abort.signal.throwIfAborted();
    }
  };
  const compose = () =>
    post("api/compose", {
      slots: photos.map((photo, index) => ({ photo: photo.id, crop: cropOf(photo.view, photo, real[index]) })),
    });
  try {
    await sendAll();
    upload.composing = true;
    render();
    try {
      await compose();
    } catch (error) {
      if (error.code !== "missing") throw error;
      // The PC lost a photo we thought it had.
      for (const photo of photos) photo.sentEdge = 0;
      upload.composing = false;
      await sendAll();
      upload.composing = true;
      render();
      await compose();
    }
    show("done", { upload: null, doneAt: new Date() });
  } catch (error) {
    state.upload = null;
    if (abort.signal.aborted) return show("collage");
    if (endedBy(error)) return;
    const message = { network: "errNetwork", apply: "errApply" }[error.code] ?? "errUpload";
    show("collage", { error: message });
  }
}

const progress = () => {
  const { index, part, composing } = state.upload;
  return composing ? state.count : index + part;
};

/** Between renders, so the spinner and the buttons stay put. */
function drawProgress() {
  const bar = document.querySelector("progress");
  if (bar) bar.value = progress();
  const running = document.querySelector("[data-running]");
  if (running) running.textContent = `${Math.round(state.upload.part * 100)}%`;
}

function uploading() {
  const { index, part, composing, abort } = state.upload;
  const { count, session } = state;
  const chip = (_, i) => {
    const n = i + 1;
    if (composing || i < index) return h("span", { class: "chip ok" }, icon("check", 12), n);
    if (i > index) return h("span", { class: "chip" }, t("waiting", { n }));
    return h("span", { class: "chip run num" }, icon("loader", 12, "spin"), `${n} · `, h("span", { "data-running": true }, `${Math.round(part * 100)}%`));
  };
  const title = composing ? t("composing") : t("uploading", { i: index + 1, n: count });
  return h(
    "div",
    { class: "page" },
    header(t("title"), sessionLine()),
    h(
      "main",
      { class: "body" },
      collage(),
      h(
        "div",
        { class: "px" },
        h(
          "div",
          { class: "card pad" },
          h("div", { class: "label", role: "status" }, h("b", null, icon("loader", 14, "spin"), ` ${title}`)),
          h("progress", { max: count, value: progress(), "aria-label": title }),
          h("div", { class: "chips" }, Array.from({ length: count }, chip)),
          h("p", { class: "label muted" }, t("uploadText", { size: size(session.monitor) })),
        ),
      ),
      h("div", { class: "px" }, h("div", { class: "note" }, icon("info"), h("span", null, t("resumeNote")))),
    ),
    h(
      "footer",
      { class: "foot" },
      h(
        "div",
        { class: "row" },
        button("btn lg grow", null, [icon("loader", 18, "spin"), t("applying")], { disabled: true }),
        // Once the PC composes, it is done in a moment either way.
        button("btn lg outline", () => abort.abort(), t("cancel"), { disabled: composing }),
      ),
      h("p", { class: "fine" }, t("applyingNote")),
    ),
  );
}

function done() {
  const two = (value) => String(value).padStart(2, "0");
  const time = [state.doneAt.getHours(), state.doneAt.getMinutes(), state.doneAt.getSeconds()].map(two).join(":");
  return h(
    "div",
    { class: "page" },
    header(t("title"), sessionLine()),
    h(
      "main",
      { class: "body airy" },
      h(
        "div",
        { class: "hero", role: "status" },
        h("div", { class: "circle ok" }, icon("done", 36)),
        h("h2", null, t("doneHead")),
        h("p", { class: "num" }, t("doneLine", { n: state.count, layout: layoutName(rows()), size: size(state.session.monitor), time })),
      ),
      h("div", { class: "px" }, h("div", { class: "mini" }, collage())),
      h("div", { class: "px" }, h("div", { class: "note" }, icon("undo"), h("span", null, t("undoNote")))),
    ),
    h(
      "footer",
      { class: "foot" },
      h(
        "div",
        { class: "row" },
        button("btn lg outline grow", () => show("collage"), [icon("pencil"), t("editAgain")]),
        button("btn lg outline grow", startOver, [icon("refresh"), t("startOver")]),
      ),
      h("p", { class: "fine" }, t("editAgainNote")),
    ),
  );
}

void connect();

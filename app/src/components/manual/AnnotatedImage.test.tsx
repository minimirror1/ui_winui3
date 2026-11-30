import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ManualLanguage } from "@/i18n";
import { validateGuide } from "@/manual/guides";
import { AnnotatedImage } from "./AnnotatedImage";

const guide = validateGuide(
  "demo",
  {
    image: "shot.png",
    width: 200,
    height: 100,
    alt: { ko: "데모 화면", en: "Demo screen", zh: "演示界面" },
    annotations: [
      { type: "highlight", x: 0, y: 0, w: 100, h: 50 },
      { type: "box", x: 10, y: 30, w: 50, h: 20, n: 1, label: { ko: "여기", en: "Here", zh: "这里" } },
      { type: "arrow", from: [100, 90], to: [150, 50], n: 2 },
      { type: "underline", x: 10, y: 80, w: 40 },
      { type: "callout", x: 180, y: 20, n: 3 },
      { type: "box", x: 120, y: 10, w: 20, h: 20 },
    ],
    steps: [
      { n: 1, text: { ko: "첫째 단계", en: "First step", zh: "第一步" } },
      { n: 2, text: { ko: "둘째 단계", en: "Second step", zh: "第二步" } },
      { n: 3, text: { ko: "셋째 단계", en: "Third step", zh: "第三步" } },
    ],
  },
  { "shot.png": "/assets/shot.png" },
);

function setup(lang: ManualLanguage = "ko") {
  const utils = render(<AnnotatedImage guide={guide} lang={lang} />);
  const svg = utils.container.querySelector("svg")!;
  return { ...utils, svg };
}

describe("AnnotatedImage", () => {
  it("draws the overlay in natural image coordinates, hidden from screen readers", () => {
    const { svg } = setup();

    expect(svg).toHaveAttribute("viewBox", "0 0 200 100");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg.querySelectorAll("mask rect")).toHaveLength(2); // full-image white + one spotlight hole
    expect(svg.querySelectorAll(".manual-guide-dim")).toHaveLength(1);
    expect(svg.querySelectorAll('[data-type="box"] rect')).toHaveLength(2);
    expect(svg.querySelectorAll(".manual-guide-arrowhead")).toHaveLength(1);
    expect(svg.querySelectorAll('[data-type="underline"] line')).toHaveLength(1);
  });

  it("numbers one badge per numbered annotation, matching the step numbers", () => {
    const { svg } = setup();

    const badges = [...svg.querySelectorAll(".manual-guide-badge")];
    expect(badges.map((badge) => badge.querySelector("circle") && badge.textContent)).toEqual(["1", "2", "3"]);
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map((step) => step.getAttribute("data-n"))).toEqual(["1", "2", "3"]);
    expect(steps[0]).toHaveTextContent("1첫째 단계");
  });

  it("is a figure whose image alt and step texts follow the language, and the image is described by the steps", () => {
    setup("en");

    expect(screen.getByRole("figure")).toBeInTheDocument();
    const img = screen.getByRole("img", { name: "Demo screen" });
    const list = screen.getByRole("list");
    expect(img).toHaveAttribute("aria-describedby", list.id);
    expect(list.closest("figcaption")).not.toBeNull();
    expect(list).toHaveTextContent("Second step");
    expect(screen.getByRole("figure").querySelector(".manual-guide-label")).toHaveTextContent("Here");
  });

  it("renders the zh alt, step texts and box label for Chinese", () => {
    setup("zh");

    expect(screen.getByRole("img", { name: "演示界面" })).toBeInTheDocument();
    expect(screen.getByRole("list")).toHaveTextContent("第二步");
    expect(screen.getByRole("list")).not.toHaveTextContent("Second step");
    expect(screen.getByRole("figure").querySelector(".manual-guide-label")).toHaveTextContent("这里");
  });

  it("hovering a step highlights its annotations and dims the rest", () => {
    const { svg } = setup();
    const step2 = within(screen.getByRole("list")).getAllByRole("listitem")[1];

    fireEvent.mouseEnter(step2);

    expect(svg).toHaveAttribute("data-has-active");
    const active = [...svg.querySelectorAll("[data-active]")];
    expect(active.length).toBe(2); // arrow shape + its badge
    expect(active.every((el) => el.getAttribute("data-n") === "2")).toBe(true);
    expect(step2).toHaveAttribute("data-active");

    fireEvent.mouseLeave(step2);
    expect(svg).not.toHaveAttribute("data-has-active");
    expect(svg.querySelectorAll("[data-active]")).toHaveLength(0);
  });

  it("hovering an annotation highlights its step", () => {
    const { svg } = setup();
    const callout = svg.querySelector('.manual-guide-badge[data-n="3"]')!;

    fireEvent.mouseEnter(callout);

    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps[2]).toHaveAttribute("data-active");
    expect(steps[0]).not.toHaveAttribute("data-active");
  });

  it("steps are keyboard-focusable and focusing one highlights its annotation", () => {
    const { svg } = setup();
    const step1 = within(screen.getByRole("list")).getAllByRole("listitem")[0];

    expect(step1).toHaveAttribute("tabindex", "0");
    fireEvent.focus(step1);
    expect(svg.querySelector('[data-type="box"][data-n="1"]')).toHaveAttribute("data-active");

    fireEvent.blur(step1);
    expect(svg.querySelectorAll("[data-active]")).toHaveLength(0);
  });

  it("leaves unnumbered annotations out of the hover wiring", () => {
    const { svg } = setup();

    const plainBox = [...svg.querySelectorAll('[data-type="box"]')].find((g) => !g.hasAttribute("data-n"));
    expect(plainBox).toBeDefined();
    expect(svg.querySelectorAll('[data-type="underline"][data-n]')).toHaveLength(0);
  });
});

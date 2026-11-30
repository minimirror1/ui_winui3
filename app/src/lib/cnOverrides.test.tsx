/**
 * `cn` is tailwind-merge (t19-c19a), so a `className` override replaces the component's class for the
 * same property at runtime — the "rendered overrides" tests pin that. The static scan predates the
 * merge and stays as a guard: it renders every literal `<Button|Input|Progress … className="…">` in
 * src with its literal `variant`/`size` and fails when an override shares a property group with a
 * rendered base class, i.e. where a size/variant should have been picked instead (and where runtime
 * and stylesheet order would disagree if the merge were ever dropped). A `!`-suffixed class (`h-8!`)
 * is the explicit escape and is skipped.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TEXT_SIZE = /^text-(2xs|xs|sm|base|lg|\d?xl)$/;
const TEXT_NOT_COLOR = /^text-(left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$/;

/** Property groups a utility sets, keyed by its variant prefix (`hover:bg-x` ≠ `bg-x`). */
function propertyGroups(cls: string): string[] {
  // The last `:` outside `[…]` ends the variant prefix (`[&>button]:text-xs`, `hover:bg-muted`).
  let cut = -1;
  let depth = 0;
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] === "[") depth++;
    else if (cls[i] === "]") depth--;
    else if (cls[i] === ":" && depth === 0) cut = i;
  }
  const variant = cls.slice(0, cut + 1);
  const base = cls.slice(variant.length);
  const groups = (() => {
    if (/^size-/.test(base)) return ["h", "w"];
    if (/^h-/.test(base)) return ["h"];
    if (/^w-/.test(base)) return ["w"];
    if (/^p-/.test(base)) return ["pl", "pr", "pt", "pb"];
    if (/^px-/.test(base)) return ["pl", "pr"];
    if (/^py-/.test(base)) return ["pt", "pb"];
    const side = base.match(/^p([lrtb])-/);
    if (side) return [`p${side[1]}`];
    if (TEXT_SIZE.test(base)) return ["text-size"];
    if (/^text-/.test(base) && !TEXT_NOT_COLOR.test(base)) return ["text-color"];
    if (/^bg-/.test(base)) return ["bg"];
    if (/^rounded(-|$)/.test(base)) return ["rounded"];
    if (/^border(-\d+)?$/.test(base)) return ["border-width"];
    if (/^border-(?![xytrbl]-|[xytrbl]$|\d)/.test(base)) return ["border-color"];
    if (/^opacity-/.test(base)) return ["opacity"];
    return [];
  })();
  return groups.map((group) => variant + group);
}

function conflicts(base: string[], overrides: string[]): string[] {
  const taken = new Map<string, string>();
  for (const cls of base) for (const group of propertyGroups(cls)) taken.set(group, cls);
  const found = overrides
    .filter((cls) => !cls.endsWith("!") && !base.includes(cls))
    .flatMap((cls) => propertyGroups(cls).filter((g) => taken.has(g)).map((g) => `${cls} vs ${taken.get(g)}`));
  return [...new Set(found)];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) && !full.includes(`${path.sep}components${path.sep}ui${path.sep}`)
      ? [full]
      : [];
  });
}

/** Opening tags of the three components, `>` inside `{…}` (arrow functions) skipped. */
function openingTags(source: string): Array<{ name: string; tag: string; line: number }> {
  const tags: Array<{ name: string; tag: string; line: number }> = [];
  for (const match of source.matchAll(/<(Button|Input|Progress)\b/g)) {
    let depth = 0;
    let end = match.index + match[0].length;
    for (; end < source.length; end++) {
      const ch = source[end];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) break;
    }
    tags.push({ name: match[1], tag: source.slice(match.index, end), line: source.slice(0, match.index).split("\n").length });
  }
  return tags;
}

function renderedClasses(name: string, props: Record<string, string>): string[] {
  const { container } = render(
    name === "Button" ? (
      <Button variant={props.variant as ButtonProps["variant"]} size={props.size as ButtonProps["size"]}>
        x
      </Button>
    ) : name === "Input" ? (
      <Input />
    ) : (
      <Progress value={50} size={props.size as "md" | "xs" | undefined} />
    ),
  );
  const element = container.querySelector(name === "Progress" ? "[role=progressbar]" : "button, input")!;
  const classes = element.className.split(/\s+/).filter(Boolean);
  cleanup();
  return classes;
}

describe("ui component className overrides", () => {
  it("propertyGroups knows the groups the guard relies on", () => {
    expect(propertyGroups("px-2.5")).toEqual(["pl", "pr"]);
    expect(propertyGroups("p-0")).toEqual(["pl", "pr", "pt", "pb"]);
    expect(propertyGroups("text-2xs")).toEqual(["text-size"]);
    expect(propertyGroups("text-primary-foreground")).toEqual(["text-color"]);
    expect(propertyGroups("text-center")).toEqual([]);
    expect(propertyGroups("border-4")).toEqual(["border-width"]);
    expect(propertyGroups("border-primary")).toEqual(["border-color"]);
    expect(propertyGroups("border-b")).toEqual([]);
    expect(propertyGroups("hover:bg-muted")).toEqual(["hover:bg"]);
    expect(propertyGroups("[&>button]:text-xs")).toEqual(["[&>button]:text-size"]);
    expect(conflicts(["h-9", "px-3"], ["h-7"])).toEqual(["h-7 vs h-9"]);
    expect(conflicts(["h-9"], ["h-8!"])).toEqual([]);
  });

  describe("rendered overrides keep only the override for that property", () => {
    function classesOf(ui: ReactElement, selector: string): string[] {
      const { container } = render(ui);
      const classes = container.querySelector(selector)!.className.split(/\s+/).filter(Boolean);
      cleanup();
      return classes;
    }

    it("Button size=sm className=h-7 px-1 text-sm rounded-full", () => {
      const classes = classesOf(
        <Button size="sm" className="h-7 px-1 text-sm rounded-full">
          x
        </Button>,
        "button",
      );
      expect(classes.filter((c) => /^h-/.test(c))).toEqual(["h-7"]);
      expect(classes.filter((c) => /^px-/.test(c))).toEqual(["px-1"]);
      expect(classes.filter((c) => /^text-(xs|sm)$/.test(c))).toEqual(["text-sm"]);
      expect(classes.filter((c) => /^rounded/.test(c))).toEqual(["rounded-full"]);
      // Colour is a separate group from size.
      expect(classes).toContain("text-primary-foreground");
    });

    it("Button default className bg-[var(--danger)] replaces bg-primary", () => {
      const classes = classesOf(<Button className="bg-[var(--danger)]">x</Button>, "button");
      expect(classes.filter((c) => /^bg-/.test(c))).toEqual(["bg-[var(--danger)]"]);
      expect(classes).toContain("disabled:bg-muted");
    });

    it("Input className=px-1 h-8 text-xs", () => {
      const classes = classesOf(<Input className="px-1 h-8 text-xs" />, "input");
      expect(classes.filter((c) => /^px-/.test(c))).toEqual(["px-1"]);
      expect(classes.filter((c) => /^h-/.test(c))).toEqual(["h-8"]);
      expect(classes.filter((c) => /^text-(xs|sm)$/.test(c))).toEqual(["text-xs"]);
    });

    it("Progress className=h-1 (md and xs)", () => {
      for (const size of ["md", "xs"] as const) {
        const classes = classesOf(<Progress value={50} size={size} className="h-1" />, "[role=progressbar]");
        expect(classes.filter((c) => /^h-/.test(c)), size).toEqual(["h-1"]);
      }
    });

    it("an important escape renders next to the base class (unchanged since c18a)", () => {
      const classes = classesOf(<Input className="h-8!" />, "input");
      expect(classes).toEqual(expect.arrayContaining(["h-9", "h-8!"]));
    });
  });

  it("no literal className restates a property the component's variant/size already sets", () => {
    const found: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const { name, tag, line } of openingTags(readFileSync(file, "utf8"))) {
        const className = tag.match(/\sclassName="([^"]*)"/)?.[1];
        if (!className) continue;
        const props: Record<string, string> = {};
        for (const prop of ["variant", "size"]) {
          const value = tag.match(new RegExp(`\\s${prop}="([^"]*)"`))?.[1];
          if (value) props[prop] = value;
        }
        const overrides = className.split(/\s+/).filter(Boolean);
        const base = renderedClasses(name, props);
        for (const conflict of conflicts(base, overrides)) {
          found.push(`${path.relative(SRC, file)}:${line} <${name}> ${conflict}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it.each(["default", "outline", "ghost", "danger", "link"] as const)(
    "Button variant=%s has no internal conflict in any size, idle or pending",
    (variant) => {
      for (const size of ["xs", "sm", "md", "lg", "icon", "icon-sm", "icon-lg", "chip", "inline"] as const) {
        for (const pending of [false, true]) {
          const { container } = render(
            <Button variant={variant} size={size} pending={pending}>
              x
            </Button>,
          );
          const classes = container.querySelector("button")!.className.split(/\s+/).filter(Boolean);
          cleanup();
          const seen = classes.flatMap((cls) => propertyGroups(cls).map((group) => `${group}=${cls}`));
          const byGroup = new Map<string, string[]>();
          for (const entry of seen) {
            const [group, cls] = entry.split("=");
            byGroup.set(group, [...(byGroup.get(group) ?? []), cls]);
          }
          const clashes = [...byGroup.values()].filter((list) => list.length > 1);
          expect(clashes, `${variant}/${size}/pending=${pending}`).toEqual([]);
        }
      }
    },
  );
});

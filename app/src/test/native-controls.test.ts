import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Source guards for the surfaces the webview draws itself or that must carry their own colors
 * (see `docs/ux-renewal/checklists/native-select-and-popup-contrast.md`). They walk the TypeScript
 * AST of every non-test file under `src/`, so a regression fails here instead of on a Windows
 * machine nobody had open:
 *
 * - a native popup control (`<select>`, `<datalist>`) is only rendered by `components/ui/select.tsx`
 *   (`<datalist>` by nobody) — that is what `app.css`'s `color-scheme` + `select option` rules cover.
 *   `<option>`s are not checked on their own: they can only reach a native popup as children of
 *   `<Select>` (directly, or through a wrapper like `PacketsTab`'s `FilterSelect`);
 * - a popup surface that paints its own background also sets its own text color, instead of
 *   inheriting whatever colored ancestor it happens to be rendered under;
 * - nothing removes a focus outline without putting a visible ring in its place.
 *
 * `findViolations` is pure so the same rules run on the pre-fix markup below, proving they fail on it.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELECT_PRIMITIVE = "components/ui/select.tsx";

/** Tags whose popup the OS/webview draws. Only the primitive may render the first. */
const NATIVE_POPUP_TAGS = new Set(["select", "datalist"]);

const POPUP_BACKGROUND = /\bbg-\[hsl\(var\(--(?:background|card)\)\)\]/;
const POPUP_SHADOW = /\bshadow-(?:md|lg|xl|2xl)\b/;
const OWN_FOREGROUND = /\btext-\[(?:hsl\(var\(--foreground\)\)|var\(--text-1\))\]/;
const OUTLINE_REMOVED = /(?:^|\s)(?:[\w-]+:)*outline-(?:none|hidden|0)(?=\s|$)/;
const REPLACEMENT_RING = /\bfocus-visible:(?:ring|outline)-(?!none\b|hidden\b|0\b)/;

function tagName(node: ts.JsxOpeningLikeElement): string {
  return node.tagName.getText();
}

/** The text of a class-string-ish node: a string literal, or a template's static parts. */
function literalText(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ");
  }
  return undefined;
}

/** `relativePath` is `/`-separated, relative to `src/`. */
function findViolations(relativePath: string, source: string): string[] {
  const file = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    violations.push(`${relativePath}:${line + 1} ${message}`);
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = tagName(node);
      if (NATIVE_POPUP_TAGS.has(name) && !(name === "select" && relativePath === SELECT_PRIMITIVE)) {
        report(node, `raw <${name}> — render it through components/ui/select.tsx's <Select>`);
      }
    }

    if (
      ts.isCallExpression(node) &&
      /(?:^|\.)createElement$/.test(node.expression.getText()) &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      NATIVE_POPUP_TAGS.has(node.arguments[0].text) &&
      relativePath !== SELECT_PRIMITIVE
    ) {
      report(node, `createElement("${node.arguments[0].text}") — use <Select>`);
    }

    const text = literalText(node);
    if (text !== undefined) {
      if (POPUP_BACKGROUND.test(text) && POPUP_SHADOW.test(text) && !OWN_FOREGROUND.test(text)) {
        report(node, "popup surface paints its own background but not its text color — add text-[hsl(var(--foreground))]");
      }
      if (OUTLINE_REMOVED.test(text) && !REPLACEMENT_RING.test(text)) {
        report(node, "removes the focus outline without a focus-visible:ring-*/outline-* replacement");
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(file);

  return violations;
}

function sourceFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter((entry) => /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !entry.endsWith(".d.ts"))
    .sort();
}

describe("native controls and popup surfaces in src/", () => {
  const files = sourceFiles(SRC_DIR);

  it("scans the app (guards against the walker silently finding nothing)", () => {
    expect(files).toContain(SELECT_PRIMITIVE);
    expect(files).toContain("components/ui/menu.tsx");
    expect(files.length).toBeGreaterThan(100);
  });

  it("has no raw <select>/<datalist>, popup without its own text color, or bare outline removal", () => {
    const violations = files.flatMap((file) =>
      findViolations(file, readFileSync(path.join(SRC_DIR, file), "utf-8")),
    );
    expect(violations).toEqual([]);
  });

  it("still renders the one native <select> in the shared primitive", () => {
    const tags: string[] = [];
    const file = ts.createSourceFile(
      SELECT_PRIMITIVE,
      readFileSync(path.join(SRC_DIR, SELECT_PRIMITIVE), "utf-8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const walk = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        tags.push(tagName(node));
      }
      ts.forEachChild(node, walk);
    };
    walk(file);
    expect(tags).toEqual(["select"]);
  });
});

describe("findViolations rejects the pre-fix markup and accepts the fixed one", () => {
  it("flags a raw <select> anywhere but the primitive", () => {
    const preFix = `export const X = () => (
      <select value="a"><option value="a">A</option></select>
    );`;
    expect(findViolations("routes/x.tsx", preFix)).toEqual([
      expect.stringContaining("routes/x.tsx:2 raw <select>"),
    ]);
  });

  it("flags createElement and <datalist>", () => {
    const preFix = `const a = document.createElement("select"); const b = React.createElement('datalist');
      export const Y = () => <datalist id="d" />;`;
    expect(findViolations("routes/y.tsx", preFix)).toHaveLength(3);
  });

  it("accepts <Select> with options (also through a wrapper), and the primitive's own <select>", () => {
    const fixed = `export const X = () => <Select value="a">{items.map((i) => <option key={i}>{i}</option>)}</Select>;
      export const W = () => <FilterSelect label="l"><option value="a">A</option></FilterSelect>;`;
    expect(findViolations("routes/x.tsx", fixed)).toEqual([]);

    const primitive = `export const Select = () => <select><option>a</option></select>;`;
    expect(findViolations(SELECT_PRIMITIVE, primitive)).toEqual([]);
  });

  it("flags a popup that inherits its text color (the ConnectionPanel under the offline-grey status bar)", () => {
    const preFix = `export const P = () => (
      <div className={cn("absolute z-50", "border bg-[hsl(var(--background))] p-3 shadow-lg")} />
    );`;
    expect(findViolations("shell/P.tsx", preFix)).toEqual([expect.stringContaining("not its text color")]);

    const fixed = preFix.replace("p-3 shadow-lg", "p-3 text-[hsl(var(--foreground))] shadow-lg");
    expect(findViolations("shell/P.tsx", fixed)).toEqual([]);
  });

  it("leaves ordinary bg-background elements (no shadow) alone", () => {
    expect(findViolations("a.tsx", `export const I = () => <input className="bg-[hsl(var(--background))] px-2" />;`)).toEqual([]);
  });

  it("flags removing the focus outline unless a ring replaces it", () => {
    const bare = `export const B = () => <button className="rounded focus:outline-none" />;`;
    expect(findViolations("b.tsx", bare)).toEqual([expect.stringContaining("removes the focus outline")]);

    const replaced = `export const B = () => <button className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]" />;`;
    expect(findViolations("b.tsx", replaced)).toEqual([]);
  });
});

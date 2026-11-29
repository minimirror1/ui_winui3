import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Source guard: accessible names and tooltips must go through i18n. Walks the TypeScript AST of every
 * production `.tsx` under `src/` (no `*.test.tsx`, nothing under a `test/` dir) and flags an
 * `aria-label` / `title` / `placeholder` / `alt` attribute whose value contains a literal starting
 * with an ASCII letter — `title="Close"`, `title={"Close"}`, `aria-label={on ? "On" : "Off"}`,
 * `` aria-label={`${id} position`} `` (static template text). Literals inside a `t(...)` call (the
 * key itself) and operands of `===`/`!==` comparisons are not user-visible and are skipped.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECKED_ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "alt"]);

/**
 * Genuine proper nouns / technical tokens that read the same in every language. Keep this small and
 * explicit: a new entry needs a reason, not a convenience.
 */
const ALLOWLIST: ReadonlyArray<string | RegExp> = [
  /^https?:\/\//, // example URLs in placeholders (ServerStep "https://example.com")
  "ACC",
  "XBee",
  "COM3",
  "bps",
];

const COMPARISON_OPERATORS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

function isAllowed(text: string): boolean {
  return ALLOWLIST.some((entry) => (typeof entry === "string" ? entry === text : entry.test(text)));
}

function isEnglish(text: string): boolean {
  const trimmed = text.trim();
  return /^[A-Za-z]/.test(trimmed) && !isAllowed(trimmed);
}

/** User-visible literal texts inside an attribute expression. */
function expressionLiterals(expression: ts.Node): string[] {
  const texts: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /(?:^|\.)t$/.test(node.expression.getText())) {
      return;
    }
    if (ts.isBinaryExpression(node) && COMPARISON_OPERATORS.has(node.operatorToken.kind)) {
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      texts.push(node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      texts.push(node.head.text, ...node.templateSpans.map((span) => span.literal.text));
      node.templateSpans.forEach((span) => visit(span.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return texts;
}

/** Returns `file:line attr="value"` for each English literal. `relativePath` is only for messages. */
function findEnglishA11yLiterals(relativePath: string, source: string): string[] {
  const file = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && CHECKED_ATTRIBUTES.has(node.name.getText()) && node.initializer) {
      const init = node.initializer;
      const texts = ts.isStringLiteral(init)
        ? [init.text]
        : ts.isJsxExpression(init) && init.expression
          ? expressionLiterals(init.expression)
          : [];
      for (const text of texts.filter(isEnglish)) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        violations.push(`${relativePath}:${line + 1} ${node.name.getText()}="${text}"`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return violations;
}

function productionTsxFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter(
      (entry) =>
        entry.endsWith(".tsx") && !entry.endsWith(".test.tsx") && !/(?:^|\/)test\//.test(entry),
    )
    .sort();
}

describe("no English literals in accessible names / tooltips", () => {
  const files = productionTsxFiles(SRC_DIR);

  it("scans the app (guards against the walker silently finding nothing)", () => {
    expect(files).toContain("shell/TitleBar.tsx");
    expect(files).toContain("routes/device-detail/DeviceHeader.tsx");
    expect(files.length).toBeGreaterThan(100);
  });

  it("every aria-label / title / placeholder / alt literal goes through t()", () => {
    const violations = files.flatMap((file) =>
      findEnglishA11yLiterals(file, readFileSync(path.join(SRC_DIR, file), "utf-8")),
    );
    expect(violations).toEqual([]);
  });
});

describe("findEnglishA11yLiterals", () => {
  it("flags plain string attributes with file:line", () => {
    const source = `export const X = () => (
      <div>
        <button aria-label="Minimize" />
        <span title="Serial RX" />
        <input placeholder="Search" />
        <img alt="logo" />
      </div>
    );`;
    expect(findEnglishA11yLiterals("shell/X.tsx", source)).toEqual([
      'shell/X.tsx:3 aria-label="Minimize"',
      'shell/X.tsx:4 title="Serial RX"',
      'shell/X.tsx:5 placeholder="Search"',
      'shell/X.tsx:6 alt="logo"',
    ]);
  });

  it("flags expression literals, ternaries, ?? fallbacks and static template text", () => {
    const source = `export const X = ({ on, id, name }) => (
      <div>
        <button aria-label={"Back"} />
        <button aria-label={on ? "Active" : "Idle"} />
        <span title={name ?? "Untitled"} />
        <input aria-label={\`\${id} position\`} />
      </div>
    );`;
    expect(findEnglishA11yLiterals("x.tsx", source)).toEqual([
      'x.tsx:3 aria-label="Back"',
      'x.tsx:4 aria-label="Active"',
      'x.tsx:4 aria-label="Idle"',
      'x.tsx:5 title="Untitled"',
      'x.tsx:6 aria-label=" position"',
    ]);
  });

  it("accepts t() keys (also behind a ternary), Korean text, comparisons and allowlisted tokens", () => {
    const source = `export const X = ({ on, id, s, label }) => (
      <div>
        <button aria-label={t("TitleBar_Close")} />
        <button aria-label={t(on ? "A_On" : "A_Off")} />
        <button aria-label={\`\${label} \${t("Col_Open")}\`} />
        <span title={s === "online" ? t("On") : t("Off")} />
        <span title="닫기" />
        <input placeholder="https://example.com" />
        <span title="COM3" data-title="Free text" />
        <span title={label} />
      </div>
    );`;
    expect(findEnglishA11yLiterals("x.tsx", source)).toEqual([]);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * q10-c6-2 source guards for raw `<button>` elements in production TSX (non-test files under `src/`):
 *
 * - every raw `<button>` states its `type` — a bare one is `type="submit"` and submits any form it
 *   ends up inside;
 * - a raw `<button>` only appears where the shared `Button` (`components/ui/button.tsx`) does not
 *   fit. `KEPT` lists those places with the reason; a new raw button elsewhere should be a `Button`
 *   (`size="icon"`/`"icon-sm"`/`"xs"`/`"chip"`, `variant="ghost"`/`"link"`…), or be added here with
 *   its reason.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** File (relative to `src/`) → number of raw `<button>`s kept there, and why. */
const KEPT: Record<string, { count: number; reason: string }> = {
  "components/ui/button.tsx": { count: 1, reason: "the primitive itself" },
  "components/ui/menu.tsx": { count: 1, reason: "role=menuitem internals (roving focus)" },
  "components/ui/tabs.tsx": { count: 1, reason: "role=tab internals (roving tabindex)" },
  "components/ui/disclosure.tsx": { count: 1, reason: "disclosure summary row internals" },
  "components/ui/switch.tsx": { count: 1, reason: "role=switch track/thumb internals" },
  "routes/manual/ManualHeadingToc.tsx": { count: 1, reason: "full-width TOC row with aria-current (nav list item)" },
  "routes/operating-hours/CompareDialog.tsx": { count: 1, reason: "full-width result row that expands its day table" },
  "routes/release-notes/VersionList.tsx": { count: 1, reason: "selectable list row with aria-current" },
  "routes/device-detail/FilesTab/FileTree.tsx": { count: 1, reason: "role=treeitem" },
  "routes/device-detail/MotionTab/MotionTab.tsx": { count: 1, reason: "selectable file row (aria-pressed)" },
  "routes/server-monitor/TrafficRow.tsx": { count: 1, reason: "table-like traffic row selection" },
  "routes/serial-monitor/TrafficRow.tsx": { count: 1, reason: "table-like traffic row selection" },
  "routes/serial-monitor/PacketRow.tsx": { count: 1, reason: "table-like packet row selection" },
  "shell/TitleBar.tsx": {
    count: 3,
    reason: "window caption buttons: own caption hover/close tokens that ghost hover would fight",
  },
  "shell/SerialProgressIndicator.tsx": { count: 2, reason: "full-width sidebar rows styled like the nav links" },
  "shell/SidebarTrafficIndicators.tsx": { count: 2, reason: "full-width sidebar rows (label left, dots right)" },
};

interface RawButton {
  line: number;
  hasType: boolean;
}

/** Pure: every raw `<button>` opening tag in `source`, and whether it sets `type`. */
export function findRawButtons(source: string): RawButton[] {
  const file = ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: RawButton[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(file) === "button") {
      const hasType = node.attributes.properties.some(
        (attr) => ts.isJsxAttribute(attr) && attr.name.getText(file) === "type",
      );
      found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, hasType });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sourceFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter((entry) => entry.endsWith(".tsx") && !/\.test\.tsx$/.test(entry))
    .sort();
}

describe("raw <button> elements in src/", () => {
  const files = sourceFiles(SRC_DIR);
  const perFile = new Map(
    files
      .map((rel) => [rel, findRawButtons(readFileSync(path.join(SRC_DIR, rel), "utf-8"))] as const)
      .filter(([, buttons]) => buttons.length > 0),
  );

  it("scans the app (guards against the walker silently finding nothing)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(perFile.get("components/ui/button.tsx")).toHaveLength(1);
  });

  it("gives every raw <button> an explicit type", () => {
    const missing = [...perFile].flatMap(([rel, buttons]) =>
      buttons.filter((button) => !button.hasType).map((button) => `${rel}:${button.line}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps raw <button>s only where the shared Button does not fit", () => {
    const actual = Object.fromEntries([...perFile].map(([rel, buttons]) => [rel, buttons.length]));
    const expected = Object.fromEntries(Object.entries(KEPT).map(([rel, { count }]) => [rel, count]));
    expect(actual).toEqual(expected);
  });

  it("flags a bare <button> and accepts typed ones (rule self-check)", () => {
    const sample = [
      "const a = <button onClick={f}>x</button>;",
      'const b = <button type="button">y</button>;',
      'const c = <button type="submit" />;',
      "const d = <Button>z</Button>;",
    ].join("\n");
    expect(findRawButtons(sample)).toEqual([
      { line: 1, hasType: false },
      { line: 2, hasType: true },
      { line: 3, hasType: true },
    ]);
  });
});

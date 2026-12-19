import { toLf } from "./mtSt";

/**
 * The line diff behind the save compare dialog (`FileCompareDialog`): what the device holds against
 * what 장치에 저장 would send. Pure and dependency-free — a device file is at most 2047 bytes, so a
 * plain LCS table is small enough.
 *
 * Both sides are LF-normalized first: the backend writes CRLF whatever the editor holds
 * (`normalize_line_endings_for_device`), so a CR/LF difference is never a real change. A BOM and the
 * final line break are not normalized there, so they are reported (as `bom` / `finalNewline`).
 */

/** `APP_CONTENT_MAX_LEN - 1` (`acc-protocol/src/proto.rs`): the most a saved file may hold. */
export const DEVICE_FILE_MAX_BYTES = 2047;

const BOM = "﻿";

/** One run of a modified line; `changed` runs are the ones that differ from the other side. */
export interface DiffSegment {
  text: string;
  changed: boolean;
}

/** One table row. `left` / `right` are 0-based line indices on the device / to-send side. */
export type DiffRow =
  | { kind: "same"; left: number; right: number; text: string }
  | {
      kind: "modified";
      left: number;
      right: number;
      leftSegments: DiffSegment[];
      rightSegments: DiffSegment[];
      /** The two lines differ in whitespace only. */
      whitespaceOnly: boolean;
    }
  | { kind: "removed"; left: number; text: string }
  | { kind: "added"; right: number; text: string };

export type EdgeChange = "added" | "removed" | null;

export interface TextDiff {
  rows: DiffRow[];
  modified: number;
  added: number;
  removed: number;
  /** Modified rows whose lines differ only in whitespace (also counted in `modified`). */
  whitespaceOnly: number;
  bom: EdgeChange;
  finalNewline: EdgeChange;
  /** Indices into `rows` of every row that is not `same` — what 이전/다음 변경 step through. */
  changeRows: number[];
  /** Nothing would change on the device. */
  identical: boolean;
}

interface SplitText {
  lines: string[];
  hasBom: boolean;
  finalNewline: boolean;
}

function split(content: string): SplitText {
  const lf = toLf(content);
  const hasBom = lf.startsWith(BOM);
  const text = hasBom ? lf.slice(BOM.length) : lf;
  if (text === "") return { lines: [], hasBom, finalNewline: false };
  const finalNewline = text.endsWith("\n");
  return { lines: (finalNewline ? text.slice(0, -1) : text).split("\n"), hasBom, finalNewline };
}

/**
 * Table cells an LCS may use. A saveable file is far below it; a huge file loaded from the PC (which
 * the dialog refuses to send anyway) is shown as wholly replaced instead of freezing the window.
 */
const MAX_LCS_CELLS = 4_000_000;
/** Deleted × inserted lines a hunk compares pairwise before giving up on pairing them. */
const MAX_HUNK_PAIRS = 10_000;

/**
 * Which items of `a` and `b` the LCS keeps, as index pairs in order (none past `MAX_LCS_CELLS`).
 *
 * Among the longest alignments it prefers matches that stay on the same index (`i === j`) and run on
 * from the previous match: an edited MT_SC.TXT day whose new value equals another day's line must
 * still read as "that day changed", not as lines sliding past each other. The bonuses are smaller
 * than one match (`unit`), so they only break ties and never cost a kept line.
 */
function lcsPairs<T>(a: readonly T[], b: readonly T[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > MAX_LCS_CELLS) return [];
  const unit = 3 * Math.min(n, m) + 1;
  const score = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  const match = (i: number, j: number) =>
    unit + (i === j ? 2 : 0) + (i + 1 < n && j + 1 < m && a[i + 1] === b[j + 1] ? 1 : 0) + score[at(i + 1, j + 1)];
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const skip = Math.max(score[at(i + 1, j)], score[at(i, j + 1)]);
      score[at(i, j)] = a[i] === b[j] ? Math.max(match(i, j), skip) : skip;
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j] && score[at(i, j)] === match(i, j)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (score[at(i + 1, j)] >= score[at(i, j + 1)]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/** Words / numbers, whitespace runs, and single other characters: `10:00,24:00` → `10` `:` `00` `,` … */
function tokenize(line: string): string[] {
  return line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

function toSegments(tokens: string[], kept: Set<number>): DiffSegment[] {
  const segments: DiffSegment[] = [];
  tokens.forEach((token, index) => {
    const changed = !kept.has(index);
    const last = segments[segments.length - 1];
    if (last && last.changed === changed) last.text += token;
    else segments.push({ text: token, changed });
  });
  return segments;
}

/** The in-line highlight of a modified pair, and how alike the two lines are (0–1, by kept characters). */
function inlineDiff(before: string, after: string) {
  const a = tokenize(before);
  const b = tokenize(after);
  const pairs = lcsPairs(a, b);
  const keptChars = pairs.reduce((sum, [i]) => sum + a[i].length, 0);
  const total = before.length + after.length;
  return {
    leftSegments: toSegments(a, new Set(pairs.map(([i]) => i))),
    rightSegments: toSegments(b, new Set(pairs.map(([, j]) => j))),
    similarity: total === 0 ? 1 : (2 * keptChars) / total,
  };
}

const stripWhitespace = (line: string) => line.replace(/\s+/g, "");

/** Below this a deleted and an inserted line are shown as a removal and an addition, not one edit. */
const PAIR_SIMILARITY = 0.3;

function similarity(before: string, after: string): number {
  if (stripWhitespace(before) === stripWhitespace(after)) return 1;
  return inlineDiff(before, after).similarity;
}

/**
 * Lays a run of deleted lines against the inserted lines that replaced them: pairs (in order) the
 * alike ones so each edit sits on one row, the rest become plain removals / additions.
 */
function alignHunk(
  rows: DiffRow[],
  left: readonly string[],
  leftStart: number,
  right: readonly string[],
  rightStart: number,
) {
  const n = left.length;
  const m = right.length;
  if (n * m > MAX_HUNK_PAIRS) {
    left.forEach((text, index) => rows.push({ kind: "removed", left: leftStart + index, text }));
    right.forEach((text, index) => rows.push({ kind: "added", right: rightStart + index, text }));
    return;
  }
  const sim = left.map((a) => right.map((b) => similarity(a, b)));
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const pair = sim[i][j] >= PAIR_SIMILARITY ? sim[i][j] + score[i + 1][j + 1] : -1;
      score[i][j] = Math.max(pair, score[i + 1][j], score[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  const flush = (toI: number, toJ: number) => {
    for (; i < toI; i++) rows.push({ kind: "removed", left: leftStart + i, text: left[i] });
    for (; j < toJ; j++) rows.push({ kind: "added", right: rightStart + j, text: right[j] });
  };
  let pi = 0;
  let pj = 0;
  while (pi < n && pj < m) {
    if (sim[pi][pj] >= PAIR_SIMILARITY && score[pi][pj] === sim[pi][pj] + score[pi + 1][pj + 1]) {
      flush(pi, pj);
      const inline = inlineDiff(left[pi], right[pj]);
      rows.push({
        kind: "modified",
        left: leftStart + pi,
        right: rightStart + pj,
        leftSegments: inline.leftSegments,
        rightSegments: inline.rightSegments,
        whitespaceOnly: stripWhitespace(left[pi]) === stripWhitespace(right[pj]),
      });
      i = ++pi;
      j = ++pj;
    } else if (score[pi + 1][pj] >= score[pi][pj + 1]) {
      pi++;
    } else {
      pj++;
    }
  }
  flush(n, m);
}

function edge(before: boolean, after: boolean): EdgeChange {
  return before === after ? null : after ? "added" : "removed";
}

/** Device copy (`original`) against what would be sent (`content`). */
export function diffText(original: string, content: string): TextDiff {
  const before = split(original);
  const after = split(content);
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...lcsPairs(before.lines, after.lines), [before.lines.length, after.lines.length]]) {
    if (pi > i || pj > j) alignHunk(rows, before.lines.slice(i, pi), i, after.lines.slice(j, pj), j);
    if (pi < before.lines.length) rows.push({ kind: "same", left: pi, right: pj, text: before.lines[pi] });
    i = pi + 1;
    j = pj + 1;
  }

  const count = (kind: DiffRow["kind"]) => rows.filter((row) => row.kind === kind).length;
  const changeRows = rows.flatMap((row, index) => (row.kind === "same" ? [] : [index]));
  return {
    rows,
    modified: count("modified"),
    added: count("added"),
    removed: count("removed"),
    whitespaceOnly: rows.filter((row) => row.kind === "modified" && row.whitespaceOnly).length,
    bom: edge(before.hasBom, after.hasBom),
    finalNewline: edge(before.finalNewline, after.finalNewline),
    changeRows,
    identical: toLf(original) === toLf(content),
  };
}

/** The bytes the device would store: UTF-8 with CRLF line breaks, as the backend writes them. */
export function deviceByteLength(content: string): number {
  return new TextEncoder().encode(toLf(content).replace(/\n/g, "\r\n")).length;
}

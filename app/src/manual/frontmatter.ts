/**
 * Minimal YAML-subset parser for manual topic frontmatter (docs/manual/CONTENT-GUIDE.md): plain
 * `key: value` lines, inline lists `[a, b]`, optionally quoted strings. No nesting, no multi-line
 * values — anything beyond that subset is intentionally unsupported.
 */
export interface Frontmatter {
  data: Record<string, string | string[]>;
  body: string;
}

const DELIMITER = /^---\s*$/;
const KEY_VALUE = /^([A-Za-z_][\w]*):\s*(.*)$/;

export function parseFrontmatter(raw: string): Frontmatter {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");

  if (!DELIMITER.test(lines[0] ?? "")) {
    throw new Error("Frontmatter must start with a '---' line");
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (DELIMITER.test(lines[i])) {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) {
    throw new Error("Frontmatter is missing its closing '---' line");
  }

  const data: Record<string, string | string[]> = {};
  for (const line of lines.slice(1, closingIndex)) {
    if (!line.trim()) {
      continue;
    }
    const match = KEY_VALUE.exec(line);
    if (!match) {
      throw new Error(`Invalid frontmatter line: ${line}`);
    }
    const [, key, rawValue] = match;
    data[key] = parseValue(rawValue.trim());
  }

  const body = lines.slice(closingIndex + 1).join("\n").replace(/^\n+/, "");
  return { data, body };
}

function parseValue(value: string): string | string[] {
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    return inner ? inner.split(",").map((item) => unquote(item.trim())) : [];
  }
  return unquote(value);
}

function unquote(value: string): string {
  const isDoubleQuoted = value.startsWith('"') && value.endsWith('"');
  const isSingleQuoted = value.startsWith("'") && value.endsWith("'");
  return isDoubleQuoted || isSingleQuoted ? value.slice(1, -1) : value;
}

import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "./frontmatter";

describe("parseFrontmatter", () => {
  it("parses plain key: value pairs", () => {
    const { data } = parseFrontmatter(["---", "id: server-setup", "order: 10", "---", "body"].join("\n"));

    expect(data.id).toBe("server-setup");
    expect(data.order).toBe("10");
  });

  it("parses an inline list", () => {
    const { data } = parseFrontmatter(["---", "screens: [setup/server, dashboard]", "---", ""].join("\n"));

    expect(data.screens).toEqual(["setup/server", "dashboard"]);
  });

  it("unquotes double- and single-quoted values, including list items", () => {
    const { data } = parseFrontmatter(
      ["---", 'firmware: "보드 펌웨어 지원 필요"', "keywords: ['API 키', 인증]", "---", ""].join("\n"),
    );

    expect(data.firmware).toBe("보드 펌웨어 지원 필요");
    expect(data.keywords).toEqual(["API 키", "인증"]);
  });

  it("returns an empty list for `[]`", () => {
    const { data } = parseFrontmatter(["---", "keywords: []", "---", ""].join("\n"));

    expect(data.keywords).toEqual([]);
  });

  it("keeps the body verbatim, stripping only the leading blank line after the closing '---'", () => {
    const { body } = parseFrontmatter(["---", "id: x", "---", "", "## Heading", "", "Body text."].join("\n"));

    expect(body).toBe("## Heading\n\nBody text.");
  });

  it("throws when the frontmatter doesn't start with '---'", () => {
    expect(() => parseFrontmatter("id: x\n---\n")).toThrow();
  });

  it("throws when the frontmatter has no closing '---'", () => {
    expect(() => parseFrontmatter("---\nid: x\nbody")).toThrow();
  });

  it("throws on a line that isn't 'key: value'", () => {
    expect(() => parseFrontmatter(["---", "not a key value line", "---", ""].join("\n"))).toThrow();
  });
});

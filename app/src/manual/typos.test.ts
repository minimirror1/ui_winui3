import { describe, expect, it } from "vitest";
import { getAllTopics } from "./loader";

/**
 * Guards two reported typos ("철크 전송", "홇어서") that turned out to be screen-reader
 * mispronunciations of already-correct text (청크 전송, 훑어서 — see M7 summary), not real
 * spelling mistakes. This pins the correct spelling so neither regresses to the misheard form.
 */
describe("ko manual corpus — reported typo guard", () => {
  const koBodies = getAllTopics("ko").map((topic) => topic.body);

  it("never contains the misheard '철크' (correct spelling is '청크')", () => {
    expect(koBodies.some((body) => body.includes("철크"))).toBe(false);
  });

  it("never contains the misheard '홇어서' (correct spelling is '훑어서')", () => {
    expect(koBodies.some((body) => body.includes("홇어서"))).toBe(false);
  });

  it("the dashboard topic uses the correct '훑어서'", () => {
    const dashboard = getAllTopics("ko").find((topic) => topic.id === "dashboard")!;
    expect(dashboard.body).toContain("훑어서");
  });
});

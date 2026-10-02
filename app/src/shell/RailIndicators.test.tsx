import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { useTrafficStore } from "@/stores/trafficStore";
import { RailIndicators } from "./RailIndicators";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(vi.fn())),
}));

describe("shell — RailIndicators", () => {
  it("colors an active dot with --conn-success-fg (SystemFillColorSuccessBrush parity)", () => {
    useTrafficStore.setState({ serialActive: true, serverActive: false });

    const { container } = render(<RailIndicators />);
    const dots = container.querySelectorAll("span > span");

    expect(dots[0].className).toContain("bg-[var(--conn-success-fg)]");
    expect(dots[0].className).not.toContain("142_71");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { SectionTabs } from "./SectionTabs";

const ITEMS = [
  { to: "/setup/connection", label: "연결" },
  { to: "/setup/server", label: "매장·서버" },
  { to: "/setup/hours", label: "운영시간" },
];

function renderTabs(initialPath: string) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[initialPath]}>
      <SectionTabs label="설정 구역" items={ITEMS} />
    </MemoryRouter>,
  );
}

describe("SectionTabs", () => {
  it("renders a labelled nav with one link per item", () => {
    renderTabs("/setup/connection");

    expect(screen.getByRole("navigation", { name: "설정 구역" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "연결" })).toHaveAttribute("href", "/setup/connection");
    expect(screen.getByRole("link", { name: "매장·서버" })).toHaveAttribute("href", "/setup/server");
    expect(screen.getByRole("link", { name: "운영시간" })).toHaveAttribute("href", "/setup/hours");
  });

  it("marks only the matching link as aria-current", () => {
    renderTabs("/setup/server");

    expect(screen.getByRole("link", { name: "매장·서버" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "연결" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "운영시간" })).not.toHaveAttribute("aria-current");
  });
});

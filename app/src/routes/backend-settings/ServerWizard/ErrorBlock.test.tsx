import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { WIZARD_ERROR_LINKS } from "@/manual/troubleshootingLinks";
import { useHelpStore } from "@/stores/helpStore";
import { ErrorBlock } from "./ErrorBlock";
import type { WizardErrorKey } from "./classifyWizardError";
import "@/i18n";

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));

const KEYS = Object.keys(WIZARD_ERROR_LINKS) as WizardErrorKey[];

function renderBlock(key: WizardErrorKey) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <ErrorBlock error={{ key, raw: "HTTP 500" }} host="example.invalid" actions={{ onRetry: () => {} }} />
    </MemoryRouter>,
  );
}

describe("wizard ErrorBlock — 오류 해결 보기 (T-16)", () => {
  beforeEach(() => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
  });

  it("covers all 15 wizard error classes", () => {
    expect(KEYS).toHaveLength(15);
  });

  it.each(KEYS)("%s opens its troubleshooting item", (key) => {
    renderBlock(key);
    fireEvent.click(screen.getByRole("button", { name: "오류 해결 보기" }));
    expect(useHelpStore.getState()).toMatchObject({
      topicId: "troubleshooting",
      anchor: WIZARD_ERROR_LINKS[key].anchor,
    });
  });

  it("keeps the block's own actions beside the link", () => {
    renderBlock("Conflict");
    fireEvent.click(screen.getByRole("button", { name: "오류 해결 보기" }));
    expect(useHelpStore.getState().anchor).toBe("마법사-이름-중복");

    renderBlock("Server");
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });
});

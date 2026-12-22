import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusPanel } from "./StatusPanel";
import type { BackendTrafficStatusDto } from "@/ipc/BackendTrafficStatusDto";

const BASE: BackendTrafficStatusDto = {
  serverUrl: "https://example.invalid",
  isServerOnline: false,
  isUplinkActive: false,
  isDownlinkActive: false,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastErrorMessage: null,
};

describe("StatusPanel — label/value hierarchy", () => {
  it("mutes the labels and keeps the values stronger", () => {
    render(<StatusPanel status={BASE} />);

    const label = screen.getByText("연결 상태");
    expect(label).toHaveClass("text-muted-foreground");
    expect(label).not.toHaveClass("font-semibold");
    expect(label.nextElementSibling).toHaveClass("font-medium");
  });
});

describe("StatusPanel — latest error (GUI review, polish P2)", () => {
  it("shows '-' when there has been no error", () => {
    render(<StatusPanel status={BASE} />);

    expect(screen.getByText("최근 오류").nextElementSibling).toHaveTextContent("-");
  });

  it("shows a friendly message for a raw JSON error body, with the raw text in a title tooltip", () => {
    render(
      <StatusPanel
        status={{ ...BASE, lastErrorMessage: '{"errorCode":"UNAUTHORIZED","message":"no token"}' }}
      />,
    );

    const value = screen.getByText("인증에 실패했습니다. API 키 또는 Bearer 토큰을 확인하십시오.");
    expect(value).toBeInTheDocument();
    expect(value).toHaveAttribute("title", '{"errorCode":"UNAUTHORIZED","message":"no token"}');
    expect(screen.queryByText(/errorCode/)).not.toBeInTheDocument();
  });

  it("strips HTML from a raw error page body and shows it in the tooltip", () => {
    render(
      <StatusPanel
        status={{
          ...BASE,
          lastErrorMessage: "<html><body>403 Forbidden</body></html>",
        }}
      />,
    );

    expect(screen.getByText("서버가 접근을 거부했습니다.")).toHaveAttribute("title", "403 Forbidden");
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { HelpSheet } from "./HelpSheet";
import { useHelpStore } from "@/stores/helpStore";
import { StopAllButton } from "@/shell/StopAllButton";

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

describe("HelpSheet", () => {
  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
  });

  it("renders nothing while no topic is open", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the topic's title, since badge, summary, and body once opened", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    expect(screen.getByRole("heading", { name: "시작하기" })).toBeInTheDocument();
    expect(screen.getByText("v1.0.0 이상")).toBeInTheDocument();
    expect(screen.getByText("장치를 연결하고 처음 설정을 마칩니다.")).toBeInTheDocument();
    expect(screen.getByText("연결하기")).toBeInTheDocument();
  });

  it("renders the firmware note when the topic has one", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started-advanced" });
    });

    expect(screen.getByText("펌웨어 1.2 이상 필요")).toBeInTheDocument();
  });

  it("Esc closes the sheet via the shared Dialog", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useHelpStore.getState().topicId).toBeNull();
  });

  it("Esc while the sheet is open does not also open the stop-all confirm dialog", () => {
    render(
      <MemoryRouter>
        <StopAllButton />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "정지" })).not.toBeInTheDocument();
  });

  it("a manual: link inside the body closes the sheet and navigates to /manual/<id>", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    fireEvent.click(screen.getByText("문제 해결 기본"));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/manual/troubleshooting-basics?h=device-offline",
    );
  });

  it("'매뉴얼에서 열기' closes the sheet and navigates to the topic's manual page", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    fireEvent.click(screen.getByRole("button", { name: "매뉴얼에서 열기" }));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/getting-started");
  });

  it("'닫기' closes the sheet without navigating", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PhoneUploadPanel } from "./PhoneUploadPanel";

describe("PhoneUploadPanel", () => {
  it("shows the store Wi‑Fi notice and that the feature is coming, with nothing to press", () => {
    const { container } = render(<PhoneUploadPanel />);

    expect(screen.getByRole("heading", { name: "휴대폰에서 사진 올리기" })).toBeInTheDocument();
    expect(screen.getByText("1~6장 콜라주")).toBeInTheDocument();
    expect(container).toHaveTextContent(
      "휴대폰은 PC와 같은 매장 Wi‑Fi에 연결되어 있어야 합니다. LTE/5G로는 연결되지 않습니다.",
    );
    expect(container).toHaveTextContent("포트 48123");
    expect(screen.getByText("다음 단계에서 제공 예정입니다.")).toBeInTheDocument();
    expect(container.querySelectorAll("button, a, input, select")).toHaveLength(0);
  });
});

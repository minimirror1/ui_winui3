import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { MappingList } from "./MappingList";

describe("Backend Settings — MappingList", () => {
  beforeEach(() => {
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("shows the empty state when there are no server objects or mappings", () => {
    render(<MappingList />);
    expect(screen.getByText("오브제가 없습니다.")).toBeInTheDocument();
  });

  it("renders a row per server object plus stale mapping rows, read-only", () => {
    useBackendSettingsStore.setState({
      serverObjects: [{ objectId: "obj-1", objectName: "Arm" }],
      deviceObjectMappings: [
        { deviceId: 3, objectId: "obj-1" },
        { deviceId: 7, objectId: "obj-stale" },
      ],
    });

    render(<MappingList />);

    expect(screen.getByText("Arm")).toBeInTheDocument();
    expect(screen.getByText("obj-1")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("현재 서버 목록에 없음")).toBeInTheDocument();
    expect(screen.getByText("obj-stale")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

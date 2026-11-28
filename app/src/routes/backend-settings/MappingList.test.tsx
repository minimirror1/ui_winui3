import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { MappingList } from "./MappingList";

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="path">{location.pathname + location.search}</output>;
}

function renderList() {
  return render(
    <MemoryRouter initialEntries={["/setup/server"]}>
      <Routes>
        <Route path="*" element={<MappingList />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("Backend Settings — MappingList", () => {
  beforeEach(() => {
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("unregistered: shows the empty state and no 장치 연결 고치기 button", () => {
    renderList();
    expect(screen.getByText("오브제가 없습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
  });

  it("half-registered (store but no PC) still hides the button", () => {
    useBackendSettingsStore.setState({ storeId: "s1", serverObjects: [{ objectId: "obj-1", objectName: "Arm" }] });
    renderList();
    expect(screen.getByText("Arm")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
  });

  it("renders a row per server object plus stale mapping rows, read-only", () => {
    useBackendSettingsStore.setState({
      serverObjects: [{ objectId: "obj-1", objectName: "Arm" }],
      deviceObjectMappings: [
        { deviceId: 3, objectId: "obj-1" },
        { deviceId: 7, objectId: "obj-stale" },
      ],
    });

    renderList();

    expect(screen.getByText("Arm")).toBeInTheDocument();
    expect(screen.getByText("obj-1")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("현재 서버 목록에 없음")).toBeInTheDocument();
    expect(screen.getByText("obj-stale")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("registered: labels the columns in plain words and opens the wizard's devices-only screen to edit", () => {
    useBackendSettingsStore.setState({
      storeId: "s1",
      pcId: "p1",
      serverObjects: [{ objectId: "obj-1", objectName: "Arm" }],
    });
    renderList();

    expect(screen.getByText("서버 오브제")).toBeInTheDocument();
    expect(screen.getByText("장치 번호")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "장치 연결 고치기" }));

    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect?step=devices");
  });
});

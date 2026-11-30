import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { MappingList } from "./MappingList";

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="path">{location.pathname + location.search}</output>;
}

function renderList() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/setup/server"]}>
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
    expect(screen.getByText("오브제가 없어요.")).toBeInTheDocument();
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

    // Two columns per row: the server object (name first, id underneath) and the device number.
    const [, armRow, staleRow] = screen.getAllByRole("row");
    expect(within(armRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Armobj-1", "3"]);
    expect(within(armRow).getByText("Arm")).toBeInTheDocument();
    expect(within(armRow).getByText("obj-1")).toBeInTheDocument();
    expect(within(staleRow).getByText("현재 서버 목록에 없음")).toBeInTheDocument();
    expect(within(staleRow).getByText("obj-stale")).toBeInTheDocument();
    expect(within(staleRow).getByText("7")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("an object without a name shows its id once and an unmapped object shows a dash", () => {
    useBackendSettingsStore.setState({ serverObjects: [{ objectId: "obj-9", objectName: null }] });

    renderList();

    const [, row] = screen.getAllByRole("row");
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["obj-9", "—"]);
  });

  it("registered: labels the columns in plain words and opens the wizard's devices-only screen to edit", () => {
    useBackendSettingsStore.setState({
      storeId: "s1",
      pcId: "p1",
      serverObjects: [{ objectId: "obj-1", objectName: "Arm" }],
    });
    renderList();

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "서버 오브제",
      "장치 번호",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "장치 연결 고치기" }));

    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect?step=devices");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { deviceListMotionFiles, devicePullMotionFile } from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import type { MotionFileListingDto } from "@/ipc/MotionFileListingDto";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { deferred } from "@/test/fixtures";
import DeviceDetailRoute from "./index";

vi.mock("@/ipc/motionFiles", () => ({
  deviceCancelMotionTransfer: vi.fn(),
  deviceListMotionFiles: vi.fn(),
  deviceMotionPushPlans: vi.fn(() => new Promise(() => {})),
  devicePullMotionFile: vi.fn(),
  devicePushMotionFile: vi.fn(),
}));

const listMotionFiles = vi.mocked(deviceListMotionFiles);
const pullMotionFile = vi.mocked(devicePullMotionFile);

function listing(files: MotionFileDto[]): MotionFileListingDto {
  return {
    success: true,
    files,
    statusMessage: `Loaded ${files.length} motion files.`,
    errorDetail: "",
  };
}

/** Stands in for the header's ◀/▶, which navigate to `/devices/<id>?tab=<tab>`. */
function GoToDevice2() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate("/devices/2?tab=motion-files")}>
      go-device-2
    </button>
  );
}

function renderRoute() {
  return render(
    <MemoryRouter initialEntries={["/devices/1?tab=motion-files"]}>
      <GoToDevice2 />
      <Routes>
        <Route path="/devices/:deviceId" element={<DeviceDetailRoute />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

/** B9: ◀/▶ reuses the route; nothing from device 1 may survive onto device 2's page. */
describe("DeviceDetailRoute — device switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    useDeviceDetailStore.getState().reset();
  });

  it("does not carry device 1's motion listing or selection onto device 2, so 수신 cannot pull it there", async () => {
    const device2Listing = deferred<MotionFileListingDto>();
    listMotionFiles.mockImplementation((id) =>
      id === 1
        ? Promise.resolve(listing([{ name: "ONE_ONLY.BIN", size: 4, path: "Motion/ONE_ONLY.BIN" }]))
        : device2Listing.promise,
    );

    renderRoute();
    await flush();

    fireEvent.click(await screen.findByRole("button", { name: /ONE_ONLY\.BIN/ }));
    expect(screen.getByRole("button", { name: "수신" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "go-device-2" }));
    await flush();

    // Still on the 모션 파일 tab — it lives in `?tab=`, not in the remounted page.
    expect(screen.getByRole("tab", { name: "모션 파일" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("ONE_ONLY.BIN")).not.toBeInTheDocument();
    const receive = screen.getByRole("button", { name: "수신" });
    expect(receive).toBeDisabled();
    fireEvent.click(receive);
    await flush();
    expect(pullMotionFile).not.toHaveBeenCalled();

    // Device 2's own listing still arrives and is shown.
    await act(async () => {
      device2Listing.resolve(listing([{ name: "TWO.BIN", size: 2, path: "Motion/TWO.BIN" }]));
    });
    expect(await screen.findByRole("button", { name: /TWO\.BIN/ })).toBeInTheDocument();
    expect(listMotionFiles).toHaveBeenLastCalledWith(2);
  });

  it("does not show device 1's late listing on device 2", async () => {
    const device1Listing = deferred<MotionFileListingDto>();
    listMotionFiles.mockImplementation((id) =>
      id === 1 ? device1Listing.promise : Promise.reject(new Error("device 2 timeout")),
    );

    renderRoute();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "go-device-2" }));
    await flush();

    await act(async () => {
      device1Listing.resolve(
        listing([{ name: "ONE_ONLY.BIN", size: 4, path: "Motion/ONE_ONLY.BIN" }]),
      );
    });
    await flush();

    expect(screen.getByText(/device 2 timeout/)).toBeInTheDocument();
    expect(screen.queryByText("ONE_ONLY.BIN")).not.toBeInTheDocument();
  });

  it("keeps the same-device flow: select then 수신 pulls that path from that device", async () => {
    listMotionFiles.mockResolvedValue(
      listing([{ name: "ONE_ONLY.BIN", size: 4, path: "Motion/ONE_ONLY.BIN" }]),
    );
    pullMotionFile.mockReturnValue(new Promise(() => undefined));

    renderRoute();
    await flush();

    fireEvent.click(await screen.findByRole("button", { name: /ONE_ONLY\.BIN/ }));
    fireEvent.click(screen.getByRole("button", { name: "수신" }));
    await flush();

    expect(pullMotionFile).toHaveBeenCalledWith(1, "Motion/ONE_ONLY.BIN");
  });
});

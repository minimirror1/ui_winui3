import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { makeOverride, makeSnapshot } from "@/test/dateOverrideFixtures";
import { FileEditor } from "./FileEditor";

vi.mock("@/ipc/device");

const NOTE = /이 장치에는 날짜별 예외가 적용 중입니다/;

function open(path: string) {
  const name = path.split("/").pop()!;
  useDeviceDetailStore.setState({
    selectedFile: { name, path, isDirectory: false, size: 1, children: [] },
    fileContent: "10:00,22:00,1",
    fileOriginalContent: "10:00,22:00,1",
  });
}

beforeEach(() => {
  const override = makeOverride({ scope: { type: "include", deviceIds: [1] } });
  useDateOverrideStore.setState({ snapshot: makeSnapshot({ overrides: [override] }) });
});

it("warns over MT_SC.TXT of a device under a date override", () => {
  open("Setting/MT_SC.TXT");
  render(<FileEditor deviceId={1} />);
  expect(screen.getByText(NOTE)).toBeInTheDocument();
});

it("does not for another device, or another file", () => {
  open("Setting/MT_SC.TXT");
  const { unmount } = render(<FileEditor deviceId={2} />);
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  unmount();
  open("Setting/MT_ST.TXT");
  render(<FileEditor deviceId={1} />);
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
});

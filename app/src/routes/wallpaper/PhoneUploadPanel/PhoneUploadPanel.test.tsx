import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import * as ipc from "@/ipc/wallpaperPhone";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { phoneSession, phoneStatus, readyWifi } from "@/test/wallpaperPhoneFixtures";
import { PhoneUploadPanel } from "./PhoneUploadPanel";

vi.mock("@/ipc/wallpaperPhone");
const phone = vi.mocked(ipc);
const initial = useWallpaperPhoneStore.getState();

const button = (name: string) => screen.getByRole("button", { name });
const row = (name: string) => screen.getByRole("group", { name });
const pill = () => screen.getAllByRole("status")[0];
const click = (name: string) => act(async () => fireEvent.click(button(name)));
/** Lets the mocked commands answer. */
const settle = () => act(async () => undefined);

/** The panel with Rust answering `status` to everything. */
async function open(status: WallpaperPhoneStatus) {
  phone.getPhoneStatus.mockResolvedValue(status);
  phone.startPhoneUpload.mockResolvedValue(status);
  const view = render(<PhoneUploadPanel />);
  await settle();
  return view;
}
const live = (patch: Partial<WallpaperPhoneStatus> = {}) => phoneStatus({ session: phoneSession(), ...patch });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-20T01:41:12Z") });
  useWallpaperPhoneStore.setState(initial, true);
});
afterEach(() => vi.useRealTimers());

describe("before the firewall is open", () => {
  const missing = phoneStatus({ firewall: { state: "missing" } });

  it("explains the prompt and keeps both QR codes away", async () => {
    const { container } = await open(missing);
    expect(pill()).toHaveTextContent("방화벽 확인 필요");
    expect(container).toHaveTextContent("현재 PC: 192.168.0.23 · 이더넷 · 포트 48123");
    expect(row("Windows 방화벽")).toHaveTextContent("허용 규칙 없음");
    expect(row("Windows 방화벽")).toHaveTextContent("확인되지 않은 게시자");
    expect(row("Windows 방화벽")).toHaveTextContent("TCP 48123");
    expect(screen.getByText("방화벽 허용 뒤에 업로드 QR과 Wi‑Fi QR이 표시됩니다.")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /QR 코드/ })).not.toBeInTheDocument();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();
  });

  it.each<[ipc.FirewallStatus, string]>([
    [{ state: "blocked", rules: [] }, "차단 규칙 있음"],
    [{ state: "stale", reason: "path" }, "오래된 규칙"],
    [{ state: "unknown", detail: "0x80070005" }, "확인 불가"],
  ])("names %o", async (firewall, words) => {
    await open(phoneStatus({ firewall }));
    expect(row("Windows 방화벽")).toHaveTextContent(words);
    expect(button("방화벽 허용")).toBeEnabled();
  });

  it("says that the same prompt reads a Wi‑Fi password that is still needed", async () => {
    await open({ ...missing, wifi: { state: "locked", ssid: "Store-WiFi" } });
    expect(row("Windows 방화벽")).toHaveTextContent("같은 요청에서 매장 Wi‑Fi 비밀번호도 함께 읽어");
    expect(screen.queryByRole("button", { name: /비밀번호 읽기/ })).not.toBeInTheDocument();
  });

  it("offers the button again after a refusal, and the command for IT from the second on", async () => {
    await open(missing);
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "cancelled" }, status: missing });
    await click("방화벽 허용");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "관리자 권한 요청이 취소되었습니다. 휴대폰 업로드를 쓰려면 ‘방화벽 허용’을 다시 눌러 주십시오.",
    );
    expect(screen.queryByRole("button", { name: "IT용 안내 복사" })).not.toBeInTheDocument();

    await click("방화벽 허용");
    expect(screen.getByRole("alert")).toHaveTextContent("관리자 계정 비밀번호가 필요합니다.");
    expect(screen.getByText("New-NetFirewallRule -LocalPort 48123")).toBeInTheDocument();
    expect(button("IT용 안내 복사")).toBeEnabled();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();
  });

  it("shows the prompt being open, then the QR codes once it was accepted", async () => {
    await open(missing);
    let answer!: (elevation: ipc.Elevation) => void;
    phone.allowPhoneFirewall.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await click("방화벽 허용");
    expect(button("방화벽 허용")).toHaveAttribute("aria-busy", "true");
    expect(pill()).toHaveTextContent("관리자 권한 요청 중…");

    phone.startPhoneUpload.mockResolvedValue(live());
    await act(async () => answer({ result: { kind: "done" }, status: phoneStatus() }));
    expect(pill()).toHaveTextContent("QR 활성 · 휴대폰 대기 중");
    expect(screen.getByRole("img", { name: "휴대폰으로 찍을 QR 코드" })).toBeInTheDocument();
  });

  it("says when the PC refuses administrator prompts or the helper is gone", async () => {
    await open(missing);
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "blocked" }, status: missing });
    await click("방화벽 허용");
    expect(pill()).toHaveTextContent("관리자 권한 차단됨");
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "helperMissing" }, status: missing });
    await click("방화벽 허용");
    expect(screen.getByRole("alert")).toHaveTextContent("acc-elevate.exe 없음");
  });
});

describe("the upload session", () => {
  it("shows the QR code, its address and a running countdown", async () => {
    await open(live());
    const card = screen.getByRole("region", { name: "휴대폰 사진 업로드 QR" });
    expect(within(card).getByRole("img")).toHaveAttribute("src", expect.stringMatching(/^data:image\/svg\+xml/));
    expect(card).toHaveTextContent("http://192.168.0.23:48123/u/k7Qx3mZpB2nV8sLrT4wYcA");
    expect(card).toHaveTextContent("10:00");
    act(() => vi.advanceTimersByTime(18_000));
    expect(card).toHaveTextContent("09:42");
    expect(card).toHaveTextContent("휴대폰 접속 대기 중… (18초)");
  });

  it.each([
    [{ kind: "connected" }, "휴대폰 연결됨", "휴대폰이 연결되었습니다."],
    [{ kind: "editing", count: 4 }, "편집 중 · 4장", "휴대폰에서 편집 중 (4장)"],
    [{ kind: "composing" }, "합성 중…", "사진을 합치는 중…"],
    [{ kind: "applied", at: "2026-12-20T01:41:00Z", count: 5 }, "적용됨 · 세션 유지 중", "콜라주 5장 (3+2)"],
    [{ kind: "failed", detail: "WALLPAPER_APPLY: x" }, "변경 실패", "휴대폰에서 다시 적용하십시오."],
  ] as const)("follows the phone: %o", async (phase, words, line) => {
    await open(live({ session: phoneSession(phase) }));
    expect(pill()).toHaveTextContent(words);
    expect(screen.getByRole("region", { name: "휴대폰 사진 업로드 QR" })).toHaveTextContent(line);
  });

  it("cannot be ended while photos are being put together", async () => {
    await open(live({ session: phoneSession({ kind: "composing" }) }));
    expect(button("새로 고침")).toBeDisabled();
    expect(button("업로드 중지")).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "PC 네트워크 어댑터 선택" })).toBeDisabled();
  });

  it("makes a new QR on 새로 고침, and closes for good on 업로드 중지", async () => {
    await open(live());
    await click("새로 고침");
    expect(phone.startPhoneUpload).toHaveBeenLastCalledWith(true);

    phone.startPhoneUpload.mockClear();
    phone.stopPhoneUpload.mockResolvedValue(phoneStatus());
    phone.getPhoneStatus.mockResolvedValue(phoneStatus());
    await click("업로드 중지");
    expect(pill()).toHaveTextContent("업로드 중지됨");
    expect(screen.queryByRole("img", { name: /QR 코드/ })).not.toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();

    phone.startPhoneUpload.mockResolvedValue(live());
    await click("새 QR 만들기");
    expect(pill()).toHaveTextContent("QR 활성");
  });

  it("offers a new QR after ten minutes, without the Wi‑Fi password on screen", async () => {
    await open(live({ session: phoneSession({ kind: "expired" }) }));
    expect(pill()).toHaveTextContent("세션 만료");
    expect(screen.getByText("시간이 지나 세션이 끝났습니다. 새 QR을 만드십시오.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "매장 Wi‑Fi 연결 QR" })).not.toBeInTheDocument();
    expect(button("새 QR 만들기")).toBeEnabled();
  });

  it("changes the PC address", async () => {
    await open(live());
    phone.changePhoneSettings.mockResolvedValue(live({ adapter: "Wi-Fi 2" }));
    const select = screen.getByRole("combobox", { name: "PC 네트워크 어댑터 선택" });
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "192.168.0.23 · 이더넷",
      "192.168.0.41 · Wi‑Fi",
    ]);
    await act(async () => fireEvent.change(select, { target: { value: "Wi-Fi 2" } }));
    expect(phone.changePhoneSettings).toHaveBeenCalledWith({ adapter: "Wi-Fi 2" });
  });

  it("leaves the server running and the listeners clean when the tab closes", async () => {
    const { unmount } = await open(live());
    phone.getPhoneStatus.mockClear();
    unmount();
    window.dispatchEvent(new Event("focus"));
    expect(phone.stopPhoneUpload).not.toHaveBeenCalled();
    expect(phone.getPhoneStatus).not.toHaveBeenCalled();
  });

  it("opens the help by itself after a minute without a phone, and closes it when one comes", async () => {
    await open(live());
    const help = button("휴대폰이 연결되지 않습니까?");
    act(() => vi.advanceTimersByTime(59_000));
    expect(help).toHaveAttribute("aria-expanded", "false");
    act(() => vi.advanceTimersByTime(1_500));
    expect(help).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("휴대폰 Wi‑Fi가 ‘Store-WiFi’인지 확인하십시오.")).toBeInTheDocument();

    const status = live({ session: phoneSession({ kind: "connected" }) });
    act(() => useWallpaperPhoneStore.setState({ status }));
    expect(help).toHaveAttribute("aria-expanded", "false");
  });

  it("names the port another program has taken", async () => {
    phone.getPhoneStatus.mockResolvedValue(phoneStatus());
    phone.startPhoneUpload.mockRejectedValue("WALLPAPER_PORT_IN_USE: port 48123 is used by another program");
    render(<PhoneUploadPanel />);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("포트 48123을(를) 다른 프로그램이 사용하고 있습니다.");
    expect(pill()).toHaveTextContent("업로드 준비 안 됨");
  });
});

describe("the Wi‑Fi QR", () => {
  const card = () => screen.getByRole("region", { name: "매장 Wi‑Fi 연결 QR" });

  it("keeps the password covered, and covers it again 15 seconds after showing it", async () => {
    await open(live());
    expect(card()).toHaveTextContent("Store-WiFi · WPA2");
    expect(card()).toHaveTextContent("직원 전용 · 손님에게 노출 금지.");
    expect(within(card()).getByRole("img", { name: "비밀번호 가림" })).toBeInTheDocument();
    expect(phone.revealPhoneWifi).not.toHaveBeenCalled();

    phone.revealPhoneWifi.mockResolvedValue("test-only-pass");
    await click("표시");
    expect(card()).toHaveTextContent("test-only-pass");
    act(() => vi.advanceTimersByTime(15_000));
    expect(card()).not.toHaveTextContent("test-only-pass");
  });

  it("can be hidden from customers", async () => {
    await open(live());
    await click("숨기기");
    expect(within(card()).queryByRole("img")).not.toBeInTheDocument();
    expect(card()).not.toHaveTextContent("Store-WiFi");
    await click("보기");
    expect(within(card()).getByRole("img", { name: /Wi‑Fi 연결 QR 코드/ })).toBeInTheDocument();
  });

  it("clears the saved password, and stops saving it with the switch", async () => {
    await open(live());
    const locked = live({ wifi: { state: "locked", ssid: "Store-WiFi" } });
    phone.forgetPhoneWifi.mockResolvedValue(locked);
    await click("저장된 비밀번호 지우기");
    expect(row("Wi‑Fi 비밀번호")).toHaveTextContent("권한 필요");

    phone.changePhoneSettings.mockResolvedValue({ ...locked, saveWifiPassword: false });
    phone.startPhoneUpload.mockResolvedValue({ ...locked, saveWifiPassword: false });
    const noCache = screen.getByRole("switch", { name: "비밀번호 저장 안 함" });
    expect(noCache).not.toBeChecked();
    await act(async () => fireEvent.click(noCache));
    expect(phone.changePhoneSettings).toHaveBeenCalledWith({ saveWifiPassword: false });
    expect(noCache).toBeChecked();
  });

  it("reads the password with one prompt, and says what to do after a refusal", async () => {
    const locked = live({ wifi: { state: "locked", ssid: "Store-WiFi" } });
    await open(locked);
    phone.readPhoneWifi.mockResolvedValue({ result: { kind: "cancelled" }, status: locked });
    await click("Wi‑Fi 비밀번호 읽기(관리자 권한)");
    expect(screen.getByRole("alert")).toHaveTextContent("Wi‑Fi 비밀번호를 읽지 못했습니다.");
    // The upload itself goes on.
    expect(pill()).toHaveTextContent("QR 활성");

    phone.readPhoneWifi.mockResolvedValue({ result: { kind: "done" }, status: live() });
    phone.startPhoneUpload.mockResolvedValue(live());
    await click("다시 시도");
    expect(row("Wi‑Fi 비밀번호")).toHaveTextContent("저장됨");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("takes the network by hand on a wired PC", async () => {
    await open(live({ wifi: { state: "wired" } }));
    phone.enterPhoneWifi.mockResolvedValue(live({ wifi: { ...readyWifi, ssid: "Typed", manual: true } }));
    fireEvent.change(screen.getByLabelText("Wi‑Fi 이름(SSID)"), { target: { value: "Typed" } });
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "test-only-pass" } });
    await click("QR 만들기");
    expect(phone.enterPhoneWifi).toHaveBeenCalledWith({ ssid: "Typed", password: "test-only-pass", hidden: false });
    expect(row("Wi‑Fi 비밀번호")).toHaveTextContent("Typed · 직접 입력");
  });

  it("asks to read again when the network changed, and explains networks without a QR", async () => {
    const { unmount } = await open(live({ wifi: { ...readyWifi, stale: true } }));
    expect(row("Wi‑Fi 비밀번호")).toHaveTextContent("Wi‑Fi 비밀번호가 바뀐 것 같습니다.");
    expect(button("다시 읽기(관리자 권한)")).toBeEnabled();
    unmount();

    await open(live({ wifi: { state: "enterprise", ssid: "HQ" } }));
    expect(card()).toHaveTextContent("휴대폰을 ‘HQ’에 직접 연결하십시오.");
  });
});

it("hides the port under 고급, checks it, and saves it", async () => {
  await open(live());
  expect(screen.queryByLabelText("포트")).not.toBeInTheDocument();
  await click("고급");
  const port = screen.getByLabelText("포트");
  expect(port).toHaveValue("48123");
  expect(button("적용")).toBeDisabled();
  for (const bad of ["80", "70000", "x", ""]) {
    fireEvent.change(port, { target: { value: bad } });
    expect(button("적용")).toBeDisabled();
    expect(port).toHaveAccessibleDescription("1024~65535 사이의 숫자를 입력하십시오.");
  }
  fireEvent.change(port, { target: { value: "50000" } });
  phone.changePhoneSettings.mockResolvedValue(
    phoneStatus({ port: 50000, firewall: { state: "stale", reason: "port" } }),
  );
  await click("적용");
  expect(phone.changePhoneSettings).toHaveBeenCalledWith({ port: 50000 });
  expect(row("Windows 방화벽")).toHaveTextContent("오래된 규칙");
});

it("has nothing to press where phone upload is not supported", async () => {
  const { container } = await open(phoneStatus({ supported: false }));
  expect(container).toHaveTextContent("휴대폰 업로드는 Windows에 설치한 앱에서만 사용할 수 있습니다.");
  expect(container.querySelectorAll("button, input, select")).toHaveLength(0);
  expect(phone.startPhoneUpload).not.toHaveBeenCalled();
});

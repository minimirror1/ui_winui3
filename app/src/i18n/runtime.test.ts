import { describe, expect, it } from "vitest";
import i18n from "./index";

// Pins the rendered strings across i18next majors: plural suffixes (_one/_other; ko/zh
// only use _other), {{placeholder}} interpolation without HTML escaping, and that the
// synchronous inline-resource init is ready before first render.
describe("i18n runtime rendering", () => {
  it("is initialised synchronously from bundled resources", () => {
    expect(i18n.isInitialized).toBe(true);
  });

  it("renders plurals and interpolation in ko/en/zh", () => {
    const ko = i18n.getFixedT("ko");
    const en = i18n.getFixedT("en");
    const zh = i18n.getFixedT("zh");

    expect(en("StopAll_ButtonCount", { count: 1 })).toBe("Stop 1 device");
    expect(en("StopAll_ButtonCount", { count: 2 })).toBe("Stop 2 devices");
    expect(ko("StopAll_ButtonCount", { count: 1 })).toBe("1대 장치 정지");
    expect(ko("StopAll_ButtonCount", { count: 3 })).toBe("3대 장치 정지");
    expect(zh("StopAll_ButtonCount", { count: 2 })).toBe("停止 2 台设备");

    expect(en("StatusBar_ConnectedTitle", { port: "COM3", baud: 115200 })).toBe(
      "Connected to COM3 at 115200 bps",
    );
    expect(ko("StatusBar_ConnectedPort", { port: "<COM3>" })).toBe("<COM3> 연결됨");
    expect(zh("StatusBar_ConnectedTitle", { port: "COM3", baud: 9600 })).toBe(
      "已连接到 COM3（9600 bps）",
    );
  });

  it("falls back to Korean for a missing key in another language", () => {
    i18n.addResource("ko", "translation", "Test_OnlyKo", "한국어만");
    expect(i18n.getFixedT("en")("Test_OnlyKo")).toBe("한국어만");
  });
});

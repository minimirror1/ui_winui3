import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { FileListingDto } from "@/ipc/FileListingDto";
import type { GetFileDto } from "@/ipc/GetFileDto";
import type { SaveFileDto } from "@/ipc/SaveFileDto";
import type { VerifyFileDto } from "@/ipc/VerifyFileDto";
import type { DetailMessage } from "@/lib/detailMessage";
import {
  FILE_LIST_OUTCOMES,
  FILE_LOAD_OUTCOMES,
  FILE_SAVE_OUTCOMES,
  FILE_VERIFY_OUTCOMES,
  listingStatus,
  loadSaveBlockWarning,
  loadStatus,
  saveStatus,
  verifyResult,
} from "./fileOutcomeText";

const PATH = "Setting/MT_ST.TXT";

function text(message: DetailMessage | null, lng: "ko" | "en"): string | null {
  return message ? i18n.t(message.key, { ...message.params, lng }) : null;
}

function listing(overrides: Partial<FileListingDto> = {}): FileListingDto {
  return {
    success: true,
    entries: [{ name: "A.TXT", path: "A.TXT", isDirectory: false, parentIndex: -1, size: 1 }],
    statusMessage: "Loaded 1 file entries.",
    errorDetail: "",
    motionDataCount: 0,
    ...overrides,
  };
}

function read(overrides: Partial<GetFileDto> = {}): GetFileDto {
  return {
    success: true,
    path: PATH,
    content: "Value=1",
    receivedBytes: 7,
    deviceFileSize: 7,
    isTruncated: false,
    isSaveBlocked: false,
    saveBlockWarning: "",
    statusMessage: `Loaded file: ${PATH}`,
    errorDetail: "",
    saveToken: "t",
    ...overrides,
  };
}

const TRUNCATED = read({
  outcome: "truncated",
  receivedBytes: 511,
  deviceFileSize: 1120,
  isTruncated: true,
  isSaveBlocked: true,
  saveBlockWarning: "장치가 파일을 잘라서 보냈습니다. 1120바이트 중 511바이트만 수신했습니다.",
  saveToken: null,
});

const FAILED_READ = read({
  outcome: "failed",
  success: false,
  path: "",
  content: "",
  receivedBytes: 0,
  isSaveBlocked: true,
  saveBlockWarning: "파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장이 차단됩니다.",
  statusMessage: "Failed to load file content: No response from device.",
  errorDetail: "No response from device.",
  saveToken: null,
});

function save(overrides: Partial<SaveFileDto> = {}): SaveFileDto {
  return {
    success: true,
    statusMessage: `Saved file: ${PATH}`,
    errorDetail: "",
    confirmedPath: PATH,
    ...overrides,
  };
}

function verify(overrides: Partial<VerifyFileDto> = {}): VerifyFileDto {
  return {
    success: true,
    matched: true,
    resultMessage: "Content Matches Device",
    errorDetail: "",
    ...overrides,
  };
}

afterEach(async () => {
  await i18n.changeLanguage("ko");
});

describe("fileOutcomeText — list", () => {
  it("ok: the entry count", () => {
    const message = listingStatus(listing({ outcome: "ok" }));
    expect(text(message, "ko")).toBe("파일 1개를 불러왔습니다.");
    expect(text(message, "en")).toBe("Loaded 1 file(s).");
  });

  it("empty", () => {
    const message = listingStatus(listing({ outcome: "empty", entries: [] }));
    expect(text(message, "ko")).toBe("장치에 파일이 없습니다.");
    expect(text(message, "en")).toBe("No files on the device.");
  });

  it("failed: friendly sentence, raw detail kept aside", () => {
    const message = listingStatus(
      listing({ outcome: "failed", success: false, entries: [], errorDetail: "No response from device." }),
    );
    expect(message.detail).toBe("No response from device.");
    expect(text(message, "ko")).toBe("파일 목록을 불러오지 못했습니다.");
    expect(text(message, "en")).toBe("Couldn't load the file list.");
  });
});

describe("fileOutcomeText — load", () => {
  it("loaded: the path, no warning", () => {
    const dto = read({ outcome: "loaded" });
    expect(text(loadStatus(dto, PATH), "ko")).toBe(`${PATH} 파일을 열었습니다.`);
    expect(text(loadStatus(dto, PATH), "en")).toBe(`Opened ${PATH}.`);
    expect(loadSaveBlockWarning(dto)).toBeNull();
  });

  it("truncated: the warning carries both byte counts in either language", () => {
    expect(text(loadStatus(TRUNCATED, PATH), "ko")).toBe(`${PATH} 파일의 일부만 받았습니다. 저장은 막혀 있습니다.`);
    expect(text(loadStatus(TRUNCATED, PATH), "en")).toBe(`Only part of ${PATH} arrived. Saving is blocked.`);

    const warning = loadSaveBlockWarning(TRUNCATED);
    expect(text(warning, "ko")).toBe(
      "장치가 파일을 잘라서 보냈습니다. 1120바이트 중 511바이트만 받았습니다. 저장하면 받지 못한 뒷부분이 장치에서 사라지므로 저장을 막았습니다.",
    );
    const en = text(warning, "en");
    expect(en).toBe(
      "The device sent the file cut short: only 511 of 1120 bytes arrived. Saving is blocked, because saving now would erase the missing end of the file on the device.",
    );
    expect(en).not.toMatch(/[가-힣]/);
  });

  it("failed: read-failure warning, raw detail kept aside", () => {
    const status = loadStatus(FAILED_READ, PATH);
    expect(status.detail).toBe("No response from device.");
    expect(text(status, "ko")).toBe("파일 내용을 불러오지 못했습니다.");
    expect(text(status, "en")).toBe("Couldn't load the file content.");

    const warning = loadSaveBlockWarning(FAILED_READ);
    expect(text(warning, "ko")).toBe("파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장을 막았습니다.");
    expect(text(warning, "en")).toBe(
      "The file content couldn't be read, so there's no way to tell whether it's intact. Saving is blocked.",
    );
  });

  it("without an outcome (older backend) the flags decide, still localized", () => {
    const legacyTruncated = { ...TRUNCATED, outcome: undefined };
    expect(loadSaveBlockWarning(legacyTruncated)?.key).toBe("DeviceDetail_Files_TruncatedWarning");
    const legacyFailed = { ...FAILED_READ, outcome: undefined };
    expect(loadSaveBlockWarning(legacyFailed)?.key).toBe("DeviceDetail_Files_ReadFailureWarning");
    expect(loadStatus({ ...TRUNCATED, outcome: "someFutureCode" }, PATH).key).toBe(
      "DeviceDetail_Files_FileLoadedTruncated",
    );
    expect(loadStatus(read(), PATH).key).toBe("DeviceDetail_Files_FileLoaded");
  });
});

describe("fileOutcomeText — save", () => {
  it("saved: the confirmed path", () => {
    const message = saveStatus(save({ outcome: "saved" }), PATH);
    expect(text(message, "ko")).toBe(`${PATH} 파일을 저장했습니다.`);
    expect(text(message, "en")).toBe(`Saved ${PATH}.`);
  });

  it("failed: friendly sentence, raw detail kept aside", () => {
    const message = saveStatus(
      save({
        outcome: "failed",
        success: false,
        confirmedPath: "",
        errorDetail: "file content exceeds the supported limit (2047 UTF-8 bytes).",
      }),
      PATH,
    );
    expect(message.detail).toBe("file content exceeds the supported limit (2047 UTF-8 bytes).");
    expect(text(message, "ko")).toBe("파일을 저장하지 못했습니다.");
    expect(text(message, "en")).toBe("Couldn't save the file.");
  });

  it("refusedTruncated: names the path and drops the backend's Korean sentence", () => {
    const message = saveStatus(
      save({
        outcome: "refusedTruncated",
        success: false,
        confirmedPath: "",
        errorDetail: "이 파일을 온전히 읽은 기록이 없어 저장을 거부했습니다. 파일을 다시 불러온 뒤 저장하십시오.",
      }),
      PATH,
    );
    expect(message.detail).toBeUndefined();
    expect(text(message, "ko")).toBe(
      `${PATH} 파일을 온전히 읽은 기록이 없어 저장하지 않았습니다. 파일을 다시 불러온 뒤 저장해 주십시오.`,
    );
    expect(text(message, "en")).toBe(`Didn't save ${PATH}: it hasn't been read intact. Reload the file, then save.`);
  });
});

describe("fileOutcomeText — verify", () => {
  it("matched / mismatched", () => {
    const matched = verifyResult(verify({ outcome: "matched" }));
    expect(text(matched, "ko")).toBe("장치에 있는 파일과 내용이 같습니다.");
    expect(text(matched, "en")).toBe("The content matches the file on the device.");

    const mismatched = verifyResult(verify({ outcome: "mismatched", matched: false }));
    expect(text(mismatched, "ko")).toBe("장치에 있는 파일과 내용이 다릅니다.");
    expect(text(mismatched, "en")).toBe("The content differs from the file on the device.");
  });

  it("failed: friendly sentence, raw detail kept aside", () => {
    const message = verifyResult(
      verify({ outcome: "failed", success: false, matched: false, errorDetail: "invalid device response." }),
    );
    expect(message.detail).toBe("invalid device response.");
    expect(text(message, "ko")).toBe("장치에 있는 파일과 비교하지 못했습니다.");
    expect(text(message, "en")).toBe("Couldn't compare with the file on the device.");
  });
});

// ── Drift guard: Rust codes ↔ TS lists ↔ i18n ────────────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url));
// FilesTab/ → device-detail/ → routes/ → src/ → app/
const APP_DIR = path.resolve(HERE, "../../../../");
const firmwareRs = readFileSync(path.join(APP_DIR, "src-tauri/crates/acc-protocol/src/firmware.rs"), "utf8");
const filesRs = readFileSync(path.join(APP_DIR, "src-tauri/src/commands/files.rs"), "utf8");
const tsSrc = readFileSync(path.join(HERE, "fileOutcomeText.ts"), "utf8");

/** The `Self::X => "code"` arms of `impl <name> { … fn code … }`. */
function rustCodes(enumName: string): string[] {
  const impl = firmwareRs.split(`impl ${enumName} {`)[1]?.split("\n}\n")[0] ?? "";
  const codeFn = impl.split("fn code")[1] ?? "";
  return [...codeFn.matchAll(/Self::\w+ => "([A-Za-z]+)"/g)].map((m) => m[1]).sort();
}

describe("file outcome codes — drift guard", () => {
  it.each([
    ["FileListOutcome", FILE_LIST_OUTCOMES],
    ["FileLoadOutcome", FILE_LOAD_OUTCOMES],
    ["FileSaveOutcome", FILE_SAVE_OUTCOMES],
    ["FileVerifyOutcome", FILE_VERIFY_OUTCOMES],
  ] as const)("%s codes in Rust equal the TS list", (enumName, codes) => {
    expect(rustCodes(enumName)).toEqual([...codes].sort());
  });

  it("every DetailMessage key the mapper uses exists in ko and en", () => {
    const ko = JSON.parse(readFileSync(path.join(APP_DIR, "src/i18n/ko.json"), "utf8")) as Record<string, string>;
    const en = JSON.parse(readFileSync(path.join(APP_DIR, "src/i18n/en.json"), "utf8")) as Record<string, string>;
    const keys = [...tsSrc.matchAll(/"(DeviceDetail_Files_\w+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(13);
    for (const key of keys) {
      expect(ko[key], `ko.json lacks ${key}`).toBeTruthy();
      expect(en[key], `en.json lacks ${key}`).toBeTruthy();
    }
  });

  it("every file DTO the commands build sets `outcome: Some(…)`", () => {
    const prod = filesRs.split("#[cfg(test)]")[0];
    const outcomeLines = [...prod.matchAll(/^\s*outcome: (.*)$/gm)].map((m) => m[1]);
    expect(outcomeLines.length).toBe(5); // 2 listing literals, 1 load, 2 From impls
    for (const line of outcomeLines) {
      expect(line.startsWith("Some(")).toBe(true);
    }
  });
});

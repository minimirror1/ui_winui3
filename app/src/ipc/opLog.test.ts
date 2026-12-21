import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { logUiAction, opLogRecent, UI_ACTIONS } from "./opLog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const HERE = path.dirname(fileURLToPath(import.meta.url));
// ipc/ → src/ → app/
const rust = (file: string) => readFileSync(path.resolve(HERE, "../../src-tauri", file), "utf8");

describe("logUiAction", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("sends the action, target and detail to op_log_ui_action", async () => {
    await logUiAction("ui.dashboard.unlock");
    await logUiAction("ui.dashboard.lock", undefined, "auto");

    expect(invokeMock.mock.calls).toEqual([
      ["op_log_ui_action", { action: "ui.dashboard.unlock" }],
      ["op_log_ui_action", { action: "ui.dashboard.lock", detail: "auto" }],
    ]);
  });

  it("swallows a rejected or unavailable backend", async () => {
    invokeMock.mockRejectedValueOnce(new Error("unknown UI action"));
    await expect(logUiAction("ui.dashboard.lock")).resolves.toBeUndefined();

    invokeMock.mockImplementationOnce(() => {
      throw new TypeError("no Tauri");
    });
    await expect(logUiAction("ui.dashboard.lock")).resolves.toBeUndefined();
  });
});

describe("opLogRecent", () => {
  it("passes the filters to op_log_recent", async () => {
    invokeMock.mockReset().mockResolvedValue([]);

    await expect(opLogRecent({ actor: "lan_web", device: 12, errorsOnly: true })).resolves.toEqual([]);

    expect(invokeMock).toHaveBeenCalledWith("op_log_recent", { actor: "lan_web", device: 12, errorsOnly: true });
  });
});

describe("front-end actions against the backend's history", () => {
  it("lists exactly the actions the backend accepts", () => {
    const allowlist = /const UI_ACTIONS[^=]*=\s*\[([^\]]*)\]/.exec(rust("src/oplog.rs"))![1];
    const names = new Map(
      [...rust("crates/acc-core/src/oplog.rs").matchAll(/(\w+) => "([\w.]+)",/g)].map((m) => [m[1], m[2]]),
    );
    const accepted = [...allowlist.matchAll(/OpAction::(\w+)/g)].map((m) => names.get(m[1]));

    expect(accepted).toEqual([...UI_ACTIONS]);
  });

  // A click that reaches a recorded command is written by the backend; sending it here too doubles it.
  it("overlaps no command the backend records by itself", () => {
    const logged = [...rust("src/oplog/census.rs").matchAll(/\("(\w+)", Class::(?:Secret)?Logged\)/g)].map(
      (m) => m[1],
    );
    expect(logged.length).toBeGreaterThan(50);

    for (const action of UI_ACTIONS) {
      const stem = action.replace(/^ui\./, "").replaceAll(".", "_");
      expect(logged.filter((command) => command.includes(stem))).toEqual([]);
    }
  });
});

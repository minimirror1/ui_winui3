import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "src-tauri",
      "src/ipc/AppInfo.ts",
      "src/ipc/AppSettingsDto.ts",
      "src/ipc/SerialConnectRequest.ts",
      "src/ipc/SerialConnectionStatus.ts",
      "src/ipc/PacketDecodeDto.ts",
      "src/ipc/PacketSummaryDto.ts",
      "src/ipc/SerialTrafficBatch.ts",
      "src/ipc/SerialTrafficCountsDto.ts",
      "src/ipc/SerialTrafficEntryDto.ts",
      "src/ipc/TrafficDirectionDto.ts",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  {
    // Rust commands are called through the typed wrappers in `src/ipc/` (a raw `invoke` outside it
    // would skip the guards pinned around them, e.g. `src/test/no-auto-operating-hours-send.test.ts`).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/ipc/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@tauri-apps/api/core",
              message: "Call Rust commands through a wrapper in src/ipc/ instead of invoke().",
            },
          ],
        },
      ],
    },
  },
);

// Hand-written mirror of `acc_protocol::message_code::MessageCode::ALL` (Rust) — the app crate's
// ts-rs export only runs on Windows CI, and the codes live in a workspace crate anyway.
// `crates/acc-protocol/tests/message_codes.rs` fails when this list and the Rust enum drift;
// `messageCodes.test.ts` fails when a code has no `MessageCode_<code>` string in ko or en.

export const MESSAGE_CODES = [
  "compare.noServerValues",
  "compare.allMatch",
  "compare.someDiffer",
  "compare.localEmpty",
  "compare.serverMissing",
  "compare.valueDiffers",
  "compare.noLocalMappings",
  "compare.deviceUnmapped",
  "compare.objectNotOnServer",
  "savedDevices.readFailed",
  "savedDevices.corrupt",
  "savedDevices.newerVersion",
  "savedDevices.invalid",
  "serial.safeMode",
  "settings.folderUnknown",
] as const;

export type MessageCode = (typeof MESSAGE_CODES)[number];

export function isMessageCode(value: unknown): value is MessageCode {
  return typeof value === "string" && (MESSAGE_CODES as readonly string[]).includes(value);
}

/** The i18n key a code renders as. */
export function messageCodeKey(code: MessageCode): string {
  return `MessageCode_${code}`;
}

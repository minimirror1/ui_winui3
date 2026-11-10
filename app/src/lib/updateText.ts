import type {
  BusyReason,
  NotConfiguredReason,
  SafeModeReason,
  UpdateError,
  UpdateErrorStage,
} from "@/ipc/updater";

/**
 * i18n keys for the updater's wire enums (`ipc/updater.ts`). `Record` over the unions makes a
 * variant added on the Rust side a compile error here rather than a blank label.
 */
export const STAGE_LABEL_KEY: Record<UpdateErrorStage, string> = {
  dns: "Update_Stage_Dns",
  tcp: "Update_Stage_Tcp",
  tls: "Update_Stage_Tls",
  http: "Update_Stage_Http",
  manifest: "Update_Stage_Manifest",
  signature: "Update_Stage_Signature",
  download: "Update_Stage_Download",
  install: "Update_Stage_Install",
  config: "Update_Stage_Config",
};

export const NOT_CONFIGURED_LABEL_KEY: Record<NotConfiguredReason, string> = {
  emptyPubkey: "Update_NotConfigured_EmptyPubkey",
  invalidPubkey: "Update_NotConfigured_InvalidPubkey",
  noEndpoints: "Update_NotConfigured_NoEndpoints",
};

export const SAFE_MODE_LABEL_KEY: Record<SafeModeReason, string> = {
  cliFlag: "Update_SafeMode_CliFlag",
  envVar: "Update_SafeMode_EnvVar",
  crashLoop: "Update_SafeMode_CrashLoop",
};

export const BUSY_LABEL_KEY: Record<BusyReason, string> = {
  motionTransfer: "Update_Busy_MotionTransfer",
  relayUnlock: "Update_Busy_RelayUnlock",
};

/** `"<stage label> — <detail>"`, the one-line form of a failed update step. */
export function formatUpdateError(t: (key: string) => string, error: UpdateError): string {
  return `${t(STAGE_LABEL_KEY[error.stage])} — ${error.detail}`;
}

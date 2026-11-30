import type { TFunction } from "i18next";
import { backendErrorMessage, type BackendErrorKind } from "@/ipc/backendErrors";
import type { ConnectArgs, ConnectError } from "@/stores/connectionStore";

/** Connect failures with their own cause + next-step sentence; anything else uses the generic backend text. */
const HINT_KEYS: Partial<Record<BackendErrorKind, string>> = {
  portBusy: "ConnectError_Hint_PortBusy",
  portNotFound: "ConnectError_Hint_PortNotFound",
  accessDenied: "ConnectError_Hint_AccessDenied",
  portOpenFailed: "ConnectError_Hint_PortOpenFailed",
  timeout: "ConnectError_Hint_Timeout",
  noResponse: "ConnectError_Hint_Timeout",
};

/** Short headline — also what the title bar shows while the panel is closed. */
export function connectErrorTitle(error: ConnectError, lastConnect: ConnectArgs | null, t: TFunction): string {
  if (error.operation === "disconnect") {
    return t("ConnectError_DisconnectTitle");
  }
  const port = lastConnect && !lastConnect.virtualMode ? lastConnect.port.trim() : "";
  return port ? t("ConnectError_Title", { port }) : t("ConnectError_TitleNoPort");
}

/** Plain cause + what to do next. */
export function connectErrorHint(error: ConnectError, t: TFunction): string {
  const key = error.operation === "connect" ? HINT_KEYS[error.kind] : undefined;
  return key ? t(key) : backendErrorMessage(error);
}

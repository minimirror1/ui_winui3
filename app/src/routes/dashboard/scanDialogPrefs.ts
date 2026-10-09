/** `localStorage` key: "close the scan dialog automatically once a scan completes". */
export const SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY = "acc:scanDialogCloseOnComplete";

/** Absent or anything other than the literal `"false"` reads as checked (the default). */
export function readCloseOnComplete(): boolean {
  return localStorage.getItem(SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY) !== "false";
}

export function writeCloseOnComplete(value: boolean): void {
  localStorage.setItem(SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY, String(value));
}

/**
 * A status or error line, kept untranslated so the components can render it in the UI language:
 * `t(key, params)`. `detail` is the raw backend/IPC text, shown as-is next to (or folded under)
 * the translated sentence — it is diagnostic, never the sentence itself.
 */
export interface DetailMessage {
  key: string;
  params?: Record<string, string | number>;
  detail?: string;
}

/** Builds a {@link DetailMessage}, leaving out empty `params`/`detail`. */
export function detailMessage(
  key: string,
  params?: Record<string, string | number>,
  detail?: string,
): DetailMessage {
  return {
    key,
    ...(params ? { params } : {}),
    ...(detail !== undefined && detail !== "" ? { detail } : {}),
  };
}

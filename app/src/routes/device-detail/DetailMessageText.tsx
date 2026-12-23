import { useTranslation } from "react-i18next";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import type { DetailMessage } from "@/stores/deviceDetailStore";

/**
 * One translated status line from the device-detail store, with the backend's text (if any) trailing
 * in parentheses — diagnostic, not part of the sentence.
 */
export function DetailMessageText({ message }: { message: DetailMessage | null }) {
  const { t } = useTranslation();
  if (!message) return null;
  return (
    <>
      {t(message.key, message.params)}
      {message.detail && <span className="break-all"> ({deviceErrorDetail(message.detail)})</span>}
    </>
  );
}

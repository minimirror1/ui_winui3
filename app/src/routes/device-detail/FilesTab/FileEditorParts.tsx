import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

/**
 * The editor's top row: the file name, any file-specific tools (`children`), and Verify / Save to
 * Device pushed to the right. `onSave` replaces Save's default (save at once) for an editor that asks first.
 *
 * **안전 로직 — 회귀 금지.** Save is disabled whenever `isFileSaveBlocked` is set (see `FileEditor`).
 */
export function EditorHeader({
  deviceId,
  children,
  onSave,
}: {
  deviceId: number;
  children?: ReactNode;
  onSave?: () => void;
}) {
  const { t } = useTranslation();
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const isSaveBlocked = useDeviceDetailStore((state) => state.isFileSaveBlocked);
  const saveFile = useDeviceDetailStore((state) => state.saveFile);
  const verifyFile = useDeviceDetailStore((state) => state.verifyFile);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="mr-1 text-base font-semibold">
        {selectedFile?.name ?? t("DeviceDetail_NoFileSelected")}
      </h3>
      {children}
      <div className="ml-auto flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!selectedFile}
          onClick={() => void verifyFile(deviceId)}
        >
          {t("DeviceDetail_Verify")}
        </Button>
        <Button
          size="sm"
          disabled={!selectedFile || isSaveBlocked}
          onClick={onSave ?? (() => void saveFile(deviceId))}
        >
          {t("DeviceDetail_SaveToDevice")}
        </Button>
      </div>
    </div>
  );
}

/** Why Save is off: a truncated or failed read. */
export function SaveBlockAlert() {
  const { t } = useTranslation();
  const saveBlockWarning = useDeviceDetailStore((state) => state.fileSaveBlockWarning);
  const saveBlockLink = troubleshootingForFileMessage(saveBlockWarning?.key);
  if (!saveBlockWarning) return null;

  return (
    <div
      role="alert"
      className="flex gap-2 rounded-md border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] p-3 text-sm"
    >
      <AlertTriangle
        size={16}
        className="mt-0.5 shrink-0 text-[var(--conn-caution-fg)]"
        aria-hidden="true"
      />
      <div>
        <p className="font-medium">{t("DeviceDetail_FileSaveBlocked")}</p>
        <p className="text-muted-foreground">{t(saveBlockWarning.key, saveBlockWarning.params)}</p>
        {saveBlockLink && <TroubleshootLink link={saveBlockLink} />}
      </div>
    </div>
  );
}

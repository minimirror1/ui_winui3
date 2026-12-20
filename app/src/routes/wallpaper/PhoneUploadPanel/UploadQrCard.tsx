import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, Clock, Loader2, RefreshCw, Smartphone, Square } from "lucide-react";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { SessionPhase, UploadSession, WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { collageLayout } from "@/lib/collageLayout";
import { completedAtText, timeSpanToShortString } from "@/lib/format";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { adapterLabel, isReceiving } from "./phoneStatus";
import { QrImage } from "./QrImage";

/** The time, once a second. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** What the phone is doing. Not announced: the header pill is, and this counts seconds. */
function PhaseLine({ phase, waited }: { phase: SessionPhase; waited: number }) {
  const { t, i18n } = useTranslation();
  if (phase.kind === "failed") {
    return <InlineAlert error={{ message: t("Wallpaper_Phase_Failed"), detail: phase.detail }} />;
  }
  const words = () => {
    switch (phase.kind) {
      case "waiting":
        return t("Wallpaper_Phase_Listening", { seconds: waited });
      case "editing":
        return t("Wallpaper_Phase_Editing", { count: phase.count });
      case "receiving":
        return t("Wallpaper_Phase_Receiving");
      case "composing":
        return t("Wallpaper_Phase_Composing");
      case "applied":
        return t("Wallpaper_Phase_Applied", {
          time: completedAtText(new Date(phase.at), i18n.language),
          count: phase.count,
          layout: collageLayout(phase.count),
        });
      default:
        return t("Wallpaper_Phase_Connected");
    }
  };
  const working = phase.kind === "waiting" || isReceiving(phase);
  const Icon = working ? Loader2 : phase.kind === "applied" ? CircleCheck : Smartphone;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon
        size={14}
        aria-hidden="true"
        className={
          phase.kind === "applied"
            ? "mt-px shrink-0 text-[color:var(--conn-success-fg)]"
            : `mt-px shrink-0 text-[color:var(--tone-active)] ${working ? "motion-safe:animate-spin" : ""}`
        }
      />
      {words()}
    </p>
  );
}

/** The live upload session: its QR code, address, time left and controls. */
export function UploadQrCard({ status, session }: { status: WallpaperPhoneStatus; session: UploadSession }) {
  const { t, i18n } = useTranslation();
  const { busy, restart, stop, changeSettings } = useWallpaperPhoneStore();
  const now = useClock();
  const left = Math.max(0, Date.parse(session.expiresAt) - now);
  const waited = Math.max(0, Math.floor((now - Date.parse(session.startedAt)) / 1000));
  const receiving = isReceiving(session.phase);
  return (
    <section aria-labelledby="wallpaper-upload-qr" className="min-w-0 space-y-2">
      <h3 id="wallpaper-upload-qr" className="flex min-h-6 items-center gap-1.5 text-xs font-semibold">
        <Smartphone size={14} aria-hidden="true" className="text-muted-foreground" />
        {t("Wallpaper_Qr_Upload_Header")}
      </h3>
      <QrImage svg={session.qrSvg} alt={t("Wallpaper_Qr_Alt")} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs">
        <dt className="self-start text-muted-foreground">{t("Wallpaper_Qr_Url_Label")}</dt>
        <dd className="select-text font-mono text-2xs wrap-anywhere">{session.url}</dd>
        <dt className="text-muted-foreground">{t("Wallpaper_Qr_PcAddress")}</dt>
        <dd>
          <Select
            aria-label={t("Wallpaper_Qr_PcAddress_Aria")}
            className="h-8 w-full text-xs"
            value={status.adapter ?? ""}
            disabled={receiving}
            onChange={(event) => void changeSettings({ adapter: event.target.value })}
          >
            {status.adapters.map((adapter) => (
              <option key={adapter.name} value={adapter.name}>
                {`${adapter.address} · ${adapterLabel(adapter, t)}`}
              </option>
            ))}
          </Select>
        </dd>
        <dt className="text-muted-foreground">{t("Wallpaper_Qr_TimeLeft")}</dt>
        <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ops-override-subtle)] px-2 py-0.5 font-semibold tabular-nums text-[color:var(--tone-active)]">
            <Clock size={12} aria-hidden="true" />
            {timeSpanToShortString(left)}
          </span>
          {t("Wallpaper_Qr_ExpiresAt", { time: completedAtText(new Date(session.expiresAt), i18n.language) })}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={<RefreshCw size={14} aria-hidden="true" />}
          disabled={receiving}
          pending={busy === "start"}
          onClick={() => void restart()}
        >
          {t("Wallpaper_Qr_Refresh")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          icon={<Square size={14} aria-hidden="true" />}
          disabled={receiving}
          pending={busy === "stop"}
          onClick={() => void stop()}
        >
          {t("Wallpaper_Qr_Stop")}
        </Button>
      </div>
      <PhaseLine phase={session.phase} waited={waited} />
      <p className="text-2xs text-muted-foreground">{t("Wallpaper_Qr_RefreshDesc")}</p>
    </section>
  );
}

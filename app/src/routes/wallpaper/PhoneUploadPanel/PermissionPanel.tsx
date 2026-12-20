import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Check, Copy, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { completedAtText } from "@/lib/format";
import type { FirewallStatus, WallpaperPhoneStatus, WifiStatus } from "@/ipc/wallpaperPhone";
import { useToastStore } from "@/stores/toastStore";
import { firewallOpen, useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { CautionAlert } from "./CautionAlert";

const BOLD = { b: <b className="font-semibold text-foreground" /> };

function Row({
  label,
  good,
  state,
  detail,
  action,
  children,
}: {
  label: string;
  good: boolean;
  state: string;
  detail: string;
  action?: ReactNode;
  /** What has to be said or done about it, below the row. */
  children?: ReactNode;
}) {
  const Icon = good ? Check : TriangleAlert;
  return (
    <div role="group" aria-label={label}>
      <div className="flex min-h-9 items-center gap-3 px-3 py-1.5 text-xs">
        <span className="w-24 shrink-0 font-semibold">{label}</span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 font-semibold",
            good ? "text-[color:var(--conn-success-fg)]" : "text-[color:var(--conn-caution-fg)]",
          )}
        >
          <Icon size={14} aria-hidden="true" />
          {state}
        </span>
        <span className="min-w-0 flex-1 text-muted-foreground wrap-anywhere">{detail}</span>
        {action}
      </div>
      {children && <div className="space-y-2 bg-muted px-3 py-2.5 text-xs">{children}</div>}
    </div>
  );
}

const FIREWALL_WORDS: Record<
  Exclude<FirewallStatus["state"], "allowed" | "off">,
  { state: string; explanation: string }
> = {
  missing: { state: "Wallpaper_Fw_MissingPill", explanation: "Wallpaper_Fw_Missing" },
  blocked: { state: "Wallpaper_Fw_BlockedPill", explanation: "Wallpaper_Fw_Blocked" },
  stale: { state: "Wallpaper_Fw_StalePill", explanation: "Wallpaper_Fw_Stale" },
  unknown: { state: "Wallpaper_Fw_UnknownPill", explanation: "Wallpaper_Fw_Unknown" },
};

/** The rule as a command, for an administrator of a PC whose staff cannot answer the prompt. */
function ForIt({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const copy = async () => {
    try {
      await writeText(`${t("Wallpaper_Elev_ForIt", { port: status.port })}\n\n${status.firewallCommand}`);
      useToastStore.getState().show(t("Wallpaper_Elev_Copied"), { variant: "success" });
    } catch {
      // No clipboard in the browser preview; the command is on screen.
    }
  };
  return (
    <div className="space-y-1.5">
      <code className="block rounded-md border border-border bg-card px-2 py-1.5 font-mono text-2xs wrap-anywhere">
        {status.firewallCommand}
      </code>
      <Button
        variant="outline"
        size="sm"
        className="bg-card"
        icon={<Copy size={14} aria-hidden="true" />}
        onClick={() => void copy()}
      >
        {t("Wallpaper_Elev_CopyForIt")}
      </Button>
    </div>
  );
}

/** How the last prompt for the firewall went, above the explanation. */
function FirewallPrompt({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const { prompt, busy } = useWallpaperPhoneStore();
  if (busy === "firewall") {
    return (
      <p className="font-semibold" role="status">
        {t("Wallpaper_Elev_InFlight")}
      </p>
    );
  }
  if (prompt?.task !== "firewall") {
    return null;
  }
  const { result, refusals } = prompt;
  switch (result.kind) {
    case "cancelled":
      return (
        <>
          <CautionAlert>
            <p>
              <Trans i18nKey="Wallpaper_Elev_Cancelled" components={BOLD} /> {t("Wallpaper_Elev_NotStored")}
            </p>
            {refusals > 1 && <p className="font-semibold">{t("Wallpaper_Elev_NeedAdminPassword")}</p>}
          </CautionAlert>
          {refusals > 1 && <ForIt status={status} />}
        </>
      );
    case "blocked":
      return (
        <>
          <InlineAlert error={{ message: t("Wallpaper_Elev_Blocked") }} />
          <ForIt status={status} />
        </>
      );
    case "helperMissing":
      return <InlineAlert error={{ message: t("Wallpaper_Elev_HelperMissing") }} />;
    case "failed":
      return <InlineAlert error={{ message: t("Wallpaper_Elev_FirewallFailed"), detail: result.detail }} />;
    case "done":
      return (
        <CautionAlert>
          <p>{t("Wallpaper_Elev_StillMissing")}</p>
        </CautionAlert>
      );
  }
}

function FirewallRow({ status }: { status: WallpaperPhoneStatus }) {
  const { t, i18n } = useTranslation();
  const { busy, checkedAt, check, allowFirewall } = useWallpaperPhoneStore();
  const { firewall } = status;
  const label = t("Wallpaper_Fw_Header");
  const time = checkedAt ? completedAtText(checkedAt, i18n.language) : "";
  const recheck = (
    <Button
      variant="outline"
      size="xs"
      icon={<RefreshCw size={14} aria-hidden="true" />}
      pending={busy === "check"}
      onClick={() => void check()}
    >
      {t("Wallpaper_Fw_Recheck")}
    </Button>
  );
  if (firewall.state === "allowed" || firewall.state === "off") {
    const off = firewall.state === "off";
    return (
      <Row
        label={label}
        good
        state={t(off ? "Wallpaper_Fw_Off" : "Wallpaper_Fw_Allowed")}
        detail={off ? t("Wallpaper_Fw_OffDetail") : t("Wallpaper_Fw_AllowedDetail", { time })}
        action={recheck}
      />
    );
  }
  const words = FIREWALL_WORDS[firewall.state];
  return (
    <Row
      label={label}
      good={false}
      state={t(words.state)}
      detail={t("Wallpaper_Fw_LiveCheck", { time })}
      action={
        <Button
          size="sm"
          icon={<ShieldCheck size={14} aria-hidden="true" />}
          pending={busy === "firewall"}
          onClick={() => void allowFirewall()}
        >
          {t("Wallpaper_Fw_AllowButton")}
        </Button>
      }
    >
      <FirewallPrompt status={status} />
      <p>{t(words.explanation)}</p>
      {firewall.state === "unknown" && firewall.detail && (
        <p className="font-mono text-2xs text-muted-foreground wrap-anywhere">{firewall.detail}</p>
      )}
      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
        <li>
          <Trans i18nKey="Wallpaper_Fw_Uac1" components={BOLD} />
        </li>
        <li>
          <Trans i18nKey="Wallpaper_Fw_Uac2" components={BOLD} />
        </li>
        <li>
          <Trans i18nKey="Wallpaper_Fw_Uac3" values={{ port: status.port }} components={BOLD} />
        </li>
        {status.wifi.state === "locked" && <li>{t("Wallpaper_Fw_UacWifi")}</li>}
      </ul>
    </Row>
  );
}

/** State and detail of the Wi‑Fi row. */
function wifiWords(wifi: WifiStatus, firewallIsOpen: boolean): { good: boolean; state: string; detail: string } {
  switch (wifi.state) {
    case "ready":
      if (wifi.stale) {
        return { good: false, state: "Wallpaper_Wifi_StalePill", detail: "" };
      }
      switch (wifi.source) {
        case "windows":
          return { good: true, state: "Wallpaper_Wifi_Known", detail: "Wallpaper_Wifi_KnownDetail" };
        case "session":
          return { good: true, state: "Wallpaper_Wifi_Session", detail: "Wallpaper_Wifi_SessionDetail" };
        case "saved":
          return {
            good: true,
            state: "Wallpaper_Wifi_Cached",
            detail: wifi.manual ? "Wallpaper_Wifi_ManualDetail" : "Wallpaper_Wifi_CachedDetail",
          };
      }
      break;
    case "locked":
      return {
        good: false,
        state: "Wallpaper_Wifi_LockedPill",
        detail: firewallIsOpen ? "" : "Wallpaper_Wifi_LockedDetail",
      };
    case "wired":
      return { good: false, state: "Wallpaper_Wifi_WiredPill", detail: "Wallpaper_Wifi_WiredDetail" };
    case "unavailable":
      return { good: false, state: "Wallpaper_Wifi_WiredPill", detail: "" };
    case "enterprise":
      return { good: false, state: "Wallpaper_Wifi_EnterprisePill", detail: "" };
  }
}

/** How the last prompt for the Wi‑Fi password went. */
function WifiPrompt() {
  const { t } = useTranslation();
  const { prompt, busy } = useWallpaperPhoneStore();
  if (busy === "readWifi") {
    return (
      <p className="font-semibold" role="status">
        {t("Wallpaper_Elev_InFlight")}
      </p>
    );
  }
  switch (prompt?.result.kind) {
    case "cancelled":
      return (
        <CautionAlert>
          <p>{t("Wallpaper_Elev_Cancelled_Wifi")}</p>
        </CautionAlert>
      );
    case "blocked":
      return <InlineAlert error={{ message: t("Wallpaper_Elev_Blocked_Wifi") }} />;
    case "helperMissing":
      return <InlineAlert error={{ message: t("Wallpaper_Elev_HelperMissing") }} />;
    case "failed":
      return <InlineAlert error={{ message: t("Wallpaper_Elev_WifiFailed"), detail: prompt.result.detail }} />;
    default:
      return null;
  }
}

function WifiRow({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const { busy, prompt, readWifi } = useWallpaperPhoneStore();
  const { wifi } = status;
  const open = firewallOpen(status);
  const { good, state, detail } = wifiWords(wifi, open);
  const ssid = "ssid" in wifi ? wifi.ssid : "";
  const stale = wifi.state === "ready" && wifi.stale;
  // Before the firewall is open, its own prompt reads the password too.
  const readable = open && (wifi.state === "locked" || stale);
  const refused = prompt?.task === "wifi" && prompt.result.kind !== "done";
  return (
    <Row
      label={t("Wallpaper_Wifi_Row")}
      good={good}
      state={t(state)}
      detail={detail ? t(detail, { ssid }) : ssid}
      action={
        readable && (
          <Button variant="outline" size="sm" pending={busy === "readWifi"} onClick={() => void readWifi()}>
            {t(refused ? "Wallpaper_Elev_Retry" : stale ? "Wallpaper_Wifi_Reread" : "Wallpaper_Wifi_ReadButton")}
          </Button>
        )
      }
    >
      {readable && (stale || refused || busy === "readWifi") && (
        <>
          {(refused || busy === "readWifi") && <WifiPrompt />}
          {stale && <p>{t("Wallpaper_Wifi_Stale")}</p>}
        </>
      )}
    </Row>
  );
}

/** What Windows has to allow before a phone can send photos: the firewall, and reading the Wi‑Fi password. */
export function PermissionPanel({ status }: { status: WallpaperPhoneStatus }) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      <FirewallRow status={status} />
      <WifiRow status={status} />
    </div>
  );
}

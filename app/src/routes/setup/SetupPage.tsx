import type { MouseEvent } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { SectionTabs } from "@/components/SectionTabs";
import { cn } from "@/lib/cn";
import { HelpButton } from "@/components/HelpButton";
import { useLeaveGuard } from "@/components/useLeaveGuard";
import type { ScreenKey } from "@/manual";
import { AppTab } from "./AppTab";
import { ConnectionTab } from "./ConnectionTab";
import { HoursTab } from "./HoursTab";
import { ServerTab } from "./ServerTab";
import { WallpaperTab } from "./WallpaperTab";
import { LanWebTab } from "./LanWebTab";
import { WIZARD_COLUMN, WIZARD_PATH } from "@/routes/backend-settings/ServerWizard/format";

const SECTIONS = ["connection", "server", "hours", "app", "wallpaper", "lan-web"] as const;
type Section = (typeof SECTIONS)[number];

function isSection(value: string | undefined): value is Section {
  return SECTIONS.includes(value as Section);
}

/** `null`: no manual topic yet, so no `?` (F1 opens the manual home there, `useHelpHotkey`). */
const SECTION_SCREEN_KEY: Record<Section, ScreenKey | null> = {
  connection: "setup/connection",
  server: "setup/server",
  hours: "setup/hours",
  app: "setup/app",
  wallpaper: "setup/wallpaper",
  "lan-web": null,
};

/**
 * `/setup/:section` — 연결 · 매장/서버 · 운영시간 · 앱 · 바탕화면 under a shared tab bar (§A2). Each tab's own
 * duplicate `<h1>` from §A1 is gone; this page's `<h1>` is the only title.
 *
 * Leaving 운영시간 by another tab unmounts it and throws away edits never pushed to the server, so a
 * tab click asks first (`useLeaveGuard`); with nothing unsaved — any other tab — it just navigates.
 */
export function SetupPage() {
  const { t } = useTranslation();
  const params = useParams<{ section: string }>();
  const { pathname } = useLocation();
  // `/setup/server/connect` (the setup wizard) has no `:section` param but belongs to 매장/서버.
  const section = params.section ?? pathname.split("/")[2];
  const navigate = useNavigate();
  const { guardLeave, leaveDialog } = useLeaveGuard();

  const onNavigate = (event: MouseEvent<HTMLAnchorElement>, to: string) => {
    if (to === pathname) {
      return;
    }
    event.preventDefault();
    guardLeave(() => navigate(to));
  };

  if (!isSection(section)) {
    return <Navigate to="/setup/connection" replace />;
  }

  // The setup wizard fits the shell's free height (main minus header/tabs and the docked toast strip) and scrolls only its
  // own body, so the page is a flex column filling `<main>` there. Other tabs keep normal flow: they may scroll `<main>`,
  // and a fixed-height box would end the sticky header's range at its own bottom.
  const fill = pathname === WIZARD_PATH;
  const screenKey = SECTION_SCREEN_KEY[section];

  return (
    <div className={fill ? "flex h-full flex-col gap-2" : "space-y-4"}>
      {/* Title and tabs stay put while the tab's content scrolls under them inside the shell's `<main>`. A sticky box sticks
          inside main's `p-4`, so `-top-4` lifts it to the scroll edge and `-mt-4 pt-4` lets its opaque background fill that
          padding — otherwise scrolled content shows through a 16px strip above the title. */}
      {/* On the wizard route title and tabs share one row (wrapping if they must) to leave the wizard's step body more
          height in a 960×600 window with the toast strip docked (t19-c26b), in the wizard card's centred column so the tab
          underline ends where the card does (t19-c27b). */}
      <div
        data-sticky-header
        className={cn(
          "sticky shrink-0 -top-4 z-10 -mt-4 bg-canvas pt-4",
          fill ? cn(WIZARD_COLUMN, "flex flex-wrap items-end gap-x-6 gap-y-1 [&>nav]:flex-1") : "space-y-4",
        )}
      >
        <div className={cn("flex min-h-8 items-center gap-2", fill && "pb-1.5")}>
          <h1 className="text-lg font-semibold">{t("Nav_Setup")}</h1>
          {screenKey && <HelpButton screenKey={screenKey} />}
        </div>
        <SectionTabs
          label={t("Setup_Tabs_Label")}
          onNavigate={onNavigate}
          items={[
            { to: "/setup/connection", label: t("Setup_Tab_Connection") },
            { to: "/setup/server", label: t("Setup_Tab_Server") },
            { to: "/setup/hours", label: t("Setup_Tab_Hours") },
            { to: "/setup/app", label: t("Setup_Tab_App") },
            { to: "/setup/wallpaper", label: t("Setup_Tab_Wallpaper") },
            { to: "/setup/lan-web", label: t("Setup_Tab_LanWeb") },
          ]}
        />
      </div>
      {section === "connection" && <ConnectionTab />}
      {section === "server" && <ServerTab />}
      {section === "hours" && <HoursTab />}
      {section === "app" && <AppTab />}
      {section === "wallpaper" && <WallpaperTab />}
      {section === "lan-web" && <LanWebTab />}
      {leaveDialog}
    </div>
  );
}

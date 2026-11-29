import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import {
  selectVisibleComRawEntries,
  selectVisibleEntries,
  selectVisiblePackets,
  useSerialMonitorStore,
} from "@/stores/serialMonitorStore";
import { PacketsTab } from "./PacketsTab";
import { StatusBar } from "./StatusBar";
import { Toolbar } from "./Toolbar";
import { TrafficList } from "./TrafficList";
import { TrafficRow, TRAFFIC_ROW_HEIGHT } from "./TrafficRow";
import { useSerialTrafficEvents } from "./useSerialTrafficEvents";
import type { MonitorTab } from "./export";

const TABS: { value: MonitorTab; labelKey: string }[] = [
  { value: "serial", labelKey: "SerialMonitor_Tab_Serial" },
  { value: "packets", labelKey: "SerialMonitor_Tab_Packets" },
  { value: "comraw", labelKey: "SerialMonitor_Tab_ComRaw" },
];

const PANEL_CLASS = "flex min-h-0 flex-1 flex-col gap-2";

/**
 * Port of `UI/Views/SerialMonitorPage.xaml` — toolbar, the `Pivot`'s three tabs, status bar.
 *
 * The filtered lists are `useMemo` over the store arrays rather than the view model's
 * hand-maintained `ObservableCollection`s; the arrays' identity only changes on a 75ms flush, so
 * re-filtering 10,000 rows happens at most ~13 times a second and only the on-screen rows render.
 */
export function SerialMonitorPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<MonitorTab>("serial");
  useSerialTrafficEvents();

  const entries = useSerialMonitorStore((state) => state.entries);
  const comRawEntries = useSerialMonitorStore((state) => state.comRawEntries);
  const filter = useSerialMonitorStore((state) => state.filter);
  const packetFilters = useSerialMonitorStore((state) => state.packetFilters);
  const isAutoScroll = useSerialMonitorStore((state) => state.isAutoScroll);
  const isPaused = useSerialMonitorStore((state) => state.isPaused);
  const isComRawCaptureEnabled = useSerialMonitorStore((state) => state.isComRawCaptureEnabled);
  const setComRawCapture = useSerialMonitorStore((state) => state.setComRawCapture);
  const selectedSeq = useSerialMonitorStore((state) => state.selectedSeq);
  const select = useSerialMonitorStore((state) => state.select);
  const selectedPacketSeq = useSerialMonitorStore((state) => state.selectedPacketSeq);

  const visibleEntries = useMemo(() => selectVisibleEntries({ entries, filter }), [entries, filter]);
  const visibleComRaw = useMemo(
    () => selectVisibleComRawEntries({ comRawEntries, filter }),
    [comRawEntries, filter],
  );
  const visiblePackets = useMemo(
    () => selectVisiblePackets({ entries, packetFilters }),
    [entries, packetFilters],
  );

  const exportItems =
    tab === "serial" ? visibleEntries : tab === "packets" ? visiblePackets : visibleComRaw;
  const selectedItems =
    tab === "packets"
      ? visiblePackets.filter((entry) => entry.seq === selectedPacketSeq)
      : (tab === "serial" ? visibleEntries : visibleComRaw).filter(
          (entry) => entry.seq === selectedSeq,
        );
  const autoScroll = isAutoScroll && !isPaused;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <Toolbar tab={tab} exportItems={exportItems} selectedItems={selectedItems} />

      <Tabs value={tab} onValueChange={setTab} idBase="serial-monitor">
        <TabList label={t("SerialMonitor_Title")}>
          {TABS.map((item) => (
            <Tab key={item.value} value={item.value}>
              {t(item.labelKey)}
            </Tab>
          ))}
        </TabList>

        <TabPanel value="serial" className={PANEL_CLASS}>
          <TrafficList
            items={visibleEntries}
            rowHeight={TRAFFIC_ROW_HEIGHT}
            autoScroll={autoScroll}
            emptyLabel={t("SerialMonitor_Empty")}
            label={t("SerialMonitor_Tab_Serial")}
            renderRow={(entry) => (
              <TrafficRow entry={entry} selected={entry.seq === selectedSeq} onSelect={select} />
            )}
          />
        </TabPanel>

        <TabPanel value="packets" className={PANEL_CLASS}>
          <PacketsTab packets={visiblePackets} />
        </TabPanel>

        <TabPanel value="comraw" className={PANEL_CLASS}>
          <div className="flex items-center gap-3 text-sm">
            <Switch
              checked={isComRawCaptureEnabled}
              onCheckedChange={(enabled) => void setComRawCapture(enabled).catch(() => undefined)}
              aria-label={t("SerialMonitor_ComRaw_On")}
            />
            <span>
              {t(isComRawCaptureEnabled ? "SerialMonitor_ComRaw_On" : "SerialMonitor_ComRaw_Off")}
            </span>
            <span className="text-[hsl(var(--muted-foreground))]">
              {t("SerialMonitor_ComRaw_Desc")}
            </span>
          </div>
          <TrafficList
            items={visibleComRaw}
            rowHeight={TRAFFIC_ROW_HEIGHT}
            autoScroll={autoScroll}
            emptyLabel={t("SerialMonitor_Empty")}
            label={t("SerialMonitor_Tab_ComRaw")}
            renderRow={(entry) => (
              <TrafficRow entry={entry} selected={entry.seq === selectedSeq} onSelect={select} />
            )}
          />
        </TabPanel>
      </Tabs>

      <StatusBar />
    </div>
  );
}

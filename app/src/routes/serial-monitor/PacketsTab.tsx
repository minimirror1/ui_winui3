import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { decodePacketHex } from "@/ipc/diagnostics";
import type { PacketDecodeDto } from "@/ipc/PacketDecodeDto";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { packetCommandText } from "@/lib/serialTraffic";
import {
  ALL,
  selectParseErrorCount,
  selectPacketFilterOptions,
  useSerialMonitorStore,
  type PacketStatusFilter,
  type TrafficFilter,
} from "@/stores/serialMonitorStore";
import { PacketHeader, PacketRow, PACKET_ROW_HEIGHT } from "./PacketRow";
import { TrafficList } from "./TrafficList";

const DIRECTION_OPTIONS: { value: TrafficFilter; labelKey: string }[] = [
  { value: "all", labelKey: "SerialMonitor_Packet_Direction_All" },
  { value: "tx", labelKey: "SerialMonitor_Packet_Direction_Tx" },
  { value: "rx", labelKey: "SerialMonitor_Packet_Direction_Rx" },
];

const STATUS_OPTIONS: { value: PacketStatusFilter; labelKey: string }[] = [
  { value: "all", labelKey: "SerialMonitor_Packet_Status_All" },
  { value: "ok", labelKey: "SerialMonitor_Packet_Status_Ok" },
  { value: "error", labelKey: "SerialMonitor_Packet_Status_Error" },
];

/**
 * Port of the Packets tab (`SerialMonitorPage.xaml:129-212`): the six-filter bar, the packet list,
 * and the decoded detail pane beside it.
 *
 * `TryBuildPacket` ran `BinaryPacketDecoder.DecodeHex` on the UI thread for every entry. Here the
 * list half of that decode arrives with the traffic batch (`commands/diagnostics.rs`) and the detail
 * half — the `key=value` block and the hex dump — is fetched per selection, so switching rows costs
 * one round trip and scrolling costs none.
 */
export function PacketsTab({ packets }: { packets: SerialTrafficEntryDto[] }) {
  const { t } = useTranslation();
  const filters = useSerialMonitorStore((state) => state.packetFilters);
  const setPacketFilters = useSerialMonitorStore((state) => state.setPacketFilters);
  const selectedSeq = useSerialMonitorStore((state) => state.selectedPacketSeq);
  const selectPacket = useSerialMonitorStore((state) => state.selectPacket);
  const isAutoScroll = useSerialMonitorStore((state) => state.isAutoScroll);
  const isPaused = useSerialMonitorStore((state) => state.isPaused);
  const entries = useSerialMonitorStore((state) => state.entries);

  const parseErrorCount = useMemo(() => selectParseErrorCount({ entries }), [entries]);
  const options = useMemo(() => selectPacketFilterOptions({ entries }), [entries]);

  const selected = packets.find((entry) => entry.seq === selectedSeq) ?? null;

  return (
    <div className="flex h-full flex-col gap-2">
      {/* The Slice 4 serial Toolbar's card: three groups (parse-error count | filters | errors-only),
          32px controls, each group wraps as a unit so nothing clips at 960px. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card p-2 text-sm shadow-surface">
        <div className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span>{t("SerialMonitor_ParseErrors")}</span>
          <span className="rounded-md bg-muted px-1.5 font-mono text-xs leading-5 tabular-nums">
            {parseErrorCount}
          </span>
        </div>

        <div
          role="group"
          aria-label={t("SerialMonitor_Packet_Filters")}
          className="flex flex-wrap items-center gap-x-3 gap-y-2"
        >
          <FilterSelect
            label={t("SerialMonitor_Packet_Direction")}
            value={filters.direction}
            onChange={(value) => setPacketFilters({ direction: value as TrafficFilter })}
          >
            {DIRECTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label={t("SerialMonitor_Packet_SrcId")}
            value={filters.srcId}
            onChange={(value) => setPacketFilters({ srcId: value })}
          >
            <option value={ALL}>{t("SerialMonitor_Packet_Direction_All")}</option>
            {options.srcIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label={t("SerialMonitor_Packet_TarId")}
            value={filters.tarId}
            onChange={(value) => setPacketFilters({ tarId: value })}
          >
            <option value={ALL}>{t("SerialMonitor_Packet_Direction_All")}</option>
            {options.tarIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label={t("SerialMonitor_Packet_Command")}
            value={filters.command}
            onChange={(value) => setPacketFilters({ command: value })}
          >
            <option value={ALL}>{t("SerialMonitor_Packet_Status_All")}</option>
            {options.commands.map((command) => (
              <option key={command} value={command}>
                {packetCommandText(command, t)}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label={t("SerialMonitor_Packet_Status")}
            value={filters.status}
            onChange={(value) => setPacketFilters({ status: value as PacketStatusFilter })}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </FilterSelect>
        </div>

        <label className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap">
          {t("SerialMonitor_Packet_ErrorOnly")}
          <Switch
            checked={filters.errorOnly}
            onCheckedChange={(errorOnly) => setPacketFilters({ errorOnly })}
            aria-label={t("SerialMonitor_Packet_ErrorOnly")}
          />
        </label>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-5 gap-3">
        <div className="col-span-3 min-h-0">
          <TrafficList
            items={packets}
            rowHeight={PACKET_ROW_HEIGHT}
            autoScroll={isAutoScroll && !isPaused}
            emptyLabel={t("SerialMonitor_Empty")}
            label={t("SerialMonitor_Tab_Packets")}
            header={<PacketHeader />}
            renderRow={(entry) => (
              <PacketRow
                entry={entry}
                selected={entry.seq === selectedSeq}
                onSelect={selectPacket}
              />
            )}
          />
        </div>
        <div className="col-span-2 min-h-0">
          <PacketDetail entry={selected} />
        </div>
      </div>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex shrink-0 items-center gap-2 whitespace-nowrap">
      {label}
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8! text-xs"
      >
        {children}
      </Select>
    </label>
  );
}

/**
 * Port of the detail pane (`SerialMonitorPage.xaml:196-211`): the parse error above a read-only
 * box holding `PacketItem.PrettyJson` — the decoded `key=value` block since the binary switch.
 */
function PacketDetail({ entry }: { entry: SerialTrafficEntryDto | null }) {
  const { t } = useTranslation();
  const [decoded, setDecoded] = useState<PacketDecodeDto | null>(null);

  useEffect(() => {
    // Drop the previous row's decode at once, so it never shows under the newly selected row.
    setDecoded(null);
    if (entry === null) {
      return;
    }

    let current = true;
    decodePacketHex(entry.line)
      .then((result) => {
        if (current) {
          setDecoded(result);
        }
      })
      .catch(() => {
        if (current) {
          setDecoded(null);
        }
      });
    return () => {
      current = false;
    };
  }, [entry]);

  if (entry === null) {
    return (
      <div className="h-full rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground shadow-surface">
        {t("SerialMonitor_Packet_SelectPrompt")}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto rounded-lg border border-border bg-card p-3 shadow-surface">
      {decoded?.packet.parseError != null && (
        <p className="text-xs text-[var(--conn-critical)]">{decoded.packet.parseError}</p>
      )}
      <div>
        <h2 className="text-xs font-semibold">{t("SerialMonitor_Packet_Details")}</h2>
        <pre className="whitespace-pre-wrap break-all font-mono text-xs">{decoded?.details ?? ""}</pre>
      </div>
      <div>
        <h2 className="text-xs font-semibold">{t("SerialMonitor_Packet_Raw")}</h2>
        <pre className="whitespace-pre-wrap break-all font-mono text-xs">
          {decoded?.rawHex ?? entry.line}
        </pre>
      </div>
    </div>
  );
}

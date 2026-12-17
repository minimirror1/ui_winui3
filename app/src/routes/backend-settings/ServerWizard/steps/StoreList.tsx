import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { cn } from "@/lib/cn";
import type { WizardError } from "../classifyWizardError";
import { ErrorBlock } from "../ErrorBlock";
import type { StoreListState } from "../useStoreCatalog";
import { StatusLine } from "../WizardFrame";

interface StoreListProps {
  list: StoreListState;
  stores: BackendStoreSummaryDto[];
  /** `stores` filtered by the search and sorted for display. */
  visible: BackendStoreSummaryDto[];
  query: string;
  /** The country's display name, for the empty-list title. */
  country: string;
  selectedId: string;
  savedStoreId: string;
  details: Record<string, BackendStoreDetailDto>;
  pickError: string | null;
  detailError: WizardError | null;
  host: string;
  apiKeyPresent: boolean;
  onSelect: (storeId: string) => void;
  onListKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onRetryList: () => void;
  onRetryDetail: () => void;
  onRefreshDetail: () => void;
  onReenterKey: () => void;
  onCreate: () => void;
}

/** The store screen's list side: loading, errors, empty states, the listbox and the create link. */
export function StoreList(props: StoreListProps) {
  const { t } = useTranslation();
  const { list, stores, visible, query, selectedId, savedStoreId, details } = props;
  return (
    <>
      {list.status === "loading" && (
        <div aria-busy="true" className="space-y-2">
          <StatusLine tone="muted">{t("RegWizard_Store_Loading")}</StatusLine>
          {[0, 1, 2].map((row) => (
            <div key={row} className="h-9 animate-pulse rounded-md bg-muted" />
          ))}
        </div>
      )}
      {list.status === "error" && (
        <ErrorBlock
          error={list.error}
          variant="Store"
          host={props.host}
          apiKeyPresent={props.apiKeyPresent}
          actions={{
            onRetry: props.onRetryList,
            onRefresh: props.onRetryList,
            onReenterKey: props.onReenterKey,
          }}
        />
      )}
      {list.status === "loaded" && stores.length === 0 && (
        <div className="space-y-2 rounded-md border border-dashed border-border p-4">
          <p className="text-sm font-semibold">{t("RegWizard_Store_EmptyTitle", { country: props.country })}</p>
          <p className="text-sm text-muted-foreground">{t("RegWizard_Store_EmptyDesc")}</p>
        </div>
      )}
      {list.status === "loaded" && stores.length > 0 && visible.length === 0 && (
        <p className="text-sm">{t("RegWizard_Store_NoMatch", { query: query.trim() })}</p>
      )}
      {visible.length > 0 && (
        <div
          role="listbox"
          // `목록에서 매장을 골라 주십시오` below is about this list (WizardFrame keeps it in sight with the hint).
          data-wizard-error-anchor=""
          tabIndex={0}
          aria-label={t("RegWizard_Store_ListLabel")}
          aria-activedescendant={selectedId ? `wizard-store-${selectedId}` : undefined}
          onKeyDown={props.onListKeyDown}
          className="max-h-72 overflow-y-auto rounded-md border border-border"
        >
          {visible.map((store) => {
            const selected = store.storeId === selectedId;
            const detail = details[store.storeId];
            return (
              <div
                key={store.storeId}
                id={`wizard-store-${store.storeId}`}
                role="option"
                aria-selected={selected}
                onClick={() => props.onSelect(store.storeId)}
                className={cn(
                  "flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 last:border-0",
                  selected && "bg-muted",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 rounded-full",
                    selected ? "border-4 border-primary" : "border border-border",
                  )}
                />
                <span className="flex-1">
                  <span className="text-sm font-semibold">{store.storeName ?? store.storeId}</span>
                  {detail && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {t("RegWizard_Store_PcCount", { count: detail.pcs.length })}
                    </span>
                  )}
                </span>
                {store.storeId === savedStoreId && (
                  <span className="rounded bg-[var(--conn-success-bg)] px-1.5 py-0.5 text-xs text-[var(--conn-success-fg)]">
                    {t("RegWizard_Store_Current")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      {props.pickError && (
        <p role="alert" className="text-sm text-[var(--conn-critical)]">
          {props.pickError}
        </p>
      )}
      {props.detailError && (
        <ErrorBlock
          error={props.detailError}
          variant="Store"
          host={props.host}
          apiKeyPresent={props.apiKeyPresent}
          actions={{
            onRetry: props.onRetryDetail,
            onRefresh: props.onRefreshDetail,
            onReenterKey: props.onReenterKey,
          }}
        />
      )}
      {list.status === "loaded" && visible.length > 0 && (
        <Button variant="link" size="inline" className="text-sm" onClick={props.onCreate}>
          {t("RegWizard_Store_CreateLink")}
        </Button>
      )}
    </>
  );
}

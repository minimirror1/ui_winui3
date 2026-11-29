import { useEffect, useMemo, useRef, useState } from "react";
import { backendGetStoreDetail, backendGetStoreList } from "@/ipc/backend";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { classifyIpcError, isOffline, OFFLINE_ERROR, type WizardError } from "./classifyWizardError";

/** How store names are compared — by search and by the duplicate-name check: case and spaces ignored. */
export const fold = (text: string) => text.toLowerCase().replace(/\s+/g, "");

export type StoreListState =
  | { status: "loading" }
  | { status: "loaded"; stores: BackendStoreSummaryDto[] }
  | { status: "error"; error: WizardError };

/**
 * The store screen's server data: the store list for `country` (reloaded whenever it changes) and
 * the details of the stores picked so far. Each kind of answer counts its own requests, and only
 * the latest one started may write — a slow answer for a country or store the operator has already
 * left is dropped, never shown under the one picked since.
 */
export function useStoreCatalog(country: string, initialDetail: BackendStoreDetailDto | null) {
  const [list, setList] = useState<StoreListState>({ status: "loading" });
  const [details, setDetails] = useState<Record<string, BackendStoreDetailDto>>(() =>
    initialDetail ? { [initialDetail.storeId]: initialDetail } : {},
  );
  const [detailError, setDetailError] = useState<WizardError | null>(null);
  const listGeneration = useRef(0);
  const detailGeneration = useRef(0);

  const loadList = async (code: string) => {
    const mine = ++listGeneration.current;
    if (isOffline()) {
      setList({ status: "error", error: OFFLINE_ERROR });
      return;
    }
    setList({ status: "loading" });
    try {
      const stores = await backendGetStoreList(code);
      if (mine === listGeneration.current) {
        setList({ status: "loaded", stores });
      }
    } catch (err) {
      if (mine === listGeneration.current) {
        setList({ status: "error", error: classifyIpcError(err) });
      }
    }
  };

  useEffect(() => {
    void loadList(country);
  }, [country]);

  const stores = useMemo(() => (list.status === "loaded" ? list.stores : []), [list]);

  /**
   * The detail of `storeId`, from the ones already fetched or from the server; `null` when it could
   * not be had (`detailError` says why) or when another store was asked for while it was on its way.
   */
  const fetchDetail = async (storeId: string): Promise<BackendStoreDetailDto | null> => {
    // Every call — even one answered from the cache — supersedes the one before (B10).
    const mine = ++detailGeneration.current;
    if (details[storeId]) {
      return details[storeId];
    }
    if (isOffline()) {
      setDetailError(OFFLINE_ERROR);
      return null;
    }
    setDetailError(null);
    try {
      const detail = await backendGetStoreDetail(storeId);
      if (mine !== detailGeneration.current) {
        return null;
      }
      setDetails((previous) => ({ ...previous, [storeId]: detail }));
      return detail;
    } catch (err) {
      if (mine === detailGeneration.current) {
        setDetailError(classifyIpcError(err));
      }
      return null;
    }
  };

  /** Hides the detail error, and drops any detail fetch still on its way so it cannot bring one back. */
  const clearDetailError = () => {
    detailGeneration.current += 1;
    setDetailError(null);
  };

  return {
    list,
    stores,
    reloadList: () => void loadList(country),
    details,
    detailError,
    fetchDetail,
    clearDetailError,
  };
}

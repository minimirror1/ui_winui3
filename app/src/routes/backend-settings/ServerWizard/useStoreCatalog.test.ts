import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { backendGetStoreDetail, backendGetStoreList } from "@/ipc/backend";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { deferred } from "@/test/fixtures";
import { useStoreCatalog } from "./useStoreCatalog";

vi.mock("@/ipc/backend", () => ({
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
}));

const getStoreList = vi.mocked(backendGetStoreList);
const getStoreDetail = vi.mocked(backendGetStoreDetail);

function store(storeId: string, storeName: string): BackendStoreSummaryDto {
  return { storeId, storeName, countryCode: "KR" };
}

function detail(storeId: string): BackendStoreDetailDto {
  return { storeId, storeName: storeId, countryCode: "KR", pcs: [], address: null, latitude: null, longitude: null, timezone: null };
}

function renderCatalog(country = "KR", initialDetail: BackendStoreDetailDto | null = null) {
  return renderHook(({ code }) => useStoreCatalog(code, initialDetail), { initialProps: { code: country } });
}

beforeEach(() => {
  getStoreList.mockReset();
  getStoreDetail.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useStoreCatalog — store list", () => {
  it("loads the list for the country on mount", async () => {
    getStoreList.mockResolvedValue([store("s1", "Dosan")]);
    const { result } = renderCatalog("KR");

    expect(result.current.list).toEqual({ status: "loading" });
    await waitFor(() => expect(result.current.list.status).toBe("loaded"));
    expect(getStoreList).toHaveBeenCalledWith("KR");
    expect(result.current.stores).toEqual([store("s1", "Dosan")]);
  });

  it("reloads when the country changes and ignores the slower answer for the old one", async () => {
    const kr = deferred<BackendStoreSummaryDto[]>();
    const jp = deferred<BackendStoreSummaryDto[]>();
    getStoreList.mockReturnValueOnce(kr.promise).mockReturnValueOnce(jp.promise);
    const { result, rerender } = renderCatalog("KR");

    rerender({ code: "JP" });
    expect(getStoreList).toHaveBeenLastCalledWith("JP");
    await act(async () => jp.resolve([store("j1", "Ginza")]));
    await act(async () => kr.resolve([store("s1", "Dosan")]));

    expect(result.current.stores).toEqual([store("j1", "Ginza")]);
  });

  it("ignores a late failure for the old country", async () => {
    const kr = deferred<BackendStoreSummaryDto[]>();
    getStoreList.mockReturnValueOnce(kr.promise).mockResolvedValueOnce([store("j1", "Ginza")]);
    const { result, rerender } = renderCatalog("KR");

    rerender({ code: "JP" });
    await waitFor(() => expect(result.current.list.status).toBe("loaded"));
    await act(async () => kr.reject("500 Internal Server Error"));

    expect(result.current.list.status).toBe("loaded");
  });

  it("maps a rejected list call to a wizard error, keeping the raw text", async () => {
    getStoreList.mockRejectedValue("401 Unauthorized");
    const { result } = renderCatalog();

    await waitFor(() => expect(result.current.list.status).toBe("error"));
    expect(result.current.list).toEqual({ status: "error", error: { key: "Unauthorized", raw: "401 Unauthorized" } });
  });

  it("skips the call while offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { result } = renderCatalog();

    await waitFor(() => expect(result.current.list.status).toBe("error"));
    expect(result.current.list).toEqual({ status: "error", error: { key: "Offline", raw: null } });
    expect(getStoreList).not.toHaveBeenCalled();
  });

  it("reloadList asks again for the same country", async () => {
    getStoreList.mockRejectedValueOnce(new Error("timed out")).mockResolvedValueOnce([store("s1", "Dosan")]);
    const { result } = renderCatalog("KR");
    await waitFor(() => expect(result.current.list.status).toBe("error"));

    act(() => result.current.reloadList());

    await waitFor(() => expect(result.current.list.status).toBe("loaded"));
    expect(getStoreList).toHaveBeenNthCalledWith(2, "KR");
  });
});

describe("useStoreCatalog — store detail", () => {
  beforeEach(() => {
    getStoreList.mockResolvedValue([store("a", "A"), store("b", "B")]);
  });

  it("fetches a detail once, then answers from what it already has", async () => {
    getStoreDetail.mockResolvedValue(detail("a"));
    const { result } = renderCatalog();

    let first: BackendStoreDetailDto | null = null;
    await act(async () => {
      first = await result.current.fetchDetail("a");
    });
    let second: BackendStoreDetailDto | null = null;
    await act(async () => {
      second = await result.current.fetchDetail("a");
    });

    expect(first).toEqual(detail("a"));
    expect(second).toEqual(detail("a"));
    expect(getStoreDetail).toHaveBeenCalledTimes(1);
    expect(result.current.details).toEqual({ a: detail("a") });
    expect(result.current.detailError).toBeNull();
  });

  it("starts with the detail it was given", async () => {
    const { result } = renderCatalog("KR", detail("a"));

    let got: BackendStoreDetailDto | null = null;
    await act(async () => {
      got = await result.current.fetchDetail("a");
    });

    expect(got).toEqual(detail("a"));
    expect(getStoreDetail).not.toHaveBeenCalled();
  });

  it("maps a rejected detail call to a wizard error and answers null", async () => {
    getStoreDetail.mockRejectedValue("404 Not Found");
    const { result } = renderCatalog();

    let got: BackendStoreDetailDto | null = detail("x");
    await act(async () => {
      got = await result.current.fetchDetail("a");
    });

    expect(got).toBeNull();
    expect(result.current.detailError).toEqual({ key: "NotFound", raw: "404 Not Found" });
  });

  it("answers null with the offline error while offline, without calling", async () => {
    const { result } = renderCatalog();
    await waitFor(() => expect(result.current.list.status).toBe("loaded"));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    let got: BackendStoreDetailDto | null = detail("x");
    await act(async () => {
      got = await result.current.fetchDetail("a");
    });

    expect(got).toBeNull();
    expect(result.current.detailError).toEqual({ key: "Offline", raw: null });
    expect(getStoreDetail).not.toHaveBeenCalled();
  });

  it("clears the shown error when a new fetch starts", async () => {
    getStoreDetail.mockRejectedValueOnce("500").mockResolvedValueOnce(detail("b"));
    const { result } = renderCatalog();
    await act(async () => void (await result.current.fetchDetail("a")));
    expect(result.current.detailError).not.toBeNull();

    await act(async () => void (await result.current.fetchDetail("b")));

    expect(result.current.detailError).toBeNull();
  });

  // B10: a detail answer that lands after another store was picked must not show.
  it("ignores a late failure for a store the operator has left (B10)", async () => {
    const a = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(a.promise).mockResolvedValueOnce(detail("b"));
    const { result } = renderCatalog();

    let gotA: Promise<BackendStoreDetailDto | null> = Promise.resolve(null);
    act(() => {
      gotA = result.current.fetchDetail("a");
    });
    await act(async () => void (await result.current.fetchDetail("b")));
    await act(async () => a.reject("500 Internal Server Error"));

    expect(await gotA).toBeNull();
    expect(result.current.detailError).toBeNull();
  });

  it("ignores a late success for a store the operator has left (B10)", async () => {
    const a = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(a.promise).mockResolvedValueOnce(detail("b"));
    const { result } = renderCatalog();

    let gotA: Promise<BackendStoreDetailDto | null> = Promise.resolve(null);
    act(() => {
      gotA = result.current.fetchDetail("a");
    });
    await act(async () => void (await result.current.fetchDetail("b")));
    await act(async () => a.resolve(detail("a")));

    // `null` keeps a 계속 pressed for A from moving on after B was picked.
    expect(await gotA).toBeNull();
    expect(result.current.details).toEqual({ b: detail("b") });
  });

  it("ignores a late failure even when the store picked since was already known (B10)", async () => {
    const a = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(a.promise);
    const { result } = renderCatalog("KR", detail("b"));

    act(() => void result.current.fetchDetail("a"));
    await act(async () => void (await result.current.fetchDetail("b")));
    await act(async () => a.reject("500 Internal Server Error"));

    expect(result.current.detailError).toBeNull();
  });

  it("clearDetailError hides the error and drops a fetch still on its way", async () => {
    const a = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(a.promise);
    const { result } = renderCatalog();

    act(() => void result.current.fetchDetail("a"));
    act(() => result.current.clearDetailError());
    await act(async () => a.reject("500 Internal Server Error"));

    expect(result.current.detailError).toBeNull();
  });
});

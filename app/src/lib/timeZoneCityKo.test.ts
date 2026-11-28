import { describe, expect, it } from "vitest";
import { TIME_ZONE_CITY_KO } from "./timeZoneCityKo";
import { TIME_ZONE_DATA } from "./timeZoneData";

describe("TIME_ZONE_CITY_KO", () => {
  it("has a non-blank Korean name for every catalog zone, and nothing else", () => {
    const ids = TIME_ZONE_DATA.map((entry) => entry.timeZoneId);
    const missing = ids.filter((id) => !TIME_ZONE_CITY_KO[id]?.trim());

    expect(missing).toEqual([]);
    expect(Object.keys(TIME_ZONE_CITY_KO).sort()).toEqual([...ids].sort());
  });

  it("uses the conventional Korean names", () => {
    expect(TIME_ZONE_CITY_KO["Asia/Seoul"]).toBe("서울");
    expect(TIME_ZONE_CITY_KO["Asia/Tokyo"]).toBe("도쿄");
    expect(TIME_ZONE_CITY_KO["Asia/Shanghai"]).toBe("상하이");
    expect(TIME_ZONE_CITY_KO["America/New_York"]).toBe("뉴욕");
    expect(TIME_ZONE_CITY_KO["America/Los_Angeles"]).toBe("로스앤젤레스");
    expect(TIME_ZONE_CITY_KO["Europe/London"]).toBe("런던");
    expect(TIME_ZONE_CITY_KO["Asia/Kolkata"]).toBe("콜카타");
    expect(TIME_ZONE_CITY_KO["America/Sao_Paulo"]).toBe("상파울루");
  });
});

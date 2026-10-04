import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import enJson from "./en.json";
import koJson from "./ko.json";
import i18n from "./index";

function Probe() {
  const { t } = useTranslation();
  return <span>{t("Nav_Settings")}</span>;
}

describe("i18n language switch", () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("renders Korean by default and switches to English on changeLanguage", async () => {
    render(<Probe />);
    expect(screen.getByText("설정")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });
});

describe("i18n key parity", () => {
  it("keeps ko.json and en.json key sets identical", () => {
    const koKeys = Object.keys(koJson).sort();
    const enKeys = Object.keys(enJson).sort();

    const onlyInKo = koKeys.filter((key) => !enKeys.includes(key));
    const onlyInEn = enKeys.filter((key) => !koKeys.includes(key));

    expect({ onlyInKo, onlyInEn }).toEqual({ onlyInKo: [], onlyInEn: [] });
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useTranslation } from "react-i18next";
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

import "@testing-library/jest-dom";
import "@/i18n";

// jsdom has no `matchMedia` implementation — `shell/useApplyTheme.ts` needs it to resolve the
// "Default" theme against the OS color scheme.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

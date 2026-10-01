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

// jsdom implements no `PointerEvent`, so `fireEvent.pointerDown(el, { clientX, pointerId })`
// silently drops both — Testing Library falls back to a bare `Event`. `SlideToUnlock`'s drag math
// is all `clientX`, so the pointer tests would otherwise exercise nothing. `MouseEvent` already
// carries the coordinates; only the pointer-specific fields need adding.
if (!window.PointerEvent) {
  class JsdomPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? "mouse";
      this.isPrimary = init.isPrimary ?? true;
    }
  }

  window.PointerEvent = JsdomPointerEvent as unknown as typeof PointerEvent;
}

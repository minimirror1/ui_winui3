import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LOCK_GLYPH, UNLOCK_GLYPH } from "./SegoeFluentIcon";
import { SlideToUnlock } from "./SlideToUnlock";

/** The track width jsdom will report, so the drag has real geometry to work with. */
const TRACK_WIDTH = 320;
/** `_maxThumbX = width - 48 - 4`. */
const MAX_THUMB_X = TRACK_WIDTH - 48 - 4;

const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

function stubTrackWidth(width: number) {
  // jsdom lays nothing out, so every element measures 0 — the drag math needs a real width.
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return {
      x: 0,
      y: 0,
      width,
      height: 56,
      top: 0,
      left: 0,
      right: width,
      bottom: 56,
      toJSON: () => ({}),
    } as DOMRect;
  };
}

function thumb() {
  return screen.getByRole("slider");
}

/** One drag: press at 0, move to `toX`, release there. */
function drag(toX: number) {
  fireEvent.pointerDown(thumb(), { pointerId: 1, clientX: 0 });
  fireEvent.pointerMove(thumb(), { pointerId: 1, clientX: toX });
  fireEvent.pointerUp(thumb(), { pointerId: 1, clientX: toX });
}

function renderControl(isUnlocked = false) {
  const onUnlock = vi.fn();
  const view = render(
    <SlideToUnlock
      isUnlocked={isUnlocked}
      onUnlock={onUnlock}
      lockedHint="▶ 밀어서 릴레이 잠금 해제"
      unlockedHint="릴레이 제어 가능"
    />,
  );
  return { onUnlock, ...view };
}

describe("SlideToUnlock", () => {
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  });

  it("unlocks when released within 6px of the end", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    // 4px start + a drag that lands exactly on the threshold boundary.
    drag(MAX_THUMB_X - 6 - 4);

    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it("unlocks when dragged past the end (the thumb clamps to the track)", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    drag(TRACK_WIDTH * 2);

    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it("leaves no thumb parked at the end when the caller does not unlock", () => {
    // A refused unlock (the backend declined) must not leave the thumb sitting past the
    // threshold, where a single press-and-release would fire `onUnlock` again with no drag.
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    drag(TRACK_WIDTH);
    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(thumb()).toHaveStyle("left: 4px");

    fireEvent.pointerDown(thumb(), { pointerId: 1, clientX: 0 });
    fireEvent.pointerUp(thumb(), { pointerId: 1, clientX: 0 });

    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it("snaps back and does not unlock when released one pixel short of the threshold", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    drag(MAX_THUMB_X - 7 - 4);

    expect(onUnlock).not.toHaveBeenCalled();
    expect(thumb()).toHaveStyle("left: 4px");
  });

  it("snaps back from a short nudge, the mis-click case the control exists for", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    drag(12);

    expect(onUnlock).not.toHaveBeenCalled();
    expect(thumb()).toHaveStyle("left: 4px");
  });

  it("resets to the start when pointer capture is lost mid-drag", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    fireEvent.pointerDown(thumb(), { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(thumb(), { pointerId: 1, clientX: MAX_THUMB_X });
    expect(thumb()).toHaveStyle(`left: ${MAX_THUMB_X}px`);

    fireEvent.lostPointerCapture(thumb(), { pointerId: 1 });

    expect(thumb()).toHaveStyle("left: 4px");
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("does not unlock on a release after capture was lost", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    fireEvent.pointerDown(thumb(), { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(thumb(), { pointerId: 1, clientX: MAX_THUMB_X });
    fireEvent.lostPointerCapture(thumb(), { pointerId: 1 });
    fireEvent.pointerUp(thumb(), { pointerId: 1, clientX: MAX_THUMB_X });

    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("ignores a drag with no measurable travel instead of unlocking instantly", () => {
    // A track that has not been laid out yet (or is collapsed) reports width 0. WinUI clamped
    // `_maxThumbX` to 4 here, which put every release inside the 6px threshold.
    stubTrackWidth(0);
    const { onUnlock } = renderControl();

    drag(200);

    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("never unlocks from the keyboard or a bare click — the slide is pointer-only", () => {
    // 회귀 금지: no single keypress or click may release the relay lock. If someone wires an
    // `onKeyDown`/`onClick` that calls `onUnlock`, this is the test that must fail.
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl();

    fireEvent.keyDown(thumb(), { key: "Enter" });
    fireEvent.keyDown(thumb(), { key: " " });
    fireEvent.click(thumb());

    expect(onUnlock).not.toHaveBeenCalled();
  });

  it("ignores pointer input once unlocked and parks the thumb at the end", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock } = renderControl(true);

    drag(TRACK_WIDTH);

    expect(onUnlock).not.toHaveBeenCalled();
    expect(screen.getByText("릴레이 제어 가능")).toBeInTheDocument();
  });

  it("goes back to the locked hint when the caller re-locks", () => {
    stubTrackWidth(TRACK_WIDTH);
    const { onUnlock, rerender } = renderControl();

    drag(TRACK_WIDTH);
    expect(onUnlock).toHaveBeenCalledTimes(1);

    // The caller owns `isUnlocked`: it turns true on unlock, then false again on auto-lock.
    rerender(
      <SlideToUnlock
        isUnlocked
        onUnlock={onUnlock}
        lockedHint="▶ 밀어서 릴레이 잠금 해제"
        unlockedHint="릴레이 제어 가능"
      />,
    );
    expect(screen.getByText("릴레이 제어 가능")).toBeInTheDocument();

    rerender(
      <SlideToUnlock
        isUnlocked={false}
        onUnlock={onUnlock}
        lockedHint="▶ 밀어서 릴레이 잠금 해제"
        unlockedHint="릴레이 제어 가능"
      />,
    );

    expect(thumb()).toHaveStyle("left: 4px");
    expect(screen.getByText("▶ 밀어서 릴레이 잠금 해제")).toBeInTheDocument();
  });

  // Phase 38: `SlideToUnlockControl.xaml` ThemeDictionaries (lock/unlock track, hint, thumb,
  // shimmer) ported to CSS custom properties — asserting the token wiring, not jsdom-rendered
  // colors (jsdom doesn't load `app.css` or compute theme).
  it("wires the locked track/hint/thumb to the slide-lock tokens", () => {
    const { container } = renderControl(false);

    const track = container.firstElementChild as HTMLElement;
    expect(track.style.backgroundColor).toBe("var(--slide-lock-track-bg)");
    expect(track.style.borderColor).toBe("var(--slide-lock-track-border)");
    expect(track.className).not.toMatch(/emerald|muted/);

    const hint = screen.getByText("▶ 밀어서 릴레이 잠금 해제");
    expect(hint.style.color).toBe("var(--slide-lock-hint)");

    expect(thumb().style.backgroundColor).toBe("var(--slide-lock-thumb-bg)");
    expect(thumb().style.color).toBe("var(--slide-lock-thumb-fg)");

    const shimmer = container.querySelector(".slide-unlock-shimmer");
    expect(shimmer?.className).toContain("via-[var(--slide-lock-shimmer)]");
    expect(shimmer?.className).not.toMatch(/black|white/);
  });

  // Phase 40: `ThumbIcon.Glyph` swap (`SlideToUnlockControl.xaml.cs` `ApplyUnlockedState`) —
  // locked E72E / unlocked E73E, ported from emoji to the Segoe Fluent Icons codepoints.
  it("shows the Segoe Fluent locked glyph (E72E) on the thumb while locked", () => {
    renderControl(false);
    expect(thumb()).toHaveTextContent(LOCK_GLYPH);
    expect(thumb()).not.toHaveTextContent(UNLOCK_GLYPH);
  });

  it("shows the Segoe Fluent unlocked glyph (E73E) on the thumb once unlocked", () => {
    renderControl(true);
    expect(thumb()).toHaveTextContent(UNLOCK_GLYPH);
    expect(thumb()).not.toHaveTextContent(LOCK_GLYPH);
  });

  it("wires the unlocked track/hint/thumb to the slide-unlock tokens, keeping the lock-thumb brushes", () => {
    const { container } = renderControl(true);

    const track = container.firstElementChild as HTMLElement;
    expect(track.style.backgroundColor).toBe("var(--slide-unlock-track-bg)");
    expect(track.style.borderColor).toBe("var(--slide-unlock-track-border)");
    expect(track.className).not.toMatch(/emerald/);

    const hint = screen.getByText("릴레이 제어 가능");
    expect(hint.style.color).toBe("var(--slide-unlock-hint)");

    // XAML's `ApplyUnlockedState(true)` never reassigns `ThumbBorder.Background`/`ThumbIcon
    // .Foreground` — the thumb stays on the lock-thumb brushes in both states.
    expect(thumb().style.backgroundColor).toBe("var(--slide-lock-thumb-bg)");
    expect(thumb().style.color).toBe("var(--slide-lock-thumb-fg)");
  });
});

/**
 * Status tones (q10-c4-4, ISA-101 / High-Performance HMI): a healthy screen is calm and grey, and
 * saturated colour appears only where something needs the operator. Every status colour in the app
 * resolves through one of five tones; the CSS tokens (`--tone-*`, `app.css`) alias existing
 * theme-aware colours, so both themes are covered and `test/theme-contrast.test.ts` checks them
 * (text ≥ 4.5:1, indicators ≥ 3:1).
 *
 * | state                                   | tone    | reason                                             |
 * | --------------------------------------- | ------- | -------------------------------------------------- |
 * | device Ready / Idle / Stopped           | neutral | normal — no stripe, grey progress                  |
 * | device Playing                          | active  | operators must see what runs; one subdued blue     |
 * | device Paused                           | active  | same hue, striped stripe + Pause icon              |
 * | device error (hasError)                 | fault   | red stripe + alert icon + red status word          |
 * | device no response (disconnected)       | offline | grey stripe, dashed card + WifiOff                 |
 * | motor OK / error                        | neutral / fault | error badge red + alert icon               |
 * | Com connected / disconnected            | neutral / offline | text label carries it                    |
 * | relay power ON / OFF                    | neutral / offline | ON is normal operation; OFF de-energized |
 * | operating hours match / diff / error    | neutral / caution / fault | ✓ / ≠ / ✕ marks + text labels    |
 * | time sync synced / PC clock             | neutral / caution | caution adds an alert icon               |
 * | traffic TX/RX, server online            | active  | subtle activity blink, text labels TX/RX           |
 * | no motion file                          | caution | amber + alert icon (DeviceCard)                    |
 *
 * Colour never carries a state alone: every non-neutral state also has an icon or a text label.
 */

export type StatusTone = "neutral" | "active" | "caution" | "fault" | "offline";

export interface ToneColors {
  /** Card/header left stripe. Neutral draws none. */
  stripe: string;
  /** Progress fills, dots and icons (non-text, ≥ 3:1). */
  fill: string;
  /** Status words (≥ 4.5:1 on the card). */
  text: string;
}

export const TONE: Record<StatusTone, ToneColors> = {
  neutral: { stripe: "transparent", fill: "var(--tone-neutral)", text: "hsl(var(--foreground))" },
  active: { stripe: "var(--tone-active)", fill: "var(--tone-active)", text: "var(--tone-active)" },
  caution: { stripe: "var(--tone-caution)", fill: "var(--tone-caution)", text: "var(--tone-caution)" },
  fault: { stripe: "var(--tone-fault)", fill: "var(--tone-fault)", text: "var(--tone-fault)" },
  offline: { stripe: "var(--tone-offline)", fill: "var(--tone-offline)", text: "var(--tone-offline)" },
};

/** Dashboard card / detail header: no response wins over error, which wins over the motion state. */
export function deviceTone(device: { isConnected: boolean; hasError: boolean; motionState: string }): StatusTone {
  if (device.isConnected === false) return "offline";
  if (device.hasError) return "fault";
  return motionTone(device.motionState);
}

/** Playing and Paused are active; everything else (Stopped, Idle, unknown) is normal. */
export function motionTone(motionState: string): StatusTone {
  return motionState === "Playing" || motionState === "Paused" ? "active" : "neutral";
}

/** Relay power: ON is normal operation, OFF (or unknown) is de-energized grey. */
export function powerTone(status: string | null | undefined): StatusTone {
  return status?.toUpperCase() === "ON" ? "neutral" : "offline";
}

export function connectionTone(isConnected: boolean): StatusTone {
  return isConnected ? "neutral" : "offline";
}

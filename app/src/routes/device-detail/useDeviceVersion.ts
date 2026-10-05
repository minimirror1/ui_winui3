import { useCallback, useEffect, useState } from "react";
import { deviceGetVersion } from "@/ipc/device";

/** What `useDeviceVersion` hands the header. */
export type DeviceVersionState = {
  /** `"a.b.c.d"`, or `null` while loading / when the device did not answer with one. */
  firmwareVersion: string | null;
  /** `"a.b.c.d"`, or `null` on the same terms. */
  protocolVersion: string | null;
  /** Why there is no version, for a tooltip. `null` when nothing has gone wrong. */
  error: string | null;
  /** A query is in flight. */
  isLoading: boolean;
  /** Ask again — the header's refresh button. */
  refresh: () => void;
};

/**
 * `CMD_GET_VERSION` once per device id, and again on demand.
 *
 * **Not a polling loop.** A firmware version does not change while the app is open, so this is one
 * query when the device detail page opens or the id changes, plus whatever the refresh button asks
 * for. A board that predates the opcode refuses every time (`docs/device-version.md` §4), and a
 * loop would turn that into one refusal per tick in the serial monitor for nothing.
 *
 * A failure is kept as `error` and shown as `—` plus a tooltip rather than raised: there is no
 * action for the user to take, and `deviceGetVersion` therefore does not go through the toast
 * wrapper either.
 */
export function useDeviceVersion(deviceId: number | null): DeviceVersionState {
  const [state, setState] = useState<{
    firmwareVersion: string | null;
    protocolVersion: string | null;
    error: string | null;
    isLoading: boolean;
  }>({ firmwareVersion: null, protocolVersion: null, error: null, isLoading: false });

  // Bumped by the refresh button; the effect below is the only place that queries, so a manual
  // refresh and an id change take exactly the same path.
  const [requestCount, setRequestCount] = useState(0);
  const refresh = useCallback(() => setRequestCount((count) => count + 1), []);

  useEffect(() => {
    if (deviceId == null) {
      setState({ firmwareVersion: null, protocolVersion: null, error: null, isLoading: false });
      return;
    }

    // An answer that arrives after the id changed belongs to the previous device, so it is
    // dropped rather than written over the new one's fields.
    let active = true;
    setState((previous) => ({ ...previous, isLoading: true }));

    void deviceGetVersion(deviceId)
      .then((dto) => {
        if (!active) return;
        setState({
          firmwareVersion: dto.firmwareVersion,
          protocolVersion: dto.protocolVersion,
          error: dto.error,
          isLoading: false,
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({
          firmwareVersion: null,
          protocolVersion: null,
          error: error instanceof Error ? error.message : String(error),
          isLoading: false,
        });
      });

    return () => {
      active = false;
    };
  }, [deviceId, requestCount]);

  return { ...state, refresh };
}

import { useEffect, useLayoutEffect, useRef } from "react";
import { listen, type Event } from "@tauri-apps/api/event";

/**
 * Subscribes to a Tauri event for as long as the component is mounted (and `enabled`, default
 * true). The latest `handler` is always the one called, so it may close over props/state without
 * re-subscribing; only a change of `eventName` or `enabled` re-subscribes.
 *
 * Outside a Tauri webview (tests, web preview) `listen()` rejects and is swallowed, as everywhere
 * else in the app: a missing live subscription isn't an actionable error for the user. If the
 * component unmounts before `listen()` resolves, the unlisten runs once it does.
 */
export function useTauriEvent<T>(
  eventName: string,
  handler: (payload: T, event: Event<T>) => void,
  options?: { enabled?: boolean },
) {
  const enabled = options?.enabled ?? true;
  const handlerRef = useRef(handler);

  useLayoutEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const unlisten = listen<T>(eventName, (event) => handlerRef.current(event.payload, event)).catch(
      () => undefined,
    );
    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, [eventName, enabled]);
}

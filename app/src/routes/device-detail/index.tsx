import { useParams } from "react-router-dom";
import { DeviceDetailPage } from "./DeviceDetailPage";

export default function DeviceDetailRoute() {
  const { deviceId } = useParams<{ deviceId: string }>();
  // Keyed by device so ◀/▶ remounts the page: no local state (the Motion tab's listing and
  // selection, in-flight loaders) carries over from the previous device. The tab lives in `?tab=`.
  return <DeviceDetailPage key={deviceId} deviceId={Number(deviceId)} />;
}

import { useParams } from "react-router-dom";
import { DeviceDetailPage } from "./DeviceDetailPage";

export default function DeviceDetailRoute() {
  const { deviceId } = useParams<{ deviceId: string }>();
  return <DeviceDetailPage deviceId={Number(deviceId)} />;
}

import { OfflineApp } from "@/components/offline-app";

export const metadata = { title: "Cora Connect" };

/** Served by the service worker when there's no connection. Renders the data saved on this device. */
export default function OfflinePage() {
  return <OfflineApp />;
}

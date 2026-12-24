import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Click & collect",
  description: "Order from Coco Local online, choose a time and collect from the counter at 210 High Road, South Benfleet. Pay online by card or in store.",
  alternates: { canonical: "/click-and-collect" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Click & collect, coming soon",
  description: "Click & collect is coming soon to Coco Local, 210 High Road, South Benfleet. Order online, pay in store and collect from the counter.",
  alternates: { canonical: "/click-and-collect" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Delivery updates",
  description: "Order from Coco Local in South Benfleet on Deliveroo, or visit the shop at 210 High Road.",
  alternates: { canonical: "/delivery" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

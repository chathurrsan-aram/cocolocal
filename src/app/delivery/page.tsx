import Link from "next/link";
import { shop } from "@/lib/shop";

export default function Delivery() {
  return (
    <section className="wrap page-intro delivery-intro">
      <p className="eyebrow">DELIVERY FROM COCO LOCAL</p>
      <h1>We’re now on Deliveroo.</h1>
      <p className="intro">
        Order snacks, drinks and everyday essentials from Coco Local on Deliveroo,
        delivered to your door around Benfleet.
      </p>
      <p>Prefer to pop in? We’re at 210 High Road, South Benfleet.</p>
      <div className="actions">
        <a className="button" href={shop.deliveroo}>Order on Deliveroo ↗</a>
        <Link className="button secondary" href="/contact">Plan your visit</Link>
      </div>
    </section>
  );
}

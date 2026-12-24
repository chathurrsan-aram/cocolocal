import Link from "next/link";
import { shop } from "@/lib/shop";

// Public "coming soon" page for social posts to link to. It doesn't take orders or collect any
// details, and it must not link to /collect (scripts/check-site.mjs checks that) until launch.
export default function ClickAndCollectSoon() {
  return (
    <section className="wrap page-intro delivery-intro page-prose">
      <p className="eyebrow">COMING SOON</p>
      <h1>Click &amp; collect is on its way.</h1>
      <p className="intro">
        Soon you’ll be able to order from Coco Local online, choose a time, and pick it up from the
        counter at {shop.address}. No queue, no delivery fee.
      </p>
      <ul>
        <li>Pick your snacks, drinks and essentials on your phone.</li>
        <li>Choose a collection time that suits you.</li>
        <li>Pay in store when you collect, by card or cash.</li>
      </ul>
      <p>Follow us to hear the moment it opens.</p>
      <div className="actions">
        <a className="button" href={shop.instagram}>Follow on Instagram ↗</a>
        <a className="button secondary" href={shop.facebook}>Follow on Facebook ↗</a>
      </div>
      <p>
        Want it delivered today instead? <a href={shop.deliveroo}>Order on Deliveroo</a>, or{" "}
        <Link href="/contact">pop in and see us</Link>.
      </p>
    </section>
  );
}

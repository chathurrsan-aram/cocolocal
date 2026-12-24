import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { shop } from "@/lib/shop";
import { collectButton, collectionFee, feeLabel } from "@/lib/collect/public";
import { clockLabel, londonDayKey, longDayLabel } from "@/lib/collect/time";
import { CollectOpenSwitch } from "@/components/CollectOpen";

// The public page for social posts and search engines. It takes no orders itself: once click &
// collect opens to customers (live mode, from its opening time) it sends people to /collect, and
// until then it says when it opens. scripts/check-site.mjs checks it never links to /collect early.
export default function ClickAndCollect() {
  const collect = collectButton();
  const fee = feeLabel(collectionFee());
  const opens = collect ? new Date(collect.opensAt) : null;
  const how = (
    <ul>
      <li>Pick your snacks, drinks and essentials on your phone, with our shop prices.</li>
      <li>Choose a time to collect, from an hour’s time up to two days ahead.</li>
      <li>Pay online by card, or in store when you collect. There’s a {fee} collection fee per order.</li>
      <li>Collect from the counter: we’ll have it packed and ready.</li>
    </ul>
  );
  const follow = (
    <div className="actions">
      <a className="button" href={shop.instagram}>Follow on Instagram ↗</a>
      <a className="button secondary" href={shop.facebook}>Follow on Facebook ↗</a>
    </div>
  );
  const delivered = (
    <p>
      Want it delivered today instead? <a href={shop.deliveroo}>Order on Deliveroo</a>, or{" "}
      <Link href="/contact">pop in and see us</Link>.
    </p>
  );

  if (!collect || !opens) {
    return (
      <section className="wrap page-intro delivery-intro page-prose">
        <p className="eyebrow">COMING SOON</p>
        <h1>Click &amp; collect is on its way.</h1>
        <p className="intro">
          Soon you’ll be able to order from Coco Local online, choose a time, and pick it up from the
          counter at {shop.address}. No queue, no delivery fee.
        </p>
        {how}
        <p>Follow us to hear the moment it opens.</p>
        {follow}
        {delivered}
      </section>
    );
  }

  const day = longDayLabel(londonDayKey(opens));
  return (
    <CollectOpenSwitch
      info={collect}
      soon={
        <section className="wrap page-intro delivery-intro page-prose">
          <p className="eyebrow">OPENS {day.toUpperCase()}</p>
          <h1>Click &amp; collect opens {day}.</h1>
          <p className="intro">
            From {clockLabel(opens)} you can order from Coco Local online, choose a time, and pick it up
            from the counter at {shop.address}. No queue, no delivery fee.
          </p>
          {how}
          <p>Follow us to hear the moment it opens.</p>
          {follow}
          {delivered}
        </section>
      }
      open={
        <section className="wrap page-intro delivery-intro page-prose">
          <p className="eyebrow">NOW OPEN</p>
          <h1>Click &amp; collect from Coco Local.</h1>
          <p className="intro">
            Order online, choose a time, and pick it up from the counter at {shop.address}. No queue, no
            delivery fee.
          </p>
          <div className="actions">
            <a className="button collect-button" href="/collect"><ShoppingBag size={18} aria-hidden="true" />Start your order</a>
            <a className="button secondary" href={shop.directions}>Get directions ↗</a>
          </div>
          {how}
          {delivered}
        </section>
      }
    />
  );
}

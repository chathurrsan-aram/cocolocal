"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { Menu, X, ArrowUpRight, ShoppingBag } from "lucide-react";
import { navigation, shop } from "@/lib/shop";
import { useCollectOpen, type CollectButtonInfo } from "@/components/CollectOpen";
export default function Navbar({ collect = null }: { collect?: CollectButtonInfo }) {
    const pathname = usePathname();
    const [open, setOpen] = useState(false);
    const collectOpen = useCollectOpen(collect);
    const trigger = useRef<HTMLButtonElement>(null);
    useEffect(() => setOpen(false), [pathname]);
    return <header className="site-header"><nav className="wrap nav" aria-label="Main navigation" onKeyDown={e => { if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
    } }}>
 <Link href="/" aria-label="Coco Local home"><Image src="/images/home/logo-ink-600.webp" alt="Coco Local" width={600} height={184} priority className="site-logo"/></Link>
 <div className="desktop-nav">{navigation.map(l => <Link key={l.href} href={l.href} aria-current={pathname === l.href ? "page" : undefined}>{l.label}</Link>)}{collectOpen && <a className="button small collect-button" href="/collect"><ShoppingBag size={16} aria-hidden="true"/>Click &amp; collect</a>}<a className={collectOpen ? "button small secondary" : "button small"} href={shop.directions}>Get directions <ArrowUpRight size={16}/></a></div>
 {collectOpen && <a className="button small collect-button nav-collect-mobile" href="/collect"><ShoppingBag size={16} aria-hidden="true"/>Click &amp; collect</a>}
 <button ref={trigger} className="menu-toggle" aria-expanded={open} aria-controls="mobile-nav" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
 <div id="mobile-nav" className="mobile-nav" hidden={!open}>{collectOpen && <a href="/collect" className="mobile-collect">Click &amp; collect: order to pick up</a>}{navigation.map(l => <Link key={l.href} href={l.href} onClick={() => setOpen(false)} aria-current={pathname === l.href ? "page" : undefined}>{l.label}</Link>)}<a href={shop.telephone}>Call {shop.phone}</a></div>
 </nav></header>;
}

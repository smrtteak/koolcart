"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CartButton } from "./Cart";
import { PayPalModeBadge, usePayPalConfig } from "./PayPalCheckout";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [
  { href: "/", label: "Shop" },
  { href: "/orders", label: "Orders" },
  { href: "/returns", label: "Returns" },
  { href: "/seller", label: "Sell" },
];

/** Thin announcement strip above the nav. */
export function TopBar() {
  const config = usePayPalConfig();
  return (
    <div className="border-b border-line text-muted">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-xs">
        <span className="flex items-center gap-1.5">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          {config?.paymentProvider === "paypal" ? (
            <>
              Checkout with
              <span className="font-bold italic">
                Pay<span className="text-brand">Pal</span>
              </span>
            </>
          ) : (
            <>
              Pay in seconds with <span className="text-ink">KoolUPI</span>
            </>
          )}
        </span>
        <span className="hidden opacity-40 sm:inline">·</span>
        <span className="hidden sm:inline">Free returns for 30 days</span>
        <span className="hidden opacity-40 md:inline">·</span>
        <span className="hidden md:inline">Offers welcome</span>
        {config?.testCard && (
          <>
            <span className="opacity-40">·</span>
            <span className="text-brand">Demo shop: pay with the test card at checkout, no account needed</span>
          </>
        )}
      </div>
    </div>
  );
}

export function NavBar() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-background/80 backdrop-blur-xl">
      <nav className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:gap-5 sm:px-6">
        <Link href="/" className="group flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent font-display text-lg text-on-accent transition-transform duration-300 group-hover:scale-105">
            k
          </span>
          <span className="font-display text-xl">Koolcart</span>
        </Link>
        <div className="ml-2 hidden gap-1 sm:flex">
          {LINKS.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${
                  active ? "bg-surface-strong text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {l.label}
              </Link>
            );
          })}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <PayPalModeBadge />
          <ThemeToggle />
          <CartButton />
        </div>
      </nav>
      <div className="flex gap-1.5 border-t border-line px-3 py-2 sm:hidden">
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              className={`flex-1 rounded-full py-1.5 text-center text-sm transition-colors ${active ? "bg-surface-strong text-ink" : "text-muted"}`}
            >
              {l.label}
            </Link>
          );
        })}
      </div>
    </header>
  );
}

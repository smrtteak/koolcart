"use client";

import Link from "next/link";
import { createContext, use, useEffect, useMemo, useRef, useState } from "react";
import { useCart } from "@/components/Cart";
import { Chat, postJSON, useLive, wire, type ChatHandle, type Mood, type Step, type Turn } from "@/components/Chat";
import { Mira } from "@/components/Mira";
import { Checkout } from "@/components/Checkout";
import { burst, celebrate } from "@/components/celebrate";
import RollingNumber from "@/components/bits/CountUp";

type Product = {
  id: string;
  title: string;
  tagline: string;
  description: string;
  price: number;
  stock: number;
  category: string;
  tags: string[];
  image?: string;
  sellerName?: string;
  createdAt: string;
};

type Sale = { title: string; total: number; negotiated: boolean; at: string };
type Shop = { shopName: string; listings: Product[]; recent: Sale[]; now: number };
type CartAdd = { listingId: string; title: string; unitPrice: number; listPrice: number; quantity: number };
/** One line of a haggle: what you offered, or what the shop said back. */
type HaggleLine = { who: "you" | "shop"; price: number; verdict?: "accept" | "counter" | "decline"; final?: boolean };

const SHOPKEEPER = "Mira";

/**
 * Lets a haggle board in the chat know whether it's the newest one for its product (only that one offers buttons),
 * and send the next move on the shopper's behalf.
 */
type HaggleActions = {
  /** Changes whenever any haggle moves on, so older boards re-check whether they're still the newest. */
  version: number;
  latest: (id: string) => number;
  offer: (p: Product, price: number) => void;
  accept: (p: Product, price: number) => void;
};
const HaggleContext = createContext<HaggleActions | null>(null);
const half = (n: number) => Math.round(n * 2) / 2;
const OFFER_WORDS = /\b(take|offer|deal|how about|would you|could you do|for)\b|\$/i;

const NEW_MS = 24 * 60 * 60 * 1000;
const usd = (n: number) => `$${n.toFixed(2)}`;
// Starter-catalog items have no seller name; they belong to the house shop.
const maker = (p: { sellerName?: string }) => p.sellerName ?? "Koolcart";
function ago(iso: string, now: number) {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

const PROMPTS = ["a gift under $10", "something for a teenager", "what's new this week", "your best deal"];

export default function Storefront() {
  const { data: shop, refresh } = useLive<Shop>("/api/shop");
  const cart = useCart();
  const [open, setOpen] = useState<Product | null>(null);
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<"new" | "low" | "high">("new");
  const [makerFilter, setMakerFilter] = useState("All makers");
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  const [offerFor, setOfferFor] = useState<Product | null>(null);
  const chat = useRef<ChatHandle>(null);
  const chatBox = useRef<HTMLDivElement>(null);
  // One id per visit's chat, so the shop can count haggling rounds and honour the prices it agreed to.
  const conversationId = useRef<string>(null);
  // Every offer and answer so far in this chat, per product, so each reply can show the whole haggle.
  const haggles = useRef(new Map<string, HaggleLine[]>());
  const [haggleVersion, setHaggleVersion] = useState(0);

  const listings = useMemo(() => shop?.listings ?? [], [shop]);
  const now = shop?.now ?? 0;
  const byId = useMemo(() => new Map(listings.map((l) => [l.id, l])), [listings]);
  const categories = useMemo(() => ["All", ...new Set(listings.map((l) => l.category))], [listings]);
  const makers = useMemo(() => [...new Set(listings.map(maker))].sort((a, b) => a.localeCompare(b)), [listings]);
  // The hero's picture: the newest thing on the shelf that has a photo and is in stock.
  const featured = useMemo(
    () =>
      listings
        .filter((l) => l.image && l.stock > 0)
        .reduce<Product | undefined>((a, l) => (!a || l.createdAt > a.createdAt ? l : a), undefined),
    [listings],
  );

  const visible = useMemo(() => {
    // Every word typed must appear somewhere in the product: its name, blurb, category, tags or maker.
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = listings.filter(
      (l) =>
        (category === "All" || l.category === category) &&
        (makerFilter === "All makers" || maker(l) === makerFilter) &&
        (!words.length || words.every((w) => haystack(l).includes(w))),
    );
    return filtered.sort((a, b) =>
      sort === "low" ? a.price - b.price : sort === "high" ? b.price - a.price : b.createdAt.localeCompare(a.createdAt),
    );
  }, [listings, category, sort, makerFilter, query]);

  // "/" jumps to the search box from anywhere on the page, unless you're already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || t.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      searchBox.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const ask = (text: string) => {
    chat.current?.send(text);
    setOpen(null);
    setOfferFor(null);
    // On small screens the chat sits below the grid; bring it into view.
    if (window.innerWidth < 1024) chatBox.current?.scrollIntoView({ behavior: "smooth" });
  };

  const addToCart = (p: Product) => {
    cart.add({ id: p.id, title: p.title, price: p.price, image: p.image, stock: p.stock });
    setOpen(null);
  };

  const onPaid = () => {
    celebrate();
    refresh();
  };

  async function send(history: Turn[]) {
    const res = await postJSON<{ reply: string; cartAdds: CartAdd[]; steps: Step[]; productIds: string[] }>(
      "/api/shop/chat",
      { history: wire(history), conversationId: (conversationId.current ??= crypto.randomUUID()) },
    );
    // Whatever the shopkeeper agreed to sell goes straight into the shop's one cart, at the agreed price.
    for (const a of res.cartAdds) {
      const p = byId.get(a.listingId);
      cart.add(
        {
          id: a.listingId,
          title: a.title,
          price: a.unitPrice,
          image: p?.image,
          stock: p?.stock ?? a.quantity,
          ...(a.unitPrice < a.listPrice && { listPrice: a.listPrice, conversationId: conversationId.current! }),
        },
        a.quantity,
        { quiet: true },
      );
    }
    const mentioned = res.productIds.map((id) => byId.get(id)).filter((p): p is Product => !!p);
    // Add this reply's offers and answers to each product's haggle record.
    const haggled: string[] = [];
    let lastVerdict: HaggleLine["verdict"];
    for (const s of res.steps) {
      if (s.tool !== "evaluate_offer" || s.error) continue;
      let v: { id?: string; verdict?: HaggleLine["verdict"]; price?: number; counter?: number; final?: boolean } = {};
      try {
        v = JSON.parse(s.output);
      } catch {
        continue;
      }
      const id = v.id ?? String(s.input.id);
      const offer = Number(s.input.offeredUnitPrice);
      const answer = v.price ?? v.counter;
      if (!byId.has(id) || !Number.isFinite(offer) || answer === undefined) continue;
      const lines = haggles.current.get(id) ?? [];
      lines.push({ who: "you", price: offer }, { who: "shop", price: answer, verdict: v.verdict, final: v.final });
      haggles.current.set(id, lines);
      if (!haggled.includes(id)) haggled.push(id);
      lastVerdict = v.verdict;
    }
    // Accepting the shop's last counter puts it straight in the cart without a new offer check; close the record
    // with your yes at that price so it gets its stamp.
    for (const a of res.cartAdds) {
      const lines = haggles.current.get(a.listingId);
      const last = lines?.at(-1);
      if (!lines || a.unitPrice >= a.listPrice || last?.verdict === "accept") continue;
      lines.push({ who: "you", price: a.unitPrice, verdict: "accept" });
      if (!haggled.includes(a.listingId)) haggled.push(a.listingId);
      lastVerdict = "accept";
    }
    if (haggled.length) setHaggleVersion((v) => v + 1);
    const mood: Mood =
      lastVerdict === "accept" || res.cartAdds.length
        ? "pleased"
        : lastVerdict === "counter"
          ? "hmm"
          : lastVerdict === "decline"
            ? "sorry"
            : "idle";
    const hasExtra = res.cartAdds.length || mentioned.length || haggled.length;
    return {
      text: res.reply,
      steps: res.steps,
      mood,
      extra: hasExtra ? (
        <div className="space-y-3">
          {haggled.map((id) => {
            const lines = haggles.current.get(id)!;
            // A snapshot, so this message keeps showing the haggle as it stood at this point.
            return <HaggleBoard key={id} p={byId.get(id)!} lines={[...lines]} />;
          })}
          {!res.cartAdds.length && !haggled.length && mentioned.length > 0 && (
            <div className="scrollbar-none -mr-5 flex gap-3 overflow-x-auto pb-2 pr-5 pt-1">
              {mentioned.map((p) => (
                <MiniProduct key={p.id} p={p} onOpen={() => setOpen(p)} />
              ))}
            </div>
          )}
          {res.cartAdds.length > 0 && <CartSlip lines={res.cartAdds} onOpenCart={() => cart.setOpen(true)} />}
        </div>
      ) : undefined,
    };
  }

  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="lg:col-span-2">
        <Hero featured={featured} onAsk={ask} onOpen={setOpen} />
      </div>
      <div className="min-w-0 space-y-8">
        {listings.length > 0 && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 border-b border-line pb-5">
              <div>
                <h2 className="font-display text-4xl leading-none">The shelf</h2>
                <p className="mt-2 text-sm text-muted">
                  {listings.length} pieces from {makers.length} {makers.length === 1 ? "maker" : "makers"}.{" "}
                  <LastSale sale={shop?.recent?.[0]} now={now} />
                </p>
              </div>
              <SearchBar inputRef={searchBox} value={query} onChange={setQuery} count={visible.length} total={listings.length} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
              <div className="scrollbar-none -mx-1 flex min-w-0 gap-6 overflow-x-auto px-1 text-sm" role="tablist" aria-label="Category">
                {categories.map((c) => (
                  <button
                    key={c}
                    role="tab"
                    aria-selected={category === c}
                    onClick={() => setCategory(c)}
                    className={`link-draw shrink-0 py-1 transition-colors ${category === c ? "text-ink" : "text-muted hover:text-ink"}`}
                  >
                    {c === "All" ? "Everything" : c}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-5 text-sm">
                {makers.length > 1 && (
                  <select
                    value={makerFilter}
                    onChange={(e) => setMakerFilter(e.target.value)}
                    aria-label="Filter by maker"
                    className="cursor-pointer bg-transparent py-1 text-muted outline-none hover:text-ink"
                  >
                    <option>All makers</option>
                    {makers.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                )}
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as typeof sort)}
                  aria-label="Sort"
                  className="cursor-pointer bg-transparent py-1 text-muted outline-none hover:text-ink"
                >
                  <option value="new">Newest first</option>
                  <option value="low">Price, low to high</option>
                  <option value="high">Price, high to low</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {!shop && (
          <div className="grid grid-cols-2 gap-x-5 gap-y-12 xl:grid-cols-3" aria-label="Loading the shelf" aria-busy>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="animate-pulse" style={{ animationDelay: `${i * 120}ms` }}>
                <div className="aspect-square bg-stone" />
                <div className="mt-3 h-6 w-2/3 bg-surface-strong" />
                <div className="mt-2 h-4 w-5/6 bg-surface" />
              </div>
            ))}
          </div>
        )}

        {shop && listings.length === 0 && (
          <div className="border-y border-line py-16 text-center">
            <div className="font-display text-4xl">The shelves are bare.</div>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
              We&apos;re restocking. Got something to sell? Head to{" "}
              <Link className="text-ink underline underline-offset-4" href="/seller">
                Sell
              </Link>{" "}
              and tell the helper what you&apos;ve got.
            </p>
          </div>
        )}

        {listings.length > 0 && visible.length === 0 && (
          <div className="border-y border-line py-14 text-center">
            <div className="font-display text-3xl">Nothing matches{query.trim() && ` “${query.trim()}”`}.</div>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
              Try fewer words or another category, or ask {SHOPKEEPER}. She knows what&apos;s in the back.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {query.trim() && (
                <button onClick={() => ask(`Do you have anything like "${query.trim()}"?`)} className="btn-ink px-5 py-2.5 text-sm">
                  Ask {SHOPKEEPER}
                </button>
              )}
              <button
                onClick={() => {
                  setQuery("");
                  setCategory("All");
                  setMakerFilter("All makers");
                }}
                className="btn-line px-5 py-2.5 text-sm"
              >
                Clear filters
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-5 gap-y-12 xl:grid-cols-3">
          {visible.map((p) => (
            <ProductCard
              key={p.id}
              p={p}
              isNew={now - new Date(p.createdAt).getTime() < NEW_MS}
              inCart={cart.items.some((c) => c.id === p.id)}
              onOpen={() => setOpen(p)}
              onAdd={() => addToCart(p)}
              onOffer={() => setOfferFor(p)}
            />
          ))}
        </div>
      </div>

      <div ref={chatBox} className="lg:sticky lg:top-24 lg:self-start">
        <HaggleContext
          value={{
            version: haggleVersion,
            latest: (id) => haggles.current.get(id)?.length ?? 0,
            offer: (p, price) => ask(`Would you take ${usd(price)} for the ${p.title}?`),
            accept: (p, price) => ask(`Deal. I'll take the ${p.title} at ${usd(price)}.`),
          }}
        >
        <Chat
          ref={chat}
          className="h-[620px] lg:h-[calc(100vh-8.5rem)]"
          title={SHOPKEEPER}
          subtitle="The shop's AI shopkeeper. Offers welcome."
          intro={`Hi, I'm ${SHOPKEEPER}, the shop's AI shopkeeper. I know everything on these shelves. Looking for something? And if a price feels steep, make me an offer.`}
          suggestions={["What's popular?", "Anything under $10?", "Can I make an offer?"]}
          hello={`Hi! I'm ${SHOPKEEPER}.`}
          busyLabel={(t) =>
            /\d/.test(t) && OFFER_WORDS.test(t) ? `${SHOPKEEPER} is thinking over your offer` : `${SHOPKEEPER} is typing`
          }
          send={send}
        />
        </HaggleContext>
      </div>

      <MiraButton chatBox={chatBox} />

      {open && (
        <ProductModal
          p={open}
          onClose={() => setOpen(null)}
          onAsk={() => ask(`Tell me more about the ${open.title}.`)}
          onAdd={() => addToCart(open)}
          onOffer={() => {
            setOfferFor(open);
            setOpen(null);
          }}
          onPaid={onPaid}
        />
      )}

      {offerFor && (
        <OfferDialog
          p={offerFor}
          onClose={() => setOfferFor(null)}
          onSend={(price) => ask(`Would you take ${usd(price)} for the ${offerFor.title}?`)}
        />
      )}
    </div>
  );
}

const haystack = (l: Product) =>
  [l.title, l.tagline, l.description, l.category, maker(l), ...l.tags].join(" ").toLowerCase();

function SearchBar({
  inputRef,
  value,
  onChange,
  count,
  total,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  count: number;
  total: number;
}) {
  return (
    <div className="search-bar flex w-full items-center gap-3 py-2 sm:w-80">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-muted" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
        placeholder="Search the shelf"
        aria-label="Search products"
        className="min-w-0 flex-1 bg-transparent text-sm outline-none focus-visible:outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <>
          <span className="shrink-0 text-xs tabular-nums text-muted">
            {count} of {total}
          </span>
          <button
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
            className="shrink-0 text-xs text-muted transition-colors hover:text-ink"
          >
            Clear
          </button>
        </>
      ) : (
        <kbd className="hidden shrink-0 border border-line px-1.5 font-sans text-[11px] text-muted sm:block" title="Press / to search">
          /
        </kbd>
      )}
    </div>
  );
}

/**
 * The opening: a split, with the newest piece on the shelf filling one half and the shop's promise on a dark panel
 * in the other, where Mira waits with a question box.
 */
function Hero({ featured, onAsk, onOpen }: { featured?: Product; onAsk: (t: string) => void; onOpen: (p: Product) => void }) {
  const [q, setQ] = useState("");
  const [hint, setHint] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % PROMPTS.length), 2800);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="grid grid-cols-1 border border-line md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <button
        onClick={() => featured && onOpen(featured)}
        disabled={!featured}
        className="group relative aspect-[16/10] overflow-hidden bg-stone text-left md:aspect-auto md:min-h-[32rem]"
        aria-label={featured ? `Open ${featured.title}` : undefined}
      >
        {featured?.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={featured.image}
            alt=""
            onLoad={crispIfTiny}
            className="img-settle absolute inset-0 h-full w-full object-cover transition-transform duration-[1600ms] ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-[1.03]"
          />
        )}
        {featured && (
          <span className="absolute bottom-0 left-0 flex items-baseline gap-4 bg-paper px-4 py-3 text-sm">
            <span>
              <span className="block text-xs text-muted">New on the shelf</span>
              {featured.title}
            </span>
            <span className="font-display text-lg">{usd(featured.price)}</span>
          </span>
        )}
      </button>
      <div className="flex flex-col justify-between gap-12 bg-ink p-8 text-paper sm:p-12 dark:border-l dark:border-line dark:bg-paper dark:text-ink">
        <div>
          <h1 className="max-w-[13ch] font-display text-[clamp(2.6rem,4.8vw,4.5rem)] leading-[1.02]">
            Every price here is open to an offer.
          </h1>
          <p className="mt-6 max-w-sm text-[15px] leading-relaxed opacity-75">
            Goods from small makers, chosen one by one. {SHOPKEEPER}, our AI shopkeeper, will find you something, or
            hear your best price.
          </p>
        </div>
        <div>
          <div className="mb-3 flex items-center gap-3 text-sm">
            <Mira size={36} />
            <span className="opacity-80">{SHOPKEEPER} is in the shop.</span>
          </div>
          <form
            className="flex items-center gap-3 border-b border-current/30 transition-colors focus-within:border-current"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) onAsk(q.trim());
              setQ("");
            }}
          >
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`I'm looking for ${PROMPTS[hint]}`}
              aria-label={`Ask ${SHOPKEEPER}`}
              className="min-w-0 flex-1 bg-transparent py-3 text-[15px] outline-none placeholder:text-current placeholder:opacity-45 focus-visible:outline-none"
            />
            <button className="link-draw shrink-0 py-1 text-sm font-medium">Ask {SHOPKEEPER}</button>
          </form>
        </div>
      </div>
    </section>
  );
}

/** On phones the chat sits below the shelf; this keeps Mira one tap away until the chat itself is on screen. */
function MiraButton({ chatBox }: { chatBox: React.RefObject<HTMLDivElement | null> }) {
  const [chatVisible, setChatVisible] = useState(false);
  const [waving, setWaving] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setWaving(false), 3000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const el = chatBox.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setChatVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [chatBox]);
  return (
    <button
      onClick={() => chatBox.current?.scrollIntoView({ behavior: "smooth" })}
      aria-label={`Talk to ${SHOPKEEPER}, the AI shopkeeper`}
      className={`fixed bottom-4 right-4 z-30 flex items-center gap-2 border border-line bg-paper py-1.5 pl-1.5 pr-4 text-sm shadow-[0_10px_30px_-12px_rgb(0_0_0/0.35)] transition-[opacity,transform] duration-300 active:scale-[0.96] lg:hidden ${
        chatVisible ? "pointer-events-none translate-y-3 opacity-0" : "opacity-100"
      }`}
    >
      <Mira size={34} mood={waving ? "wave" : "idle"} />
      Ask {SHOPKEEPER}
    </button>
  );
}

function LastSale({ sale, now }: { sale?: Sale; now: number }) {
  if (!sale) return null;
  return (
    <>
      Last sold: the {sale.title}, <span className="tabular-nums text-ink">{usd(sale.total)}</span>
      {sale.negotiated ? " after some haggling" : ""}, {ago(sale.at, now)}.
    </>
  );
}

/**
 * A product laid out the way a boutique would: the picture fills its square frame edge to edge (the full, uncropped
 * picture is in the detail popup), then name and price
 * on one line, a short line about it, and who made it. On devices with a pointer, "Add to cart" slides up from the
 * bottom of the picture on hover; on touch screens it sits under the details.
 */
function ProductCard({
  p,
  isNew,
  inCart,
  onOpen,
  onAdd,
  onOffer,
}: {
  p: Product;
  isNew: boolean;
  inCart: boolean;
  onOpen: () => void;
  onAdd: () => void;
  onOffer: () => void;
}) {
  const soldOut = p.stock === 0;
  const note = soldOut ? "Sold out" : p.stock <= 2 ? `Only ${p.stock} left` : isNew ? "New" : null;
  const addLabel = inCart ? "Add another" : "Add to cart";
  return (
    <article className="group min-w-0">
      <div className="relative aspect-square overflow-hidden bg-stone">
        <button onClick={onOpen} className="absolute inset-0 grid place-items-center" aria-label={`Open ${p.title}`}>
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.image}
              alt={p.title}
              onLoad={crispIfTiny}
              className={`img-settle absolute inset-0 h-full w-full object-cover transition-transform duration-[1200ms] ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-[1.04] ${
                soldOut ? "opacity-50 grayscale" : ""
              }`}
            />
          ) : (
            <span className="font-display text-7xl text-muted">{p.title.charAt(0)}</span>
          )}
        </button>
        {note && <span className={`pointer-events-none absolute left-3 top-3 text-xs ${soldOut ? "text-muted" : "text-brand"}`}>{note}</span>}
        {!soldOut && (
          <button
            onClick={onAdd}
            className="btn-ink absolute inset-x-0 bottom-0 translate-y-full border-x-0 border-b-0 py-3 text-sm transition-[transform,background-size,border-color,color] duration-500 group-hover:translate-y-0 focus-visible:translate-y-0 [@media(hover:none)]:hidden"
          >
            {addLabel}
          </button>
        )}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3">
        <button onClick={onOpen} className="min-w-0 text-left text-[15px] font-medium leading-snug">
          {p.title}
        </button>
        <span className="shrink-0 font-display text-lg tabular-nums">{usd(p.price)}</span>
      </div>
      <p className="mt-0.5 line-clamp-1 text-sm text-muted">{p.tagline}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <span className="text-muted">Made by {maker(p)}</span>
        {!soldOut && (
          <button onClick={onOffer} className="link-draw text-ink">
            Make an offer
          </button>
        )}
      </div>
      {!soldOut && (
        <button onClick={onAdd} className="btn-line mt-3 w-full py-2 text-[13px] [@media(hover:hover)]:hidden">
          {addLabel}
        </button>
      )}
    </article>
  );
}

function OfferDialog({ p, onClose, onSend }: { p: Product; onClose: () => void; onSend: (price: number) => void }) {
  const min = Math.max(1, Math.floor(p.price * 0.5));
  const max = Math.ceil(p.price);
  const [price, setPrice] = useState(Math.max(min, Math.round(p.price * 0.85 * 2) / 2));
  const pct = Math.round((1 - price / p.price) * 100);
  const fill = ((price - min) / Math.max(1, max - min)) * 100;
  const mood =
    pct <= 10 ? "they'll probably say yes" : pct <= 25 ? "worth a try" : pct <= 40 ? "bold move" : "cheeky… but sure";
  return (
    <Modal onClose={onClose} narrow>
      <div className="space-y-6 p-7">
        <div className="flex items-center gap-3">
          <Thumb src={p.image} title={p.title} size={52} />
          <div>
            <div className="eyebrow text-brand">make an offer on</div>
            <div className="font-display text-2xl leading-tight">{p.title}</div>
          </div>
        </div>
        <div className="text-center">
          <div className="font-display text-7xl tabular-nums">{usd(price)}</div>
          <div className="mt-1 text-sm text-muted">
            {pct > 0 ? `${pct}% off the ${usd(p.price)} tag` : "full price"} ·{" "}
            <span className="eyebrow text-ink">{mood}</span>
          </div>
        </div>
        <div className="relative">
          <div className="h-2.5 rounded-full border border-line bg-background">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${fill}%` }} />
          </div>
          <input
            type="range"
            min={min}
            max={max}
            step={0.5}
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
            aria-label="Your offer"
            className="absolute inset-0 h-2.5 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[#1f1b16] [&::-webkit-slider-thumb]:bg-[#fffcf6]"
          />
          <div className="mt-3 flex justify-between text-xs text-muted">
            <span>{usd(min)}</span>
            <span>tag price {usd(p.price)}</span>
          </div>
        </div>
        <button onClick={() => onSend(price)} className="btn-ink w-full py-3.5 text-sm font-semibold">
          Send my offer
        </button>
        <p className="text-center text-xs text-muted">
          The shopkeeper will answer in the chat: yes, no, or a counter-offer.
        </p>
      </div>
    </Modal>
  );
}

/** Where the offer and the shop's answer sit against the tag price. */
/** Starts at `from`, then moves to `to` straight after mount, so a CSS transition can show the change. */
function useSettle(from: number, to: number) {
  const [v, setV] = useState(from);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setV(to)));
    return () => cancelAnimationFrame(id);
  }, [to]);
  return v;
}

/**
 * A haggle as a little board on a kraft tag. A price track shows the tag, your offer and Mira's answer, with the gap
 * between you shrinking as the rounds go; the newest round slides into place. Underneath, every round in order, then
 * one-tap moves (accept, meet halfway, or your own figure). When it's a deal, both sides meet, the stamp lands with a
 * burst of confetti and the price counts down from the tag to what you agreed.
 */
function HaggleBoard({ p, lines }: { p: Product; lines: HaggleLine[] }) {
  const actions = use(HaggleContext);
  const yours = lines.filter((l) => l.who === "you");
  const theirs = lines.filter((l) => l.who === "shop");
  const last = lines[lines.length - 1];
  const deal = last?.verdict === "accept" ? last.price : undefined;
  const you = yours.at(-1)?.price ?? p.price;
  const shop = deal ?? theirs.at(-1)?.price ?? p.price;
  const prevYou = yours.at(-2)?.price ?? Math.min(you, ...lines.map((l) => l.price)) * 0.9;
  const prevShop = theirs.length > 1 && deal === undefined ? theirs.at(-2)!.price : p.price;
  const lo = Math.max(0, Math.min(...lines.map((l) => l.price), prevYou) * 0.88);
  const pos = (n: number) => Math.min(100, Math.max(0, ((n - lo) / (p.price - lo || 1)) * 100));

  const youAt = useSettle(pos(prevYou), pos(deal ?? you));
  const shopAt = useSettle(pos(prevShop), pos(shop));
  const gap = Math.max(0, shop - you);
  const rounds = yours.length;
  const open = deal === undefined && !(last?.who === "shop" && last.verdict === "decline" && last.final);
  const isLatest = actions ? actions.latest(p.id) === lines.length : false;
  const halfway = half((you + shop) / 2);
  const [mine, setMine] = useState(() => Math.max(1, half((you + shop) / 2)));
  const [showAll, setShowAll] = useState(false);
  const stamp = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (deal === undefined || !stamp.current) return;
    const el = stamp.current;
    const t = setTimeout(() => burst(el), 820);
    return () => clearTimeout(t);
  }, [deal]);

  const note = (l: HaggleLine) =>
    l.who === "you"
      ? l.verdict === "accept"
        ? "you said yes"
        : "your offer"
      : l.verdict === "accept"
        ? "yes"
        : l.verdict === "decline"
          ? "not at that price"
          : l.final
            ? "best and final"
            : "counter";
  const shown = showAll || lines.length <= 4 ? lines : lines.slice(-4);

  return (
    <div
      className={`overflow-hidden bg-kraft text-ink dark:ring-1 dark:ring-line ${
        deal !== undefined ? "animate-[thump_.45s_.8s_cubic-bezier(0.3,1.6,0.5,1)_both]" : ""
      }`}
    >
      <div className="flex items-center gap-3 p-3 pb-0">
        {p.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image} alt="" className="h-10 w-10 shrink-0 object-cover ring-1 ring-black/10" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-lg leading-tight">{p.title}</div>
          <div className="text-xs text-muted">
            {deal !== undefined ? (
              <>
                Agreed, down from <span className="tag-strike">{usd(p.price)}</span>
              </>
            ) : (
              <>
                Round {rounds}, {gap > 0 ? <span className="font-medium text-ink">{usd(gap)} apart</span> : "level"}. Tag {usd(p.price)}
              </>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right font-display text-3xl leading-none tabular-nums">
          {deal !== undefined ? (
            <RollingNumber from={p.price} to={deal} mode="count" trigger="load" delay={0.8} duration={0.9} prefix="$" decimals={2} />
          ) : (
            <span className="text-brand">{usd(shop)}</span>
          )}
        </div>
      </div>

      {/* the price track */}
      <div className="relative mx-5 mb-3 mt-9 h-[3px] bg-[var(--kraft-line)]">
        <div
          className={`absolute top-0 h-[3px] transition-[left,right,background-color] duration-700 ease-[cubic-bezier(0.2,0,0,1)] ${
            deal !== undefined ? "bg-ok" : "bg-brand/60"
          }`}
          style={{ left: `${Math.min(youAt, shopAt)}%`, right: `${100 - Math.max(youAt, shopAt)}%` }}
        />
        <span className="absolute -top-[5px] right-0 h-[13px] w-[3px] bg-ink/40" title={`Tag ${usd(p.price)}`} />
        <Pin at={youAt} tone="bg-ink" label={deal !== undefined ? "" : `You ${usd(you)}`} below />
        <Pin at={shopAt} tone={deal !== undefined ? "bg-ok" : "bg-brand"} label={deal !== undefined ? `Agreed ${usd(deal)}` : `${SHOPKEEPER} ${usd(shop)}`} />
      </div>

      <ol className="mt-8 space-y-0.5 px-3 text-sm">
        {lines.length > shown.length && (
          <li>
            <button onClick={() => setShowAll(true)} className="text-xs text-muted underline underline-offset-4 hover:text-ink">
              Show {lines.length - shown.length} earlier
            </button>
          </li>
        )}
        {shown.map((l, i) => {
          const idx = lines.length - shown.length + i;
          const fresh = idx >= lines.length - 2;
          return (
            <li
              key={idx}
              className={`flex items-baseline gap-3 px-2 py-1 ${l.who === "shop" ? "bg-black/[0.04] dark:bg-white/[0.04]" : ""} ${
                fresh ? "haggle-line" : ""
              }`}
              style={fresh ? { animationDelay: `${(idx - (lines.length - 2)) * 300}ms` } : undefined}
            >
              <span className="w-10 shrink-0 text-muted">{l.who === "you" ? "You" : SHOPKEEPER}</span>
              <span className="font-display text-lg leading-none tabular-nums">{usd(l.price)}</span>
              <span className="ml-auto text-xs text-muted">{note(l)}</span>
            </li>
          );
        })}
      </ol>

      {deal !== undefined ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 pt-3">
          <span
            ref={stamp}
            className="haggle-stamp inline-block border-2 border-brand px-2.5 py-1 font-display text-2xl leading-none text-brand"
            style={{ animationDelay: "700ms" }}
          >
            Deal at {usd(deal)}
          </span>
          {deal < p.price && (
            <span className="haggle-line bg-ok/15 px-2.5 py-0.5 text-xs font-medium text-ok" style={{ animationDelay: "1100ms" }}>
              You saved {usd(p.price - deal)}
            </span>
          )}
        </div>
      ) : open && isLatest && actions ? (
        <div className="mt-2 space-y-2 border-t border-[var(--kraft-line)] p-3">
          <div className="flex flex-wrap gap-2">
            {last?.who === "shop" && last.verdict !== "decline" && (
              <button onClick={() => actions.accept(p, shop)} className="btn-ink px-3 py-1.5 text-sm">
                Accept {usd(shop)}
              </button>
            )}
            {halfway > you && halfway < shop && !last?.final && (
              <button onClick={() => actions.offer(p, halfway)} className="btn-line bg-paper/60 px-3 py-1.5 text-sm">
                Meet halfway, {usd(halfway)}
              </button>
            )}
          </div>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              actions.offer(p, mine);
            }}
          >
            <span className="mr-1 text-xs text-muted">Or offer</span>
            <button type="button" aria-label="Lower my offer by 50 cents" onClick={() => setMine((m) => Math.max(0.5, m - 0.5))} className="btn-line h-8 w-8 bg-paper/60 text-sm">
              −
            </button>
            <label className="flex h-8 w-20 items-center border border-line-strong bg-paper px-2 text-sm focus-within:border-ink">
              <span className="text-muted">$</span>
              <input
                inputMode="decimal"
                value={mine}
                onChange={(e) => setMine(Number(e.target.value.replace(/[^0-9.]/g, "")) || 0)}
                aria-label="Your offer"
                className="w-full bg-transparent pl-0.5 tabular-nums outline-none focus-visible:outline-none"
              />
            </label>
            <button type="button" aria-label="Raise my offer by 50 cents" onClick={() => setMine((m) => Math.min(p.price, m + 0.5))} className="btn-line h-8 w-8 bg-paper/60 text-sm">
              +
            </button>
            <button disabled={!(mine > 0 && mine < p.price)} className="btn-line ml-1 h-8 bg-paper/60 px-3 text-sm disabled:opacity-40">
              Send
            </button>
          </form>
        </div>
      ) : (
        <div className="h-3" />
      )}
    </div>
  );
}

function Pin({ at, tone, label, below }: { at: number; tone: string; label: string; below?: boolean }) {
  return (
    <span
      className="absolute top-[1.5px] -translate-x-1/2 -translate-y-1/2 transition-[left] duration-700 ease-[cubic-bezier(0.2,0,0,1)]"
      style={{ left: `${at}%` }}
    >
      <span className={`block h-3.5 w-3.5 rounded-full ring-2 ring-[var(--kraft)] ${tone}`} />
      {label && (
        <span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium ${below ? "top-5" : "-top-6"}`}>
          {label}
        </span>
      )}
    </span>
  );
}

function MiniProduct({ p, onOpen }: { p: Product; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="card press w-32 shrink-0 p-1.5 text-left"
    >
      <span className="block aspect-square overflow-hidden bg-background">
        {p.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image} alt="" className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full items-center justify-center font-display text-4xl text-ink/20">
            {p.title.charAt(0)}
          </span>
        )}
      </span>
      <span className="block px-1 pt-1.5">
        <span className="line-clamp-1 text-xs font-medium">{p.title}</span>
        <span className="font-display text-lg">{usd(p.price)}</span>
      </span>
    </button>
  );
}

/** What the shopkeeper just put in the cart, styled as a paper till slip. Paying happens in the cart. */
function CartSlip({ lines, onOpenCart }: { lines: CartAdd[]; onOpenCart: () => void }) {
  const names = lines.map((l) => (l.quantity > 1 ? `${l.quantity} × ${l.title}` : l.title)).join(", ");
  const total = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  return (
    <div className="flex items-center gap-3 border border-line bg-paper p-3">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-ok" aria-hidden>
        <path d="M20 6 9 17l-5-5" />
      </svg>
      <div className="min-w-0 flex-1 text-sm">
        <div className="truncate">{names}</div>
        <div className="text-xs text-muted">
          In your cart for <span className="tabular-nums text-ink">{usd(total)}</span>
        </div>
      </div>
      <button onClick={onOpenCart} className="btn-line shrink-0 px-3.5 py-1.5 text-sm">
        View cart
      </button>
    </div>
  );
}

function ProductModal({
  p,
  onClose,
  onAsk,
  onAdd,
  onOffer,
  onPaid,
}: {
  p: Product;
  onClose: () => void;
  onAsk: () => void;
  onAdd: () => void;
  onOffer: () => void;
  onPaid: () => void;
}) {
  const ratio = useImageRatio(p.image);
  // The popup is sized from the picture's own shape, so the whole picture is always visible without scrolling:
  // wide pictures get a wide, short panel; tall ones a narrow, tall one. The text beside it scrolls on its own.
  // Panoramas sit on top at full width instead, with the details underneath.
  const stacked = ratio >= 1.7;
  return (
    <Modal onClose={onClose} fit={!stacked}>
      <div
        className={stacked ? "grid" : "grid md:h-[var(--modal-h)] md:grid-cols-[var(--img-col)_minmax(0,1fr)]"}
        style={
          {
            "--r": ratio,
            // Height: what half the modal's width needs for this picture, kept between room for the buying
            // buttons (30rem) and 86% of the window. The picture column is then exactly as wide as the picture is
            // at that height (at most 60% of the modal), so there are no empty bands around it.
            "--modal-h": "clamp(min(30rem, 86vh), calc(min(56rem, 100vw - 3rem) * 0.5 / var(--r)), 86vh)",
            "--img-col": "min(calc(var(--modal-h) * var(--r)), 60%)",
          } as React.CSSProperties
        }
      >
        <div
          className={`flex items-center justify-center overflow-hidden border-b border-line bg-surface ${
            stacked
              ? "h-[min(50vh,calc(min(56rem,100vw-3rem)/var(--r)))]"
              : "h-[min(52vh,calc(100vw/var(--r)))] md:h-full md:border-b-0 md:border-r"
          }`}
        >
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt={p.title} onLoad={crispIfTiny} className="h-full w-full object-contain" />
          ) : (
            <span className="font-display text-9xl text-muted">{p.title.charAt(0)}</span>
          )}
        </div>
        <div className={`flex min-h-0 flex-col gap-4 p-7 ${stacked ? "" : "md:overflow-y-auto"}`}>
          <h2 className="pr-10 font-display text-4xl leading-[0.95]">{p.title}</h2>
          <div className="-mt-2 text-sm text-muted">Made by {maker(p)}</div>
          <div className="flex items-baseline gap-3">
            <span className="font-display text-3xl tabular-nums">{usd(p.price)}</span>
            <span className={`text-sm ${p.stock === 0 ? "text-warn" : "text-muted"}`}>
              {p.stock === 0 ? "all gone, sorry" : p.stock === 1 ? "last one" : `${p.stock} left`}
            </span>
          </div>
          <p className="text-[15px]">{p.tagline}</p>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{p.description}</p>
          <div className="flex flex-wrap gap-1.5">
            {p.tags.map((t) => (
              <span key={t} className="border border-line px-2.5 py-0.5 text-xs text-muted">
                {t}
              </span>
            ))}
          </div>
          {/* The main actions stay pinned to the bottom of the panel while the details scroll. */}
          <div
            className={`mt-auto space-y-2 bg-paper ${
              stacked ? "" : "md:sticky md:-bottom-7 md:-mx-7 md:-mb-7 md:border-t md:border-line md:px-7 md:py-4"
            }`}
          >
            {p.stock > 0 && (
              <button onClick={onAdd} className="btn-ink w-full py-3 text-sm font-semibold">
                Add to cart
              </button>
            )}
            <div className="flex gap-2">
              <button onClick={onAsk} className="btn-line flex-1 py-2.5 text-sm">
                Ask a question
              </button>
              <button
                onClick={onOffer}
                disabled={p.stock === 0}
                className="btn-line flex-1 py-2.5 text-sm disabled:opacity-30"
              >
                Make an offer
              </button>
            </div>
          </div>
          {p.stock > 0 && (
            <div className="space-y-3 border-t border-line pt-4">
              <div className="text-xs text-muted">Or skip the cart and pay for this one now:</div>
              <Checkout
                amount={p.price}
                items={[{ title: p.title, image: p.image, qty: 1, price: p.price }]}
                createOrder={async () =>
                  (await postJSON<{ orderId: string }>("/api/checkout", { listingId: p.id })).orderId
                }
                onPaid={onPaid}
              />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Thumb({ src, title, size }: { src?: string; title: string; size: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden border border-line bg-background font-display text-2xl text-ink/30"
      style={{ width: size, height: size }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        title.charAt(0)
      )}
    </span>
  );
}

/**
 * Pictures are always scaled to fill their frame. A very small one (pixel art, a sprite, a thumbnail) would turn to
 * mush when enlarged that much, so it's drawn with hard pixel edges instead.
 */
function crispIfTiny(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (Math.max(img.naturalWidth, img.naturalHeight) < 320) img.style.imageRendering = "pixelated";
}

/** A picture's width ÷ height once it has loaded (4:3 until then), for layouts that follow the picture's shape. */
function useImageRatio(src?: string) {
  const [ratio, setRatio] = useState<{ src?: string; r: number }>({ r: 4 / 3 });
  useEffect(() => {
    if (!src) return;
    let live = true;
    const img = new Image();
    img.onload = () => live && img.naturalWidth && setRatio({ src, r: img.naturalWidth / img.naturalHeight });
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return ratio.src === src ? ratio.r : 4 / 3;
}

function Modal({
  children,
  onClose,
  narrow,
  fit,
}: {
  children: React.ReactNode;
  onClose: () => void;
  narrow?: boolean;
  /** The content sizes itself to the window (no scrolling of the whole box on wide screens). */
  fit?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-40 flex animate-[fadeIn_.15s_ease-out_both] items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        className={`card relative max-h-[92vh] w-full animate-[rise_.3s_ease-out_both] overflow-y-auto ${
          narrow ? "max-w-md" : "max-w-4xl"
        } ${fit ? "md:overflow-hidden" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="btn-line absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center"
        >
          ✕
        </button>
        {children}
      </div>
    </div>
  );
}

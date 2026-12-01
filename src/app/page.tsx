"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCart } from "@/components/Cart";
import { Chat, postJSON, useLive, wire, type ChatHandle, type Step, type Turn } from "@/components/Chat";
import { Checkout } from "@/components/Checkout";
import { celebrate } from "@/components/celebrate";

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

  const listings = useMemo(() => shop?.listings ?? [], [shop]);
  const now = shop?.now ?? 0;
  const byId = useMemo(() => new Map(listings.map((l) => [l.id, l])), [listings]);
  const categories = useMemo(() => ["All", ...new Set(listings.map((l) => l.category))], [listings]);
  const makers = useMemo(() => [...new Set(listings.map(maker))].sort((a, b) => a.localeCompare(b)), [listings]);
  // The hero's example: an item with a photo and a price worth haggling over. It skips the newest item, which
  // already leads the shelf as the featured one.
  const example = useMemo(() => {
    const newest = listings.reduce<Product | undefined>((a, l) => (!a || l.createdAt > a.createdAt ? l : a), undefined);
    return listings.find((l) => l.image && l.price >= 8 && l.stock > 0 && l.id !== newest?.id);
  }, [listings]);
  const browsing = category === "All" && makerFilter === "All makers" && !query.trim();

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
      );
    }
    const mentioned = res.productIds.map((id) => byId.get(id)).filter((p): p is Product => !!p);
    const offers = res.steps.filter((s) => s.tool === "evaluate_offer" && !s.error);
    const hasExtra = res.cartAdds.length || mentioned.length || offers.length;
    return {
      text: res.reply,
      steps: res.steps,
      extra: hasExtra ? (
        <div className="space-y-3">
          {offers.map((s, i) => {
            let resolvedId = String(s.input.id);
            try {
              resolvedId = JSON.parse(s.output).id ?? resolvedId;
            } catch {}
            const p = byId.get(resolvedId);
            return p ? <HaggleMeter key={i} p={p} step={s} /> : null;
          })}
          {!res.cartAdds.length && mentioned.length > 0 && (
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
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="lg:col-span-2">
        <Hero example={example} onAsk={ask} onOpen={setOpen} />
      </div>
      <div className="min-w-0 space-y-7">

        {listings.length > 0 && (
          <SearchBar
            inputRef={searchBox}
            value={query}
            onChange={setQuery}
            count={visible.length}
            total={listings.length}
          />
        )}

        {listings.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 className="font-display text-5xl leading-none">On the shelf</h2>
              <LastSale sale={shop?.recent?.[0]} now={now} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="scrollbar-none -mx-1 flex min-w-0 flex-1 basis-full gap-1 overflow-x-auto px-1 md:basis-0" role="tablist" aria-label="Category">
                {categories.map((c) => (
                  <button
                    key={c}
                    role="tab"
                    aria-selected={category === c}
                    onClick={() => setCategory(c)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors ${
                      category === c ? "bg-ink text-paper" : "text-muted hover:bg-surface-strong hover:text-ink"
                    }`}
                  >
                    {c === "All" ? `Everything (${listings.length})` : c}
                  </button>
                ))}
              </div>
              {makers.length > 1 && (
                <select
                  value={makerFilter}
                  onChange={(e) => setMakerFilter(e.target.value)}
                  aria-label="Filter by maker"
                  className="rounded-full border border-line bg-paper px-3 py-1.5 text-sm outline-none"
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
                className="rounded-full border border-line bg-paper px-3 py-1.5 text-sm outline-none"
              >
                <option value="new">Newest first</option>
                <option value="low">Cheapest first</option>
                <option value="high">Priciest first</option>
              </select>
            </div>
          </div>
        )}

        {shop && listings.length === 0 && (
          <div className="card rounded-[24px] p-12 text-center">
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
          <div className="card rounded-[24px] p-10 text-center">
            <div className="font-display text-3xl">Nothing matches{query.trim() && ` “${query.trim()}”`}.</div>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
              Try fewer words or another category, or ask the shopkeeper. They know what&apos;s in the back.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {query.trim() && (
                <button onClick={() => ask(`Do you have anything like "${query.trim()}"?`)} className="btn-ink rounded-full px-5 py-2.5 text-sm">
                  Ask the shopkeeper
                </button>
              )}
              <button
                onClick={() => {
                  setQuery("");
                  setCategory("All");
                  setMakerFilter("All makers");
                }}
                className="btn-line rounded-full px-5 py-2.5 text-sm"
              >
                Clear filters
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((p, i) => (
            <ProductCard
              key={p.id}
              p={p}
              featured={browsing && i === 0}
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
        <Chat
          ref={chat}
          className="h-[620px] lg:h-[calc(100vh-8.5rem)]"
          title="The shopkeeper"
          subtitle="Ask about anything on the shelf. Offers welcome."
          intro="Hi there! Looking for anything in particular? I know every item on these shelves, and if a price feels a bit steep, make me an offer."
          suggestions={["What's popular?", "Anything under $10?", "Can I make an offer?"]}
          send={send}
        />
      </div>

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
    <div className="search-bar flex items-center gap-3 rounded-full px-5 py-3">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-muted" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
        placeholder="Search the shelf: socks, candles, under a maker's name…"
        aria-label="Search products"
        className="min-w-0 flex-1 bg-transparent text-[15px] outline-none focus-visible:outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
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
            aria-label="Clear search"
            className="-m-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-ink"
          >
            ✕
          </button>
        </>
      ) : (
        <kbd className="hidden shrink-0 rounded-md border border-line px-1.5 py-0.5 font-mono text-xs text-muted sm:block">/</kbd>
      )}
    </div>
  );
}

// Prices for the hero's example haggle, worked out from the item's real tag so the numbers look like a real stall.
function exampleHaggle(price: number) {
  const half = (n: number) => Math.round(n * 2) / 2;
  const offer = Math.max(1, half(price * 0.7));
  const counter = half(price * 0.9);
  const deal = half((offer + counter) / 2 + 0.25);
  return { offer, counter, deal };
}

function Hero({ example, onAsk, onOpen }: { example?: Product; onAsk: (t: string) => void; onOpen: (p: Product) => void }) {
  const [q, setQ] = useState("");
  const [hint, setHint] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % PROMPTS.length), 2800);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="grid grid-cols-1 items-end gap-10 border-b border-line pb-12 pt-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] md:gap-10">
      <div>
        <h1 className="max-w-[11ch] font-display text-[clamp(3.6rem,9vw,8.5rem)] leading-[0.82]">
          Every price here is open to an offer.
        </h1>
        <p className="mt-6 max-w-md text-[15px] leading-relaxed text-muted">
          Things made by small makers, and a shopkeeper who&apos;ll haggle with you. Tell it what you&apos;re after, or
          name your price on anything you see.
        </p>
        <form
          className="mt-6 flex max-w-lg items-center gap-2 rounded-full border border-line-strong bg-paper p-1.5 pl-5 transition-colors focus-within:border-ink"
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
            aria-label="Ask the shopkeeper"
            className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none focus-visible:outline-none placeholder:text-muted"
          />
          <button className="btn-ink shrink-0 rounded-full px-5 py-2 text-sm">
            Ask<span className="hidden sm:inline"> the shopkeeper</span>
          </button>
        </form>
      </div>
      {example && <HaggleDemo p={example} onOpen={() => onOpen(example)} />}
    </section>
  );
}

/**
 * The page's one orchestrated moment: a real item's tag swings in on its string, an example haggle plays out
 * underneath, and the agreed price is stamped on. With reduced motion it shows the finished state straight away.
 */
function HaggleDemo({ p, onOpen }: { p: Product; onOpen: () => void }) {
  const { offer, counter, deal } = exampleHaggle(p.price);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const t = setTimeout(() => setStep(4), 0);
      return () => clearTimeout(t);
    }
    const timers = [900, 1900, 2900, 3900].map((ms, i) => setTimeout(() => setStep(i + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  const lines: [string, string][] = [
    ["You", `Would you take ${usd(offer)}?`],
    ["Shop", `It's handmade. I could do ${usd(counter)}.`],
    ["You", `Meet me at ${usd(deal)}?`],
  ];
  return (
    <figure className="relative mx-auto w-full max-w-[17rem] sm:max-w-sm md:mx-0 md:justify-self-end">
      <div className="tag-swing flex flex-col items-center">
        <svg width="2" height="44" aria-hidden className="text-line-strong">
          <line x1="1" y1="0" x2="1" y2="44" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <button
          onClick={onOpen}
          className="group w-full rounded-[6px] bg-kraft p-3 pb-4 text-left text-ink shadow-[0_18px_40px_-24px_rgb(60_40_20/0.45)] dark:shadow-none dark:ring-1 dark:ring-line"
        >
          <span className="mx-auto mb-3 block h-3 w-3 rounded-full bg-background ring-1 ring-[var(--kraft-line)]" aria-hidden />
          <span className="block aspect-[5/3] overflow-hidden rounded-[3px] bg-paper">
            {p.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.image} alt="" className="h-full w-full object-cover" />
            )}
          </span>
          <span className="mt-3 flex items-end justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate font-display text-2xl leading-none">{p.title}</span>
              <span className="mt-1 block text-xs text-muted">Made by {maker(p)}</span>
            </span>
            <span className="relative shrink-0 text-right font-display leading-none">
              <span className={`block text-3xl transition-[opacity,font-size] duration-300 ${step === 4 ? "tag-strike text-xl opacity-50" : ""}`}>
                {usd(p.price)}
              </span>
              {step === 4 && <span className="haggle-line block text-4xl text-brand">{usd(deal)}</span>}
            </span>
          </span>
        </button>
      </div>
      <figcaption className="mt-5 min-h-[7.5rem] space-y-1.5 text-sm" aria-live="polite">
        {lines.slice(0, Math.min(step, 3)).map(([who, text], i) => (
          <div key={i} className={`haggle-line flex gap-3 ${who === "Shop" ? "text-ink" : "text-muted"}`}>
            <span className="w-9 shrink-0 font-medium text-ink">{who}</span>
            <span>{text}</span>
          </div>
        ))}
        {step === 4 && (
          <div className="flex items-center gap-3 pt-1">
            <span className="w-9 shrink-0 font-medium">Shop</span>
            <span className="haggle-stamp inline-block rounded-[4px] border-2 border-brand px-2 py-0.5 font-display text-xl leading-none text-brand">
              Deal at {usd(deal)}
            </span>
          </div>
        )}
        <p className="pt-2 text-xs text-muted">An example. Each maker decides how low they&apos;ll go.</p>
      </figcaption>
    </figure>
  );
}

function LastSale({ sale, now }: { sale?: Sale; now: number }) {
  if (!sale) return null;
  return (
    <p className="text-sm text-muted">
      Last sale: the {sale.title} for <span className="text-ink tabular-nums">{usd(sale.total)}</span>
      {sale.negotiated ? ", after some haggling" : ""}, {ago(sale.at, now)}.
    </p>
  );
}

function ProductCard({
  p,
  featured,
  isNew,
  inCart,
  onOpen,
  onAdd,
  onOffer,
}: {
  p: Product;
  featured?: boolean;
  isNew: boolean;
  inCart: boolean;
  onOpen: () => void;
  onAdd: () => void;
  onOffer: () => void;
}) {
  const soldOut = p.stock === 0;
  const ratio = useImageRatio(featured ? p.image : undefined);
  const note = soldOut ? "Sold out" : p.stock <= 2 ? `Only ${p.stock} left` : isNew ? "New this week" : null;
  return (
    <article
      className={`group flex min-w-0 flex-col ${featured ? "sm:col-span-2 sm:grid sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:items-center sm:gap-6" : ""}`}
    >
      <button
        onClick={onOpen}
        className={`relative block w-full overflow-hidden rounded-[6px] bg-surface ${featured ? "max-h-[70vh]" : "aspect-[4/3]"}`}
        // The featured picture keeps (close to) its own shape instead of being cropped into a fixed box.
        style={featured ? { aspectRatio: Math.min(2, Math.max(0.8, ratio)) } : undefined}
        aria-label={`Open ${p.title}`}
      >
        {p.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image} alt={p.title} className={`h-full w-full object-cover ${soldOut ? "opacity-50 grayscale" : ""}`} />
        ) : (
          <span className="flex h-full items-center justify-center font-display text-7xl text-muted">{p.title.charAt(0)}</span>
        )}
        {!featured && (
          <span className="tag absolute bottom-3 right-3 font-display text-2xl" style={{ "--tag-hole": "var(--surface)" } as React.CSSProperties}>
            {usd(p.price)}
          </span>
        )}
      </button>
      <div className={`flex flex-1 flex-col pt-3 ${featured ? "sm:pt-0" : ""}`}>
        {note && <div className={`mb-1 text-xs ${soldOut ? "text-muted" : "text-brand"}`}>{note}</div>}
        <button onClick={onOpen} className="min-w-0 text-left">
          <h3 className={`font-display leading-[0.95] ${featured ? "line-clamp-3 text-[clamp(2rem,3.2vw,2.75rem)]" : "text-[1.75rem]"}`}>{p.title}</h3>
        </button>
        <p className={`mt-1.5 text-sm text-muted ${featured ? "line-clamp-3 max-w-sm" : "line-clamp-1"}`}>
          {featured ? p.description || p.tagline : p.tagline}
        </p>
        <p className="mt-1 text-xs text-muted">Made by {maker(p)}</p>
        {featured && <span className="tag mt-5 self-start font-display text-4xl">{usd(p.price)}</span>}
        <div className="mt-4 flex items-center gap-4">
          <button
            onClick={onAdd}
            disabled={soldOut}
            className="btn-ink whitespace-nowrap rounded-full px-4 py-2 text-sm disabled:opacity-30"
          >
            {inCart ? "Add another" : "Add to cart"}
          </button>
          <button
            onClick={onOffer}
            disabled={soldOut}
            className="whitespace-nowrap text-sm text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-brand disabled:opacity-30"
          >
            Make an offer
          </button>
        </div>
      </div>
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
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${fill}%` }} />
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
        <button onClick={() => onSend(price)} className="btn-ink w-full rounded-full py-3.5 text-sm font-semibold">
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
function HaggleMeter({ p, step }: { p: Product; step: Step }) {
  let v: { verdict?: string; price?: number; counter?: number; final?: boolean; round?: number } = {};
  try {
    v = JSON.parse(step.output);
  } catch {}
  const offer = Number(step.input.offeredUnitPrice);
  const answer = v.price ?? v.counter ?? p.price;
  const lo = p.price * 0.5;
  const pos = (n: number) => `${Math.min(100, Math.max(0, ((n - lo) / (p.price - lo)) * 100))}%`;
  const accepted = v.verdict === "accept";
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-paper p-4">
      <div className="mb-6 flex items-center justify-between">
        <span className="text-xs text-muted">{p.title}</span>
        <span className="eyebrow">
          {accepted
            ? "deal! 🤝"
            : v.final
              ? "best & final"
              : v.verdict === "counter"
                ? `counter-offer${v.round && v.round > 1 ? ` · round ${v.round}` : ""}`
                : "not this time"}
        </span>
      </div>
      <div className="relative mx-6 h-1.5 rounded-full bg-surface-strong">
        <div
          className="absolute h-1.5 rounded-full bg-accent"
          style={{ left: pos(Math.min(offer, answer)), right: `calc(100% - ${pos(Math.max(offer, answer))})` }}
        />
        <Marker at={pos(offer)} label={`you ${usd(offer)}`} tone="bg-brand" top />
        <Marker at={pos(answer)} label={`${accepted ? "agreed" : "shop"} ${usd(answer)}`} tone="bg-ok" />
        {answer !== p.price && <Marker at="100%" label={`tag ${usd(p.price)}`} tone="bg-paper" top />}
      </div>
      <div className="h-6" />
    </div>
  );
}

function Marker({ at, label, tone, top }: { at: string; label: string; tone: string; top?: boolean }) {
  return (
    <div className="absolute -translate-x-1/2" style={{ left: at, top: -6 }}>
      <div className={`h-4 w-4 rounded-full border border-line ${tone}`} />
      <div className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-ink ${top ? "-top-5" : "top-5"}`}>
        {label}
      </div>
    </div>
  );
}

function MiniProduct({ p, onOpen }: { p: Product; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="card press w-32 shrink-0 rounded-2xl p-1.5 text-left"
    >
      <span className="block aspect-square overflow-hidden rounded-xl bg-background">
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
  const total = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  return (
    <div className="card relative rounded-xl bg-paper font-mono text-[12px]">
      <div className="p-4 pb-3">
        <div className="text-center">
          <div className="font-display text-2xl not-italic">Koolcart</div>
          <div className="text-[10px] uppercase tracking-[.2em] text-muted">added to your cart</div>
        </div>
        <div className="perforated my-3" />
        {lines.map((l, i) => (
          <div key={i} className="flex justify-between gap-3">
            <span className="truncate">
              {l.quantity} × {l.title}
            </span>
            <span className="shrink-0 tabular-nums">
              {l.unitPrice < l.listPrice && <s className="mr-1.5 opacity-50">{usd(l.listPrice * l.quantity)}</s>}
              {usd(l.unitPrice * l.quantity)}
            </span>
          </div>
        ))}
        <div className="perforated my-3" />
        <div className="flex items-baseline justify-between">
          <span className="uppercase tracking-widest">Total</span>
          <span className="font-display text-3xl tabular-nums">{usd(total)}</span>
        </div>
      </div>
      <div className="border-t border-dashed border-line p-3 font-sans">
        <button onClick={onOpenCart} className="btn-ink h-11 w-full rounded-full text-sm font-semibold">
          Open cart to pay
        </button>
      </div>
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
            <img src={p.image} alt={p.title} className="h-full w-full object-contain" />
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
              <span key={t} className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted">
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
              <button onClick={onAdd} className="btn-ink w-full rounded-full py-3 text-sm font-semibold">
                Add to cart
              </button>
            )}
            <div className="flex gap-2">
              <button onClick={onAsk} className="btn-line flex-1 rounded-full py-2.5 text-sm">
                Ask a question
              </button>
              <button
                onClick={onOffer}
                disabled={p.stock === 0}
                className="btn-line flex-1 rounded-full py-2.5 text-sm disabled:opacity-30"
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
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-background font-display text-2xl text-ink/30"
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
        className={`card relative max-h-[92vh] w-full animate-[rise_.3s_ease-out_both] overflow-y-auto rounded-t-[20px] sm:rounded-[20px] ${
          narrow ? "max-w-md" : "max-w-4xl"
        } ${fit ? "md:overflow-hidden" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="btn-line absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full"
        >
          ✕
        </button>
        {children}
      </div>
    </div>
  );
}

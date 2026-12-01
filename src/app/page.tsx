"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCart } from "@/components/Cart";
import { Chat, postJSON, useLive, wire, type ChatHandle, type Step, type Turn } from "@/components/Chat";
import { Checkout } from "@/components/Checkout";
import { celebrate } from "@/components/celebrate";
import BlurText from "@/components/bits/BlurText";
import SpotlightCard from "@/components/bits/SpotlightCard";
import { useTheme } from "@/components/ThemeToggle";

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
// Small, stable per-item rotation so stickers look placed by hand.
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
      <div className="min-w-0 space-y-7">
        <Hero shopName={shop?.shopName} onAsk={ask} />
        <Ticker sales={shop?.recent ?? []} now={now} />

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
          <div className="flex flex-wrap items-end gap-3">
            <h2 className="mr-auto font-display text-4xl leading-none">
              On the shelf{" "}
              <span className="eyebrow normal-case text-muted">
                ({listings.length} things from {makers.length} {makers.length === 1 ? "maker" : "makers"})
              </span>
            </h2>
            <div className="scrollbar-none flex gap-1.5 overflow-x-auto">
              {categories.map((c) => (
                <button
                  key={c}
                  onClick={() => setCategory(c)}
                  className={`shrink-0 rounded-full border border-line px-3.5 py-1 text-sm font-bold transition ${
                    category === c ? "bg-ink text-paper" : "bg-paper hover:bg-surface-strong"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            {makers.length > 1 && (
              <select
                value={makerFilter}
                onChange={(e) => setMakerFilter(e.target.value)}
                aria-label="Filter by maker"
                className="rounded-full border border-line bg-paper px-3 py-1 text-sm font-semibold outline-none"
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
              className="rounded-full border border-line bg-paper px-3 py-1 text-sm font-semibold outline-none"
            >
              <option value="new">Newest first</option>
              <option value="low">Cheapest first</option>
              <option value="high">Priciest first</option>
            </select>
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

        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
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

function Hero({ shopName, onAsk }: { shopName?: string; onAsk: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [hint, setHint] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % PROMPTS.length), 2800);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="hero card relative overflow-hidden rounded-[28px] px-6 py-10 sm:px-10 sm:py-12">
      <span className="hero-pill absolute right-5 top-5 hidden animate-[fadeIn_.6s_.9s_both] rounded-full border px-3 py-1 text-xs sm:block">
        offers welcome!
      </span>
      <div className="eyebrow animate-[fadeIn_.5s_both]">{shopName ? `Welcome to ${shopName}` : "Welcome in"}</div>
      <h1 className="mt-1 max-w-2xl font-display text-[clamp(2.6rem,6.5vw,5rem)] leading-[.95] tracking-tight">
        <BlurText
          text="Little things, picked with care."
          trigger="load"
          animateBy="words"
          delay={90}
          wordClassName={(w) => (w === 2 ? "hero-word" : "")}
        />
      </h1>
      <p className="hero-sub mt-4 max-w-lg animate-[fadeIn_.6s_.5s_both] text-[15px] leading-relaxed">
        Have a look around. If you&apos;re not sure what you want, ask the shopkeeper. And if a price
        feels a bit high, go ahead and make an offer. We don&apos;t mind.
      </p>
      <form
        className="mt-7 flex max-w-xl animate-[fadeIn_.6s_.7s_both] items-center gap-2 rounded-full border border-line bg-paper p-1.5 pl-5 text-ink"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) onAsk(q.trim());
          setQ("");
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`I'm looking for ${PROMPTS[hint]}…`}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none focus-visible:outline-none placeholder:text-muted"
        />
        <button className="btn-ink shrink-0 rounded-full px-5 py-2 text-sm">
          Ask
        </button>
      </form>
    </section>
  );
}

function Ticker({ sales, now }: { sales: Sale[]; now: number }) {
  const items = sales.length
    ? sales.map(
        (s) => `Someone picked up the ${s.title} for ${usd(s.total)}${s.negotiated ? " after a little haggling" : ""} · ${ago(s.at, now)}`,
      )
    : ["Free returns for 30 days", "Pay in seconds with KoolUPI", "Make an offer on anything", "New things added every week"];
  const loop = [...items, ...items];
  return (
    <div className="overflow-hidden border-y border-line py-3 [mask-image:linear-gradient(90deg,transparent,#000_8%,#000_92%,transparent)]">
      <div className="flex w-max animate-[marquee_50s_linear_infinite] gap-10 pl-10 text-sm text-muted hover:[animation-play-state:paused]">
        {loop.map((t, i) => (
          <span key={i} className="flex items-center gap-3 whitespace-nowrap">
            <span className="h-1 w-1 rounded-full bg-brand" />
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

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
  const theme = useTheme();
  return (
    <SpotlightCard
      theme={theme}
      spotlightColor={theme === "dark" ? "#ffffff" : "#2b50ff"}
      intensity={theme === "dark" ? 0.5 : 0.9}
      className="card press group relative animate-[pop_.4s_cubic-bezier(0.2,0,0,1)_both] rounded-[22px] p-3"
      style={{ "--spotlight-card-surface": "var(--paper)", "--spotlight-card-shadow": "var(--card-shadow)" } as React.CSSProperties}
    >
        <button
          onClick={onOpen}
          className="relative block aspect-[4/3] w-full overflow-hidden rounded-[10px] bg-background outline outline-1 -outline-offset-1 outline-black/10"
          aria-label={`Open ${p.title}`}
        >
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.image}
              alt={p.title}
              className={`h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-[1.03] ${soldOut ? "grayscale opacity-60" : ""}`}
            />
          ) : (
            <span className="flex h-full items-center justify-center font-display text-7xl text-ink/20">
              {p.title.charAt(0)}
            </span>
          )}
          <span
            className="sticker absolute bottom-2 right-2 rounded-lg bg-accent px-2.5 py-0.5 font-display text-xl tabular-nums"
          >
            {usd(p.price)}
          </span>
        </button>
        {(isNew || soldOut || p.stock <= 2) && (
          <span
            className={`sticker absolute left-1 top-1 rounded-full px-2.5 py-0.5 eyebrow leading-tight ${
              soldOut ? "bg-paper text-muted" : isNew ? "bg-accent" : "bg-tint-rose"
            }`}
          >
            {soldOut ? "all gone" : isNew ? "new in!" : `only ${p.stock} left`}
          </span>
        )}
        <div className="px-1 pb-1 pt-3">
          <button onClick={onOpen} className="block w-full min-w-0 text-left">
            <div className="line-clamp-2 font-display text-xl leading-tight">{p.title}</div>
            <div className="mt-0.5 line-clamp-1 text-sm text-muted">{p.tagline}</div>
            <div className="mt-1 text-xs text-muted">by {maker(p)}</div>
          </button>
          <div className="mt-3 flex gap-2">
            <button
              onClick={onAdd}
              disabled={soldOut}
              className="btn-ink flex-1 whitespace-nowrap rounded-full px-3 py-2 text-sm disabled:opacity-30"
            >
              {inCart ? "Add another" : "Add to cart"}
            </button>
            <button
              onClick={onOffer}
              disabled={soldOut}
              className="btn-line whitespace-nowrap rounded-full px-3 py-2 text-sm disabled:opacity-30"
            >
              Offer
            </button>
          </div>
        </div>
    </SpotlightCard>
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
  return (
    <Modal onClose={onClose}>
      <div className="grid md:grid-cols-2">
        <div className="relative aspect-square border-b border-line-strong bg-background md:aspect-auto md:border-b-0 md:border-r">
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt={p.title} className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full min-h-60 items-center justify-center font-display text-9xl text-ink/15">
              {p.title.charAt(0)}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-4 p-7">
          <div className="eyebrow text-brand">
            {p.category.toLowerCase()} · from {maker(p)}&apos;s shelf
          </div>
          <h2 className="-mt-3 font-display text-4xl leading-[1.05]">{p.title}</h2>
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
          <div className="mt-auto space-y-3 pt-2">
            {p.stock > 0 && (
              <button onClick={onAdd} className="btn-ink w-full rounded-full py-3 text-sm font-semibold">
                Add to cart
              </button>
            )}
            <div className="flex gap-2">
              <button onClick={onAsk} className="btn-line flex-1 rounded-full py-2.5 text-sm hover:bg-background">
                Ask a question
              </button>
              <button
                onClick={onOffer}
                disabled={p.stock === 0}
                className="btn-line flex-1 rounded-full py-2.5 text-sm hover:border-brand hover:text-brand disabled:opacity-30"
              >
                Make an offer
              </button>
            </div>
            {p.stock > 0 && (
              <>
                <div className="flex items-center gap-3 text-xs text-muted">
                  <span className="h-px flex-1 bg-line" />
                  or buy it right now
                  <span className="h-px flex-1 bg-line" />
                </div>
                <Checkout
                  amount={p.price}
                  createOrder={async () =>
                    (await postJSON<{ orderId: string }>("/api/checkout", { listingId: p.id })).orderId
                  }
                  onPaid={onPaid}
                />
              </>
            )}
          </div>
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

function Modal({ children, onClose, narrow }: { children: React.ReactNode; onClose: () => void; narrow?: boolean }) {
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
        className={`card relative max-h-[92vh] w-full animate-[rise_.3s_ease-out_both] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] ${
          narrow ? "max-w-md" : "max-w-4xl"
        }`}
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

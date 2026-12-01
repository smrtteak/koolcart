"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Chat, postJSON, shrinkImage, useLive, wire, type ChatHandle, type Step, type Turn } from "@/components/Chat";
import { usePayPalConfig } from "@/components/PayPalCheckout";
import RollingNumber from "@/components/bits/CountUp";

type Listing = {
  id: string;
  title: string;
  tagline: string;
  price: number;
  floorPrice: number;
  stock: number;
  category: string;
  image?: string;
  paypalProductId?: string;
  haggleStyle?: "firm" | "fair" | "flexible";
};

const HAGGLE: { style: "firm" | "fair" | "flexible"; label: string; hint: string }[] = [
  { style: "firm", label: "Firm", hint: "Holds near the tag; never goes down to your lowest price" },
  { style: "fair", label: "Fair", hint: "Gives a little each round; a buyer's 3rd offer can reach your lowest price" },
  { style: "flexible", label: "Flexible", hint: "Takes any offer at or above your lowest price straight away" },
];

type Order = {
  id: string;
  lines: { title: string; unitPrice: number; quantity: number }[];
  total: number;
  status: string;
  negotiated: boolean;
  payerName?: string;
  payerEmail?: string;
  refundedAmount?: number;
  createdAt: string;
  capturedAt?: string;
};

type ReturnRequest = {
  id: string;
  orderId: string;
  type: "return" | "exchange";
  reason: string;
  details?: string;
  status: "REQUESTED" | "APPROVED" | "DECLINED";
  refundId?: string;
  createdAt: string;
};

type Dashboard = { shopName: string; listings: Listing[]; orders: Order[]; returns: ReturnRequest[] };

const usd = (n: number) => `$${n.toFixed(2)}`;

const orderStatus: Record<string, [string, string]> = {
  COMPLETED: ["paid", "bg-tint-green"],
  CREATED: ["not paid yet", "bg-paper"],
  REFUNDED: ["refunded", "bg-tint-rose"],
  PARTIALLY_REFUNDED: ["part refunded", "bg-tint-rose"],
};

const returnStatus: Record<ReturnRequest["status"], [string, string]> = {
  REQUESTED: ["needs a decision", "bg-accent"],
  APPROVED: ["approved", "bg-tint-green"],
  DECLINED: ["declined", "bg-paper"],
};

const PASS_KEY = "koolcart.sellerPasscode";
const NAME_KEY = "koolcart.sellerName";
const HOUSE = "koolcart";

// The name and passcode are per-browser conveniences; storage may be unavailable, so never depend on it.
function stored(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key) ?? "";
  } catch {
    return "";
  }
}
function store(storage: () => Storage, key: string, value: string) {
  try {
    if (value) storage().setItem(key, value);
    else storage().removeItem(key);
  } catch {}
}

export default function SellerStudio() {
  const config = usePayPalConfig();
  // undefined = not checked yet; "" = nothing saved.
  const [name, setName] = useState<string>();
  const [passcode, setPasscode] = useState<string>();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(stored(() => localStorage, NAME_KEY));
    setPasscode(stored(() => sessionStorage, PASS_KEY));
  }, []);

  const saveName = (n: string) => {
    store(() => localStorage, NAME_KEY, n);
    setName(n);
  };
  const savePasscode = (p: string) => {
    store(() => sessionStorage, PASS_KEY, p);
    setPasscode(p);
  };

  if (!config || name === undefined || passcode === undefined) return null;
  if (!name) return <NameGate onSave={saveName} />;
  const isHouse = name.trim().toLowerCase() === HOUSE;
  if (isHouse && config.sellerLocked && !passcode) {
    return <PasscodeGate name={name} onUnlock={savePasscode} onBack={() => saveName("")} />;
  }
  const headers: Record<string, string> = { "x-seller-name": encodeURIComponent(name) };
  if (passcode) headers["x-seller-passcode"] = passcode;
  return (
    <Studio
      key={name}
      name={name}
      headers={headers}
      demoResetHours={config.demoResetHours}
      onLocked={() => savePasscode("")}
      onChangeName={() => {
        savePasscode("");
        saveName("");
      }}
    />
  );
}

function Studio({
  name,
  headers,
  demoResetHours,
  onLocked,
  onChangeName,
}: {
  name: string;
  headers: Record<string, string>;
  demoResetHours: number | null;
  onLocked: () => void;
  onChangeName: () => void;
}) {
  const { data, refresh } = useLive<Dashboard & { locked?: boolean; needsName?: boolean }>(
    "/api/seller/dashboard",
    3000,
    headers,
  );
  const [tab, setTab] = useState<"shelf" | "orders" | "returns">("shelf");
  const [busyId, setBusyId] = useState<string>();
  const [listing, setListing] = useState(false);
  const chat = useRef<ChatHandle>(null);
  const chatBox = useRef<HTMLDivElement>(null);
  const freshOrders = useFreshIds(data?.orders?.map((o) => o.id));

  // The passcode changed on the server or was wrong, or the name was rejected: ask again.
  useEffect(() => {
    if (data?.locked) onLocked();
    if (data?.needsName) onChangeName();
  }, [data?.locked, data?.needsName, onLocked, onChangeName]);

  async function send(history: Turn[]) {
    const res = await postJSON<{ reply: string; steps: Step[]; listingIds: string[] }>("/api/seller/chat", {
      history: wire(history),
    }, headers);
    refresh();
    // Fetch the latest listings so the preview cards show what was just saved.
    const latest = (await fetch("/api/seller/dashboard", { headers }).then((r) => r.json())) as Dashboard;
    const touched = latest.listings.filter((l) => res.listingIds.includes(l.id));
    return {
      text: res.reply,
      steps: res.steps,
      extra: touched.length ? (
        <div className="space-y-2">
          {touched.map((l) => (
            <ListingPreview key={l.id} l={l} />
          ))}
        </div>
      ) : undefined,
    };
  }

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    try {
      await fn();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusyId(undefined);
      refresh();
    }
  }

  async function patchJSON(url: string, body: unknown) {
    const res = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Request failed");
    return data;
  }

  const orders = data?.orders ?? [];
  const listings = data?.listings ?? [];
  const returns = (data?.returns ?? []).slice().reverse();
  const openReturns = returns.filter((r) => r.status === "REQUESTED").length;
  const paid = orders.filter((o) => o.status !== "CREATED");
  const revenue = paid.reduce((s, o) => s + o.total - (o.refundedAmount ?? 0), 0);
  const haggled = paid.filter((o) => o.negotiated).length;

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[400px_minmax(0,1fr)]">
      <div ref={chatBox} className="scroll-mt-28 lg:sticky lg:top-24 lg:self-start">
        <Chat
          ref={chat}
          className="h-[600px] lg:h-[calc(100vh-8.5rem)]"
          title="Shop helper"
          subtitle="Lists things, sorts prices, handles refunds"
          intro={
            `Hi ${name}! Got something to sell? Tell me about it in your own words. Snap a photo if you can, and I'll write it up, suggest a price and put it on the shelf with your name on it.`
          }
          suggestions={["How's business?", "What's running low?", "Make my titles better"]}
          allowImages
          send={send}
        />
      </div>

      <div className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="eyebrow text-brand">
              the back room ·{" "}
              <button onClick={onChangeName} className="underline decoration-dotted underline-offset-4 hover:text-ink">
                not {name}?
              </button>
            </div>
            <h1 className="font-display text-5xl leading-none sm:text-6xl">{name}&apos;s shelf</h1>
          </div>
          <div className="flex gap-2">
            <Link href="/" className="btn-line rounded-full px-4 py-2 text-sm">
              See the shop →
            </Link>
            <button
              onClick={() => setListing((v) => !v)}
              aria-expanded={listing}
              className="btn-ink rounded-full px-4 py-2 text-sm"
            >
              {listing ? "Close" : "+ Sell something"}
            </button>
          </div>
        </div>

        {listing && (
          <NewListing
            onCancel={() => setListing(false)}
            onSubmit={async (text, photo) => {
              // On small screens the chat sits above this column; bring it into view so the seller sees the AI working.
              if (window.matchMedia("(max-width: 1023px)").matches) chatBox.current?.scrollIntoView({ behavior: "smooth" });
              const sent = (await chat.current?.send(text, photo)) ?? false;
              if (sent) {
                setListing(false);
                setTab("shelf");
              }
              return sent;
            }}
          />
        )}

        {demoResetHours && (
          <div className="card-soft -rotate-[0.4deg] rounded-2xl bg-tint-amber px-4 py-3 text-sm">
            <span className="eyebrow">psst, this is a demo shop.</span>{" "}
            <span className="text-muted">
              Go ahead and list, edit or refund things. Everything resets to the starter shelf every{" "}
              {demoResetHours === 1 ? "hour" : `${demoResetHours} hours`}, and all payments are demo payments (no real money).
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Note label="Money in (after refunds)" value={<CountUp value={revenue} money />} color="bg-tint-amber" rotate={-1} />
          <Note label="Orders paid" value={<CountUp value={paid.length} />} color="bg-paper" rotate={1} />
          <Note
            label="Won by haggling"
            value={
              <>
                <CountUp value={haggled} />
                <span className="ml-1 eyebrow text-muted">of {paid.length}</span>
              </>
            }
            color="bg-tint-blue"
            rotate={-0.5}
          />
          <Note
            label="Returns to look at"
            value={<CountUp value={openReturns} />}
            color={openReturns ? "bg-tint-rose" : "bg-paper"}
            rotate={1.5}
          />
        </div>

        <div className="flex gap-1 border-b border-line-strong">
          {(
            [
              ["shelf", `On the shelf (${listings.length})`],
              ["orders", `Orders (${orders.length})`],
              ["returns", `Returns${openReturns ? ` (${openReturns})` : ""}`],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`relative -mb-px rounded-t-xl border px-4 py-2 text-sm transition ${
                tab === t ? "border-line-strong border-b-background bg-background font-medium" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
              {t === "orders" && freshOrders.size > 0 && tab !== "orders" && (
                <span className="sticker absolute -right-2 -top-2 rounded-full bg-accent px-1.5 eyebrow">new!</span>
              )}
            </button>
          ))}
        </div>

        {tab === "shelf" && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-3">
            {data && listings.length === 0 && (
              <Empty title="Nothing on the shelf yet." text="Tell the helper about something you want to sell." />
            )}
            {listings.map((l, i) => (
              <div
                key={l.id}
                className="card animate-[rise_.4s_ease-out_both] rounded-[20px] p-3"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="relative h-36 overflow-hidden rounded-[12px] border border-line bg-background">
                  {l.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.image} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center font-display text-6xl text-ink/20">
                      {l.title.charAt(0)}
                    </span>
                  )}
                  {l.paypalProductId && (
                    <span className="absolute bottom-2 left-2 rounded-full bg-paper/90 px-2 py-0.5 text-[10px] font-semibold italic text-brand-deep">
                      in PayPal catalog
                    </span>
                  )}
                </div>
                <div className="space-y-3 px-1 pt-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-display text-xl leading-tight">{l.title}</div>
                      <div className="text-xs text-muted">{l.category}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-display text-xl tabular-nums">{usd(l.price)}</div>
                      <div className="eyebrow text-muted tabular-nums">won&apos;t go below {usd(l.floorPrice)}</div>
                    </div>
                  </div>
                  <PriceEditor
                    listing={l}
                    busy={busyId === l.id}
                    onSave={(price, floorPrice) =>
                      act(l.id, () => patchJSON(`/api/listings/${l.id}`, { price, floorPrice }))
                    }
                    onAsk={() =>
                      chat.current?.send(
                        `What would be a fair price tag and lowest price for "${l.title}" (${l.id})? Suggest both with a one-line reason, and set them if I say yes.`,
                      )
                    }
                  />
                  <div>
                    <div className="mb-1 flex items-baseline justify-between text-[11px] text-muted">
                      <span>Haggling</span>
                      <span className="truncate pl-2 text-right">
                        {HAGGLE.find((h) => h.style === (l.haggleStyle ?? "fair"))?.hint}
                      </span>
                    </div>
                    <div className="flex rounded-full border border-line p-0.5" role="radiogroup" aria-label="Haggling style">
                      {HAGGLE.map((h) => {
                        const on = (l.haggleStyle ?? "fair") === h.style;
                        return (
                          <button
                            key={h.style}
                            role="radio"
                            aria-checked={on}
                            title={h.hint}
                            disabled={busyId === l.id}
                            onClick={() => !on && act(l.id, () => patchJSON(`/api/listings/${l.id}`, { haggleStyle: h.style }))}
                            className={`flex-1 rounded-full py-1 text-xs transition ${
                              on ? "bg-ink text-paper" : "text-muted hover:text-ink"
                            }`}
                          >
                            {h.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      <SmallButton
                        label="−"
                        disabled={busyId === l.id || l.stock === 0}
                        onClick={() => act(l.id, () => patchJSON(`/api/listings/${l.id}`, { stockDelta: -1 }))}
                      />
                      <span className={`w-16 text-center text-sm tabular-nums ${l.stock === 0 ? "text-warn" : ""}`}>
                        {l.stock === 0 ? "sold out" : `${l.stock} in stock`}
                      </span>
                      <SmallButton
                        label="+"
                        disabled={busyId === l.id}
                        onClick={() => act(l.id, () => patchJSON(`/api/listings/${l.id}`, { stockDelta: 1 }))}
                      />
                    </div>
                    <div className="flex gap-2 text-xs">
                      <button
                        onClick={() => chat.current?.send(`Improve the listing ${l.id} — sharper title and description.`)}
                        className="text-brand underline-offset-4 hover:underline"
                      >
                        reword
                      </button>
                      <button
                        onClick={() =>
                          confirm(`Take “${l.title}” off the shelf?`) &&
                          act(l.id, () => fetch(`/api/listings/${l.id}`, { method: "DELETE", headers }))
                        }
                        className="text-muted hover:text-warn"
                      >
                        remove
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "orders" && (
          <div className="card-soft divide-y divide-line overflow-hidden rounded-[20px]">
            {orders.length === 0 && <div className="p-8 text-center text-muted">No orders yet.</div>}
            {orders.map((o) => {
              const [label, color] = orderStatus[o.status] ?? [o.status, "bg-paper"];
              const refundable = o.status === "COMPLETED" || o.status === "PARTIALLY_REFUNDED";
              return (
                <div
                  key={o.id}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-2 p-4 ${freshOrders.has(o.id) ? "animate-[flash_1s_ease-out_3] bg-tint-amber" : ""}`}
                >
                  <div className="w-24 font-display text-2xl tabular-nums">{usd(o.total)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">
                      {o.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")}
                      {o.negotiated && <span className="ml-2 eyebrow text-brand">haggled</span>}
                    </div>
                    <div className="text-xs text-muted">
                      <span className="font-mono">{o.id}</span>
                      {(o.payerName || o.payerEmail) && ` · ${o.payerName || o.payerEmail}`}
                      {` · ${new Date(o.capturedAt ?? o.createdAt).toLocaleDateString()}`}
                      {o.refundedAmount ? ` · refunded ${usd(o.refundedAmount)}` : ""}
                    </div>
                  </div>
                  <span className={`sticker rounded-full px-2.5 eyebrow ${color}`}>{label}</span>
                  {refundable && (
                    <button
                      disabled={busyId === o.id}
                      onClick={() =>
                        confirm(`Refund ${usd(o.total - (o.refundedAmount ?? 0))} to the buyer?`) &&
                        act(o.id, () => postJSON(`/api/orders/${o.id}/refund`, {}, headers))
                      }
                      className="btn-line rounded-full px-3 py-1 text-xs hover:bg-tint-rose disabled:opacity-40"
                    >
                      {busyId === o.id ? "refunding…" : "Refund"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tab === "returns" && (
          <div className="space-y-4">
            {returns.length === 0 && (
              <Empty title="No returns. Nice." text="When a buyer asks to return or swap something, it shows up here." />
            )}
            {returns.map((r) => {
              const order = orders.find((o) => o.id === r.orderId);
              const [label, color] = returnStatus[r.status];
              return (
                <div key={r.id} className="card rounded-[20px] p-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-display text-2xl capitalize">{r.type}</span>
                    <span className={`sticker rounded-full px-2.5 eyebrow ${color}`}>{label}</span>
                    <span className="ml-auto font-mono text-xs text-muted">{r.id}</span>
                  </div>
                  <div className="mt-2 text-sm">
                    <span className="font-medium">{r.reason}</span>
                    {r.details && <span className="text-muted">: “{r.details}”</span>}
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    Order <span className="font-mono">{r.orderId}</span>
                    {order && ` · ${order.lines.map((l) => l.title).join(", ")} · ${usd(order.total)}`}
                    {` · asked ${new Date(r.createdAt).toLocaleDateString()}`}
                    {r.refundId && ` · refund ${r.refundId}`}
                  </div>
                  {r.status === "REQUESTED" && (
                    <div className="mt-4 flex gap-2">
                      <button
                        disabled={busyId === r.id}
                        onClick={() =>
                          (r.type === "exchange" ||
                            confirm(`Approve and refund ${order ? usd(order.total) : "the order"}?`)) &&
                          act(r.id, () => patchJSON(`/api/returns/${r.id}`, { action: "approve" }))
                        }
                        className="btn-ink rounded-full px-4 py-2 text-sm disabled:opacity-40"
                      >
                        {busyId === r.id ? "working…" : r.type === "return" ? "Approve & refund" : "Approve exchange"}
                      </button>
                      <button
                        disabled={busyId === r.id}
                        onClick={() => act(r.id, () => patchJSON(`/api/returns/${r.id}`, { action: "decline" }))}
                        className="btn-line rounded-full px-4 py-2 text-sm disabled:opacity-40"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ids that appeared after the first load, so new orders can be highlighted. */
function useFreshIds(ids: string[] | undefined) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = ids?.join(",");
  useEffect(() => {
    if (!ids) return;
    if (!seen.current) {
      seen.current = new Set(ids);
      return;
    }
    const added = ids.filter((id) => !seen.current!.has(id));
    if (!added.length) return;
    added.forEach((id) => seen.current!.add(id));
    setFresh((prev) => new Set([...prev, ...added]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return fresh;
}

function CountUp({ value, money }: { value: number; money?: boolean }) {
  return <RollingNumber to={value} mode="roll" trigger="load" duration={0.9} prefix={money ? "$" : ""} decimals={money ? 2 : 0} separator="," />;
}

/** One headline number on the seller dashboard. */
function Note({ label, value }: { label: string; value: React.ReactNode; color?: string; rotate?: number }) {
  return (
    <div className="card rounded-2xl p-4">
      <div className="eyebrow leading-tight">{label}</div>
      <div className="mt-2 font-display text-3xl tabular-nums leading-none">{value}</div>
    </div>
  );
}

function ListingPreview({ l }: { l: Listing }) {
  return (
    <div className="card flex gap-3 rounded-2xl p-2.5">
      <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-background font-display text-2xl text-ink/30">
        {l.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={l.image} alt="" className="h-full w-full object-cover" />
        ) : (
          l.title.charAt(0)
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-lg leading-tight">{l.title}</div>
        <div className="line-clamp-1 text-xs text-muted">{l.tagline}</div>
        <div className="mt-1 text-xs">
          <b>{usd(l.price)}</b>{" "}
          <span className="text-muted">
            · floor {usd(l.floorPrice)} · {l.stock} in stock
          </span>
        </div>
      </div>
      <Link href="/" className="self-center px-2 eyebrow text-brand hover:underline">
        see it →
      </Link>
    </div>
  );
}

/** How far below the tag the shop's AI may go when a buyer haggles. "Suggested" is what new listings get. */
const FLOOR_PRESETS = [
  { off: 0.05, label: "5% off", hint: "barely budge" },
  { off: 0.1, label: "10% off", hint: "a small deal" },
  { off: 0.15, label: "15% off", hint: "suggested" },
  { off: 0.25, label: "25% off", hint: "clear it out" },
];

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Price tag + lowest price in one place. Sellers rarely know what a "floor" is, so they pick how much of a
 * discount they're happy to give and the floor is worked out for them; a custom amount is still possible.
 */
function PriceEditor({
  listing,
  busy,
  onSave,
  onAsk,
}: {
  listing: Listing;
  busy: boolean;
  onSave: (price: number, floorPrice: number) => Promise<void>;
  onAsk: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [floor, setFloor] = useState("");

  function start() {
    setPrice(listing.price.toFixed(2));
    setFloor(listing.floorPrice.toFixed(2));
    setOpen(true);
  }

  const p = Number(price);
  const f = Number(floor);
  const priceOk = Number.isFinite(p) && p > 0;
  const floorOk = Number.isFinite(f) && f > 0 && f <= p;
  const changed = round2(p) !== listing.price || round2(f) !== listing.floorPrice;
  const activeOff = priceOk ? FLOOR_PRESETS.find((x) => round2(p * (1 - x.off)) === round2(f))?.off : undefined;

  function setPriceKeepingDiscount(next: string) {
    // Moving the tag moves the floor with it, so the chosen discount stays the same.
    const n = Number(next);
    if (priceOk && Number.isFinite(n) && n > 0) setFloor(round2(n * (f / p)).toFixed(2));
    setPrice(next);
  }

  if (!open) {
    return (
      <div className="flex items-center justify-between text-xs">
        <button onClick={start} className="text-brand underline-offset-4 hover:underline">
          change price
        </button>
        <span className="text-muted tabular-nums">
          {Math.round((1 - listing.floorPrice / listing.price) * 100)}% haggle room
        </span>
      </div>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!priceOk || !floorOk) return;
        await onSave(round2(p), round2(f));
        setOpen(false);
      }}
      className="animate-[fadeIn_.2s_ease-out_both] space-y-3 rounded-[12px] border border-line bg-surface p-3"
    >
      <label className="block">
        <span className="text-xs text-muted">Price tag</span>
        <div className="mt-1 flex items-center rounded-lg border border-line bg-paper px-2.5 focus-within:border-brand">
          <span className="text-muted">$</span>
          <input
            inputMode="decimal"
            value={price}
            onChange={(e) => setPriceKeepingDiscount(e.target.value)}
            className="w-full bg-transparent px-1 py-1.5 text-sm tabular-nums focus-visible:outline-none"
          />
        </div>
      </label>

      <div>
        <div className="text-xs text-muted">How much off will you take when someone haggles?</div>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          {FLOOR_PRESETS.map((x) => {
            const on = activeOff === x.off;
            return (
              <button
                type="button"
                key={x.off}
                disabled={!priceOk}
                onClick={() => setFloor(round2(p * (1 - x.off)).toFixed(2))}
                className={`rounded-lg border px-2 py-1.5 text-left transition-colors disabled:opacity-40 ${
                  on ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-line-strong"
                }`}
              >
                <div className="text-xs font-medium">{x.label}</div>
                <div className={`text-[11px] tabular-nums ${on ? "opacity-70" : "text-muted"}`}>
                  {priceOk ? `lowest ${usd(round2(p * (1 - x.off)))}` : "—"} · {x.hint}
                </div>
              </button>
            );
          })}
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          or exactly
          <span className="flex flex-1 items-center rounded-lg border border-line bg-paper px-2 focus-within:border-brand">
            $
            <input
              inputMode="decimal"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              aria-label="Lowest price"
              className="w-full bg-transparent px-1 py-1 text-sm text-ink tabular-nums focus-visible:outline-none"
            />
          </span>
        </label>
        {priceOk && !floorOk && <div className="mt-1 text-xs text-warn">Your lowest price can&apos;t be above the tag.</div>}
      </div>

      <div className="flex items-center gap-2">
        <button
          disabled={busy || !priceOk || !floorOk || !changed}
          className="btn-ink rounded-full px-4 py-1.5 text-xs disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-line rounded-full px-4 py-1.5 text-xs">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            onAsk();
            setOpen(false);
          }}
          className="ml-auto text-xs text-brand underline-offset-4 hover:underline"
        >
          Not sure? Ask the helper
        </button>
      </div>
    </form>
  );
}

/**
 * The "sell something" form: photo, a few words, price and lowest price. The shop helper does the rest:
 * it writes the title, description, category and tags, then puts the item on the shelf at exactly these prices.
 */
function NewListing({
  onSubmit,
  onCancel,
}: {
  onSubmit: (text: string, photo?: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [photo, setPhoto] = useState<string>();
  const [about, setAbout] = useState("");
  const [price, setPrice] = useState("");
  const [off, setOff] = useState<number | "custom">(0.15);
  const [floor, setFloor] = useState("");
  const [stock, setStock] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const p = Number(price);
  const priceOk = price.trim() !== "" && Number.isFinite(p) && p > 0;
  const lowest = off === "custom" ? Number(floor) : round2(p * (1 - off));
  const floorOk = !priceOk || (Number.isFinite(lowest) && lowest > 0 && lowest <= p);
  const qty = Math.max(1, Math.trunc(Number(stock)) || 1);

  async function pick(file?: File) {
    if (!file) return;
    try {
      setPhoto(await shrinkImage(file));
    } catch {
      setError("That photo couldn't be read. Try a JPG or PNG.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!about.trim()) return setError("Say a few words about it first.");
    if (price.trim() && !priceOk) return setError("The price tag should be a number, like 18 or 18.50.");
    if (!floorOk) return setError("Your lowest price can't be above the price tag.");
    const lines = [
      `Please list this: ${about.trim()}`,
      priceOk
        ? `Price $${round2(p).toFixed(2)}, lowest $${round2(lowest).toFixed(2)} when haggling, ${qty} in stock.`
        : `Not sure on price: suggest a fair one and set the lowest to 85% of it. ${qty} in stock.`,
      "(Write the title, description, category and tags from my notes and photo, keep these prices, and list it without asking first.)",
    ];
    setBusy(true);
    try {
      const sent = await onSubmit(lines.join("\n"), photo);
      if (!sent) setError("The helper is still busy with your last message. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  const field = "rounded-xl border border-line bg-paper focus-within:border-brand transition-colors";

  return (
    <form
      onSubmit={submit}
      aria-label="Sell something"
      className="card animate-[rise_.3s_ease-out_both] grid grid-cols-1 gap-5 rounded-[24px] p-5 sm:grid-cols-[180px_minmax(0,1fr)] sm:p-6"
    >
      <div className="sm:row-span-2">
        <div className="mb-1.5 text-sm font-medium">Photo</div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pick(e.dataTransfer.files?.[0]);
          }}
          className="group relative flex aspect-[4/3] w-full sm:aspect-square items-center justify-center overflow-hidden rounded-[16px] border border-dashed border-line-strong bg-surface text-muted transition-colors hover:border-brand hover:text-ink"
        >
          {photo ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo} alt="Your item" className="h-full w-full object-cover" />
              <span className="absolute bottom-2 rounded-full bg-paper/90 px-2.5 py-1 text-xs text-ink opacity-0 transition-opacity group-hover:opacity-100">
                Change photo
              </span>
            </>
          ) : (
            <span className="flex flex-col items-center gap-2 px-3 text-center text-xs">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              Add a photo
              <span className="opacity-70">tap or drop one here</span>
            </span>
          )}
        </button>
      </div>

      <div className="space-y-4">
        <div>
          <div className="eyebrow text-brand">sell something</div>
          <h2 className="font-display text-2xl">What are you selling?</h2>
        </div>
        <label className="block">
          <span className="text-sm font-medium">A few words about it</span>
          <textarea
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            rows={3}
            maxLength={600}
            placeholder="e.g. Hand-knitted wool beanie, mustard yellow, fits most adults. Made it this winter."
            className={`${field} mt-1.5 block w-full resize-none px-3 py-2.5 text-sm placeholder:text-muted focus-visible:outline-none`}
          />
          <span className="mt-1 block text-xs text-muted">Don&apos;t worry about wording. The helper writes the title and description.</span>
        </label>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-3">
          <label className="block">
            <span className="text-sm font-medium">Price tag</span>
            <span className={`${field} mt-1.5 flex items-center px-3`}>
              <span className="text-muted">$</span>
              <input
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="leave empty for a suggestion"
                className="w-full bg-transparent px-1 py-2.5 text-sm tabular-nums placeholder:text-muted focus-visible:outline-none"
              />
            </span>
          </label>
          <label className="block">
            <span className="text-sm font-medium">How many</span>
            <input
              inputMode="numeric"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className={`${field} mt-1.5 block w-full px-3 py-2.5 text-sm tabular-nums focus-visible:outline-none`}
            />
          </label>
        </div>

        <div>
          <div className="text-sm font-medium">Lowest price when someone haggles</div>
          <div className="mt-0.5 text-xs text-muted">
            Shoppers can make offers. The shop&apos;s AI will never sell below this.
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {[...FLOOR_PRESETS.map((x) => ({ key: x.off as number | "custom", label: x.label, hint: x.hint })), { key: "custom" as const, label: "My own", hint: "type it" }].map(
              (x) => {
                const on = off === x.key;
                const amount = x.key === "custom" ? null : priceOk ? usd(round2(p * (1 - x.key))) : null;
                return (
                  <button
                    type="button"
                    key={String(x.key)}
                    onClick={() => {
                      setOff(x.key);
                      if (x.key === "custom" && priceOk && !floor) setFloor(round2(p * 0.85).toFixed(2));
                    }}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      on ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-line-strong"
                    }`}
                  >
                    <div className="text-xs font-medium">{x.label}</div>
                    <div className={`text-[11px] tabular-nums ${on ? "opacity-70" : "text-muted"}`}>{amount ?? x.hint}</div>
                  </button>
                );
              },
            )}
          </div>
          {off === "custom" && (
            <label className={`${field} mt-2 flex items-center px-3`}>
              <span className="text-muted">$</span>
              <input
                inputMode="decimal"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                aria-label="Lowest price"
                placeholder="lowest you'll take"
                className="w-full bg-transparent px-1 py-2 text-sm tabular-nums placeholder:text-muted focus-visible:outline-none"
              />
            </label>
          )}
          <div className="mt-2 text-xs text-muted tabular-nums">
            {priceOk && floorOk
              ? `Tagged ${usd(round2(p))}, and the AI can come down to ${usd(round2(lowest))}.`
              : !priceOk
                ? "Add a price tag to see the numbers, or leave it empty and the helper will suggest one."
                : "Your lowest price can't be above the price tag."}
          </div>
        </div>

        {error && <div className="text-sm text-warn">{error}</div>}

        <div className="flex flex-wrap items-center gap-2">
          <button disabled={busy} className="btn-ink rounded-full px-5 py-2.5 text-sm disabled:opacity-50">
            {busy ? "Writing it up…" : "Put it on the shelf"}
          </button>
          <button type="button" onClick={onCancel} className="btn-line rounded-full px-4 py-2.5 text-sm">
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

function SmallButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="btn-line flex h-7 w-7 items-center justify-center rounded-full text-sm disabled:opacity-30"
    >
      {label}
    </button>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="col-span-full rounded-[20px] border border-dashed border-line-strong p-10 text-center">
      <div className="font-display text-3xl">{title}</div>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{text}</p>
    </div>
  );
}

function PasscodeGate({ name, onUnlock, onBack }: { name: string; onUnlock: (passcode: string) => void; onBack: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/seller/dashboard", {
      headers: { "x-seller-name": encodeURIComponent(name), "x-seller-passcode": value },
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) onUnlock(value);
    else setError("That's not it. Check the passcode and try again.");
  }

  return (
    <div className="mx-auto max-w-md pt-10">
      <form onSubmit={submit} className="card rounded-[24px] p-8">
        <div className="eyebrow text-brand">staff only, mostly</div>
        <h1 className="font-display text-5xl leading-none">The back room</h1>
        <p className="mt-3 text-sm text-muted">
          &ldquo;{name}&rdquo; is the house account that runs the starter shelf, so it needs the seller passcode. Judges:
          it&apos;s in the project description.
        </p>
        <input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Seller passcode"
          autoFocus
          className="mt-6 w-full rounded-xl border border-line bg-paper px-4 py-3 text-sm outline-none focus:bg-paper"
        />
        {error && <p className="mt-2 text-sm text-warn">{error}</p>}
        <button disabled={busy || !value} className="btn-ink mt-4 w-full rounded-full py-3 text-sm font-semibold disabled:opacity-40">
          {busy ? "Checking…" : "Open the back room"}
        </button>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 block w-full text-center text-sm text-muted underline decoration-dotted underline-offset-4"
        >
          ← sell under a different name
        </button>
      </form>
    </div>
  );
}

/** First visit to the seller studio: ask who's selling. The name goes on every listing, for everyone to see. */
function NameGate({ onSave }: { onSave: (name: string) => void }) {
  const [value, setValue] = useState("");
  const clean = value.replace(/\s+/g, " ").trim();
  return (
    <div className="mx-auto max-w-md pt-10">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) onSave(clean);
        }}
        className="card rounded-[24px] p-8"
      >
        <div className="eyebrow text-brand">pull up a stool</div>
        <h1 className="font-display text-5xl leading-none">Who&apos;s selling?</h1>
        <p className="mt-3 text-sm text-muted">
          Koolcart is a shared market: anyone can sell here. Your name goes on everything you list, so shoppers know who
          made it, and only you can edit or refund your things.
        </p>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Your name or shop name"
          maxLength={40}
          autoFocus
          className="mt-6 w-full rounded-xl border border-line bg-paper px-4 py-3 text-sm outline-none focus:bg-paper"
        />
        <button disabled={!clean} className="btn-ink mt-4 w-full rounded-full py-3 text-sm font-semibold disabled:opacity-40">
          Start selling
        </button>
        <p className="mt-3 text-center text-xs text-muted">Visible to everyone who visits the shop.</p>
        <Link href="/" className="mt-3 block text-center text-sm text-muted underline decoration-dotted underline-offset-4">
          ← back to the shop
        </Link>
      </form>
    </div>
  );
}

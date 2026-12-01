"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { rememberOrder } from "@/lib/my-orders";
import { burst } from "./celebrate";
import { Mira } from "./Mira";

type Paid = { id: string; total: number; payerName?: string; payment?: { utr?: string; upiId?: string } };

/** What's being paid for, for the receipt side of the checkout. */
export type CheckoutLine = { title: string; image?: string; qty: number; price: number; listPrice?: number };

const usd = (n: number) => `$${n.toFixed(2)}`;
const STEPS = ["Checking your PIN", "Talking to the bank", "Confirming with Koolcart"];

/**
 * KoolUPI checkout: a "Pay with KoolUPI" button that opens the checkout screen, with your order as a receipt on one
 * side and a UPI-app style PIN pad on the other. Any 4-digit PIN works (it's a model; the PIN is never stored).
 */
export function KoolUpiCheckout({
  amount,
  orderId,
  createOrder,
  onPaid,
  items,
}: {
  amount: number;
  orderId?: string;
  createOrder?: () => Promise<string>;
  onPaid?: (order: Paid) => void;
  items?: CheckoutLine[];
}) {
  const [open, setOpen] = useState(false);
  const [paid, setPaid] = useState<Paid>();

  if (paid && !open) {
    return (
      <div className="flex items-center gap-2 border border-line bg-tint-green px-3 py-2.5 text-sm font-medium">
        <span className="flex h-5 w-5 items-center justify-center bg-ok text-[11px] text-paper">✓</span>
        Paid {usd(paid.total)} with KoolUPI
        <Link href="/orders" className="ml-auto text-xs underline underline-offset-4">
          Your orders
        </Link>
      </div>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ink flex h-12 w-full items-center justify-center gap-2 text-sm">
        <UpiMark />
        Pay {usd(amount)} with KoolUPI
      </button>
      <p className="mt-1.5 text-center text-[11px] text-muted">Demo payment: no real money, any 4-digit PIN works.</p>
      {/* Rendered at the top of the page, so it isn't trapped inside the product popup or cart that opened it. */}
      {open &&
        createPortal(
        <PaySheet
          amount={amount}
          items={items}
          orderId={orderId}
          createOrder={createOrder}
          onClose={() => setOpen(false)}
          onPaid={(o) => setPaid(o)}
          onDone={(o) => {
            setOpen(false);
            onPaid?.(o);
          }}
        />,
          document.body,
        )}
    </>
  );
}

function PaySheet({
  amount,
  items = [],
  orderId,
  createOrder,
  onClose,
  onPaid,
  onDone,
}: {
  amount: number;
  items?: CheckoutLine[];
  orderId?: string;
  createOrder?: () => Promise<string>;
  onClose: () => void;
  onPaid: (order: Paid) => void;
  onDone: (order: Paid) => void;
}) {
  const [upiId, setUpiId] = useState("you@koolupi");
  const [editingId, setEditingId] = useState(false);
  const [pin, setPin] = useState("");
  const [stage, setStage] = useState<"pin" | "processing" | "done">("pin");
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Paid>();
  const stamp = useRef<HTMLDivElement>(null);

  const listTotal = items.reduce((s, l) => s + (l.listPrice ?? l.price) * l.qty, 0);
  const saved = Math.max(0, listTotal - amount);

  const press = (d: string) => {
    setError("");
    setPin((p) => (p.length < 4 ? p + d : p));
  };
  const back = () => setPin((p) => p.slice(0, -1));

  // While paying, the steps tick off one by one.
  useEffect(() => {
    if (stage !== "processing") return;
    const t = setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 480);
    return () => clearInterval(t);
  }, [stage]);

  // The "Paid" stamp lands on the receipt with a burst of confetti.
  useEffect(() => {
    if (stage !== "done" || !stamp.current) return;
    const el = stamp.current;
    const t = setTimeout(() => burst(el, 48), 380);
    return () => clearTimeout(t);
  }, [stage]);

  async function submit() {
    if (stage !== "pin") return;
    if (pin.length !== 4) return setError("Enter all 4 digits.");
    setStage("processing");
    setStep(0);
    try {
      const id = orderId ?? (await createOrder?.());
      if (!id) throw new Error("Couldn't start the order");
      // A short pause, like a real UPI app talking to the bank.
      const [res] = await Promise.all([
        fetch(`/api/checkout/${id}/pay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin, upiId }),
        }),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Payment failed");
      // Saved to "Your orders" straight away; the page is told (and the cart emptied) when this screen closes, so the
      // success moment isn't cut short.
      rememberOrder(data.order.id);
      setResult(data.order);
      setStage("done");
      onPaid(data.order);
    } catch (e) {
      setError((e as Error).message);
      setPin("");
      setStage("pin");
    }
  }

  const close = () => (stage === "done" && result ? onDone(result) : stage === "pin" && onClose());

  // Keyboard support: digits, Backspace, Enter, Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (stage !== "pin" || editingId) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") back();
      else if (e.key === "Enter") submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const done = stage === "done" && result;

  return (
    <div
      className="fixed inset-0 z-50 flex animate-[fadeIn_.2s_ease-out] items-end justify-center bg-black/60 backdrop-blur-[3px] sm:items-center sm:p-6"
      onClick={close}
      role="dialog"
      aria-modal
      aria-label="Checkout"
    >
      <div
        className="grid max-h-[94vh] w-full max-w-4xl md:min-h-[min(34rem,94vh)] animate-[rise_.35s_cubic-bezier(0.2,0,0,1)] overflow-y-auto border border-line bg-paper md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] md:overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* The receipt: what you're buying, on kraft paper. */}
        <section className="relative flex flex-col bg-kraft p-6 text-ink sm:p-8 dark:border-r dark:border-line">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-3xl leading-none">Your order</h2>
            <span className="text-xs text-muted">{new Date().toLocaleDateString(undefined, { day: "numeric", month: "long" })}</span>
          </div>

          <ul className="mt-6 max-h-[38vh] space-y-3 overflow-y-auto border-y border-[var(--kraft-line)] py-4 md:max-h-none md:flex-1">
            {items.length === 0 && (
              <li className="text-sm text-muted">Everything in your cart from Koolcart&apos;s makers.</li>
            )}
            {items.map((l, i) => (
              <li
                key={i}
                className="flex animate-[haggleIn_.45s_cubic-bezier(0.2,0,0,1)_both] items-center gap-3"
                style={{ animationDelay: `${120 + i * 90}ms` }}
              >
                <span className="h-12 w-12 shrink-0 overflow-hidden bg-paper ring-1 ring-black/10">
                  {l.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.image} alt="" className="h-full w-full object-cover" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{l.title}</span>
                  <span className="text-xs text-muted">
                    {l.qty > 1 ? `${l.qty} × ${usd(l.price)}` : "1 piece"}
                    {l.listPrice && l.listPrice > l.price && <span className="ml-2 text-brand">haggled</span>}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  {l.listPrice && l.listPrice > l.price && (
                    <span className="block text-xs text-muted line-through">{usd(l.listPrice * l.qty)}</span>
                  )}
                  <span className="font-display text-lg tabular-nums">{usd(l.price * l.qty)}</span>
                </span>
              </li>
            ))}
          </ul>

          <dl className="mt-4 space-y-1.5 text-sm">
            {saved > 0.004 && (
              <div className="flex justify-between text-brand">
                <dt>Saved by haggling</dt>
                <dd className="tabular-nums">−{usd(saved)}</dd>
              </div>
            )}
            <div className="flex justify-between text-muted">
              <dt>Delivery</dt>
              <dd>Free</dd>
            </div>
            <div className="flex items-baseline justify-between border-t border-[var(--kraft-line)] pt-3">
              <dt className="text-sm">Total</dt>
              <dd className="font-display text-4xl tabular-nums">{usd(amount)}</dd>
            </div>
          </dl>

          <div className="mt-6 flex items-center gap-3 text-sm">
            <Mira size={40} mood={done ? "pleased" : stage === "processing" ? "thinking" : "idle"} />
            <span className="text-muted">
              {done
                ? "Thank you! I'll pack it up and send it on its way."
                : stage === "processing"
                  ? "Hold on, just checking with the bank…"
                  : "Lovely choice. I'll pack it with care."}
            </span>
          </div>

          {done && (
            <div
              ref={stamp}
              className="haggle-stamp pointer-events-none absolute bottom-24 right-6 border-[3px] border-brand bg-kraft/80 px-4 py-1.5 font-display text-4xl text-brand sm:right-8"
              style={{ animationDelay: "250ms" }}
              aria-hidden
            >
              Paid
            </div>
          )}
        </section>

        {/* The pay side: KoolUPI. On phones it comes first, so the keypad is on screen straight away. */}
        <section className="order-first flex flex-col p-6 sm:p-8 md:order-none">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              <UpiMark /> KoolUPI
            </div>
            {!done && stage === "pin" && (
              <button onClick={onClose} className="link-draw text-xs text-muted hover:text-ink" aria-label="Cancel payment">
                Cancel
              </button>
            )}
          </div>

          {done ? (
            <div className="flex flex-1 flex-col justify-center py-8">
              <div className="flex h-14 w-14 animate-[beam_.5s_cubic-bezier(0.3,1.5,0.5,1)] items-center justify-center bg-ok text-2xl text-paper">✓</div>
              <h3 className="mt-5 font-display text-4xl leading-none">Payment done.</h3>
              <p className="mt-2 text-sm text-muted">{usd(result.total)} paid to Koolcart. A copy is in your orders.</p>
              <dl className="mt-6 space-y-1.5 border-y border-line py-4 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Order</dt>
                  <dd className="tabular-nums">{result.id}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">UPI reference</dt>
                  <dd className="tabular-nums">{result.payment?.utr}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Paid from</dt>
                  <dd>{result.payment?.upiId}</dd>
                </div>
              </dl>
              <div className="mt-6 grid grid-cols-2 gap-2">
                <Link href="/orders" onClick={() => onDone(result)} className="btn-ink py-3 text-center text-sm">
                  See your orders
                </Link>
                <button onClick={() => onDone(result)} className="btn-line py-3 text-sm">
                  Keep shopping
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-6">
                <div className="text-xs text-muted">Paying Koolcart</div>
                <div className="font-display text-5xl leading-tight tabular-nums">{usd(amount)}</div>
                <div className="mt-1 text-xs text-muted">
                  from{" "}
                  {editingId ? (
                    <input
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      onBlur={() => setEditingId(false)}
                      onKeyDown={(e) => e.key === "Enter" && setEditingId(false)}
                      autoFocus
                      aria-label="Your UPI ID"
                      className="w-40 border-b border-ink bg-transparent text-foreground outline-none"
                    />
                  ) : (
                    <button onClick={() => setEditingId(true)} className="text-foreground underline decoration-dotted underline-offset-4">
                      {upiId}
                    </button>
                  )}
                </div>
              </div>

              {stage === "processing" ? (
                <ol className="mt-8 flex-1 space-y-3" aria-live="polite">
                  {STEPS.map((s, i) => (
                    <li key={s} className={`flex items-center gap-3 text-sm transition-opacity ${i <= step ? "opacity-100" : "opacity-35"}`}>
                      <span
                        className={`flex h-5 w-5 items-center justify-center border text-[11px] ${
                          i < step ? "border-ok bg-ok text-paper" : i === step ? "border-ink" : "border-line-strong"
                        }`}
                      >
                        {i < step ? "✓" : i === step ? <span className="h-1.5 w-1.5 animate-ping rounded-full bg-ink" /> : ""}
                      </span>
                      {s}
                    </li>
                  ))}
                </ol>
              ) : (
                <>
                  <div className="mt-7 text-sm">Enter your 4-digit UPI PIN</div>
                  <div className="mt-3 grid grid-cols-4 gap-2" aria-live="polite" aria-label={`${pin.length} of 4 digits entered`}>
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        className={`flex h-14 items-center justify-center border text-2xl transition-colors ${
                          i < pin.length ? "border-ink" : i === pin.length ? "border-ink/60" : "border-line-strong"
                        } ${error ? "animate-[shake_.35s]" : ""}`}
                      >
                        {i < pin.length && <span className="h-3 w-3 animate-[beam_.25s_cubic-bezier(0.3,1.5,0.5,1)] rounded-full bg-ink" />}
                      </span>
                    ))}
                  </div>
                  <div className="mt-2 h-4 text-xs text-warn">{error}</div>

                  <div className="mt-2 grid grid-cols-3 border-l border-t border-line" aria-label="PIN keypad">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((d, i) =>
                      d === "" ? (
                        <span key={i} className="border-b border-r border-line" />
                      ) : (
                        <button
                          key={i}
                          type="button"
                          onClick={() => (d === "⌫" ? back() : press(d))}
                          aria-label={d === "⌫" ? "Delete" : d}
                          className="h-12 border-b border-r border-line text-lg transition-colors hover:bg-surface-strong active:bg-ink active:text-paper"
                        >
                          {d}
                        </button>
                      ),
                    )}
                  </div>
                  <button
                    onClick={submit}
                    disabled={pin.length !== 4}
                    className="btn-ink mt-4 h-12 w-full text-sm disabled:opacity-35"
                  >
                    Pay {usd(amount)}
                  </button>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    A demo: any 4 digits work and nothing is charged. Don&apos;t use your real UPI PIN.
                  </p>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** A small arrow mark in the spirit of UPI's logo. */
function UpiMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path d="M7 3l6 9-6 9" fill="none" stroke="#2f4bff" strokeWidth="3" strokeLinejoin="round" />
      <path d="M12 3l6 9-6 9" fill="none" stroke="#0b8a4c" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
}

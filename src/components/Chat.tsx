"use client";

import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

export type Step = { tool: string; input: Record<string, unknown>; output: string; error: boolean };

export type Turn = {
  role: "user" | "assistant";
  text: string;
  image?: string;
  /** Tool calls the agent made for this reply. UI-only. */
  steps?: Step[];
  /** UI-only extras rendered under an assistant turn (e.g. a pay button). Not sent to the server. */
  extra?: ReactNode;
  /** UI-only: the face the shopkeeper made with this reply. */
  mood?: Mood;
};

/** How the shopkeeper looks: listening, working something out, pleased (a deal), weighing a counter, or sorry. */
export type Mood = "idle" | "thinking" | "pleased" | "hmm" | "sorry";

/** Lets the page push a message into the chat (e.g. from a product card button). */
/** send() resolves true once the reply is in, or false if the chat was busy or the message was empty. */
export type ChatHandle = { send: (text: string, image?: string) => Promise<boolean> };

/** Downscale a photo in the browser so it's cheap to send to the model and store. */
export async function shrinkImage(file: File, max = 1024): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => loadImage(file));
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

/** Fallback for formats createImageBitmap can't decode everywhere (SVG, some HEIC/AVIF builds). */
async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.width) Object.assign(img, { width: 640, height: 640 });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const money = (v: unknown) => (typeof v === "number" ? `$${v.toFixed(2)}` : "");

/** Plain-language note for each thing the assistant did. `paypal` marks calls that touch payments. */
function describe(step: Step): { label: string; paypal?: boolean } {
  const i = step.input ?? {};
  switch (step.tool) {
    case "search_catalog":
      return { label: i.query ? `looked for “${i.query}”` : "checked the shelves" };
    case "get_product":
      return { label: "read the label" };
    case "evaluate_offer": {
      let verdict = "";
      try {
        const v = JSON.parse(step.output);
        verdict =
          v.verdict === "accept" ? `: yes at ${money(v.price)}` : v.verdict === "counter" ? `: countered ${money(v.counter)}` : ": no";
      } catch {}
      return { label: `asked the owner about ${money(i.offeredUnitPrice)}${verdict}` };
    }
    case "add_to_cart":
      return { label: step.error ? "couldn't add it to your cart" : "put it in your cart", paypal: true };
    case "check_order_status":
      return { label: "checked the order", paypal: true };
    case "get_shop_overview":
      return { label: "looked over the books" };
    case "create_listing":
      return { label: `put “${i.title}” on the shelf`, paypal: true };
    case "update_listing":
      return { label: "touched up a listing" };
    case "delete_listing":
      return { label: "took a listing down" };
    case "list_orders":
      return { label: "flipped through orders" };
    case "refund_order":
      return {
        label: step.error ? "refund didn't go through" : `refunded${i.amount ? ` ${money(i.amount)}` : ""}`,
        paypal: true,
      };
    case "set_shop_name":
      return { label: `renamed the shop “${i.name}”` };
    default:
      return { label: step.tool };
  }
}

/** A handwritten margin note of what the assistant did before replying. */
function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-x-3 gap-y-0.5 eyebrow text-[17px] leading-snug text-muted">
      {steps.map((s, i) => {
        const { label, paypal } = describe(s);
        return (
          <span
            key={i}
            className={`animate-[fadeIn_.4s_ease-out_both] ${s.error ? "text-warn" : paypal ? "text-brand" : ""}`}
            style={{ animationDelay: `${i * 110}ms` }}
          >
            ✓ {label}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The shopkeeper's face: a small drawn character whose eyes and mouth follow the conversation. It blinks now and
 * then, looks up while it thinks, beams at a deal and purses its lips over a counter-offer.
 */
export function Face({ size = 36, mood = "idle" }: { size?: number; mood?: Mood }) {
  const mouth = {
    idle: "M14 25.5 Q20 29.5 26 25.5",
    thinking: "M17 26.5 H23",
    pleased: "M12.5 24 Q20 32 27.5 24",
    hmm: "M14.5 26.5 Q17.25 24.5 20 26.5 T25.5 26.5",
    sorry: "M15 27.5 Q20 24.5 25 27.5",
  }[mood];
  const look = mood === "thinking" ? "translate(1.5 -2)" : undefined;
  return (
    <span
      className={`inline-flex shrink-0 ${mood === "thinking" ? "animate-[ponder_1.6s_ease-in-out_infinite]" : ""} ${
        mood === "pleased" ? "animate-[beam_.5s_cubic-bezier(0.3,1.5,0.5,1)]" : ""
      }`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 40 40" width={size} height={size}>
        <circle cx="20" cy="20" r="20" className="fill-accent" />
        {mood === "pleased" ? (
          <g className="stroke-on-accent" strokeWidth="2.2" strokeLinecap="round" fill="none">
            <path d="M11.5 18 Q14.5 14.5 17.5 18" />
            <path d="M22.5 18 Q25.5 14.5 28.5 18" />
          </g>
        ) : (
          <g transform={look} className="fill-on-accent">
            <g className="animate-[blink_5s_infinite] [transform-box:fill-box] [transform-origin:center]">
              <ellipse cx="14.5" cy="17" rx="2.2" ry="2.8" />
              <ellipse cx="25.5" cy="17" rx="2.2" ry="2.8" />
            </g>
          </g>
        )}
        {mood === "hmm" && <path d="M22.5 11.5 L28.5 10.5" className="stroke-on-accent" strokeWidth="1.8" strokeLinecap="round" />}
        <path d={mouth} className="stroke-on-accent" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      </svg>
    </span>
  );
}

export function Chat({
  title,
  subtitle,
  intro,
  suggestions,
  allowImages,
  busyLabel = () => "typing…",
  send,
  ref,
  className = "",
}: {
  title: string;
  subtitle?: string;
  intro: string;
  suggestions: string[];
  allowImages?: boolean;
  /** What to show while waiting for a reply, given the message just sent. */
  busyLabel?: (sent: string) => string;
  /** Called with the full history; returns the assistant reply, its steps, optional UI extras and a mood. */
  send: (history: Turn[]) => Promise<{ text: string; steps?: Step[]; extra?: ReactNode; mood?: Mood }>;
  ref?: Ref<ChatHandle>;
  className?: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([{ role: "assistant", text: intro }]);
  const [input, setInput] = useState("");
  const [image, setImage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  async function submit(text: string, photo = image) {
    if ((!text.trim() && !photo) || busy) return false;
    const next: Turn[] = [...turns, { role: "user", text: text.trim(), image: photo }];
    setTurns(next);
    setInput("");
    setImage(undefined);
    setBusy(true);
    try {
      const reply = await send(next);
      setTurns([...next, { role: "assistant", text: reply.text, steps: reply.steps, extra: reply.extra, mood: reply.mood }]);
    } catch (e) {
      setTurns([...next, { role: "assistant", text: `⚠️ ${(e as Error).message}`, mood: "sorry" }]);
    } finally {
      setBusy(false);
    }
    return true;
  }

  useImperativeHandle(ref, () => ({ send: (text, photo) => submit(text, photo ?? image) }));

  const lastSent = [...turns].reverse().find((t) => t.role === "user")?.text ?? "";
  const mood: Mood = busy ? "thinking" : ([...turns].reverse().find((t) => t.role === "assistant")?.mood ?? "idle");

  return (
    <section className={`card flex flex-col overflow-hidden rounded-[24px] ${className}`}>
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <Face size={44} mood={mood} />
        <div className="min-w-0">
          <div className="font-display text-2xl leading-none">{title}</div>
          {subtitle && <div className="mt-1 truncate text-xs text-muted">{subtitle}</div>}
        </div>
      </div>

      <div ref={scroller} className="scrollbar-none flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {turns.map((t, i) =>
          t.role === "user" ? (
            <div key={i} className="flex animate-[rise_.35s_ease-out_both] justify-end">
              <div className="max-w-[85%] rounded-[18px] rounded-br-md bg-accent px-4 py-2.5 text-sm text-on-accent">
                {t.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={t.image} alt="" className="mb-2 max-h-44 rounded-xl" />
                )}
                <div className="whitespace-pre-wrap">{t.text}</div>
              </div>
            </div>
          ) : (
            <div key={i} className="flex animate-[rise_.4s_ease-out_both] gap-3">
              <Face size={26} mood={t.mood} />
              <div className="min-w-0 flex-1 pt-0.5 text-[14px] leading-relaxed">
                {t.steps && <Steps steps={t.steps} />}
                <div className="whitespace-pre-wrap text-foreground">{t.text}</div>
                {t.extra && <div className="mt-3">{t.extra}</div>}
              </div>
            </div>
          ),
        )}
        {busy && (
          <div className="flex items-center gap-3 text-sm text-muted" aria-live="polite">
            <Face size={26} mood="thinking" />
            <span>{busyLabel(lastSent)}</span>
            <span className="flex gap-1" aria-hidden>
              {[0, 1, 2].map((d) => (
                <span
                  key={d}
                  className="h-1 w-1 animate-bounce rounded-full bg-muted"
                  style={{ animationDelay: `${d * 140}ms` }}
                />
              ))}
            </span>
          </div>
        )}
      </div>

      {turns.length <= 1 && (
        <div className="scrollbar-none flex gap-2 overflow-x-auto px-5 pb-3">
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() => submit(s)}
              className="shrink-0 rounded-full border border-line bg-paper px-3 py-1.5 text-xs font-bold transition hover:bg-surface-strong"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        className="p-3 pt-0"
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-[20px] border border-line bg-paper p-1.5">
          {allowImages && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setImage(await shrinkImage(f).catch(() => undefined));
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                title="Attach a product photo"
                onClick={() => fileInput.current?.click()}
                className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-paper text-muted transition hover:border-line-strong hover:text-ink"
              >
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={image} alt="attached" className="h-full w-full object-cover" />
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                    <circle cx="12" cy="13" r="4" />
                  </svg>
                )}
              </button>
            </>
          )}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(input);
              }
            }}
            rows={1}
            placeholder={busy ? "one sec…" : "Write a message…"}
            className="max-h-32 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted"
          />
          <button
            aria-label="Send"
            disabled={busy || (!input.trim() && !image)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition hover: active:scale-95 disabled:bg-surface-strong disabled:text-muted"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
      </form>
    </section>
  );
}

/** Strip UI-only fields before posting history to the server. */
export const wire = (turns: Turn[]) => turns.map(({ role, text, image }) => ({ role, text, image }));

export async function postJSON<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

/** Poll an endpoint so the page stays live while another tab sells or lists things. */
export function useLive<T>(url: string, intervalMs = 4000, headers: Record<string, string> = {}) {
  const [data, setData] = useState<T>();
  const [tick, setTick] = useState(0);
  const headerKey = JSON.stringify(headers);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(url, { headers: JSON.parse(headerKey) })
        .then((r) => r.json())
        .then((d) => alive && setData(d))
        .catch(() => {});
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [url, intervalMs, tick, headerKey]);
  return { data, refresh: () => setTick((t) => t + 1) };
}

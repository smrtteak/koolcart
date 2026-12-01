"use client";

/**
 * How Mira looks and what she's doing with her hands: waving hello, leaning in while you type, scratching her head
 * while she thinks, cheering a deal, hand on chin over a counter-offer, or sorry.
 */
export type Mood = "idle" | "wave" | "listening" | "thinking" | "pleased" | "hmm" | "sorry";

const INK = "#1f1b16";
const SLEEVE = "#f5efe4";
const SKIN = "#e2a780";

/** An arm drawn like the product pictures: an ink outline with the sleeve colour inside, ending in a hand. */
function Arm({ d, hand }: { d: string; hand: [number, number] }) {
  return (
    <>
      <path d={d} fill="none" stroke={INK} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={SLEEVE} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={hand[0]} cy={hand[1]} r="6.5" fill={SKIN} stroke={INK} strokeWidth="3.5" />
    </>
  );
}

/** A small four-point sparkle, for a deal. */
function Sparkle({ x, y, delay }: { x: number; y: number; delay: string }) {
  return (
    <path
      d={`M${x} ${y - 7} L${x + 2} ${y - 2} L${x + 7} ${y} L${x + 2} ${y + 2} L${x} ${y + 7} L${x - 2} ${y + 2} L${x - 7} ${y} L${x - 2} ${y - 2} Z`}
      fill="#f2b83a"
      stroke={INK}
      strokeWidth="1.5"
      strokeLinejoin="round"
      className="animate-[twinkle_.9s_ease-in-out_3_both]"
      style={{ animationDelay: delay, transformBox: "fill-box", transformOrigin: "center" }}
    />
  );
}

/**
 * Mira, the shop's AI shopkeeper, drawn in the same ink-and-flat-colour style as the product pictures: a stallholder
 * in a clay apron with a price tag clipped to the strap. Her face and hands follow the conversation.
 */
export function Mira({ size = 40, mood = "idle", className = "" }: { size?: number; mood?: Mood; className?: string }) {
  const mouth = {
    idle: "M52 74 Q60 80 68 74",
    wave: "M50 72 Q60 84 70 72 Z",
    listening: "M56 75 Q60 79 64 75",
    thinking: "M55 76 H65",
    pleased: "M49 71 Q60 85 71 71 Z",
    hmm: "M52 76 Q56 73 60 76 T68 75",
    sorry: "M53 78 Q60 72 67 78",
  }[mood];
  const open = mood === "pleased" || mood === "wave";
  const look = mood === "thinking" ? "translate(2 -3)" : "";
  const wide = mood === "listening";
  return (
    <span
      className={`relative inline-flex shrink-0 overflow-hidden bg-[#e8d9b8] ring-1 ring-black/10 dark:ring-white/10 ${
        mood === "pleased" ? "animate-[beam_.5s_cubic-bezier(0.3,1.5,0.5,1)]" : ""
      } ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 120 120" width={size} height={size}>
        <circle cx="98" cy="22" r="14" fill="#f2b83a" opacity=".5" />
        {/* Leaning in while you type: the whole figure tips a little towards you. */}
        <g
          className="transition-transform duration-500 ease-[cubic-bezier(0.2,0,0,1)]"
          style={{ transformBox: "view-box", transformOrigin: "60px 120px", transform: wide ? "rotate(-4deg) translateY(-2px)" : "none" }}
        >
          <g stroke={INK} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
            {/* shoulders, shirt and apron */}
            <path d="M14 124 Q16 96 42 92 L78 92 Q104 96 106 124 Z" fill={SLEEVE} />
            <path d="M38 124 L42 100 Q60 108 78 100 L82 124 Z" fill="#b0532f" />
            <path d="M44 100 L48 92 M76 100 L72 92" fill="none" />
            {/* price tag clipped to the apron strap */}
            <path d="M78 104 L92 104 L96 110 L92 116 L78 116 Z" fill="#e8d9b8" strokeWidth="3" />
            <circle cx="92" cy="110" r="1.6" fill={INK} stroke="none" />
            {/* neck and face */}
            <path d="M52 84 L52 94 Q60 98 68 94 L68 84" fill="#d99a72" />
            <ellipse cx="60" cy="62" rx="25" ry="27" fill={SKIN} />
            {/* hair, with a bun and a clay headscarf */}
            <path d="M35 62 Q33 34 60 33 Q87 34 85 62 Q82 46 70 43 Q58 50 42 47 Q37 52 35 62 Z" fill="#3a2a20" />
            <circle cx="60" cy="24" r="10" fill="#3a2a20" />
            <path d="M37 48 Q60 36 83 48" fill="none" stroke="#b0532f" strokeWidth="7" />
            <path d="M37 48 Q60 36 83 48" fill="none" strokeWidth="2" opacity=".35" />
          </g>
          {/* cheeks */}
          <circle cx="45" cy="72" r="5" fill="#e0706a" opacity={open ? 0.55 : 0.3} />
          <circle cx="75" cy="72" r="5" fill="#e0706a" opacity={open ? 0.55 : 0.3} />
          {/* eyes and brows */}
          {open ? (
            <g stroke={INK} strokeWidth="3.5" strokeLinecap="round" fill="none">
              <path d="M44 62 Q49 56 54 62" />
              <path d="M66 62 Q71 56 76 62" />
            </g>
          ) : (
            <g transform={look}>
              <g className="animate-[blink_5s_infinite] [transform-box:fill-box] [transform-origin:center]" fill={INK}>
                <ellipse cx="49" cy="62" rx={wide ? 3.6 : 3.2} ry={wide ? 4.8 : 4} />
                <ellipse cx="71" cy="62" rx={wide ? 3.6 : 3.2} ry={wide ? 4.8 : 4} />
              </g>
            </g>
          )}
          <g stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none">
            <path d={mood === "sorry" ? "M43 53 Q48 51 54 54" : wide ? "M43 52 Q48 47 54 50" : "M43 54 Q48 50 54 53"} />
            <path
              d={
                mood === "hmm" || mood === "thinking"
                  ? "M66 50 Q71 45 77 49"
                  : mood === "sorry"
                    ? "M66 54 Q72 51 77 53"
                    : wide
                      ? "M66 50 Q72 47 77 52"
                      : "M66 53 Q72 50 77 54"
              }
            />
          </g>
          <path d={mouth} stroke={INK} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" fill={open ? "#8a2f2a" : "none"} />
        </g>

        {/* Hands. */}
        {mood === "wave" && (
          <g
            className="animate-[waveArm_.5s_ease-in-out_5_alternate]"
            style={{ transformBox: "view-box", transformOrigin: "100px 116px" }}
          >
            <Arm d="M100 116 Q112 92 104 70" hand={[104, 64]} />
          </g>
        )}
        {mood === "thinking" && (
          <>
            <g className="animate-[scratch_.22s_ease-in-out_infinite_alternate]" style={{ transformBox: "view-box" }}>
              <Arm d="M20 116 Q6 80 30 50" hand={[34, 44]} />
            </g>
            <g stroke={INK} strokeWidth="2.5" strokeLinecap="round" className="animate-[blink_1.2s_infinite]">
              <path d="M22 30 L18 26 M28 26 L27 20 M34 28 L37 23" />
            </g>
          </>
        )}
        {mood === "hmm" && <Arm d="M104 118 Q96 100 70 94" hand={[64, 92]} />}
        {mood === "pleased" && (
          <>
            <g className="animate-[cheer_.4s_ease-out_both]" style={{ transformBox: "view-box", transformOrigin: "20px 116px" }}>
              <Arm d="M20 116 Q6 88 16 64" hand={[17, 58]} />
            </g>
            <g className="animate-[cheer_.4s_ease-out_both]" style={{ transformBox: "view-box", transformOrigin: "100px 116px" }}>
              <Arm d="M100 116 Q114 88 104 64" hand={[103, 58]} />
            </g>
            <Sparkle x={14} y={22} delay="0ms" />
            <Sparkle x={106} y={44} delay="250ms" />
          </>
        )}
      </svg>
    </span>
  );
}

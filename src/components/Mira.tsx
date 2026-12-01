"use client";

/** How Mira looks: listening, working something out, pleased (a deal), weighing a counter, or sorry. */
export type Mood = "idle" | "thinking" | "pleased" | "hmm" | "sorry";

const INK = "#1f1b16";

/**
 * Mira, the shop's AI shopkeeper, drawn in the same ink-and-flat-colour style as the product pictures: a stallholder
 * in a clay apron with a price tag clipped to the strap. Her eyes and mouth follow the conversation; she blinks now and
 * then, glances up while she thinks, and beams at a deal.
 */
export function Mira({ size = 40, mood = "idle", className = "" }: { size?: number; mood?: Mood; className?: string }) {
  const mouth = {
    idle: "M52 74 Q60 80 68 74",
    thinking: "M55 76 H65",
    pleased: "M49 71 Q60 85 71 71 Z",
    hmm: "M52 76 Q56 73 60 76 T68 75",
    sorry: "M53 78 Q60 72 67 78",
  }[mood];
  const look = mood === "thinking" ? "translate(2 -3)" : "";
  return (
    <span
      className={`relative inline-flex shrink-0 overflow-hidden rounded-[28%] bg-[#e8d9b8] ring-1 ring-black/10 dark:ring-white/10 ${
        mood === "thinking" ? "animate-[ponder_1.8s_ease-in-out_infinite]" : ""
      } ${mood === "pleased" ? "animate-[beam_.5s_cubic-bezier(0.3,1.5,0.5,1)]" : ""} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 120 120" width={size} height={size}>
        <circle cx="98" cy="22" r="14" fill="#f2b83a" opacity=".5" />
        <g stroke={INK} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
          {/* shoulders, shirt and apron */}
          <path d="M14 124 Q16 96 42 92 L78 92 Q104 96 106 124 Z" fill="#f5efe4" />
          <path d="M38 124 L42 100 Q60 108 78 100 L82 124 Z" fill="#b0532f" />
          <path d="M44 100 L48 92 M76 100 L72 92" fill="none" />
          {/* price tag clipped to the apron strap */}
          <path d="M78 104 L92 104 L96 110 L92 116 L78 116 Z" fill="#e8d9b8" strokeWidth="3" />
          <circle cx="92" cy="110" r="1.6" fill={INK} stroke="none" />
          {/* neck and face */}
          <path d="M52 84 L52 94 Q60 98 68 94 L68 84" fill="#d99a72" />
          <ellipse cx="60" cy="62" rx="25" ry="27" fill="#e2a780" />
          {/* hair, with a bun and a clay headscarf */}
          <path d="M35 62 Q33 34 60 33 Q87 34 85 62 Q82 46 70 43 Q58 50 42 47 Q37 52 35 62 Z" fill="#3a2a20" />
          <circle cx="60" cy="24" r="10" fill="#3a2a20" />
          <path d="M37 48 Q60 36 83 48" fill="none" stroke="#b0532f" strokeWidth="7" />
          <path d="M37 48 Q60 36 83 48" fill="none" strokeWidth="2" opacity=".35" />
        </g>
        {/* cheeks */}
        <circle cx="45" cy="72" r="5" fill="#e0706a" opacity={mood === "pleased" ? 0.55 : 0.3} />
        <circle cx="75" cy="72" r="5" fill="#e0706a" opacity={mood === "pleased" ? 0.55 : 0.3} />
        {/* eyes and brows */}
        {mood === "pleased" ? (
          <g stroke={INK} strokeWidth="3.5" strokeLinecap="round" fill="none">
            <path d="M44 62 Q49 56 54 62" />
            <path d="M66 62 Q71 56 76 62" />
          </g>
        ) : (
          <g transform={look}>
            <g className="animate-[blink_5s_infinite] [transform-box:fill-box] [transform-origin:center]" fill={INK}>
              <ellipse cx="49" cy="62" rx="3.2" ry="4" />
              <ellipse cx="71" cy="62" rx="3.2" ry="4" />
            </g>
          </g>
        )}
        <g stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none">
          <path d={mood === "sorry" ? "M43 53 Q48 51 54 54" : "M43 54 Q48 50 54 53"} />
          <path d={mood === "hmm" ? "M66 50 Q71 45 77 49" : mood === "sorry" ? "M66 54 Q72 51 77 53" : "M66 53 Q72 50 77 54"} />
        </g>
        <path
          d={mouth}
          stroke={INK}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill={mood === "pleased" ? "#8a2f2a" : "none"}
        />
      </svg>
    </span>
  );
}

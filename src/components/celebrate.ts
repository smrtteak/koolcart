// Tiny dependency-free confetti burst for successful payments.
const COLORS = ["#b0532f", "#f2b83a", "#1f1b16", "#e8d9b8", "#8fb39a"];

export function celebrate() {
  if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const layer = document.createElement("div");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:50;overflow:hidden";
  document.body.appendChild(layer);
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement("span");
    const size = 6 + Math.random() * 6;
    piece.style.cssText = `position:absolute;top:-12px;left:${Math.random() * 100}%;width:${size}px;height:${size * 0.6}px;background:${COLORS[i % COLORS.length]};border-radius:2px`;
    layer.appendChild(piece);
    piece.animate(
      [
        { transform: "translate(0,0) rotate(0)", opacity: 1 },
        {
          transform: `translate(${(Math.random() - 0.5) * 300}px, ${window.innerHeight + 40}px) rotate(${Math.random() * 720}deg)`,
          opacity: 0.9,
        },
      ],
      { duration: 1600 + Math.random() * 1200, delay: Math.random() * 300, easing: "cubic-bezier(.2,.6,.4,1)", fill: "forwards" },
    );
  }
  setTimeout(() => layer.remove(), 3400);
}

/** A short burst of confetti thrown outward from one element, e.g. a "Deal" stamp landing. */
export function burst(from: Element, count = 36) {
  if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = from.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const layer = document.createElement("div");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:50;overflow:hidden";
  document.body.appendChild(layer);
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("span");
    const size = 5 + Math.random() * 5;
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
    const dist = 70 + Math.random() * 90;
    piece.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size * 0.6}px;background:${COLORS[i % COLORS.length]};border-radius:1px`;
    layer.appendChild(piece);
    piece.animate(
      [
        { transform: "translate(-50%,-50%) rotate(0)", opacity: 1 },
        {
          transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist + 60}px)) rotate(${Math.random() * 540}deg)`,
          opacity: 0,
        },
      ],
      { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.15,.7,.3,1)", fill: "forwards" },
    );
  }
  setTimeout(() => layer.remove(), 1600);
}

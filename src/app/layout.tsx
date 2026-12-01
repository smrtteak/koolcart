import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import { CartProvider } from "@/components/Cart";
import { NavBar, TopBar } from "@/components/NavBar";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Editorial serif for headings and prices; its optical-size axis keeps large headlines fine and small ones sturdy.
const serif = Newsreader({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: "variable",
  axes: ["opsz"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Koolcart",
  description: "A small online shop where you can chat with the shopkeeper, make an offer and pay in seconds.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f4ee" },
    { media: "(prefers-color-scheme: dark)", color: "#08090a" },
  ],
};

// Runs before first paint so the page never flashes the wrong theme: the saved choice, else the system's.
const themeScript = `try{var t=localStorage.getItem("koolcart-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${serif.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <CartProvider>
          <TopBar />
          <NavBar />
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-8 sm:px-6">{children}</main>
          <footer className="border-t border-line">
            <div className="mx-auto flex max-w-7xl flex-wrap items-baseline justify-between gap-x-8 gap-y-2 px-4 py-8 text-sm text-muted sm:px-6">
              <span className="font-display text-2xl text-ink">Koolcart</span>
              <span>
                Payments are demo KoolUPI payments. Changed your mind?{" "}
                <Link href="/returns" className="text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-ink">
                  Start a return
                </Link>
              </span>
            </div>
          </footer>
        </CartProvider>
      </body>
    </html>
  );
}

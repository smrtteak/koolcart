import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import { CartProvider } from "@/components/Cart";
import { NavBar, TopBar } from "@/components/NavBar";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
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
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#08090a" },
  ],
};

// Runs before first paint so the page never flashes the wrong theme: the saved choice, else the system's.
const themeScript = `try{var t=localStorage.getItem("koolcart-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <div className="grain" aria-hidden />
        <CartProvider>
          <TopBar />
          <NavBar />
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-8 sm:px-6">{children}</main>
          <footer className="border-t border-line py-8 text-center text-sm text-muted">
            <span className="font-display text-ink">Koolcart</span> · made with care · payments by KoolUPI (demo) ·{" "}
            <Link href="/returns" className="text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-ink">
              returns &amp; exchanges
            </Link>
          </footer>
        </CartProvider>
      </body>
    </html>
  );
}

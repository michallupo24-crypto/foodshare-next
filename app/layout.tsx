import type { Metadata, Viewport } from "next";
import { Amatic_SC, Assistant, Karantina } from "next/font/google";
import "./globals.css";
import Link from "next/link";
import { AuthProvider } from "@/lib/AuthContext";
import Nav from "@/components/Nav";
import HiddenMonogram from "@/components/HiddenMonogram";

const assistant = Assistant({
  variable: "--font-assistant",
  subsets: ["hebrew", "latin"],
});

const karantina = Karantina({
  variable: "--font-karantina",
  subsets: ["hebrew", "latin"],
  weight: ["400", "700"],
});

const amatic = Amatic_SC({
  variable: "--font-amatic",
  subsets: ["hebrew", "latin"],
  weight: ["700"],
});

export const metadata: Metadata = {
  title: "FoodShare - שיתוף מזון",
  description: "פלטפורמה קהילתית לשיתוף מזון",
  authors: [{ name: "MRL" }],
};

export const viewport: Viewport = {
  themeColor: "#f5edd6", // --header in globals.css
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="he"
      dir="rtl"
      className={`${assistant.variable} ${karantina.variable} ${amatic.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-sand text-ink">
        <HiddenMonogram />
        <a
          href="#content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:right-2 focus:z-[1100] focus:px-4 focus:py-2 focus:bg-ink focus:text-paper focus:rounded font-bold"
        >
          דילוג לתוכן
        </a>
        <AuthProvider>
          <Nav />
          <main id="content" tabIndex={-1} className="flex-1 w-full outline-none scroll-mt-20">{children}</main>
          <footer className="text-center text-xs text-ink/50 py-4">
            <Link href="/terms" className="underline text-ink/50">תנאי שימוש</Link>
          </footer>
        </AuthProvider>
      </body>
    </html>
  );
}

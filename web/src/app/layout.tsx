import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "./globals.css";
import { Providers } from "./providers.tsx";

export const metadata: Metadata = {
  title: "Vestroia: taban hedefli kasa, Monad testnet",
  description: "Paranın ne kadarını korumak istediğini seç; kasa, fiyat düşerken riskli varlığı satarak pozisyonu o tabanın üstünde tutmayı hedefler.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body className="min-h-screen bg-ink font-sans text-text">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

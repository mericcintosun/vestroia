import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "./globals.css";
import { Providers } from "./providers.tsx";

export const metadata: Metadata = {
  title: "Vestroia: a floor under your crypto position",
  description: "Choose how much of your deposit to protect: as the price falls, the vault sells the risk asset to aim to keep your position above that floor.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-ink font-sans text-text">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

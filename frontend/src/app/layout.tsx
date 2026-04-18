
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "../components/Providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Hydra DEX - Arc Testnet",
  description: "Decentralized exchange on Arc Testnet. Swap tokens, provide liquidity, and bridge assets across chains.",
  keywords: "DEX, DeFi, Arc Testnet, cryptocurrency, swap, liquidity, bridge",
  authors: [{ name: "Hydra DEX Team" }],
  openGraph: {
    title: "Hydra DEX - Arc Testnet",
    description: "Trade tokens on Arc Testnet with advanced DEX features",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
    children: React.ReactNode;
  }>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

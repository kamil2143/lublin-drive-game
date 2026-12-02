import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Inter } from "next/font/google";
import "./globals.css";

const display = Barlow_Condensed({
  subsets: ["latin", "latin-ext"],
  weight: ["500", "600", "700", "800"],
  style: ["normal", "italic"],
  variable: "--nf-display",
});
const text = Inter({ subsets: ["latin", "latin-ext"], variable: "--nf-text" });

export const metadata: Metadata = {
  title: "Lublin 3D – jazda po mieście",
  description: "Przeglądarkowa gra samochodowa 3D po Lublinie: swobodna jazda i czasówki po prawdziwych ulicach.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#0a0c10",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pl" className={`${display.variable} ${text.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}

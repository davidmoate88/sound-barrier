import type { Metadata } from "next";
import "./globals.css";

const title = "AcousticField — Standards-aware sound modelling";
const description = "Import site plans, map receptors and acoustic barriers, model equipment sound propagation and produce traceable BS 4142 reports.";

export const metadata: Metadata = {
  metadataBase: new URL("https://acousticfield-sound-model.aglow-star-2862.chatgpt.site"),
  title,
  description,
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  openGraph: { title, description, type: "website", images: [{ url: "/og-plan.png", width: 1733, height: 909, alt: "AcousticField site plan calibration and acoustic barrier mapping" }] },
  twitter: { card: "summary_large_image", title, description, images: ["/og-plan.png"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-GB"><body>{children}</body></html>;
}

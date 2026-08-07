import type { Metadata } from "next";
import "./globals.css";

const title = "AcousticField — Standards-aware sound modelling";
const description = "Build a detailed 3D equipment and barrier model, place it into a wider receptor plan, and produce traceable environmental sound assessments.";

export const metadata: Metadata = {
  metadataBase: new URL("https://acousticfield-sound-model.aglow-star-2862.chatgpt.site"),
  title,
  description,
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  openGraph: { title, description, type: "website", images: [{ url: "/og-linked-model.png", width: 1733, height: 909, alt: "AcousticField detailed 3D source model linked to a wider receptor plan" }] },
  twitter: { card: "summary_large_image", title, description, images: ["/og-linked-model.png"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-GB"><body>{children}</body></html>;
}

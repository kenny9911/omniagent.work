import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Instrument_Sans } from "next/font/google";
import "./globals.css";

const instrument = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "https://omniagent.work"),
  title: {
    default: "OmniAgent.Work — Describe the work. Ship the workforce.",
    template: "%s · OmniAgent.Work",
  },
  description:
    "Turn a business outcome into a product brief, a governed team of AI agents, and a workflow you can run, review, and improve.",
  applicationName: "OmniAgent.Work",
  openGraph: {
    title: "OmniAgent.Work",
    description: "From intent to a governed agent workforce.",
    type: "website",
    siteName: "OmniAgent.Work",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#11130f",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${instrument.variable} ${plexMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}

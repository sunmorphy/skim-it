import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "skim.it — Platform Latihan Ujian Mahasiswa",
  description:
    "Platform latihan ujian UAS untuk mahasiswa perguruan tinggi dengan ringkasan topik otomatis dan soal acak anti-duplikasi.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">
        {children}
      </body>
    </html>
  );
}

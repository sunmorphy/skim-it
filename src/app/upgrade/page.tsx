"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowLeft, CheckCircle2, QrCode } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui";

interface PaymentOrder {
  id: string;
  base_amount: number;
  unique_code: number;
  total_amount: number;
  qris_payload: string;
  status: "pending" | "verified" | "rejected";
  created_at: string;
}

export default function UpgradePage() {
  const [planTier, setPlanTier] = useState<"free" | "paid">("free");
  const [qrisConfigured, setQrisConfigured] = useState(true);
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [activeQrDataUrl, setActiveQrDataUrl] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<PaymentOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/upgrade");
      if (!res.ok) {
        setActiveOrder(null);
        setActiveQrDataUrl(null);
        setOrders([]);
        return;
      }
      const data = await res.json();
      setPlanTier(data.plan_tier === "paid" ? "paid" : "free");
      setQrisConfigured(Boolean(data.qris_configured));
      const list = (data.orders || []) as PaymentOrder[];
      setOrders(list);

      const latestPending = list.find((o) => o.status === "pending");
      if (latestPending) {
        setActiveOrder(latestPending);
        const qr = await QRCode.toDataURL(latestPending.qris_payload, {
          width: 260,
          margin: 2,
          color: { dark: "#082a1c", light: "#ffffff" },
        });
        setActiveQrDataUrl(qr);
      } else {
        setActiveOrder(null);
        setActiveQrDataUrl(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useLayoutEffect(() => {
    return () => {
      setActiveOrder(null);
      setActiveQrDataUrl(null);
    };
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function handleCreateOrder() {
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal membuat kode QRIS.");
        return;
      }
      await loadOrders();
    } catch {
      setError("Terjadi kesalahan saat membuat pesanan QRIS.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <Navbar userEmail="user" />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
        <Link
          href="/settings"
          className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-[#525e67] hover:text-[#082a1c]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Pengaturan
        </Link>

        <h1 className="mt-3 text-3xl font-medium tracking-[-0.04em] text-[#082a1c]">
          Upgrade ke Pass Ujian (Pro)
        </h1>
        <p className="mt-2 text-sm text-[#525e67]">
          Bayar Rp 15.000 + kode unik 3 digit melalui QRIS tanpa biaya admin
          payment gateway.
        </p>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="mt-5 rounded-xl border border-[#a62619]/30 bg-[#fde8e6] px-4 py-3 text-sm text-[#a62619]"
          >
            {error}
          </div>
        )}

        {loading ? (
          <p className="mt-8 text-sm text-[#525e67]">Memuat status paket...</p>
        ) : planTier === "paid" ? (
          <div className="mt-6 rounded-2xl bg-[#cdff8c]/55 p-6 text-[#082a1c]">
            <p className="inline-flex items-center gap-2 text-base font-semibold">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              Akun Anda sudah aktif di paket Pass Ujian (Pro)
            </p>
            <p className="mt-1 text-sm">
              Anda mendapatkan mata kuliah tanpa batas, unggahan modul besar,
              dan 150 kredit AI Bawaan per bulan.
            </p>
          </div>
        ) : (
          <div className="mt-6 grid gap-8 md:grid-cols-2">
            <section className="rounded-2xl bg-[#082a1c] p-6 text-white">
              <h2 className="text-lg font-medium text-white">
                Keuntungan Pass Ujian
              </h2>
              <p className="mt-2 text-3xl font-medium tracking-[-0.04em] text-[#cdff8c]">
                Rp 15.000{" "}
                <span className="text-sm font-normal text-white/75">
                  / bulan
                </span>
              </p>
              <ul className="mt-5 space-y-2.5 text-sm text-white/85">
                <li>• Mata kuliah tanpa batas (Free: maks 3)</li>
                <li>• Unggah modul penuh tanpa batas 15 halaman</li>
                <li>• 150 kredit AI Bawaan/bulan (Free: 5)</li>
                <li>• Prioritas routing AI saat saldo Pro aktif</li>
              </ul>

              <Button
                type="button"
                variant="heroPrimary"
                disabled={creating || !qrisConfigured}
                onClick={handleCreateOrder}
                className="mt-7 w-full"
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                {creating
                  ? "Membuat QRIS Dinamis..."
                  : activeOrder
                    ? "Buat Nominal QRIS Baru"
                    : "Bayar dengan QRIS"}
              </Button>

              {!qrisConfigured && (
                <p className="mt-3 text-xs text-[#cdff8c]">
                  Pembayaran QRIS sedang dalam persiapan dan belum tersedia saat
                  ini.
                </p>
              )}
            </section>

            <section className="rounded-2xl bg-[#f4f7f9] p-6">
              {activeOrder && activeQrDataUrl ? (
                <div className="text-center">
                  <h2 className="text-base font-semibold text-[#082a1c]">
                    Scan QRIS untuk Membayar
                  </h2>
                  <p className="mt-1 text-xs text-[#525e67]">
                    Nominal sudah otomatis terisi di QRIS (termasuk kode unik{" "}
                    <strong>{activeOrder.unique_code}</strong>)
                  </p>
                  <p className="mt-3 text-2xl font-bold text-[#082a1c]">
                    Rp {activeOrder.total_amount.toLocaleString("id-ID")}
                  </p>
                  <div className="mt-4 inline-block rounded-2xl border border-[#dde3e7] bg-white p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeQrDataUrl}
                      alt={`QRIS pembayaran Rp ${activeOrder.total_amount}`}
                      width={220}
                      height={220}
                    />
                  </div>
                  <p className="mt-4 text-xs leading-relaxed text-[#525e67]">
                    Setelah transfer berhasil, status akan diverifikasi admin
                    berdasarkan kode unik nominal Anda.
                  </p>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center text-sm text-[#525e67]">
                  <QrCode className="h-8 w-8 text-[#082a1c]" aria-hidden="true" />
                  <p className="mt-3">
                    Klik &ldquo;Bayar dengan QRIS&rdquo; untuk membuat kode QR
                    dengan nominal unik otomatis.
                  </p>
                </div>
              )}
            </section>
          </div>
        )}

        {orders.length > 0 && (
          <section className="mt-10">
            <h2 className="text-base font-semibold text-[#082a1c]">
              Riwayat Pesanan Upgrade
            </h2>
            <ul className="mt-3 divide-y divide-[#dde3e7] overflow-hidden rounded-2xl border border-[#dde3e7] bg-[#f4f7f9]">
              {orders.map((ord) => (
                <li
                  key={ord.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 text-sm"
                >
                  <div>
                    <p className="font-semibold text-[#082a1c]">
                      Rp {ord.total_amount.toLocaleString("id-ID")}
                    </p>
                    <p className="text-xs text-[#525e67]">
                      {new Date(ord.created_at).toLocaleString("id-ID")}
                    </p>
                  </div>
                  <span className="text-xs font-semibold uppercase text-[#082a1c]">
                    {ord.status === "verified"
                      ? "Terverifikasi"
                      : ord.status === "rejected"
                        ? "Ditolak"
                        : "Menunggu Verifikasi"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}

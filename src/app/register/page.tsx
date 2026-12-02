"use client";

import { useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { Button, Input } from "@/components/ui";

export default function RegisterPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    return () => {
      setPassword("");
      setError(null);
    };
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        has_session?: boolean;
        error?: string;
      };

      if (!res.ok) {
        setError(
          data.error ||
            "Pendaftaran tidak dapat diproses. Silakan periksa data Anda dan coba lagi."
        );
        return;
      }

      setPassword("");
      if (data.has_session) {
        setFullName("");
        setEmail("");
        router.push("/dashboard");
        router.refresh();
      } else {
        setSuccess(
          "Pendaftaran berhasil. Silakan cek email Anda untuk tautan konfirmasi sebelum masuk."
        );
      }
    } catch {
      setError("Pendaftaran belum berhasil. Silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f4f7f9]">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-[#dde3e7] bg-white p-8 shadow-[0_-4px_16px_rgba(8,42,28,0.03),0_8px_24px_rgba(8,42,28,0.05)]">
          <h1 className="text-2xl font-medium tracking-[-0.04em] text-[#082a1c]">
            Buat Akun skim.it
          </h1>
          <p className="mt-1.5 text-sm text-[#525e67]">
            Ruang belajar pribadi untuk mahasiswa perguruan tinggi.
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

          {success && (
            <div
              role="status"
              aria-live="polite"
              className="mt-5 rounded-xl border border-[#082a1c]/20 bg-[#cdff8c]/45 px-4 py-3 text-sm text-[#082a1c]"
            >
              {success}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div>
              <label
                htmlFor="reg-name"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Nama Lengkap
              </label>
              <Input
                id="reg-name"
                name="full_name"
                type="text"
                autoComplete="name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5"
                placeholder="Budi Santoso"
              />
            </div>

            <div>
              <label
                htmlFor="reg-email"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Email
              </label>
              <Input
                id="reg-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5"
                placeholder="nama@kampus.ac.id"
              />
            </div>

            <div>
              <label
                htmlFor="reg-password"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Kata Sandi
              </label>
              <Input
                id="reg-password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={6}
                aria-describedby="reg-pass-hint"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5"
              />
              <span id="reg-pass-hint" className="mt-1.5 block text-xs text-[#525e67]">
                Minimal 6 karakter.
              </span>
            </div>

            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Mendaftar..." : "Daftar Sekarang"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-[#525e67]">
            Sudah punya akun?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#082a1c] underline decoration-[#082a1c]/40 underline-offset-4 hover:decoration-[#082a1c]"
            >
              Masuk di sini
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

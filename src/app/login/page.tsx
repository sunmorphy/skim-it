"use client";

import { useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Button, Input } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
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
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (authError) {
        setError("Email atau kata sandi salah. Silakan coba lagi.");
        return;
      }

      setEmail("");
      setPassword("");
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Koneksi sedang bermasalah. Silakan coba beberapa saat lagi.");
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
            Masuk ke skim.it
          </h1>
          <p className="mt-1.5 text-sm text-[#525e67]">
            Lanjutkan latihan ujian dan ringkasan materi Anda.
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

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div>
              <label
                htmlFor="login-email"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Email
              </label>
              <Input
                id="login-email"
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
                htmlFor="login-password"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Kata Sandi
              </label>
              <Input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5"
              />
            </div>

            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Memproses..." : "Masuk"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-[#525e67]">
            Belum punya akun?{" "}
            <Link
              href="/register"
              className="font-semibold text-[#082a1c] underline decoration-[#082a1c]/40 underline-offset-4 hover:decoration-[#082a1c]"
            >
              Daftar di sini
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

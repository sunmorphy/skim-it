"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, LogOut, Settings } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button, ButtonLink } from "@/components/ui";

export function Navbar({ userEmail }: { userEmail?: string | null }) {
  const pathname = usePathname();

  async function handleLogout() {
    const supabase = createClient();
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      }
    } catch {
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    } finally {
      window.location.replace(new URL("/login", window.location.origin).href);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-[#dde3e7] bg-white/95 backdrop-blur-[6px]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <Link
          href={userEmail ? "/dashboard" : "/"}
          className="inline-flex min-h-10 items-center gap-2.5 font-semibold tracking-[-0.04em] text-[#082a1c]"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#082a1c] text-[#cdff8c]">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-lg">skim.it</span>
        </Link>

        <nav aria-label="Navigasi utama" className="flex items-center gap-1 sm:gap-2">
          {userEmail ? (
            <>
              <Link
                href="/dashboard"
                aria-current={pathname === "/dashboard" ? "page" : undefined}
                className="lb-nav-link inline-flex min-h-10 items-center px-3 text-sm font-semibold tracking-[-0.03em] text-[#082a1c]"
              >
                Mata Kuliah
              </Link>
              <Link
                href="/settings"
                aria-current={pathname === "/settings" ? "page" : undefined}
                className="lb-nav-link inline-flex min-h-10 items-center gap-1.5 px-3 text-sm font-semibold tracking-[-0.03em] text-[#082a1c]"
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
                <span>Pengaturan</span>
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleLogout}
                className="ml-1 min-h-10 px-3.5 text-sm"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Keluar</span>
              </Button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="lb-nav-link inline-flex min-h-10 items-center px-3 text-sm font-semibold tracking-[-0.03em] text-[#082a1c]"
              >
                Masuk
              </Link>
              <ButtonLink href="/register" variant="primary" size="sm" className="min-h-10 px-4 text-sm">
                Daftar Gratis
              </ButtonLink>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

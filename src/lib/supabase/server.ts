import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY harus diisi."
    );
  }

  const cookieStore = await cookies();
  const isProd = process.env.NODE_ENV === "production";

  return createServerClient(url, key, {
    cookieOptions: {
      sameSite: "lax",
      secure: isProd,
      path: "/",
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, {
              ...options,
              sameSite: "lax",
              secure: isProd,
              path: "/",
            })
          );
        } catch {
          // Ignored when called from a read-only Server Component.
        }
      },
    },
  });
}

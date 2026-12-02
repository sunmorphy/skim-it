import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; resourceId: string }> }
) {
  const { id: subjectId, resourceId } = await context.params;
  const { supabase, user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: resource } = await admin
    .from("resources")
    .select("id, storage_path")
    .eq("id", resourceId)
    .eq("subject_id", subjectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!resource) {
    return NextResponse.json(
      { error: "Materi tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (resource.storage_path) {
    const { error: storageErr } = await supabase.storage
      .from("subject-resources")
      .remove([resource.storage_path]);
    if (storageErr) {
      console.warn("[resources/delete] Legacy storage cleanup failed:", storageErr);
    }
  }

  const { error: deleteError } = await admin
    .from("resources")
    .delete()
    .eq("id", resourceId)
    .eq("user_id", user.id);

  if (deleteError) {
    return NextResponse.json(
      { error: "Gagal menghapus materi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}

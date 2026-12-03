import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { IMAGEN_MAX_BYTES, guardarImagenCampana } from "@/lib/campanas";

export const dynamic = "force-dynamic";

// POST (FormData "archivo") -> guarda la imagen que acompaña la campaña. Solo root.
// Es una ruta y no una acción de servidor porque estas aceptan como máximo 1 MB.
export async function POST(req: Request) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin") {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const form = await req.formData().catch(() => null);
  const archivo = form?.get("archivo");
  if (!(archivo instanceof File)) return NextResponse.json({ error: "Elige una imagen." }, { status: 400 });
  if (archivo.size > IMAGEN_MAX_BYTES) {
    return NextResponse.json({ error: "La imagen pesa más de 10 MB." }, { status: 400 });
  }
  try {
    const id = await guardarImagenCampana(Buffer.from(await archivo.arrayBuffer()));
    return NextResponse.json({ id });
  } catch (e) {
    console.error("[campana] imagen", e);
    return NextResponse.json({ error: "No se pudo leer la imagen. Usa un JPG, PNG o WebP." }, { status: 400 });
  }
}

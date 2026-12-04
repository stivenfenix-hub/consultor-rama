import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { archivoSic } from "@/lib/sic";
import { esSocio, getSuscripcion, tieneAcceso } from "@/lib/subscription";

// Entrega un PDF de la SIC (la providencia o la publicación) para el visor y la
// descarga. Solo de radicados que vigila el usuario autenticado.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!tieneAcceso(await getSuscripcion(user.id))) {
    return NextResponse.json({ error: "Tu acceso venció. Renueva tu plan." }, { status: 402 });
  }
  // Beta: todavía no se le muestra al socio.
  const oculto = user.role !== "admin" && (await esSocio(user.id));
  if (oculto || !/^\d{1,9}$/.test(id)) return NextResponse.json({ error: "No encontrado" }, { status: 404 });

  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const doc = req.nextUrl.searchParams.get("doc") === "publicacion" ? "publicacion" : "providencia";
  try {
    const archivo = await archivoSic(user.id, Number(id), doc, inline);
    if (!archivo) return NextResponse.json({ error: "No encontrado" }, { status: 404 });
    return new NextResponse(Buffer.from(archivo.datos), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${archivo.nombre.replace(/[^\w.\-]+/g, "_")}.pdf"`,
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (e) {
    console.error("[sic] documento", id, doc, e instanceof Error ? (e.cause ?? e.message) : e);
    // Sin `error`: el visor muestra su mensaje de "la SIC no responde".
    return NextResponse.json({}, { status: 503 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { leerComprobante, registrarPagoManual } from "@/lib/pagos-manuales";

export const dynamic = "force-dynamic";

// POST (FormData) -> el root registra un pago hecho por fuera de Bold, con su comprobante.
// Es una ruta y no una acción de servidor porque estas aceptan como máximo 1 MB.
export async function POST(req: Request) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin") return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "No se pudo leer el formulario." }, { status: 400 });
  const userId = String(form.get("userId") ?? "");
  const archivo = form.get("comprobante");
  const fechaTxt = String(form.get("fecha") ?? "");
  const r = await registrarPagoManual({
    userId,
    adminId: admin.id,
    meses: Number(form.get("meses")),
    monto: Number(String(form.get("monto") ?? "").replace(/[^\d]/g, "")),
    // La fecha del formulario es un día de Bogotá: se guarda al mediodía de ese día.
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(fechaTxt) ? new Date(`${fechaTxt}T17:00:00Z`) : new Date(NaN),
    metodo: String(form.get("metodo") ?? ""),
    nota: String(form.get("nota") ?? ""),
    archivo:
      archivo instanceof File && archivo.size > 0
        ? { datos: Buffer.from(await archivo.arrayBuffer()), tipo: archivo.type }
        : null,
  }).catch((e) => {
    console.error("[pago manual]", e);
    return { error: "No se pudo registrar el pago. Intenta de nuevo." };
  });
  if ("error" in r) return NextResponse.json(r, { status: 400 });
  revalidatePath(`/dashboard/admin/usuarios/${userId}`);
  revalidatePath("/dashboard/admin/suscripciones");
  return NextResponse.json(r);
}

// GET ?id=… -> el comprobante de un pago manual (solo root).
export async function GET(req: NextRequest) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin") return new NextResponse("No autorizado", { status: 401 });
  const c = await leerComprobante(req.nextUrl.searchParams.get("id") ?? "");
  if (!c) return new NextResponse("No hay comprobante", { status: 404 });
  return new NextResponse(new Uint8Array(c.datos), {
    headers: {
      "Content-Type": c.tipo,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

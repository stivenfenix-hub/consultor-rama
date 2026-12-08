import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";

/**
 * Pagos manuales (8 dic 2026, pedido del dueño): cuando el abogado no puede pagar
 * por Bold (transferencia, Nequi, efectivo…), el root lo registra en Usuarios →
 * ficha del usuario, elige el paquete que pagó, adjunta el comprobante y se le
 * activa el acceso igual que con un pago de Bold (incluye los días de vacancia).
 *
 * Se guardan en "BoldPayment" (status PAID, paymentId 'manual') para que cuenten
 * en los ingresos del Panel admin, en el historial de pagos del usuario y en la
 * lógica de paquetes vigentes. El comprobante va al almacén de archivos de la
 * Firma Electrónica (fuera de cada despliegue), como <uuid>/pago-manual-comprobante.<ext>.
 */

export const METODOS_PAGO_MANUAL = ["Transferencia", "Nequi", "Daviplata", "Efectivo", "Otro"] as const;
export const COMPROBANTE_MAX_BYTES = 10 * 1024 * 1024;
const TIPOS_COMPROBANTE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

let listo = false;
async function asegurar() {
  if (listo) return;
  // Crea la tabla y sus columnas de siempre.
  const { pagosDeUsuario } = await import("./subscription");
  await pagosDeUsuario("__ninguno__").catch(() => []);
  await ensureColumn("BoldPayment", "metodo", "TEXT");
  await ensureColumn("BoldPayment", "nota", "TEXT");
  await ensureColumn("BoldPayment", "comprobante", "TEXT");
  await ensureColumn("BoldPayment", "comprobanteTipo", "TEXT");
  await ensureColumn("BoldPayment", "registradoPor", "TEXT");
  listo = true;
}

export type PagoManualEntrada = {
  userId: string;
  adminId: string;
  meses: number;
  monto: number;
  fecha: Date;
  metodo: string;
  nota: string;
  archivo: { datos: Buffer; tipo: string } | null;
};

export async function registrarPagoManual(e: PagoManualEntrada): Promise<{ ok: string } | { error: string }> {
  await asegurar();
  const { getPlan, getSuscripcion, extenderAcceso } = await import("./subscription");
  const plan = await getPlan();
  if (!plan.paquetes.some((p) => p.meses === e.meses)) return { error: "Elige un paquete válido." };
  if (!Number.isInteger(e.monto) || e.monto < 1 || e.monto > 50_000_000) return { error: "Escribe el valor que pagó." };
  if (Number.isNaN(e.fecha.getTime()) || e.fecha.getTime() > Date.now() + 86_400_000) return { error: "La fecha no es válida." };
  if (!METODOS_PAGO_MANUAL.includes(e.metodo as (typeof METODOS_PAGO_MANUAL)[number])) return { error: "Elige el método de pago." };
  const u = await prisma.user.findUnique({ where: { id: e.userId }, select: { id: true } });
  if (!u) return { error: "El usuario no existe." };

  const uuid = randomUUID();
  const id = `manual-${uuid}`;
  let comprobante: string | null = null;
  let tipo: string | null = null;
  if (e.archivo) {
    const ext = TIPOS_COMPROBANTE[e.archivo.tipo];
    if (!ext) return { error: "El comprobante debe ser una imagen (JPG, PNG, WebP) o un PDF." };
    if (e.archivo.datos.length > COMPROBANTE_MAX_BYTES) return { error: "El comprobante pesa más de 10 MB." };
    const { guardarArchivo } = await import("./firma-storage");
    // El almacén solo acepta claves "<uuid>/<nombre>".
    comprobante = await guardarArchivo(`${uuid}/pago-manual-comprobante.${ext}`, e.archivo.datos);
    tipo = e.archivo.tipo;
  }

  await prisma.$executeRawUnsafe(
    `INSERT INTO "BoldPayment" (id, "userId", amount, status, "paymentId", "createdAt", "paidAt", meses, tipo, metodo, nota, comprobante, "comprobanteTipo", "registradoPor")
     VALUES ($1, $2, $3, 'PAID', 'manual', now(), $4, $5, 'plan', $6, $7, $8, $9, $10)`,
    id,
    e.userId,
    e.monto,
    e.fecha,
    e.meses,
    e.metodo,
    e.nota.trim().slice(0, 500) || null,
    comprobante,
    tipo,
    e.adminId,
  );
  // Activa el paquete igual que un pago de Bold (desde que termina su acceso actual o desde hoy).
  await extenderAcceso(e.userId, { meses: e.meses });
  const s = await getSuscripcion(e.userId);
  const hasta = s.accesoHasta
    ? s.accesoHasta.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" })
    : "—";
  return { ok: `Pago registrado. Su plan quedó activo hasta el ${hasta}.` };
}

export type PagoManual = {
  id: string;
  amount: number;
  meses: number;
  paidAt: Date;
  createdAt: Date;
  metodo: string | null;
  nota: string | null;
  comprobante: string | null;
};

/** Pagos del usuario (Bold y manuales) para su ficha en el panel del root. */
export async function pagosParaRoot(userId: string) {
  await asegurar();
  return prisma.$queryRawUnsafe<
    (PagoManual & { status: string; tipo: string; paymentId: string | null })[]
  >(
    `SELECT id, amount, meses, "paidAt", "createdAt", metodo, nota, comprobante, status, tipo, "paymentId"
     FROM "BoldPayment" WHERE "userId" = $1 AND status = 'PAID' ORDER BY coalesce("paidAt", "createdAt") DESC LIMIT 30`,
    userId,
  );
}

/** Archivo del comprobante (solo para el root). */
export async function leerComprobante(id: string): Promise<{ datos: Buffer; tipo: string } | null> {
  await asegurar();
  const [p] = await prisma.$queryRawUnsafe<{ comprobante: string | null; comprobanteTipo: string | null }[]>(
    `SELECT comprobante, "comprobanteTipo" FROM "BoldPayment" WHERE id = $1`,
    id,
  );
  if (!p?.comprobante) return null;
  const { leerArchivo } = await import("./firma-storage");
  const datos = await leerArchivo(p.comprobante).catch(() => null);
  return datos ? { datos, tipo: p.comprobanteTipo ?? "application/octet-stream" } : null;
}

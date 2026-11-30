import "server-only";
import { prisma } from "./db";

/**
 * Intentos fallidos al ingresar el WhatsApp en el registro (30 nov 2026): número
 * inválido o ya usado en otra cuenta. Sirve para distinguir en el panel admin a
 * quien tuvo un error de quien simplemente abandonó la pantalla "¡Ya casi!".
 */

let listo: Promise<void> | null = null;
function asegurarTabla() {
  listo ??= prisma
    .$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "WhatsappIntento" (
         id SERIAL PRIMARY KEY,
         "userId" TEXT,
         email TEXT,
         origen TEXT NOT NULL,
         numero TEXT NOT NULL,
         error TEXT NOT NULL,
         at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    )
    .then(() => undefined)
    .catch((e) => {
      listo = null;
      throw e;
    });
  return listo;
}

/** Nunca bloquea el registro: si falla, solo queda en el log. */
export async function registrarIntentoWhatsapp(d: {
  userId?: string | null;
  email?: string | null;
  origen: "google" | "correo";
  numero: string;
  error: string;
}) {
  try {
    await asegurarTabla();
    await prisma.$executeRawUnsafe(
      `INSERT INTO "WhatsappIntento" ("userId", email, origen, numero, error) VALUES ($1, $2, $3, $4, $5)`,
      d.userId ?? null,
      d.email ? d.email.trim().toLowerCase().slice(0, 200) : null,
      d.origen,
      d.numero.trim().slice(0, 40),
      d.error.slice(0, 200),
    );
  } catch (e) {
    console.error("[whatsapp-intento]", e);
  }
}

export type IntentoWhatsapp = {
  email: string | null;
  nombre: string | null;
  origen: string;
  numero: string;
  error: string;
  at: Date;
  /** El usuario ya tiene WhatsApp guardado (lo corrigió después). */
  resuelto: boolean;
};

export type SinWhatsapp = { id: string; email: string; nombre: string | null; createdAt: Date; intentos: number };

/** Para el panel: intentos fallidos y cuentas recientes que siguen sin WhatsApp. */
export async function resumenIntentosWhatsapp(dias = 14): Promise<{ intentos: IntentoWhatsapp[]; sinWhatsapp: SinWhatsapp[] }> {
  await asegurarTabla();
  const [intentos, sinWhatsapp] = await Promise.all([
    prisma.$queryRawUnsafe<IntentoWhatsapp[]>(
      `SELECT COALESCE(u.email, i.email) AS email, u.name AS nombre, i.origen, i.numero, i.error, i.at,
              (u."whatsapp" IS NOT NULL) AS resuelto
       FROM "WhatsappIntento" i LEFT JOIN "User" u ON u.id = i."userId"
       WHERE i.at > now() - make_interval(days => $1::int)
       ORDER BY i.at DESC LIMIT 50`,
      dias,
    ),
    prisma.$queryRawUnsafe<SinWhatsapp[]>(
      `SELECT u.id, u.email, u.name AS nombre, u."createdAt",
              (SELECT count(*)::int FROM "WhatsappIntento" i WHERE i."userId" = u.id) AS intentos
       FROM "User" u
       WHERE u."whatsapp" IS NULL AND u.role <> 'admin'
         AND u."createdAt" > now() - make_interval(days => $1::int)
       ORDER BY u."createdAt" DESC LIMIT 50`,
      dias,
    ),
  ]);
  return { intentos, sinWhatsapp };
}

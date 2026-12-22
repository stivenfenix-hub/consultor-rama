import "server-only";
import { prisma } from "./db";

/**
 * WhatsApp propio de Estradox (sin la API de WhatsApp): un servicio aparte
 * (carpeta whatsapp-worker) mantiene vinculados dos WhatsApp por QR y envía,
 * despacio, lo que Estradox deja en la cola "WaMensaje":
 *   - "avisos":    actuaciones nuevas y avisos de pago.
 *   - "comercial": quienes no han cargado procesos y promociones.
 * Aquí está lo que usa Estradox: el estado para el root y encolar mensajes.
 */

export type CuentaWa = "avisos" | "comercial";
export const CUENTAS_WA: CuentaWa[] = ["avisos", "comercial"];

/** A qué WhatsApp va cada tipo de aviso. */
export function cuentaDeTipo(tipo: string): CuentaWa {
  // "firma" (enlace para firmar y código OTP) también va por el comercial.
  // "campana": campañas del root (Panel admin → Campañas).
  // "porVencer"/"vencido": recordatorio comercial de pago con el enlace de suscripción.
  return tipo === "sinProcesos" || tipo === "sinProcesos2" || tipo === "aprovechar" || tipo === "bienvenida" || tipo === "promo" || tipo === "firma" || tipo === "campana" || tipo === "campanaSic" || tipo === "porVencer" || tipo === "vencido" || tipo === "firmaRegalo" || tipo === "vencidoSinProcesos" || tipo === "vencidoSinProcesos2" || tipo === "vencidoConProcesos" || tipo === "recordatorioPago" ? "comercial" : "avisos";
}

/** Mensajes que solo tienen sentido para la cuenta en sí (sin procesos, pago, bienvenida). */
const TIPOS_DE_LA_CUENTA = new Set(["sinProcesos", "sinProcesos2", "vencidoSinProcesos", "vencidoSinProcesos2", "porVencer", "vencido", "aprovechar", "bienvenida"]);

/**
 * ¿Es una cuenta vacía (0 procesos) cuyo celular también es de OTRA cuenta que sí
 * tiene procesos? (27 nov 2026: abogados que se registraron dos veces, p. ej. con
 * otro correo o con Google, recibían "aún no tiene procesos" y avisos de pago de
 * la cuenta vacía en el mismo WhatsApp donde les llega el resumen de la buena.)
 */
export async function esCuentaVaciaDuplicada(userId: string): Promise<boolean> {
  const [r] = await prisma.$queryRawUnsafe<{ dup: boolean }[]>(
    `SELECT EXISTS (
       SELECT 1 FROM "User" u JOIN "User" o
         ON o.id <> u.id
        AND length(right(regexp_replace(coalesce(u."whatsapp", ''), '\\D', '', 'g'), 10)) = 10
        AND right(regexp_replace(coalesce(o."whatsapp", ''), '\\D', '', 'g'), 10)
          = right(regexp_replace(coalesce(u."whatsapp", ''), '\\D', '', 'g'), 10)
       WHERE u.id = $1
         AND NOT EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = u.id)
         AND EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = o.id)
     ) AS dup`,
    userId,
  );
  return !!r?.dup;
}

let listo: Promise<void> | null = null;
export function asegurarTablasWa() {
  listo ??= (async () => {
    // Las mismas tablas que crea el servicio (IF NOT EXISTS).
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "WaSesion" (
      cuenta TEXT NOT NULL,
      clave TEXT NOT NULL,
      valor TEXT NOT NULL,
      PRIMARY KEY (cuenta, clave)
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "WaEstado" (
      cuenta TEXT PRIMARY KEY,
      estado TEXT NOT NULL DEFAULT 'apagado',
      qr TEXT,
      numero TEXT,
      pausado BOOLEAN NOT NULL DEFAULT false,
      "maxDia" INTEGER NOT NULL DEFAULT 40,
      comando TEXT,
      "ultimoError" TEXT,
      "actualizadoAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "workerVistoAt" TIMESTAMPTZ
    )`);
    for (const c of CUENTAS_WA) {
      await prisma.$executeRawUnsafe(`INSERT INTO "WaEstado" (cuenta) VALUES ($1) ON CONFLICT DO NOTHING`, c);
    }
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "WaMensaje" (
      id SERIAL PRIMARY KEY,
      cuenta TEXT NOT NULL,
      "userId" TEXT,
      tipo TEXT NOT NULL,
      telefono TEXT NOT NULL,
      mensaje TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pendiente',
      intentos INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "enviadoAt" TIMESTAMPTZ
    )`);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "WaMensaje_pendiente_idx" ON "WaMensaje" (cuenta, id) WHERE estado = 'pendiente'`,
    );
    // PDF que el servicio envía como documento después del texto: lo descarga una vez
    // de este enlace (disco de Hostinger) y lo reutiliza.
    await prisma.$executeRawUnsafe(`ALTER TABLE "WaMensaje" ADD COLUMN IF NOT EXISTS "adjuntoUrl" TEXT`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "WaMensaje" ADD COLUMN IF NOT EXISTS "adjuntoNombre" TEXT`);
  })().catch((e) => {
    listo = null;
    throw e;
  });
  return listo;
}

export type EstadoWa = {
  cuenta: CuentaWa;
  estado: string;
  qr: string | null;
  numero: string | null;
  pausado: boolean;
  maxDia: number;
  ultimoError: string | null;
  /** El servicio respondió hace menos de 1 minuto. */
  servicioActivo: boolean;
  pendientes: number;
  enviadosHoy: number;
  fallidos: number;
};

export async function estadoWhatsapp(): Promise<EstadoWa[]> {
  await asegurarTablasWa();
  return prisma.$queryRawUnsafe<EstadoWa[]>(
    `SELECT e.cuenta, e.estado, e.qr, e.numero, e.pausado, e."maxDia", e."ultimoError",
       (e."workerVistoAt" > now() - interval '1 minute') IS TRUE AS "servicioActivo",
       (SELECT count(*)::int FROM "WaMensaje" m WHERE m.cuenta = e.cuenta AND m.estado IN ('pendiente', 'enviando')) AS pendientes,
       (SELECT count(*)::int FROM "WaMensaje" m WHERE m.cuenta = e.cuenta AND m.estado = 'enviado'
          AND (m."enviadoAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date) AS "enviadosHoy",
       (SELECT count(*)::int FROM "WaMensaje" m WHERE m.cuenta = e.cuenta AND m.estado = 'fallido') AS fallidos
     FROM "WaEstado" e WHERE e.cuenta = ANY($1::text[]) ORDER BY e.cuenta`,
    CUENTAS_WA,
  );
}

export type MensajeWa = {
  id: number;
  cuenta: CuentaWa;
  tipo: string;
  telefono: string;
  mensaje: string;
  estado: string;
  error: string | null;
  createdAt: Date;
  enviadoAt: Date | null;
};

/** Mensajes de la cola, de a `porPagina` (los más nuevos primero), con el total. */
export async function ultimosMensajesWa(
  pagina = 1,
  porPagina = 20,
): Promise<{ mensajes: MensajeWa[]; total: number }> {
  await asegurarTablasWa();
  const [mensajes, [t]] = await Promise.all([
    prisma.$queryRawUnsafe<MensajeWa[]>(
      `SELECT id, cuenta, tipo, telefono, mensaje, estado, error, "createdAt", "enviadoAt"
       FROM "WaMensaje" WHERE estado <> 'espera' ORDER BY id DESC LIMIT $1 OFFSET $2`,
      porPagina,
      (Math.max(1, pagina) - 1) * porPagina,
    ),
    prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "WaMensaje" WHERE estado <> 'espera'`),
  ]);
  return { mensajes, total: Number(t?.n ?? 0) };
}

/**
 * ¿Hay que encolar para esta cuenta? Solo si alguna vez se vinculó: así, mientras
 * no exista el servicio, no se acumulan mensajes. Al desvincularse el número queda
 * en NULL, pero los mensajes se guardan y salen al volver a escanear el QR
 * (12 dic 2026: antes se descartaban y el resumen de ese día se perdía).
 * Los de firma (enlace y código OTP, que vencen) sí exigen el número vinculado.
 */
async function cuentaActiva(cuenta: CuentaWa, tipo: string) {
  await asegurarTablasWa();
  const [r] = await prisma.$queryRawUnsafe<{ conNumero: boolean; antes: boolean }[]>(
    `SELECT (e.numero IS NOT NULL) AS "conNumero",
            EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m.cuenta = e.cuenta AND m.estado = 'enviado') AS antes
     FROM "WaEstado" e WHERE e.cuenta = $1`,
    cuenta,
  );
  return !!r && (r.conNumero || (r.antes && tipo !== "firma"));
}

/** Deja mensajes en la cola de su WhatsApp (sin repetir el mismo texto al mismo número el mismo día). */
export async function encolarWhatsapp(
  mensajes: { tipo: string; telefono: string; mensaje: string; userId?: string | null; adjuntoUrl?: string | null; adjuntoNombre?: string | null }[],
) {
  let n = 0;
  const activas = new Map<string, boolean>();
  // A las cuentas desactivadas no se les escribe (ni avisos ni campañas).
  const { idsDesactivados } = await import("./cuenta-desactivada");
  const fuera = await idsDesactivados(mensajes.map((m) => m.userId).filter((x): x is string => !!x));
  for (const m of mensajes) {
    if (m.userId && fuera.has(m.userId)) continue;
    const telefono = m.telefono.replace(/\D/g, "");
    if (!telefono) continue;
    const cuenta = cuentaDeTipo(m.tipo);
    const clave = `${cuenta}|${m.tipo}`;
    if (!activas.has(clave)) activas.set(clave, await cuentaActiva(cuenta, m.tipo));
    if (!activas.get(clave)) continue;
    if (m.userId && TIPOS_DE_LA_CUENTA.has(m.tipo) && (await esCuentaVaciaDuplicada(m.userId).catch(() => false))) continue;
    n += await prisma.$executeRawUnsafe(
      `INSERT INTO "WaMensaje" (cuenta, "userId", tipo, telefono, mensaje, "adjuntoUrl", "adjuntoNombre")
       SELECT $1, $2, $3, $4, $5, $6, $7
       WHERE NOT EXISTS (
         SELECT 1 FROM "WaMensaje" WHERE cuenta = $1 AND telefono = $4 AND mensaje = $5
           AND "createdAt" > now() - interval '20 hours')`,
      cuenta,
      m.userId ?? null,
      m.tipo,
      telefono,
      m.mensaje,
      m.adjuntoUrl ?? null,
      m.adjuntoNombre ?? null,
    );
  }
  return n;
}

export async function setComandoWa(cuenta: CuentaWa, comando: "desvincular") {
  await asegurarTablasWa();
  await prisma.$executeRawUnsafe(`UPDATE "WaEstado" SET comando = $2 WHERE cuenta = $1`, cuenta, comando);
}

export async function setPausaWa(cuenta: CuentaWa, pausado: boolean) {
  await asegurarTablasWa();
  await prisma.$executeRawUnsafe(`UPDATE "WaEstado" SET pausado = $2 WHERE cuenta = $1`, cuenta, pausado);
}

export async function setMaxDiaWa(cuenta: CuentaWa, maxDia: number) {
  await asegurarTablasWa();
  await prisma.$executeRawUnsafe(`UPDATE "WaEstado" SET "maxDia" = $2 WHERE cuenta = $1`, cuenta, maxDia);
}

/** Vuelve a poner en cola los fallidos (o borra los pendientes) de una cuenta. */
export async function gestionarColaWa(cuenta: CuentaWa, accion: "reintentar" | "vaciar") {
  await asegurarTablasWa();
  return accion === "reintentar"
    ? prisma.$executeRawUnsafe(
        `UPDATE "WaMensaje" SET estado = 'pendiente', intentos = 0, error = NULL WHERE cuenta = $1 AND estado = 'fallido'`,
        cuenta,
      )
    : prisma.$executeRawUnsafe(`DELETE FROM "WaMensaje" WHERE cuenta = $1 AND estado IN ('pendiente', 'espera')`, cuenta);
}

/** Mensaje de prueba directo a la cola (aunque la cuenta no tenga número aún). */
export async function encolarPruebaWa(cuenta: CuentaWa, telefono: string, mensaje: string) {
  await asegurarTablasWa();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "WaMensaje" (cuenta, tipo, telefono, mensaje) VALUES ($1, 'prueba', $2, $3)`,
    cuenta,
    telefono.replace(/\D/g, ""),
    mensaje,
  );
}

// ---------- Actuaciones por WhatsApp: solo a quien lo activa ----------
// "waActuaciones": null = aún no decide (se le muestra la burbuja), true/false = su elección.
async function columnaOptIn() {
  const { ensureColumn } = await import("./runtime-columns");
  await ensureColumn("User", "waActuaciones", "BOOLEAN");
}

export async function getWaActuaciones(userId: string): Promise<boolean | null> {
  try {
    await columnaOptIn();
    const [r] = await prisma.$queryRawUnsafe<{ v: boolean | null }[]>(
      `SELECT "waActuaciones" AS v FROM "User" WHERE id = $1`,
      userId,
    );
    return r?.v ?? null;
  } catch {
    return null;
  }
}

export async function setWaActuaciones(userId: string, valor: boolean) {
  await columnaOptIn();
  await prisma.$executeRawUnsafe(`UPDATE "User" SET "waActuaciones" = $2 WHERE id = $1`, userId, valor);
}

/** De estos usuarios, quiénes activaron las actuaciones por WhatsApp. */
export async function conWaActuaciones(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  await columnaOptIn();
  const filas = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM "User" WHERE id = ANY($1::text[]) AND "waActuaciones" IS TRUE`,
    userIds,
  );
  return new Set(filas.map((f) => f.id));
}

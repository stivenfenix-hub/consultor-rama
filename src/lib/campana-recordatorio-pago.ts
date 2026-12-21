import "server-only";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";

/**
 * Recordatorio de pago (8 dic 2026, pedido del dueño): a quien se le venció el
 * acceso (prueba o plan pagado), tiene MÁS DE 5 procesos y no ha pagado, hasta
 * que pague, pida no recibir más mensajes o el root desactive la cuenta:
 *  - WhatsApp (línea comercial): cada 3 días y solo los primeros 15 días después
 *    de vencer (21 dic 2026, para no molestar tanto): máximo 5 mensajes.
 *  - Correo: todos los días.
 *
 * - Empieza el día siguiente al vencimiento (ese día ya le llega "vencidoConProcesos").
 * - Una vez al día, desde las 9 a.m. (Bogotá); también fines de semana y festivos.
 * - El texto rota entre 3 versiones: el correo por día; el WhatsApp por mensaje
 *   (por día, cada 3 días saldría siempre la misma).
 * - No a admins, socios, cuentas desactivadas ni a quien pidió no recibir mensajes.
 */

export const CAMPANA_RECORDATORIO_PAGO = "recordatorioPago";
/** Más de 5 procesos (Rama + solo estados + SIC). */
const MIN_PROCESOS = 6;
/** WhatsApp: cada cuántos días y hasta cuántos días después de vencer. */
const WA_CADA_DIAS = 3;
const WA_HASTA_DIAS = 15;
/** Igual que subscription.ts: la prueba de los usuarios antiguos cuenta desde el lanzamiento. */
const LANZAMIENTO = "2026-10-22 05:00:00+00";
const ENLACE = "https://app.estradox.com/dashboard/suscripcion";

const WA: string[] = [
  `Hola, {nombre}. Le escribe Manuela, de Estradox.

{vacancia}Le recuerdo que su acceso venció {fecha} y sus {procesos} ya no se están vigilando: si sale un estado o una actuación nueva, no le va a llegar el aviso de las 7:00 a. m.

Puede activar su plan desde {precio} al mes aquí:
👉 ${ENLACE}

Si tiene alguna duda con el pago, respóndame y le ayudo.

Y si prefiere no recibir más mensajes, con toda confianza me avisa 🙏`,
  `Hola, {nombre}. Soy Manuela, de Estradox.

{vacancia}Sus {procesos} siguen guardados en su cuenta, pero desde {fecha} no los estamos revisando en la Rama Judicial ni en los estados electrónicos.

Para que vuelvan a vigilarse y le llegue el resumen cada mañana, active su plan (desde {precio} al mes):
👉 ${ENLACE}

Si prefiere pagar por transferencia o necesita unos días, respóndame por aquí.

Y si prefiere no recibir más mensajes, con toda confianza me avisa 🙏`,
  `Hola, {nombre}. Le escribe Manuela, de Estradox.

{vacancia}Un recordatorio rápido: su plan sigue pendiente de pago desde {fecha}, así que sus {procesos} no tienen vigilancia en este momento.

Lo activa en un minuto desde {precio} al mes:
👉 ${ENLACE}

Cualquier duda, respóndame y le ayudo con gusto.

Y si prefiere no recibir más mensajes, con toda confianza me avisa 🙏`,
];

const ASUNTOS = [
  "Recordatorio: sus {procesos} ya no se están vigilando",
  "Sus {procesos} siguen sin vigilancia en Estradox",
  "Su plan de Estradox sigue pendiente de pago",
];

const CORREO = `Hola, {nombre}:

Le escribe Manuela, de Estradox. Le recuerdo que su acceso venció **{fecha}** y sus **{procesos}** ya no se están vigilando en la Rama Judicial ni en los estados electrónicos: si sale un estado o una actuación nueva, no le va a llegar el aviso de las 7:00 a. m.

{vacancia}Puede activar su plan desde **{precio} al mes**:

{boton:👉 Activar mi plan|${ENLACE}}

Si tiene alguna duda con el pago o prefiere pagar por transferencia, escríbame por WhatsApp y le ayudo:

{boton:💬 Escribirle a Manuela por WhatsApp|{whatsapp}}

Manuela, de Estradox`;

const COMERCIAL_RESPALDO = "573013335444";

async function enlaceWhatsappComercial() {
  const [r] = await prisma.$queryRawUnsafe<{ numero: string | null }[]>(
    `SELECT numero FROM "WaEstado" WHERE cuenta = 'comercial'`,
  );
  const numero = (r?.numero ?? "").replace(/\D/g, "") || COMERCIAL_RESPALDO;
  return `https://wa.me/${numero}?text=${encodeURIComponent("Hola, Manuela. Tengo una pregunta sobre el pago de Estradox.")}`;
}

function palabra(s: string | null | undefined) {
  const p = (s ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : "";
}

export type CandidatoRecordatorio = {
  id: string;
  email: string;
  emailVerified: Date | null;
  firstName: string | null;
  name: string | null;
  whatsapp: string | null;
  hasta: Date;
  procesos: number;
  /** Ya pagó alguna vez (la vacancia solo se ofrece a quien nunca ha pagado). */
  pagoAntes: boolean;
  /** Días (Bogotá) desde que venció. */
  dias: number;
  /** Hoy le toca WhatsApp (WA_CADA_DIAS / WA_HASTA_DIAS). El correo sale siempre. */
  tocaWa: boolean;
};

/** Quiénes lo reciben hoy (también para contarlos en seco). */
export async function candidatosRecordatorioPago(): Promise<CandidatoRecordatorio[]> {
  const { asegurarTablasWa } = await import("./whatsapp");
  const { asegurarCola } = await import("./campanas");
  await Promise.all([asegurarTablasWa(), asegurarCola()]);
  await ensureColumn("User", "marketingOptOut", "BOOLEAN NOT NULL DEFAULT false");
  await ensureColumn("User", "desactivadoAt", "TIMESTAMPTZ");
  const { getPlan } = await import("./subscription");
  const { diasPrueba } = await getPlan();
  const filas = await prisma.$queryRawUnsafe<Omit<CandidatoRecordatorio, "procesos">[]>(
    `WITH s AS (
       SELECT u.*, coalesce(u.socio, false) AS es_socio,
              greatest(
                coalesce(u."trialEndsAt", greatest(u."createdAt", $1::timestamptz) + make_interval(days => $2::int)),
                coalesce(u."paidUntil", 'epoch'::timestamptz)
              ) AS hasta
       FROM "User" u
     )
     SELECT id, email, "emailVerified", "firstName", name, "whatsapp", hasta, EXISTS (SELECT 1 FROM "BoldPayment" b WHERE b."userId" = s.id AND b.status = 'PAID' AND b.tipo = 'plan') AS "pagoAntes",
            (now() AT TIME ZONE 'America/Bogota')::date - (hasta AT TIME ZONE 'America/Bogota')::date AS dias,
            ((now() AT TIME ZONE 'America/Bogota')::date - (hasta AT TIME ZONE 'America/Bogota')::date BETWEEN $4::int AND $5::int
             AND NOT EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m."userId" = s.id AND m.tipo = $3
                               AND (m."createdAt" AT TIME ZONE 'America/Bogota')::date > (now() AT TIME ZONE 'America/Bogota')::date - $4::int)) AS "tocaWa"
     FROM s
     WHERE role <> 'admin' AND NOT es_socio AND NOT "marketingOptOut" AND "desactivadoAt" IS NULL
       AND (coalesce("whatsapp", '') <> '' OR "emailVerified" IS NOT NULL)
       -- Venció antes de hoy (Bogotá): el mismo día ya le llega "vencidoConProcesos".
       AND (hasta AT TIME ZONE 'America/Bogota')::date < (now() AT TIME ZONE 'America/Bogota')::date
       AND NOT EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m."userId" = s.id AND m.tipo = $3
                         AND (m."createdAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date)
       AND NOT EXISTS (SELECT 1 FROM "CorreoCola" c WHERE c."userId" = s.id AND c.campana = $3
                         AND (c."createdAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date)
     ORDER BY hasta DESC`,
    LANZAMIENTO,
    diasPrueba,
    CAMPANA_RECORDATORIO_PAGO,
    WA_CADA_DIAS,
    WA_HASTA_DIAS,
  );
  if (filas.length === 0) return [];
  const { conteoProcesosPorUsuario } = await import("./estados");
  const conteo = await conteoProcesosPorUsuario(filas.map((f) => f.id));
  const sic = await prisma
    .$queryRawUnsafe<{ userId: string; n: number }[]>(
      `SELECT "userId", count(*)::int AS n FROM "SicRadicado" WHERE "userId" = ANY($1::text[]) GROUP BY 1`,
      filas.map((f) => f.id),
    )
    .catch(() => []);
  const sicDe = new Map(sic.map((r) => [r.userId, Number(r.n)]));
  return filas
    .map((f) => ({ ...f, procesos: (conteo.get(f.id) ?? 0) + (sicDe.get(f.id) ?? 0) }))
    .filter((f) => f.procesos >= MIN_PROCESOS);
}

function poner(texto: string, u: CandidatoRecordatorio, precio: string, vacancia = "") {
  const nombre = palabra(u.firstName) || palabra(u.name);
  const fecha = `el ${new Date(u.hasta).toLocaleDateString("es-CO", { day: "numeric", month: "long", timeZone: "America/Bogota" })}`;
  const t = nombre ? texto.replace(/\{nombre\}/g, nombre) : texto.replace(/, \{nombre\}/g, "");
  return t
    .replace(/\{vacancia\}/g, vacancia ? `${vacancia}\n\n` : "")
    .replace(/\{fecha\}/g, fecha)
    .replace(/\{procesos\}/g, `${u.procesos} procesos`)
    .replace(/\{precio\}/g, precio);
}

export async function enviarRecordatorioPago() {
  await ensureColumn("SiteSetting", "recordatorioPagoFecha", "TEXT");
  const { hoyBogota } = await import("./reporte-whatsapp");
  const hoy = hoyBogota();
  const [s] = await prisma.$queryRawUnsafe<{ f: string | null }[]>(
    `SELECT "recordatorioPagoFecha" AS f FROM "SiteSetting" WHERE id = 'site'`,
  );
  if (s?.f === hoy) return { omitido: "ya enviado hoy" };

  const elegidos = await candidatosRecordatorioPago();
  const { encolarWhatsapp } = await import("./whatsapp");
  const { correoHtml, correoTexto } = await import("./campanas");
  const { getPlan } = await import("./subscription");
  const plan = await getPlan();
  const precio = `$${plan.precio.toLocaleString("es-CO")}`;
  const enlaceWa = await enlaceWhatsappComercial();
  // Versión del correo del día: rota para que no le llegue el mismo texto dos días seguidos.
  const dia = Math.floor(Date.parse(`${hoy}T12:00:00Z`) / 86_400_000);
  const v = ((dia % WA.length) + WA.length) % WA.length;
  let whatsapp = 0;
  let correos = 0;
  const { vacanciaVigente, VACANCIA_WA, VACANCIA_CORREO } = await import("./vacancia");
  const conVacancia = (u: CandidatoRecordatorio) => vacanciaVigente() && !u.pagoAntes;
  for (const u of elegidos) {
    const telefono = (u.whatsapp ?? "").replace(/\D/g, "");
    if (telefono && u.tocaWa) {
      const vWa = Math.floor(u.dias / WA_CADA_DIAS) % WA.length;
      whatsapp += await encolarWhatsapp([
        { tipo: CAMPANA_RECORDATORIO_PAGO, userId: u.id, telefono, mensaje: poner(WA[vWa], u, precio, conVacancia(u) ? VACANCIA_WA : "") },
      ]);
    }
    if (u.emailVerified) {
      const texto = poner(CORREO, u, precio, conVacancia(u) ? VACANCIA_CORREO : "").replace("{whatsapp}", enlaceWa);
      correos += await prisma.$executeRawUnsafe(
        `INSERT INTO "CorreoCola" (campana, "userId", para, asunto, html, texto)
         SELECT $1, $2, $3, $4, $5, $6
         WHERE NOT EXISTS (SELECT 1 FROM "CorreoCola" WHERE campana = $1 AND "userId" = $2
           AND ("createdAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date)`,
        CAMPANA_RECORDATORIO_PAGO,
        u.id,
        u.email,
        poner(ASUNTOS[v], u, precio),
        correoHtml(texto),
        correoTexto(texto),
      );
    }
  }
  // Se marca al final: si algo falla antes, la próxima corrida lo reintenta.
  await prisma.$executeRawUnsafe(`UPDATE "SiteSetting" SET "recordatorioPagoFecha" = $1 WHERE id = 'site'`, hoy);
  return { usuarios: elegidos.length, whatsapp, correos };
}

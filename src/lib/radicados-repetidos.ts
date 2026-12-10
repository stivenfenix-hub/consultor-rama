import "server-only";
import { prisma } from "./db";

/**
 * Radicados repetidos entre cuentas (10 dic 2026, pedido del dueño): para que
 * nadie se salte la membresía creando otra cuenta, cada vez que un usuario carga
 * un proceso (Rama o SIC) que YA tenía otra cuenta, se le avisa al root para que
 * revise y decida si la desactiva. Nunca se desactiva nada solo: dos abogados de
 * partes contrarias vigilan el mismo radicado sin hacer trampa.
 *
 * El cron (cada 5 min) busca los repetidos nuevos y manda una notificación por
 * par de cuentas, con las señales que ayudan a decidir. El root los ve en
 * Panel admin → Usuarios → Procesos repetidos, y puede marcar un par como
 * "No es trampa" para que no vuelva a avisar.
 */

let listo = false;
async function asegurar() {
  if (listo) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RadicadoRepetido" (
      "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
      "otroUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
      radicado TEXT NOT NULL,
      "detectadoAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY ("userId", "otroUserId", radicado)
    )`);
  // Pares que el root revisó: "ignorado" = no es trampa, no se vuelve a avisar.
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "RepetidoRevisado" (
      "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
      "otroUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
      "revisadoAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY ("userId", "otroUserId")
    )`);
  listo = true;
}

/** Radicados de cada cuenta (Rama + SIC) con la fecha en que los cargó por primera vez. */
const RADICADOS = `
  SELECT "userId", radicado, min(t) AS t FROM (
    SELECT c."userId", c.radicado, (c."createdAt" AT TIME ZONE 'UTC') AS t FROM "Case" c
    UNION ALL
    SELECT s."userId", s.radicado, s."createdAt" AS t FROM "SicRadicado" s
  ) x GROUP BY "userId", radicado`;

export type ParRepetido = {
  userId: string;
  otroUserId: string;
  email: string;
  nombre: string;
  otroEmail: string;
  otroNombre: string;
  radicados: string[];
  creada: Date;
  otroCreada: Date;
  senales: string[];
  /** Señal fuerte: la cuenta original venció sin pagar o comparten WhatsApp. */
  probable: boolean;
  desactivada: boolean;
  ignorado: boolean;
};

async function senalesDe(
  pares: { userId: string; otroUserId: string; n: number }[],
): Promise<Map<string, { senales: string[]; probable: boolean }>> {
  const ids = [...new Set(pares.flatMap((p) => [p.userId, p.otroUserId]))];
  const us = await prisma.$queryRawUnsafe<
    { id: string; whatsapp: string | null; lastName: string | null; createdAt: Date; pago: boolean; total: number }[]
  >(
    `SELECT u.id, u.whatsapp, u."lastName", u."createdAt",
            EXISTS (SELECT 1 FROM "BoldPayment" b WHERE b."userId" = u.id AND b.status = 'PAID' AND b.tipo = 'plan') AS pago,
            (SELECT count(DISTINCT radicado)::int FROM "Case" c WHERE c."userId" = u.id) AS total
     FROM "User" u WHERE u.id = ANY($1::text[])`,
    ids,
  );
  const de = new Map(us.map((u) => [u.id, u]));
  const { suscripcionesDeTodos } = await import("./subscription");
  const subs = await suscripcionesDeTodos();
  const fmt = (d: Date) => new Date(d).toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" });
  const out = new Map<string, { senales: string[]; probable: boolean }>();
  for (const p of pares) {
    const b = de.get(p.userId);
    const a = de.get(p.otroUserId);
    if (!a || !b) continue;
    const senales: string[] = [];
    let probable = false;
    const subA = subs.get(a.id);
    if (subA?.estado === "vencida" && !a.pago) {
      senales.push(`la otra cuenta tiene el acceso vencido y nunca pagó${subA.accesoHasta ? ` (venció el ${fmt(subA.accesoHasta)})` : ""}`);
      probable = true;
    }
    const wa = (x: string | null) => (x ?? "").replace(/\D/g, "").slice(-10);
    if (wa(a.whatsapp) && wa(a.whatsapp) === wa(b.whatsapp)) {
      senales.push("las dos cuentas tienen el mismo WhatsApp");
      probable = true;
    }
    const ap = (x: string | null) => (x ?? "").trim().toLowerCase();
    if (ap(a.lastName) && ap(a.lastName) === ap(b.lastName)) senales.push("mismo apellido");
    if (new Date(b.createdAt) > new Date(a.createdAt)) senales.push(`la cuenta nueva se creó el ${fmt(b.createdAt)}, después de la otra (${fmt(a.createdAt)})`);
    if (b.total > 0 && p.n / b.total >= 0.5) senales.push(`${Math.round((p.n / b.total) * 100)} % de sus procesos ya estaban en la otra cuenta`);
    if (!probable && p.n === 1) senales.push("solo 1 proceso en común: puede ser el abogado de la otra parte");
    out.set(`${p.userId}|${p.otroUserId}`, { senales, probable });
  }
  return out;
}

/** Busca repetidos nuevos y avisa al root (lo llama el cron). */
export async function revisarRadicadosRepetidos() {
  await asegurar();
  const { asegurarTablasSic } = await import("./sic");
  await asegurarTablasSic();
  // "userId" = la cuenta que lo cargó DESPUÉS; "otroUserId" = la que ya lo tenía.
  const nuevos = await prisma.$queryRawUnsafe<{ userId: string; otroUserId: string; radicado: string }[]>(
    `WITH r AS (${RADICADOS})
     INSERT INTO "RadicadoRepetido" ("userId", "otroUserId", radicado)
     SELECT b."userId", a."userId", b.radicado
     FROM r b JOIN r a ON a.radicado = b.radicado AND a."userId" <> b."userId" AND a.t < b.t
     JOIN "User" ub ON ub.id = b."userId" JOIN "User" ua ON ua.id = a."userId"
     WHERE ub.role <> 'admin' AND ua.role <> 'admin'
     ON CONFLICT DO NOTHING
     RETURNING "userId", "otroUserId", radicado`,
  );
  if (nuevos.length === 0) return { nuevos: 0, avisos: 0 };

  // Un aviso por par de cuentas (salvo los que el root marcó "No es trampa").
  const ignorados = await prisma.$queryRawUnsafe<{ userId: string; otroUserId: string }[]>(
    `SELECT "userId", "otroUserId" FROM "RepetidoRevisado"`,
  );
  const fuera = new Set(ignorados.map((i) => `${i.userId}|${i.otroUserId}`));
  const porPar = new Map<string, { userId: string; otroUserId: string; radicados: string[] }>();
  for (const n of nuevos) {
    const k = `${n.userId}|${n.otroUserId}`;
    if (fuera.has(k)) continue;
    const p = porPar.get(k) ?? { userId: n.userId, otroUserId: n.otroUserId, radicados: [] };
    p.radicados.push(n.radicado);
    porPar.set(k, p);
  }
  if (porPar.size === 0) return { nuevos: nuevos.length, avisos: 0 };

  const pares = [...porPar.values()];
  const senales = await senalesDe(pares.map((p) => ({ ...p, n: p.radicados.length })));
  const ids = [...new Set(pares.flatMap((p) => [p.userId, p.otroUserId]))];
  const us = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true, firstName: true, lastName: true, name: true },
  });
  const nombre = (id: string) => {
    const u = us.find((x) => x.id === id);
    return u ? `${[u.firstName, u.lastName].filter(Boolean).join(" ") || u.name || "Sin nombre"} (${u.email})` : id;
  };
  const admins = await prisma.user.findMany({ where: { role: "admin" }, select: { id: true } });
  const { sendPushToUsers } = await import("./push");
  let avisos = 0;
  for (const p of pares) {
    const s = senales.get(`${p.userId}|${p.otroUserId}`);
    const n = p.radicados.length;
    await sendPushToUsers(
      admins.map((a) => a.id),
      {
        title: s?.probable ? "🚨 Posible cuenta para no pagar" : "⚠️ Proceso repetido en otra cuenta",
        body:
          `${nombre(p.userId)} cargó ${n === 1 ? `el proceso ${p.radicados[0]}, que` : `${n} procesos que`} ya tenía ${nombre(p.otroUserId)}.` +
          (s?.senales.length ? ` ${s.senales.join("; ")}.` : "") +
          " Revísalo y decide si desactivas la cuenta.",
        url: "/dashboard/admin/usuarios/repetidos",
        tag: `repetido-${p.userId}-${p.otroUserId}`,
      },
    ).catch((e) => console.error("[repetidos] aviso", e));
    avisos++;
  }
  return { nuevos: nuevos.length, avisos };
}

/** Todos los pares para la página del root (los probables primero). */
export async function paresRepetidos(): Promise<ParRepetido[]> {
  await asegurar();
  const filas = await prisma.$queryRawUnsafe<
    {
      userId: string;
      otroUserId: string;
      radicados: string[];
      email: string;
      nombre: string;
      otroEmail: string;
      otroNombre: string;
      creada: Date;
      otroCreada: Date;
      desactivada: boolean;
      ignorado: boolean;
      ultimo: Date;
    }[]
  >(
    `SELECT r."userId", r."otroUserId", array_agg(r.radicado ORDER BY r.radicado) AS radicados, max(r."detectadoAt") AS ultimo,
            ub.email, coalesce(nullif(trim(coalesce(ub."firstName", '') || ' ' || coalesce(ub."lastName", '')), ''), ub.name, 'Sin nombre') AS nombre,
            ua.email AS "otroEmail", coalesce(nullif(trim(coalesce(ua."firstName", '') || ' ' || coalesce(ua."lastName", '')), ''), ua.name, 'Sin nombre') AS "otroNombre",
            ub."createdAt" AS creada, ua."createdAt" AS "otroCreada",
            ub."desactivadoAt" IS NOT NULL AS desactivada,
            EXISTS (SELECT 1 FROM "RepetidoRevisado" v WHERE v."userId" = r."userId" AND v."otroUserId" = r."otroUserId") AS ignorado
     FROM "RadicadoRepetido" r JOIN "User" ub ON ub.id = r."userId" JOIN "User" ua ON ua.id = r."otroUserId"
     GROUP BY r."userId", r."otroUserId", ub.id, ua.id
     ORDER BY max(r."detectadoAt") DESC`,
  );
  const senales = await senalesDe(filas.map((f) => ({ userId: f.userId, otroUserId: f.otroUserId, n: f.radicados.length })));
  return filas
    .map((f) => {
      const s = senales.get(`${f.userId}|${f.otroUserId}`);
      return { ...f, senales: s?.senales ?? [], probable: !!s?.probable };
    })
    .sort((a, b) => Number(a.ignorado) - Number(b.ignorado) || Number(b.probable) - Number(a.probable));
}

/** El root marca un par como "No es trampa": no vuelve a avisar por esas dos cuentas. */
export async function ignorarPar(userId: string, otroUserId: string) {
  await asegurar();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "RepetidoRevisado" ("userId", "otroUserId") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    userId,
    otroUserId,
  );
}

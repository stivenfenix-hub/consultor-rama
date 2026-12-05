import "server-only";
import { nombreLegible } from "./case-detail";
import { prisma } from "./db";
import { esDiaHabil } from "./dias-habiles";
import { SIC_BASE, hojasDelRadicado, leerListado, leerPdfSic } from "./sic-pdf";

// ---------- Procesos ante la SIC (4 dic 2026) ----------
// La Delegatura para Asuntos Jurisdiccionales de la Superintendencia de Industria y
// Comercio publica cada día hábil un PDF de estados (500 a 900 procesos) y otro de
// fijaciones en lista. Aquí se leen y se cruzan con los radicados de la SIC que
// vigilan los abogados ("24-323077"). Los avisos salen en el resumen de las 7 a. m.
//
// No se usa la "Consulta de Trámites" de la SIC: pide captcha. La lectura va desde el
// cron de Hostinger porque son pocas peticiones (el listado cada media hora y cada
// PDF una sola vez) a un sitio distinto de la Rama.

const CADA_MIN = 30;
const UA = "Mozilla/5.0 (compatible; Estradox)";
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

let tablas: Promise<void> | null = null;
export const asegurarTablasSic = () =>
  (tablas ??= (async () => {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SicControl" (
        id INTEGER PRIMARY KEY,
        "proximaAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "revisadoAt" TIMESTAMPTZ,
        "ultimoError" TEXT
      )`);
    // Publicaciones del listado que aún no se han leído (para el panel del root).
    await prisma.$executeRawUnsafe(`ALTER TABLE "SicControl" ADD COLUMN IF NOT EXISTS pendientes INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`INSERT INTO "SicControl" (id) VALUES (1) ON CONFLICT DO NOTHING`);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SicPublicacion" (
        id SERIAL PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        titulo TEXT NOT NULL,
        tipo TEXT NOT NULL,
        fecha DATE,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SicEntrada" (
        id SERIAL PRIMARY KEY,
        "publicacionId" INTEGER NOT NULL REFERENCES "SicPublicacion"(id) ON DELETE CASCADE,
        radicado TEXT NOT NULL,
        clase TEXT,
        demandante TEXT,
        demandado TEXT,
        detalle TEXT,
        url TEXT
      )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "SicEntrada_radicado" ON "SicEntrada" (radicado)`);
    // avisadoHasta / vistoHasta: última publicación (id) ya avisada o ya vista por el abogado.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SicRadicado" (
        "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
        radicado TEXT NOT NULL,
        "avisadoHasta" INTEGER NOT NULL DEFAULT 0,
        "vistoHasta" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY ("userId", radicado)
      )`);
    // Cada vez que el abogado intenta agregar radicados (5 dic 2026), para soporte del root.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SicCarga" (
        id SERIAL PRIMARY KEY,
        "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
        texto TEXT NOT NULL,
        agregados INTEGER NOT NULL DEFAULT 0,
        repetidos INTEGER NOT NULL DEFAULT 0,
        invalidos TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "SicCarga_user" ON "SicCarga" ("userId", id DESC)`);
  })().catch((e) => {
    tablas = null;
    throw e;
  }));

// ---------- Lectura de las publicaciones ----------

async function pedir(url: string, ms = 45_000) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms), cache: "no-store" });
  if (!r.ok) throw new Error(`La SIC respondió HTTP ${r.status}`);
  return r;
}

/**
 * Lo llama el cron de cada 5 minutos. Lee lo que la SIC haya publicado desde la
 * última vez: días hábiles de 5 a. m. a 6 p. m., cada media hora. Si algo falla
 * espera 2 horas (nunca insiste) y lo retoma donde iba.
 */
export async function revisarSic(): Promise<{ nuevas: number } | null> {
  const bogota = new Date(Date.now() - 5 * 3_600_000);
  const h = bogota.getUTCHours();
  if (h < 5 || h >= 18 || !esDiaHabil(bogota)) return null;
  await asegurarTablasSic();
  // Solo una corrida a la vez: quien mueve la próxima hora es quien revisa.
  const turno = await prisma.$executeRawUnsafe(
    `UPDATE "SicControl" SET "proximaAt" = now() + make_interval(mins => $1::int) WHERE id = 1 AND "proximaAt" <= now()`,
    CADA_MIN,
  );
  if (!turno) return null;
  let nuevas = 0;
  try {
    const html = await (await pedir(`${SIC_BASE}/temas/asuntos-jurisdiccionales/notificaciones`)).text();
    const listado = leerListado(html);
    if (!listado.length) throw new Error("El listado de la SIC llegó vacío (¿cambió la página?)");
    const ya = new Set(
      (
        await prisma.$queryRawUnsafe<{ url: string }[]>(
          `SELECT url FROM "SicPublicacion" WHERE url = ANY($1::text[])`,
          listado.map((p) => p.url),
        )
      ).map((p) => p.url),
    );
    // De la más antigua a la más nueva, para que los id queden en orden.
    const porLeer = listado.filter((x) => !ya.has(x.url)).reverse();
    await prisma.$executeRawUnsafe(`UPDATE "SicControl" SET pendientes = $1 WHERE id = 1`, porLeer.length);
    for (const p of porLeer) {
      await espera(2_000);
      const filas = await leerPdfSic(new Uint8Array(await (await pedir(p.url)).arrayBuffer()), p.tipo);
      if (!filas.length) throw new Error(`${p.titulo}: no se encontró ningún radicado en el PDF`);
      // Publicación y filas en una sola instrucción: o quedan las dos o ninguna.
      await prisma.$executeRawUnsafe(
        `WITH p AS (
           INSERT INTO "SicPublicacion" (url, titulo, tipo, fecha) VALUES ($1, $2, $3, $4::date)
           ON CONFLICT (url) DO NOTHING RETURNING id)
         INSERT INTO "SicEntrada" ("publicacionId", radicado, clase, demandante, demandado, detalle, url)
         SELECT p.id, e.radicado, e.clase, e.demandante, e.demandado, e.detalle, e.url
         FROM p, jsonb_to_recordset($5::jsonb)
           AS e(radicado TEXT, clase TEXT, demandante TEXT, demandado TEXT, detalle TEXT, url TEXT)`,
        p.url,
        p.titulo,
        p.tipo,
        p.fecha,
        JSON.stringify(filas),
      );
      await prisma.$executeRawUnsafe(`UPDATE "SicControl" SET pendientes = greatest(0, pendientes - 1) WHERE id = 1`);
      nuevas++;
    }
    await prisma.$executeRawUnsafe(`UPDATE "SicControl" SET "revisadoAt" = now(), "ultimoError" = NULL WHERE id = 1`);
  } catch (e) {
    await prisma.$executeRawUnsafe(
      `UPDATE "SicControl" SET "ultimoError" = $1, "proximaAt" = now() + interval '2 hours' WHERE id = 1`,
      (e instanceof Error ? e.message : String(e)).slice(0, 300),
    );
    throw e;
  }
  return { nuevas };
}

/** Última revisión y última publicación leída (para mostrar que la vigilancia está al día). */
export async function estadoSic() {
  await asegurarTablasSic();
  const [c] = await prisma.$queryRawUnsafe<
    { revisadoAt: Date | null; ultimoError: string | null; titulo: string | null; fecha: Date | null }[]
  >(
    `SELECT c."revisadoAt", c."ultimoError", p.titulo, p.fecha FROM "SicControl" c
     LEFT JOIN LATERAL (SELECT titulo, fecha FROM "SicPublicacion" WHERE tipo = 'estado' ORDER BY fecha DESC NULLS LAST, id DESC LIMIT 1) p ON true
     WHERE c.id = 1`,
  );
  return c ?? null;
}

/** Resumen para el Panel admin: publicaciones de las últimas 24 horas y lo que se factura. */
export async function resumenSic() {
  await asegurarTablasSic();
  const [r] = await prisma.$queryRawUnsafe<
    {
      revisadoAt: Date | null;
      proximaAt: Date;
      ultimoError: string | null;
      pendientes: number;
      revisadas: number;
      encontrados: number;
      porAvisar: number;
      radicados: number;
      usuarios: number;
      facturables: number;
    }[]
  >(
    `SELECT c."revisadoAt", c."proximaAt", c."ultimoError", c.pendientes,
       (SELECT count(*)::int FROM "SicPublicacion" WHERE "createdAt" > now() - interval '24 hours') AS revisadas,
       (SELECT count(*)::int FROM "SicRadicado" r JOIN "SicEntrada" e ON e.radicado = r.radicado
          JOIN "SicPublicacion" p ON p.id = e."publicacionId" WHERE p."createdAt" > now() - interval '24 hours') AS encontrados,
       (SELECT count(*)::int FROM "SicRadicado" r JOIN "SicEntrada" e ON e.radicado = r.radicado
          WHERE e."publicacionId" > greatest(r."avisadoHasta", r."vistoHasta")) AS "porAvisar",
       (SELECT count(DISTINCT radicado)::int FROM "SicRadicado") AS radicados,
       (SELECT count(DISTINCT "userId")::int FROM "SicRadicado") AS usuarios,
       (SELECT count(*)::int FROM "SicRadicado" r JOIN "User" u ON u.id = r."userId"
          WHERE u.role <> 'admin' AND NOT coalesce(u.socio, false) AND u."paidUntil" > now()) AS facturables
     FROM "SicControl" c WHERE c.id = 1`,
  );
  return r ?? null;
}

// ---------- Radicados de cada abogado ----------

/** Agrega radicados ya normalizados. Lo que salió antes se ve en la página, pero no se avisa. */
export async function agregarRadicadosSic(userId: string, radicados: string[]) {
  await asegurarTablasSic();
  return prisma.$executeRawUnsafe(
    `INSERT INTO "SicRadicado" ("userId", radicado, "avisadoHasta", "vistoHasta")
     SELECT $1, r, m.id, m.id FROM unnest($2::text[]) r, (SELECT coalesce(max(id), 0) AS id FROM "SicPublicacion") m
     ON CONFLICT DO NOTHING`,
    userId,
    radicados,
  );
}

/** Deja constancia de una carga (también las que no pasaron porque algo no era un radicado). */
export async function registrarCargaSic(
  userId: string,
  c: { texto: string; agregados: number; repetidos: number; invalidos: string[] },
) {
  await asegurarTablasSic();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "SicCarga" ("userId", texto, agregados, repetidos, invalidos) VALUES ($1, $2, $3, $4, $5)`,
    userId,
    c.texto.slice(0, 2000),
    c.agregados,
    c.repetidos,
    c.invalidos.length ? c.invalidos.join(", ").slice(0, 500) : null,
  );
}

/** Tabla de Usuarios del root: radicados de la SIC y cargas de cada uno. */
export async function resumenSicPorUsuario(ids: string[]) {
  await asegurarTablasSic();
  const filas = await prisma.$queryRawUnsafe<{ userId: string; radicados: number; cargas: number; conError: number }[]>(
    `SELECT u.id AS "userId",
            (SELECT count(*)::int FROM "SicRadicado" r WHERE r."userId" = u.id) AS radicados,
            (SELECT count(*)::int FROM "SicCarga" c WHERE c."userId" = u.id) AS cargas,
            (SELECT count(*)::int FROM "SicCarga" c WHERE c."userId" = u.id AND c.invalidos IS NOT NULL) AS "conError"
     FROM "User" u WHERE u.id = ANY($1::text[])`,
    ids,
  );
  return new Map(filas.map((f) => [f.userId, f]));
}

/** Detalle de un usuario para el root: sus radicados (con lo publicado) y sus cargas, de a porPagina. */
export async function detalleSicUsuario(userId: string, desde: { radicados?: number; cargas?: number } = {}, porPagina = 20) {
  await asegurarTablasSic();
  const [radicados, cargas, [t]] = await Promise.all([
    prisma.$queryRawUnsafe<
      { radicado: string; createdAt: Date; publicaciones: number; ultima: Date | null; partes: string | null }[]
    >(
      `SELECT r.radicado, r."createdAt", count(e.id)::int AS publicaciones, max(p.fecha) AS ultima,
              (array_agg(nullif(concat_ws(' vs ', e.demandante, e.demandado), '') ORDER BY p.fecha DESC NULLS LAST)
                 FILTER (WHERE e.demandante IS NOT NULL))[1] AS partes
       FROM "SicRadicado" r
       LEFT JOIN "SicEntrada" e ON e.radicado = r.radicado
       LEFT JOIN "SicPublicacion" p ON p.id = e."publicacionId"
       WHERE r."userId" = $1
       GROUP BY r.radicado, r."createdAt"
       ORDER BY r."createdAt" DESC, r.radicado
       LIMIT $2 OFFSET $3`,
      userId,
      porPagina,
      desde.radicados ?? 0,
    ),
    prisma.$queryRawUnsafe<
      { id: number; texto: string; agregados: number; repetidos: number; invalidos: string | null; createdAt: Date }[]
    >(
      `SELECT id, texto, agregados, repetidos, invalidos, "createdAt" FROM "SicCarga"
       WHERE "userId" = $1 ORDER BY id DESC LIMIT $2 OFFSET $3`,
      userId,
      porPagina,
      desde.cargas ?? 0,
    ),
    prisma.$queryRawUnsafe<{ radicados: number; cargas: number }[]>(
      `SELECT (SELECT count(*)::int FROM "SicRadicado" WHERE "userId" = $1) AS radicados,
              (SELECT count(*)::int FROM "SicCarga" WHERE "userId" = $1) AS cargas`,
      userId,
    ),
  ]);
  return { radicados, cargas, totales: t ?? { radicados: 0, cargas: 0 } };
}

export async function quitarRadicadoSic(userId: string, radicado: string) {
  await asegurarTablasSic();
  return prisma.$executeRawUnsafe(`DELETE FROM "SicRadicado" WHERE "userId" = $1 AND radicado = $2`, userId, radicado);
}

export async function contarRadicadosSic(userId: string) {
  await asegurarTablasSic();
  const [r] = await prisma.$queryRawUnsafe<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM "SicRadicado" WHERE "userId" = $1`,
    userId,
  );
  return r?.n ?? 0;
}

export type AparicionSic = {
  /** Fila de la publicación (para pedir sus PDF). */
  id: number;
  publicacionId: number;
  titulo: string;
  fecha: Date | null;
  pdf: string;
  clase: string | null;
  demandante: string | null;
  demandado: string | null;
  detalle: string | null;
  url: string | null;
  nueva: boolean;
};

/** Radicados del abogado (o uno solo) con todo lo publicado de cada uno (primero los de novedad más reciente). */
export async function radicadosSic(userId: string, solo: string | null = null): Promise<{ radicado: string; apariciones: AparicionSic[] }[]> {
  await asegurarTablasSic();
  const filas = await prisma.$queryRawUnsafe<(Omit<AparicionSic, "publicacionId"> & { radicado: string; publicacionId: number | null })[]>(
    `SELECT r.radicado, e.id, p.id AS "publicacionId", p.titulo, p.fecha, p.url AS pdf,
            e.clase, e.demandante, e.demandado, e.detalle, e.url, coalesce(p.id > r."vistoHasta", false) AS nueva
     FROM "SicRadicado" r
     LEFT JOIN "SicEntrada" e ON e.radicado = r.radicado
     LEFT JOIN "SicPublicacion" p ON p.id = e."publicacionId"
     WHERE r."userId" = $1 AND ($2::text IS NULL OR r.radicado = $2)
     ORDER BY p.fecha DESC NULLS LAST, p.id DESC, r."createdAt" DESC`,
    userId,
    solo,
  );
  const por = new Map<string, AparicionSic[]>();
  for (const { radicado, publicacionId, ...f } of filas) {
    const lista = por.get(radicado) ?? [];
    if (publicacionId !== null) lista.push({ publicacionId, ...f });
    por.set(radicado, lista);
  }
  return [...por].map(([radicado, apariciones]) => ({ radicado, apariciones }));
}

/** "Demandante vs Demandado", como en los procesos de la Rama. null si aún no se conocen. */
export function tituloSic(apariciones: AparicionSic[]) {
  const a = apariciones.find((x) => x.demandante && x.demandado);
  return a ? `${nombreLegible(a.demandante!)} vs ${nombreLegible(a.demandado!)}` : null;
}

export async function marcarSicVisto(userId: string, radicado: string, hasta: number) {
  await prisma.$executeRawUnsafe(
    `UPDATE "SicRadicado" SET "vistoHasta" = $3 WHERE "userId" = $1 AND radicado = $2 AND "vistoHasta" < $3`,
    userId,
    radicado,
    hasta,
  );
}

/**
 * PDF de una novedad, solo si el abogado vigila ese radicado. "providencia": el auto o
 * la sentencia, que el visor oficial enlaza. "publicacion": el estado o la fijación
 * (con `recorte`, solo las hojas del radicado). null si no existe.
 */
export async function archivoSic(userId: string, id: number, doc: "providencia" | "publicacion", recorte: boolean) {
  await asegurarTablasSic();
  const [e] = await prisma.$queryRawUnsafe<{ radicado: string; url: string | null; pdf: string; titulo: string }[]>(
    `SELECT e.radicado, e.url, p.url AS pdf, p.titulo FROM "SicEntrada" e
     JOIN "SicPublicacion" p ON p.id = e."publicacionId"
     JOIN "SicRadicado" r ON r.radicado = e.radicado AND r."userId" = $1
     WHERE e.id = $2`,
    userId,
    id,
  );
  if (!e || (doc === "providencia" && !e.url)) return null;
  let url = e.pdf;
  if (doc === "providencia") {
    if (new URL(e.url!).hostname !== "visordocs.sic.gov.co") return null;
    const visor = await (await pedir(e.url!, 20_000)).text();
    const m = visor.match(/changeURL\('(https:\/\/visordocs\.sic\.gov\.co(?::\d+)?\/[^']+\.pdf[^']*)'/i);
    if (!m) throw new Error("El visor de la SIC no trae el PDF");
    url = m[1];
  }
  const datos = new Uint8Array(await (await pedir(url, 25_000)).arrayBuffer());
  const hojas = doc === "publicacion" && recorte ? await hojasDelRadicado(datos, e.radicado).catch(() => null) : null;
  return { datos: hojas ?? datos, nombre: doc === "providencia" ? `SIC ${e.radicado}` : e.titulo };
}

// ---------- Avisos (resumen de las 7 a. m.) ----------

export type SicPorAvisar = {
  userId: string;
  radicado: string;
  publicacionId: number;
  titulo: string;
  fecha: Date | null;
  detalle: string | null;
};

/** Novedades de la SIC que el abogado no ha visto y aún no se le han avisado. */
export async function sicPorAvisar(): Promise<SicPorAvisar[]> {
  await asegurarTablasSic();
  return prisma.$queryRawUnsafe<SicPorAvisar[]>(
    `SELECT r."userId", r.radicado, p.id AS "publicacionId", p.titulo, p.fecha, e.detalle
     FROM "SicRadicado" r
     JOIN "SicEntrada" e ON e.radicado = r.radicado
     JOIN "SicPublicacion" p ON p.id = e."publicacionId"
     WHERE p.id > greatest(r."avisadoHasta", r."vistoHasta")
     ORDER BY r."userId", r.radicado, p.id DESC`,
  );
}

export async function marcarSicAvisado(userId: string, hasta: number) {
  await prisma.$executeRawUnsafe(
    `UPDATE "SicRadicado" SET "avisadoHasta" = $2 WHERE "userId" = $1 AND "avisadoHasta" < $2`,
    userId,
    hasta,
  );
}

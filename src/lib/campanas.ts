import "server-only";
import { prisma } from "./db";
import { randomUUID } from "node:crypto";
import { guardarArchivo, leerArchivo } from "./firma-storage";
import { sendMail } from "./mailer";
import { LOGOS, urlAbsoluta } from "./marca";

/**
 * Campañas del root (Panel admin → Campañas).
 *
 * Campaña "firma-gratis": invita a probar la Firma Electrónica a quienes aún
 * no han enviado ningún documento a firmar, tengan o no procesos (la primera
 * firma es gratis para todos).
 *
 * Los envíos salen de a poco durante el día:
 *   - WhatsApp: por la cola del WhatsApp comercial (pausa de 25 a 70 s entre
 *     mensajes, de 7:01 a.m. a 8 p.m. y con su máximo diario).
 *   - Correo: cola propia ("CorreoCola") que el cron de cada 5 minutos va
 *     vaciando de a 2 o 3, de 8 a.m. a 7 p.m., con un máximo diario (el
 *     cupo del buzón también lo usan los avisos).
 */

export const CAMPANA_FIRMA = "firma-gratis";
/**
 * El buzón permite 1.000 correos al día (plan pago desde el 4 dic 2026). Las campañas
 * usan hasta 400; el resto queda para verificaciones, resumen de las 7 a.m., firmas y pagos.
 */
export const CORREOS_CAMPANA_DIA = 400;
const APP_URL = process.env.APP_URL ?? "https://app.estradox.com";
export const ENLACE_FIRMAS = `${APP_URL}/dashboard/firmas`;
/**
 * Ejemplo de firma en UNA imagen (poder firmado + certificado, lado a lado): los
 * abogados desconfían de abrir PDF adjuntos (virus), una imagen se ve sin abrir nada.
 * Vive en public/campanas (la sirve la app). El WhatsApp la manda con el texto de pie.
 */
export const IMAGEN_EJEMPLO_FIRMA = `${APP_URL}/campanas/firma-ejemplo.jpg`;

export const PLANTILLA_WA_FIRMA = `Hola Dr(a). {apellido}, ¿sus clientes todavía tienen que ir a la notaría para firmar un poder? 📄🏃‍♂️

En Estradox acabamos de lanzar la nueva *Firma Electrónica* con validez jurídica (Ley 527 de 1999 y Ley 2213 de 2022). Ahora puede enviar poderes, contratos de honorarios o pagarés, y su cliente firma directamente desde el celular en minutos.

Usted elige el nivel de seguridad, hasta el más alto: código por WhatsApp o correo + foto de la cédula + reconocimiento facial.

🎁 Le activamos *1 firma 100 % GRATIS* en su cuenta.

Pruébela sin pagar nada: envíe su primer documento y vea cómo recibe el PDF sellado y certificado.
👉 {enlace}

Quedamos atentos si tiene alguna duda con su primer envío. ¡Feliz semana!`;

export const ASUNTO_CORREO_FIRMA = "🎁 Le regalamos su primera Firma Electrónica (poderes sin ir a notaría)";

export const PLANTILLA_CORREO_FIRMA = `Estimado/a Dr(a). {apellido}:

Sabemos que hacer que un cliente imprima, firme, vaya a la notaría y escanee un documento es un proceso del pasado que retrasa el inicio de sus procesos judiciales.

Por eso hoy lanzamos la **Firma Electrónica de Estradox**: sus clientes firman poderes especiales, contratos de honorarios y pagarés directamente desde el celular, con total validez jurídica bajo la Ley 527 de 1999 y la Ley 2213 de 2022.

**¿Cómo funciona? Es tan fácil como contar hasta 3:**
1️⃣ **Sube su documento:** cargue su PDF o Word en Estradox (o use una plantilla) y marque dónde firma su cliente.
2️⃣ **El cliente firma desde el celular:** le llega un enlace por WhatsApp o correo, valida su identidad (código, cédula y rostro) y firma con el dedo en segundos.
3️⃣ **Recibe el PDF certificado:** le llega el documento sellado con fecha, hora exacta y certificado de trazabilidad. ¡Listo para radicar!

🎁 **¡Su primera firma es nuestra!**
Le activamos 1 firma totalmente GRATIS en su cuenta para que pruebe la tecnología sin pagar nada. Después, cada documento firmado y certificado cuesta desde $4.900 COP.

{boton}

**¿Qué puede firmar electrónicamente?**
✅ Poderes especiales (civil, laboral, familia, administrativo, tutelas).
✅ Contratos de honorarios.
✅ Pagarés.
✅ Contratos de arrendamiento y promesas de compraventa.

Nota: los documentos con solemnidad estricta, como poderes generales, escrituras públicas de inmuebles y testamentos, aún requieren el trámite notarial presencial.

Pruebe su primera firma hoy mismo y descubra lo rápido que es agilizar sus procesos.

Un cordial saludo,
El equipo de Estradox`;

/**
 * Campaña "sic-lanzamiento" (4 dic 2026): anuncia la vigilancia de procesos en la SIC.
 * Va a todos los abogados menos al socio, que no debe ver la SIC ni sus precios.
 */
export const CAMPANA_SIC = "sic-lanzamiento";
/** Correos de la SIC por día: el resto del cupo queda para los automáticos (vencimientos, etc.). */
const CORREOS_SIC_DIA = 300;
export const ENLACE_SIC = `${APP_URL}/dashboard/sic`;

/** Va en el encabezado del correo, al lado del logo de Estradox. */
const LOGO_SIC = { src: `${APP_URL}/marca/sic.png`, alt: "Superintendencia de Industria y Comercio", ancho: 130 };

export const ASUNTO_CORREO_SIC = "Nuevo en Estradox: vigilamos tus procesos en la SIC";

export const plantillaCorreoSic = (precio: number) => `Hola {nombre}:

Ahora Estradox también vigila tus procesos ante la **Superintendencia de Industria y Comercio**: protección al consumidor, competencia desleal y propiedad industrial.

Agregas el radicado una sola vez y nosotros revisamos los estados y las fijaciones en lista que publica la SIC cada día hábil. Si sale tu proceso:

✅ Te avisamos en el resumen de las 7:00 a. m.
✅ Ves el auto o la sentencia en PDF, sin salir de Estradox.
✅ Tienes las partes, las actuaciones y los documentos en un solo lugar.

{boton}

**¿Cuánto vale?** En tu prueba gratis agregas todos los que quieras, sin costo. Con plan pago, cada radicado vale $${precio.toLocaleString("es-CO")} al mes y se suma a tu plan.

**¿Cómo empiezo?** Entra a "Procesos en la SIC", toca "+ Agregar proceso" y escribe el radicado con el año y el número, por ejemplo 24-323077.

Esta función está en beta. Si algo no te cuadra, responde este correo y lo revisamos.

Equipo Estradox

Estradox es un servicio privado, independiente de la SIC.`;

export const PLANTILLA_WA_SIC = `Hola {nombre}, ahora Estradox también vigila tus procesos en la *Superintendencia de Industria y Comercio (SIC)*. ⚖️

Agregas el radicado una sola vez. Si la SIC publica algo de tu proceso, te avisamos en el resumen de las 7:00 a. m. y ves el PDF sin salir de Estradox.

En la prueba gratis agregas todos los que quieras, sin costo.

👉 {enlace}

Si tienes alguna duda, responde este mensaje.`;

/**
 * Los WhatsApp de la SIC esperan aparte (estado 'espera') y el cron los pasa de a uno
 * cuando la cola del comercial está vacía: así no atrasan ni le quitan cupo a los
 * automáticos (vencimientos, bienvenidas, códigos de firma).
 */
const TIPO_WA_SIC = "campanaSic";
const WA_SIC_DIA = 25;

/** Deja los WhatsApp de la SIC en espera (sin repetir a quien ya lo tiene). */
export async function encolarWhatsappSic(
  mensajes: { userId: string; telefono: string; mensaje: string; imagen: string | null }[],
): Promise<number> {
  const { asegurarTablasWa } = await import("./whatsapp");
  await asegurarTablasWa();
  let n = 0;
  for (const m of mensajes) {
    n += await prisma.$executeRawUnsafe(
      `INSERT INTO "WaMensaje" (cuenta, "userId", tipo, telefono, mensaje, estado, "adjuntoUrl", "adjuntoNombre")
       SELECT 'comercial', $1, $2, $3, $4, 'espera', $5, $6
       WHERE NOT EXISTS (SELECT 1 FROM "WaMensaje" WHERE tipo = $2 AND ("userId" = $1 OR telefono = $3)
                           AND estado IN ('espera', 'pendiente', 'enviando', 'enviado'))`,
      m.userId,
      TIPO_WA_SIC,
      m.telefono.replace(/\D/g, ""),
      m.mensaje,
      m.imagen,
      m.imagen ? "campana.jpg" : null,
    );
  }
  return n;
}

/** Cron de cada 5 minutos: suelta 1 WhatsApp de la SIC, de 8 a.m. a 7 p.m., con la cola del comercial vacía. */
export async function liberarWhatsappSic(): Promise<number> {
  const h = horaBogota();
  if (h < 8 || h >= 19) return 0;
  const { asegurarTablasWa } = await import("./whatsapp");
  await asegurarTablasWa();
  return prisma.$executeRawUnsafe(
    `UPDATE "WaMensaje" SET estado = 'pendiente', "createdAt" = now()
     WHERE id = (SELECT id FROM "WaMensaje" WHERE tipo = $1 AND estado = 'espera' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
       AND NOT EXISTS (SELECT 1 FROM "WaMensaje" WHERE cuenta = 'comercial' AND estado IN ('pendiente', 'enviando'))
       AND (SELECT count(*) FROM "WaMensaje" WHERE tipo = $1 AND estado <> 'espera'
              AND ("createdAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date) < $2::int`,
    TIPO_WA_SIC,
    WA_SIC_DIA,
  );
}

/** WhatsApp de la SIC: cuántos esperan y cuántos salieron. */
export async function resumenWhatsappSic() {
  const { asegurarTablasWa } = await import("./whatsapp");
  await asegurarTablasWa();
  const [r] = await prisma.$queryRawUnsafe<{ cola: number; enviados: number; fallidos: number }[]>(
    `SELECT count(*) FILTER (WHERE estado IN ('espera', 'pendiente', 'enviando'))::int AS cola,
            count(*) FILTER (WHERE estado = 'enviado')::int AS enviados,
            count(*) FILTER (WHERE estado = 'fallido')::int AS fallidos
     FROM "WaMensaje" WHERE tipo = $1`,
    TIPO_WA_SIC,
  );
  return r;
}

/** En la campaña de la SIC, {boton} y {enlace} llevan a Procesos en la SIC (no a Firmas). */
export const textoSic = (t: string) =>
  t.replace(/\{boton\}/g, `{boton:Vigilar mis procesos en la SIC →|${ENLACE_SIC}}`).replace(/\{enlace\}/g, ENLACE_SIC);

const BOTON_CORREO = "Enviar mi primer documento GRATIS →";

function primerApellido(lastName: string | null, name: string | null) {
  const a = (lastName ?? "").trim().split(/\s+/)[0] || (name ?? "").trim().split(/\s+/).slice(1)[0] || "";
  return a ? a.charAt(0).toUpperCase() + a.slice(1).toLowerCase() : "";
}

/** Pone apellido, nombre y enlace ("Dr(a). {apellido}" -> "Dr(a)." si no hay apellido). */
export function personalizar(texto: string, u: { firstName: string | null; lastName: string | null; name: string | null }) {
  const apellido = primerApellido(u.lastName, u.name);
  const nombre = (u.firstName || u.name || "").trim().split(/\s+/)[0] ?? "";
  let t = apellido ? texto.replace(/\{apellido\}/g, apellido) : texto.replace(/ ?\{apellido\}/g, "");
  t = nombre ? t.replace(/\{nombre\}/g, nombre) : t.replace(/ ?\{nombre\}/g, "");
  return t.replace(/\{enlace\}/g, ENLACE_FIRMAS);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Texto del correo → HTML sencillo: párrafos, **negrilla**, {boton} y enlaces. */
export function correoHtml(texto: string, imagen?: string | null, logo?: { src: string; alt: string; ancho: number } | null) {
  const parrafos = texto.split(/\n{2,}/).map((p) => {
    if (p.trim() === "{imagen}") {
      const src = imagen ?? IMAGEN_EJEMPLO_FIRMA;
      const alt = imagen ? "Estradox" : "Ejemplo: poder firmado electrónicamente y su certificado de auditoría";
      return `<p style="margin:18px 0"><a href="${src}"><img src="${src}" width="580" alt="${alt}" style="display:block;width:100%;max-width:580px;height:auto;border:1px solid #ddd6fe;border-radius:8px"></a></p>`;
    }
    if (p.trim() === "{boton}") {
      return `<p style="text-align:center;margin:26px 0"><a href="${ENLACE_FIRMAS}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:10px;font-size:16px">${BOTON_CORREO}</a></p>`;
    }
    // Botón con su propio texto y enlace: {boton:Texto|https://...} (p. ej. el de WhatsApp, en verde).
    const b = p.trim().match(/^\{boton:(.+?)\|(https?:\/\/\S+?)\}$/);
    if (b) {
      const color = /^https:\/\/wa\.me\//.test(b[2]) ? "#16a34a" : "#7c3aed";
      return `<p style="text-align:center;margin:26px 0"><a href="${esc(b[2])}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:10px;font-size:16px">${esc(b[1])}</a></p>`;
    }
    const html = esc(p)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#7c3aed">$1</a>')
      .replace(/\n/g, "<br>");
    return `<p style="margin:0 0 14px;line-height:1.55">${html}</p>`;
  });
  return `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:580px;margin:0 auto;color:#1d1b2e;font-size:15px">
      ${
        logo
          ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr>
        <td style="padding-right:12px;vertical-align:middle"><img src="${urlAbsoluta(LOGOS.correo)}" width="170" alt="Estradox" style="display:block;width:170px;height:auto;border:0"></td>
        <td style="vertical-align:middle"><img src="${logo.src}" width="${logo.ancho}" alt="${logo.alt}" style="display:block;width:${logo.ancho}px;height:auto;background:#fff;padding:4px;border-radius:4px"></td>
      </tr></table>`
          : `<img src="${urlAbsoluta(LOGOS.correo)}" alt="Estradox" height="28" style="margin-bottom:18px">`
      }
      ${parrafos.join("\n")}
    </div>`;
}

export function correoTexto(texto: string, imagen?: string | null) {
  return texto
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace("{boton}", `${BOTON_CORREO} ${ENLACE_FIRMAS}`)
    .replace(/\{boton:(.+?)\|(https?:\/\/\S+?)\}/g, "$1: $2")
    .replace("{imagen}", imagen ? `Vea la imagen: ${imagen}` : `Vea el ejemplo: ${IMAGEN_EJEMPLO_FIRMA}`);
}

// ---------- Cola de correos ----------

let tabla: Promise<unknown> | null = null;
export const asegurarCola = () =>
  (tabla ??= (async () => {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "CorreoCola" (
        id SERIAL PRIMARY KEY,
        campana TEXT NOT NULL,
        "userId" TEXT REFERENCES "User"(id) ON DELETE CASCADE,
        para TEXT NOT NULL,
        asunto TEXT NOT NULL,
        html TEXT NOT NULL,
        texto TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'pendiente',
        error TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "enviadoAt" TIMESTAMPTZ
      )`);
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "CorreoCola_pendiente" ON "CorreoCola" (id) WHERE estado = 'pendiente'`,
    );
    // PDF adjunto de la campaña (24 nov 2026): el archivo vive en el disco de Hostinger;
    // aquí solo su id y el nombre con que le llega al abogado.
    await prisma.$executeRawUnsafe(`ALTER TABLE "CorreoCola" ADD COLUMN IF NOT EXISTS adjunto TEXT`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "CorreoCola" ADD COLUMN IF NOT EXISTS "adjuntoNombre" TEXT`);
  })().catch((e) => {
    tabla = null;
    throw e;
  }));

// ---------- Imagen de la campaña ----------

/** Máximo de la imagen que se sube (luego se guarda más liviana). */
export const IMAGEN_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Guarda la imagen que acompaña la campaña en el disco de Hostinger (la misma carpeta
 * persistente de los PDF de firmas), no en Supabase. Siempre queda en JPG y de máximo
 * 1600 px, para que abra rápido en el celular y en el correo.
 */
export async function guardarImagenCampana(datos: Buffer): Promise<string> {
  const { default: sharp } = await import("sharp");
  const jpg = await sharp(datos)
    .rotate()
    .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85 })
    .toBuffer();
  const id = randomUUID();
  await guardarArchivo(`${id}/campana.jpg`, jpg);
  return id;
}

export async function leerImagenCampana(id: string): Promise<Buffer | null> {
  return esIdAdjunto(id) ? leerArchivo(`${id}/campana.jpg`).catch(() => null) : null;
}

/** Enlace público de la imagen: el servicio de WhatsApp manda como foto lo que esté en /campanas/*.jpg. */
export const enlaceImagen = (id: string) => `${APP_URL}/campanas/${id}.jpg`;

export const esIdAdjunto = (id: string) => /^[a-f0-9-]{36}$/.test(id);

/** PDF de las campañas anteriores al 3 dic 2026 (hoy van con imagen). Lo lee del disco (queda en memoria después de la primera vez). */
const enMemoria = new Map<string, Buffer>();
export async function leerAdjuntoCampana(id: string): Promise<Buffer | null> {
  if (!esIdAdjunto(id)) return null;
  const hay = enMemoria.get(id);
  if (hay) return hay;
  const datos = await leerArchivo(`${id}/campana.pdf`).catch(() => null);
  if (datos) {
    if (enMemoria.size >= 5) enMemoria.delete(enMemoria.keys().next().value!);
    enMemoria.set(id, datos);
  }
  return datos;
}

const horaBogota = () => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Bogota", hour: "numeric", hour12: false }).formatToParts(new Date());
  return Number(p.find((x) => x.type === "hour")?.value ?? 0);
};

/**
 * Lo llama el cron de cada 5 minutos: envía 2 o 3 correos de campaña, de
 * 8 a.m. a 7 p.m. (Bogotá) y sin pasar el máximo diario.
 * Los de vencimiento de la prueba ("vencido…") salen el mismo día en que vence:
 * de 7 a.m. a 10 p.m., igual que su WhatsApp (28 nov 2026).
 */
export async function procesarCorreosCampana(): Promise<number> {
  const h = horaBogota();
  if (h < 7 || h >= 22) return 0;
  const soloVencido = h < 8 || h >= 19;
  await asegurarCola();
  const { asegurarColumnaDesactivado } = await import("./cuenta-desactivada");
  await asegurarColumnaDesactivado();
  const [hoy] = await prisma.$queryRawUnsafe<{ n: bigint; sic: bigint }[]>(
    `SELECT count(*) AS n, count(*) FILTER (WHERE campana = $1) AS sic FROM "CorreoCola" WHERE estado = 'enviado'
       AND ("enviadoAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date`,
    CAMPANA_SIC,
  );
  const cabeSic = Number(hoy?.sic ?? 0) < CORREOS_SIC_DIA;
  const quedan = CORREOS_CAMPANA_DIA - Number(hoy?.n ?? 0);
  if (quedan <= 0) return 0;
  const lote = Math.min(quedan, Math.random() < 0.5 ? 2 : 3);
  const filas = await prisma.$queryRawUnsafe<
    { id: number; para: string; asunto: string; html: string; texto: string; adjunto: string | null; adjuntoNombre: string | null }[]
  >(
    `UPDATE "CorreoCola" SET estado = 'enviando'
     WHERE id IN (SELECT q.id FROM "CorreoCola" q WHERE q.estado = 'pendiente'
                    AND (NOT $2::boolean OR q.campana LIKE 'vencido%')
                    AND ($3::boolean OR q.campana <> $4)
                    AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = q."userId" AND u."desactivadoAt" IS NOT NULL)
                  ORDER BY (q.campana = $4), q.id LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, para, asunto, html, texto, adjunto, "adjuntoNombre"`,
    lote,
    soloVencido,
    cabeSic,
    CAMPANA_SIC,
  );
  let enviados = 0;
  for (const f of filas) {
    try {
      let attachments: { filename: string; content: Buffer; contentType: string }[] | undefined;
      if (f.adjunto) {
        const datos = await leerAdjuntoCampana(f.adjunto);
        if (!datos) throw new Error("El PDF adjunto ya no está en el servidor.");
        attachments = [{ filename: f.adjuntoNombre || "documento.pdf", content: datos, contentType: "application/pdf" }];
      }
      await sendMail({ to: f.para, subject: f.asunto, html: f.html, text: f.texto, attachments });
      await prisma.$executeRawUnsafe(`UPDATE "CorreoCola" SET estado = 'enviado', "enviadoAt" = now(), error = NULL WHERE id = $1`, f.id);
      enviados++;
    } catch (e) {
      await prisma.$executeRawUnsafe(`UPDATE "CorreoCola" SET estado = 'fallido', error = $2 WHERE id = $1`, f.id, String(e).slice(0, 300));
    }
  }
  return enviados;
}

// ---------- Destinatarios ----------

export type DestinatarioFirma = {
  id: string;
  nombre: string;
  email: string;
  telefono: string;
  procesos: number;
  ultimoWa: Date | null;
  ultimoCorreo: Date | null;
};

/**
 * Abogados (no root) que todavía no han enviado ningún documento a firmar,
 * tengan o no procesos. Primero los que más procesos tienen.
 */
export async function destinatariosFirma(): Promise<{ lista: DestinatarioFirma[]; yaUsaron: number }> {
  const { asegurarTablasFirma } = await import("./firmas");
  const { asegurarTablasWa } = await import("./whatsapp");
  const { asegurarColumnaDesactivado } = await import("./cuenta-desactivada");
  const { ensureColumn } = await import("./runtime-columns");
  await Promise.all([
    asegurarTablasFirma(),
    asegurarTablasWa(),
    asegurarCola(),
    asegurarColumnaDesactivado(),
    ensureColumn("User", "marketingOptOut", "BOOLEAN NOT NULL DEFAULT false"),
  ]);
  const filas = await prisma.$queryRawUnsafe<
    {
      id: string;
      firstName: string | null;
      lastName: string | null;
      name: string | null;
      email: string;
      whatsapp: string | null;
      usoFirma: boolean;
      ultimoWa: Date | null;
      ultimoCorreo: Date | null;
    }[]
  >(
    `SELECT u.id, u."firstName", u."lastName", u.name, u.email, u."whatsapp",
            EXISTS (SELECT 1 FROM "FirmaDocumento" d WHERE d."userId" = u.id AND d."enviadoAt" IS NOT NULL) AS "usoFirma",
            (SELECT max(m."createdAt") FROM "WaMensaje" m WHERE m."userId" = u.id AND m.tipo = 'campana') AS "ultimoWa",
            (SELECT max(c."createdAt") FROM "CorreoCola" c WHERE c."userId" = u.id AND c.campana = $1) AS "ultimoCorreo"
     FROM "User" u
     WHERE u.role <> 'admin' AND NOT u."marketingOptOut" AND u."desactivadoAt" IS NULL`,
    CAMPANA_FIRMA,
  );
  const { conteoProcesosPorUsuario } = await import("./estados");
  const conteo = await conteoProcesosPorUsuario(filas.map((f) => f.id));
  const lista = filas
    .filter((f) => !f.usoFirma)
    .map((f) => ({
      id: f.id,
      nombre: [f.firstName, f.lastName].filter(Boolean).join(" ") || f.name || f.email,
      email: f.email,
      telefono: (f.whatsapp ?? "").replace(/\D/g, ""),
      procesos: conteo.get(f.id) ?? 0,
      ultimoWa: f.ultimoWa,
      ultimoCorreo: f.ultimoCorreo,
    }))
    .sort((a, b) => b.procesos - a.procesos);
  return { lista, yaUsaron: filas.length - lista.length };
}

/** Campaña de la SIC: todos los abogados activos, menos el root y los socios. */
export async function destinatariosSic(): Promise<DestinatarioFirma[]> {
  const { asegurarColumnaDesactivado } = await import("./cuenta-desactivada");
  const { ensureColumn } = await import("./runtime-columns");
  const { asegurarTablasWa } = await import("./whatsapp");
  await Promise.all([
    asegurarCola(),
    asegurarTablasWa(),
    asegurarColumnaDesactivado(),
    ensureColumn("User", "marketingOptOut", "BOOLEAN NOT NULL DEFAULT false"),
    ensureColumn("User", "socio", "BOOLEAN NOT NULL DEFAULT false"),
  ]);
  const filas = await prisma.$queryRawUnsafe<
    { id: string; firstName: string | null; lastName: string | null; name: string | null; email: string; whatsapp: string | null; ultimoWa: Date | null; ultimoCorreo: Date | null }[]
  >(
    `SELECT u.id, u."firstName", u."lastName", u.name, u.email, u."whatsapp",
            (SELECT max(c."createdAt") FROM "CorreoCola" c WHERE c."userId" = u.id AND c.campana = $1) AS "ultimoCorreo",
            (SELECT max(m."createdAt") FROM "WaMensaje" m WHERE m."userId" = u.id AND m.tipo = $2) AS "ultimoWa"
     FROM "User" u
     WHERE u.role <> 'admin' AND NOT u.socio AND NOT u."marketingOptOut"
       AND u."emailVerified" IS NOT NULL AND u."desactivadoAt" IS NULL`,
    CAMPANA_SIC,
    TIPO_WA_SIC,
  );
  const { conteoProcesosPorUsuario } = await import("./estados");
  const conteo = await conteoProcesosPorUsuario(filas.map((f) => f.id));
  return filas
    .map((f) => ({
      id: f.id,
      nombre: [f.firstName, f.lastName].filter(Boolean).join(" ") || f.name || f.email,
      email: f.email,
      telefono: (f.whatsapp ?? "").replace(/\D/g, ""),
      procesos: conteo.get(f.id) ?? 0,
      ultimoWa: f.ultimoWa,
      ultimoCorreo: f.ultimoCorreo,
    }))
    .sort((a, b) => b.procesos - a.procesos);
}

/** Resumen de la cola de correos de la campaña (para la página). */
export async function resumenCorreos(campana: string = CAMPANA_FIRMA) {
  await asegurarCola();
  const filas = await prisma.$queryRawUnsafe<{ estado: string; n: bigint }[]>(
    `SELECT estado, count(*) AS n FROM "CorreoCola" WHERE campana = $1 GROUP BY estado`,
    campana,
  );
  const [hoy] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*) AS n FROM "CorreoCola" WHERE estado = 'enviado'
       AND ("enviadoAt" AT TIME ZONE 'America/Bogota')::date = (now() AT TIME ZONE 'America/Bogota')::date`,
  );
  const por = Object.fromEntries(filas.map((f) => [f.estado, Number(f.n)]));
  return { pendientes: por.pendiente ?? 0, enviados: por.enviado ?? 0, fallidos: por.fallido ?? 0, hoy: Number(hoy?.n ?? 0) };
}

/** Pone la imagen en el correo: donde diga {imagen}; si no, antes del botón o al final. */
function conImagen(cuerpo: string) {
  const parrafos = cuerpo.split(/\n{2,}/);
  if (parrafos.some((p) => p.trim() === "{imagen}")) return cuerpo;
  const boton = parrafos.findIndex((p) => /^\{boton[:}]/.test(p.trim()));
  parrafos.splice(boton < 0 ? parrafos.length : boton, 0, "{imagen}");
  return parrafos.join("\n\n");
}

/** Deja en cola los correos de la campaña (sin repetir a quien ya lo tiene pendiente o enviado). */
export async function encolarCorreosFirma(
  usuarios: { id: string; email: string; firstName: string | null; lastName: string | null; name: string | null }[],
  asunto: string,
  cuerpo: string,
  imagen: string | null = null,
  campana: string = CAMPANA_FIRMA,
): Promise<number> {
  await asegurarCola();
  let n = 0;
  for (const u of usuarios) {
    const texto = personalizar(imagen ? conImagen(cuerpo) : cuerpo, u);
    n += await prisma.$executeRawUnsafe(
      `INSERT INTO "CorreoCola" (campana, "userId", para, asunto, html, texto)
       SELECT $1, $2, $3, $4, $5, $6
       WHERE NOT EXISTS (SELECT 1 FROM "CorreoCola" WHERE campana = $1 AND "userId" = $2 AND estado IN ('pendiente', 'enviando', 'enviado'))`,
      campana,
      u.id,
      u.email,
      personalizar(asunto, u),
      correoHtml(texto, imagen, campana === CAMPANA_SIC ? LOGO_SIC : null),
      correoTexto(texto, imagen),
    );
  }
  return n;
}

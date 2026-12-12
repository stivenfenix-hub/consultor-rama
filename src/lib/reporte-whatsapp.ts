import "server-only";
import { VACANCIA_WA, vacanciaVigente } from "./vacancia";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";

/**
 * Reporte diario para enviar los avisos por WhatsApp desde una plataforma de
 * envío masivo (sin la API de WhatsApp). Cada aviso que Estradox da por correo
 * o por la app (actuaciones nuevas, acceso por
 * vencer o vencido; la bienvenida no) se guarda también aquí en texto. A las
 * 7:00 a.m., en cuanto salen los resúmenes, se encolan al WhatsApp y se manda al root un Excel sin encabezado con lo acumulado desde el
 * reporte anterior, una fila por aviso (cada uno es un mensaje aparte):
 *   A: "Nombre - aviso"   B: teléfono (573001234567)
 */

const APP_URL = process.env.APP_URL ?? "https://app.estradox.com";

export type TipoAviso = "actuaciones" | "sinProcesos" | "porVencer" | "vencido";
// Orden de los avisos dentro del mensaje de cada abogado.
const ORDEN: TipoAviso[] = ["actuaciones", "porVencer", "vencido", "sinProcesos"];

// Avisos cuyo texto ya trae su propio saludo (no se les antepone "Hola Nombre").
const YA_SALUDAN = new Set(["sinProcesos", "porVencer", "vencido"]);

let listo: Promise<void> | null = null;
function asegurarTabla() {
  listo ??= (async () => {
    // Primera versión (solo actuaciones); nunca llegó a tener filas.
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "ReporteWhatsapp"`);
    await prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "AvisoWhatsapp" (
        id SERIAL PRIMARY KEY,
        "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        mensaje TEXT NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "reportadoAt" TIMESTAMPTZ
      )`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "AvisoWhatsapp_pendiente_idx" ON "AvisoWhatsapp" ("createdAt") WHERE "reportadoAt" IS NULL`,
    );
    await ensureColumn("SiteSetting", "reporteWaFecha", "TEXT");
  })().catch((e) => {
    listo = null;
    throw e;
  });
  return listo;
}

/** Fecha de hoy en Bogotá (AAAA-MM-DD). */
export function hoyBogota(d = new Date()) {
  return d.toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}

function primerNombre(firstName: string | null, name: string | null) {
  const n = (firstName || name || "").trim().split(/\s+/)[0];
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : "Doctor(a)";
}

/** Primer apellido con mayúscula inicial ("VIDAL HARDING" -> "Vidal"), para "Dr(a). Vidal". */
function primerApellido(lastName: string | null, name: string | null) {
  const a =
    (lastName ?? "").trim().split(/\s+/)[0] ||
    (name ?? "").trim().split(/\s+/).slice(1)[0] ||
    "";
  return a ? a.charAt(0).toUpperCase() + a.slice(1).toLowerCase() : "";
}

function fechaCorta(d: Date | string | null | undefined) {
  if (!d) return "";
  return new Date(d).toLocaleDateString("es-CO", { timeZone: "America/Bogota" });
}

type CasoAviso = {
  radicado: string;
  nuevas: { actuacion?: string; anotacion?: string; fechaActuacion?: string }[];
};

/** El mismo contenido del correo-resumen de actuaciones, en texto para WhatsApp. */
export function textoActuaciones(
  casos: CasoAviso[],
  estados: { radicado: string; titulo: string; fecha: Date | null }[] = [],
  /** Procesos ante la SIC que salieron en sus estados o fijaciones en lista. */
  sic: { radicado: string; titulo: string; fecha: Date | null; detalle: string | null }[] = [],
) {
  const total = casos.reduce((n, c) => n + c.nuevas.length, 0);
  // Estados electrónicos: la fecha es del estado (sin hora), se muestra en UTC.
  const fEstado = (d: Date | null) => (d ? new Date(d).toLocaleDateString("es-CO", { timeZone: "UTC" }) : "");
  const textoEstados = estados.length
    ? `📋 Estados electrónicos (Publicaciones Procesales): tus radicados salieron en ${estados.length} publicación(es):\n` +
      estados
        .slice(0, 15)
        .map((e) => `• ${e.radicado}: ${e.titulo}${e.fecha ? ` (${fEstado(e.fecha)})` : ""}`)
        .join("\n") +
      (estados.length > 15 ? `\n• …y ${estados.length - 15} más` : "") +
      `\nVer: ${APP_URL}/dashboard/estados`
    : "";
  const textoSic = sic.length
    ? `📋 Superintendencia de Industria y Comercio (SIC): ${sic.length} novedad(es):\n` +
      sic
        .slice(0, 15)
        .map((s) => `• ${s.radicado}: ${s.titulo}${s.fecha ? ` (${fEstado(s.fecha)})` : ""}${s.detalle ? `. ${s.detalle}` : ""}`)
        .join("\n") +
      (sic.length > 15 ? `\n• …y ${sic.length - 15} más` : "") +
      `\nVer: ${APP_URL}/dashboard/sic`
    : "";
  const otros = [textoEstados, textoSic].filter(Boolean).join("\n\n");
  if (casos.length === 0) return otros;
  const bloques = casos.map((c) => {
    const items = c.nuevas.slice(0, 10).map((a) => {
      const fecha = fechaCorta(a.fechaActuacion);
      const nota = a.anotacion
        ? `: ${a.anotacion.replace(/\s+/g, " ").trim().slice(0, 160)}${a.anotacion.length > 160 ? "…" : ""}`
        : "";
      return `• ${fecha ? `${fecha} ` : ""}${a.actuacion ?? "Actuación"}${nota}`;
    });
    if (c.nuevas.length > 10) items.push(`• …y ${c.nuevas.length - 10} más`);
    return `Proceso ${c.radicado}\n${items.join("\n")}`;
  });
  return (
    `Tienes ${total} actuación(es) nueva(s) en ${casos.length} de tus procesos:\n\n` +
    `${bloques.join("\n\n")}\n\nVer en Estradox: ${APP_URL}/dashboard` +
    (otros ? `\n\n${otros}` : "")
  );
}

/** Textos cortos de los correos automáticos (recordatorio y suscripción). */
export function textoAutomatico(
  tipo: Exclude<TipoAviso, "actuaciones">,
  v: { fecha?: string; dias?: string; precio?: string; apellido?: string; nombre?: string; prueba?: boolean; valor?: string } = {},
) {
  switch (tipo) {
    case "sinProcesos":
      return `¡Hola Dr(a).${v.apellido ? ` ${v.apellido}` : ""}! Qué gusto saludarle, soy Manuela de Estradox ⚖️.

¡Bienvenido a nuestra plataforma! Notamos que su cuenta ya está activa pero aún no tiene radicados en vigilancia.

Para que no pierda su prueba gratuita y el sistema empiece a trabajar por usted esta misma madrugada, le dejo el enlace directo para agregar su primer proceso:
👉 ${APP_URL}/dashboard/procesos

Solo pegue los 23 dígitos y nosotros nos encargamos del resto. Si tiene alguna duda o prefiere que yo lo suba por usted, ¡escríbame por aquí! 🤝`;
    case "porVencer":
    case "vencido": {
      // Recordatorio comercial (línea comercial, Manuela) con el enlace de pago.
      // Prueba gratis (nunca ha pagado) durante la vacancia: anuncia los días que no se cobran.
      const hola =
        `Hola${v.nombre ? `, ${palabraNombre(v.nombre)}` : ""}. Le escribe Manuela, de Estradox.` +
        (v.prueba && vacanciaVigente() ? `\n\n${VACANCIA_WA}` : "");
      const url = `${APP_URL}/dashboard/suscripcion`;
      // Valor del mes con sus adicionales (si pasa de los incluidos).
      const valor = v.valor ?? `${v.precio} COP al mes`;
      if (tipo === "porVencer" && v.prueba)
        return `${hola}

Su prueba gratuita termina el ${v.fecha}. Para que cada mañana le siga llegando el resumen de actuaciones y estados electrónicos de sus procesos, active su plan por ${valor}. Puede pagarlo aquí:
👉 ${url}

Sus procesos y su historial quedan tal como están. Si tiene alguna duda con el pago, respóndame por aquí y le ayudo.`;
      if (tipo === "porVencer")
        return `${hola}

Su plan vence el ${v.fecha}. Para que la vigilancia de sus procesos siga sin interrupciones, renuévelo por ${valor}. Puede pagarlo aquí:
👉 ${url}

Si ya lo renovó, no tiene que hacer nada. Cualquier duda con el pago, respóndame por aquí.`;
      return `${hola}

Su ${v.prueba ? "prueba gratuita terminó" : "plan venció"} el ${v.fecha} y por eso pausamos la revisión diaria de sus procesos. Todo sigue guardado: al activar su plan por ${valor}, retomamos la vigilancia. Puede pagarlo aquí:
👉 ${url}

Si quiere, respóndame por aquí y le explico las opciones.`;
    }
  }
}

/** Guarda un aviso para el próximo reporte. Nunca rompe el envío original. */
export async function registrarAvisoWhatsapp(userId: string, tipo: TipoAviso, mensaje: string) {
  try {
    await asegurarTabla();
    await prisma.$executeRawUnsafe(
      `INSERT INTO "AvisoWhatsapp" ("userId", tipo, mensaje) VALUES ($1, $2, $3)`,
      userId,
      tipo,
      mensaje,
    );
  } catch (e) {
    console.error("[reporte-wa] registrar", e);
  }
}

/**
 * Estados electrónicos encontrados de día (12 dic 2026): si el reporte de las 7 ya
 * salió, el WhatsApp va de una a la cola, como el correo y la push, y no espera a
 * mañana. Devuelve false si no se encoló (aún no sale el de las 7, o el abogado no
 * activó las actuaciones por WhatsApp): entonces queda para el próximo reporte.
 */
export async function avisarEstadosPorWhatsappYa(userId: string, texto: string): Promise<boolean> {
  try {
    await asegurarTabla();
    const [s] = await prisma.$queryRawUnsafe<{ f: string | null }[]>(
      `SELECT "reporteWaFecha" AS f FROM "SiteSetting" WHERE id = 'site'`,
    );
    if (s?.f !== hoyBogota()) return false;
    const { conWaActuaciones } = await import("./whatsapp");
    if (!(await conWaActuaciones([userId])).has(userId)) return false;
    const [u] = await prisma.$queryRawUnsafe<
      { firstName: string | null; name: string | null; whatsapp: string | null }[]
    >(`SELECT "firstName", name, whatsapp FROM "User" WHERE id = $1`, userId);
    if (!u) return false;
    return (await encolarAvisos(agruparPorAbogado([{ userId, tipo: "actuaciones", mensaje: texto, ...u }]))) > 0;
  } catch (e) {
    console.error("[reporte-wa] estados de día", e);
    return false;
  }
}

/**
 * Una fila por aviso ("Nombre - aviso"): cada uno se envía como mensaje aparte.
 * Las filas de un mismo abogado quedan juntas (actuaciones primero).
 */
export function agruparPorAbogado(
  avisos: { userId: string; tipo: string; mensaje: string; firstName: string | null; name: string | null; whatsapp: string | null }[],
) {
  const porUsuario = new Map<string, typeof avisos>();
  for (const a of avisos) porUsuario.set(a.userId, [...(porUsuario.get(a.userId) ?? []), a]);
  const filas: { mensaje: string; telefono: string; tipo: string; userId: string; nombre: string; texto: string }[] = [];
  for (const lista of porUsuario.values()) {
    const telefono = (lista[0].whatsapp ?? "").replace(/\D/g, "");
    if (!telefono) continue; // sin WhatsApp no se le puede enviar
    const orden = (t: string) => ORDEN.indexOf(t as TipoAviso);
    const nombre = primerNombre(lista[0].firstName, lista[0].name);
    // El mismo texto repetido no se manda dos veces.
    const vistos = new Set<string>();
    for (const a of [...lista].sort((x, y) => orden(x.tipo) - orden(y.tipo))) {
      if (vistos.has(a.mensaje)) continue;
      vistos.add(a.mensaje);
      // El de "sin procesos" ya saluda por el apellido: va sin "Nombre - ".
      filas.push({
        mensaje: YA_SALUDAN.has(a.tipo) ? a.mensaje : `${nombre} - ${a.mensaje}`,
        telefono,
        tipo: a.tipo,
        userId: a.userId,
        nombre,
        texto: a.mensaje,
      });
    }
  }
  return filas;
}

/**
 * Envía al root el reporte con los avisos no reportados, una sola vez al día.
 * `forzar` lo envía aunque ya haya salido hoy.
 */
export async function enviarReporteWhatsapp(opts: { forzar?: boolean } = {}) {
  await asegurarTabla();
  const hoy = hoyBogota();
  const [s] = await prisma.$queryRawUnsafe<{ f: string | null }[]>(
    `SELECT "reporteWaFecha" AS f FROM "SiteSetting" WHERE id = 'site'`,
  );
  if (!opts.forzar && s?.f === hoy) return { omitido: "ya enviado hoy" };

  const avisos = await prisma.$queryRawUnsafe<
    {
      id: number;
      userId: string;
      tipo: string;
      mensaje: string;
      firstName: string | null;
      name: string | null;
      whatsapp: string | null;
      sobra: boolean;
    }[]
  >(
    // "sobra" (10 dic 2026): avisos de pago que ya no aplican y no se envían (igual se marcan):
    //  - pagó después de que se guardó el aviso (pagó de noche y a las 7 a.m. le llegaba "venció");
    //  - "venció" cuando ese día ya le llegó el mensaje de cierre de la prueba (vencidoConProcesos /
    //    vencidoSinProcesos), que lo reemplaza.
    `SELECT a.id, a."userId", a.tipo, a.mensaje, u."firstName", u.name, u."whatsapp",
            (a.tipo IN ('porVencer', 'vencido') AND (
               EXISTS (SELECT 1 FROM "BoldPayment" b WHERE b."userId" = a."userId" AND b.status = 'PAID'
                         AND b.tipo = 'plan' AND b."paidAt" > a."createdAt")
               OR (a.tipo = 'vencido' AND EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m."userId" = a."userId"
                         AND m.tipo IN ('vencidoConProcesos', 'vencidoSinProcesos')
                         AND m."createdAt" > a."createdAt" - interval '2 days'))
            )) AS sobra
     FROM "AvisoWhatsapp" a JOIN "User" u ON u.id = a."userId"
     WHERE a."reportadoAt" IS NULL
     ORDER BY a."createdAt"`,
  );
  // Actuaciones por WhatsApp: solo a quien lo activó (burbuja o Configuración).
  const { conWaActuaciones } = await import("./whatsapp");
  const activaron = await conWaActuaciones([...new Set(avisos.map((a) => a.userId))]);
  const filas = agruparPorAbogado(avisos.filter((a) => !a.sobra)).filter(
    (f) => f.tipo !== "actuaciones" || activaron.has(f.userId),
  );
  const marcar = async () => {
    await prisma.$executeRawUnsafe(
      `UPDATE "AvisoWhatsapp" SET "reportadoAt" = now() WHERE id = ANY($1::int[])`,
      avisos.map((a) => a.id),
    );
    await prisma.$executeRawUnsafe(`UPDATE "SiteSetting" SET "reporteWaFecha" = $1 WHERE id = 'site'`, hoy);
  };
  if (filas.length === 0) {
    await marcar();
    return { enviados: 0 };
  }

  // Los mismos avisos van a la cola del WhatsApp propio (si está vinculado).
  const encolados = await encolarAvisos(filas).catch((e) => {
    console.error("[reporte-wa] encolar WhatsApp", e);
    return 0;
  });

  // Ya no se manda al root el correo con el Excel (28 nov 2026): los avisos salen solos por WhatsApp.
  await marcar();
  return { enviados: filas.length, encoladosWhatsapp: encolados };
}

/** Pasa los avisos del reporte a la cola de WhatsApp, saludando por el nombre. */
async function encolarAvisos(filas: ReturnType<typeof agruparPorAbogado>) {
  // `filas` ya viene filtrada: actuaciones solo de quien activó WhatsApp.
  const { encolarWhatsapp } = await import("./whatsapp");
  return encolarWhatsapp(
    filas
      .map((f) => ({
        tipo: f.tipo,
        userId: f.userId,
        telefono: f.telefono,
        mensaje: YA_SALUDAN.has(f.tipo) ? f.texto : `Hola ${f.nombre} 👋\n\n${f.texto}`,
      })),
  );
}

// ---------- Registrados el día anterior sin procesos (7:20 a.m., root) ----------

/** Fecha (AAAA-MM-DD, Bogotá) de `dias` días atrás. */
export function fechaBogotaHace(dias: number, d = new Date()) {
  return hoyBogota(new Date(d.getTime() - dias * 24 * 60 * 60 * 1000));
}

/**
 * Quienes se registraron ese día (hora de Bogotá) y no han ingresado ningún
 * radicado (ni en la Rama ni solo en estados): A = mensaje (saluda por el
 * apellido), B = teléfono. Es la ÚNICA lista: la misma del Excel y del WhatsApp.
 */
export async function filasSinProcesosDelDia(fecha: string) {
  const usuarios = await prisma.$queryRawUnsafe<
    { id: string; lastName: string | null; name: string | null; whatsapp: string | null }[]
  >(
    `SELECT u.id, u."lastName", u.name, u."whatsapp" FROM "User" u
     WHERE u.role <> 'admin'
       AND (u."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Bogota')::date = $1::date
       AND NOT EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = u.id)
       AND NOT EXISTS (SELECT 1 FROM "CargaProcesos" cp WHERE cp."userId" = u.id)
     ORDER BY u."createdAt"`,
    fecha,
  );
  const filas: { userId: string; mensaje: string; telefono: string }[] = [];
  for (const u of usuarios) {
    const telefono = (u.whatsapp ?? "").replace(/\D/g, "");
    if (!telefono) continue;
    filas.push({
      userId: u.id,
      // Sin "Nombre - ": el mensaje ya saluda por el apellido.
      mensaje: textoAutomatico("sinProcesos", { apellido: primerApellido(u.lastName, u.name) }),
      telefono,
    });
  }
  return filas;
}

/** 7:20 a.m.: envía por WhatsApp a los registrados ayer sin radicados y avisa al root (push + campana). */
export async function avisarReporteSinProcesos() {
  await ensureColumn("SiteSetting", "reporteSinProcesosFecha", "TEXT");
  const hoy = hoyBogota();
  const [s] = await prisma.$queryRawUnsafe<{ f: string | null }[]>(
    `SELECT "reporteSinProcesosFecha" AS f FROM "SiteSetting" WHERE id = 'site'`,
  );
  if (s?.f === hoy) return { omitido: "ya enviado hoy" };
  await prisma.$executeRawUnsafe(
    `UPDATE "SiteSetting" SET "reporteSinProcesosFecha" = $1 WHERE id = 'site'`,
    hoy,
  );
  const ayer = fechaBogotaHace(1);
  const filas = await filasSinProcesosDelDia(ayer);
  // De una vez a la cola del WhatsApp comercial (la misma lista del Excel).
  // También a quien recibió la bienvenida por WhatsApp: si al otro día sigue en 0, le llega.
  const { encolarWhatsapp } = await import("./whatsapp");
  const encolados = await encolarWhatsapp(filas.map((f) => ({ ...f, tipo: "sinProcesos" }))).catch((e) => {
    console.error("[reporte-sin-procesos] encolar WhatsApp", e);
    return 0;
  });
  const admins = await prisma.user.findMany({ where: { role: "admin" }, select: { id: true } });
  const { sendPushToUsers } = await import("./push");
  await sendPushToUsers(
    admins.map((a) => a.id),
    {
      title: "📋 Registrados ayer sin procesos",
      body:
        filas.length > 0
          ? `${filas.length} usuario(s) se registraron ayer y no ingresaron radicados; ${encolados} mensaje(s) enviados a la cola de WhatsApp. Toca para verlos.`
          : "Todos los que se registraron ayer ya ingresaron radicados (o no hubo registros).",
      url: "/dashboard/admin/usuarios/sin-radicados",
      tag: "reporte-sin-procesos",
    },
  );
  return { fecha: ayer, usuarios: filas.length, encoladosWhatsapp: encolados };
}

// ---------- Bienvenida por WhatsApp al registrarse ----------

/** "ERICK" -> "Erick". */
function palabraNombre(s: string | null | undefined) {
  const p = (s ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : "";
}

export function textoBienvenidaWhatsapp(quien: string) {
  return `Hola${quien ? `, ${quien}` : ""}. Le doy la bienvenida a Estradox: soy Manuela y estaré pendiente de su cuenta.

Su mes de prueba gratis ya está activo. Para empezar, agregue sus radicados (23 dígitos) aquí:
${APP_URL}/dashboard/procesos

Desde la madrugada siguiente le llega a las 7:00 a. m. el resumen de actuaciones y estados electrónicos de sus procesos.

¿Tiene muchos? Envíeme por aquí su listado (Excel o una foto) y yo se los cargo.`;
}

/**
 * Bienvenida por la línea comercial, una sola vez, a cuentas creadas hace menos
 * de 2 días que ya tienen WhatsApp (formulario: al crearla; Google: al escribir
 * el número). Para el servicio es urgente (como "firma"): sale enseguida, también
 * de noche, porque quien se acaba de registrar está activo. Nunca rompe el registro.
 */
export async function enviarBienvenidaWhatsapp(userId: string) {
  try {
    const { encolarWhatsapp, asegurarTablasWa } = await import("./whatsapp");
    await asegurarTablasWa();
    const [u] = await prisma.$queryRawUnsafe<
      { firstName: string | null; lastName: string | null; name: string | null; whatsapp: string | null }[]
    >(
      `SELECT u."firstName", u."lastName", u.name, u."whatsapp" FROM "User" u
       WHERE u.id = $1 AND u.role <> 'admin' AND u."createdAt" > now() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m."userId" = u.id AND m.tipo = 'bienvenida')`,
      userId,
    );
    const telefono = (u?.whatsapp ?? "").replace(/\D/g, "");
    if (!u || !telefono) return 0;
    const quien = [palabraNombre(u.firstName) || palabraNombre(u.name), primerApellido(u.lastName, u.name)]
      .filter(Boolean)
      .join(" ");
    return await encolarWhatsapp([{ tipo: "bienvenida", userId, telefono, mensaje: textoBienvenidaWhatsapp(quien) }]);
  } catch (e) {
    console.error("[bienvenida-wa] no se pudo encolar", e);
    return 0;
  }
}

// ---------- Segundo mensaje a quienes siguen sin procesos (10:00 a.m., días hábiles) ----------

/**
 * Seguimiento al primer "sin procesos" (redactado con la experta de marketing y
 * probado con el abogado-usuario): sin enlace ni presión por la prueba; basta con
 * responder el chat. Saluda por nombre y apellido porque no sabemos si es Dr. o Dra.
 */
export function textoSegundoSinProcesos(nombre: string, apellido: string) {
  const quien = [nombre, apellido].filter(Boolean).join(" ");
  // Sale de 10 a.m. a 3 p.m.: a partir del mediodía es "Buenas tardes".
  const hora = Number(new Date().toLocaleString("en-US", { timeZone: "America/Bogota", hour: "numeric", hour12: false }));
  const saludo = hora >= 12 ? "Buenas tardes" : "Buenos días";
  return `${saludo}${quien ? `, ${quien}` : ""}. Le escribe Manuela, de Estradox.

Vi que creó su cuenta y aún no tiene procesos cargados. Para no quitarle tiempo: respóndame con un radicado (23 dígitos) o mándeme el Excel o una foto de su listado, y yo se los cargo hoy.

Desde mañana le llega a las 7:00 a. m. un resumen de estados y actuaciones nuevas, sin entrar a la Rama. Revisamos tanto la consulta de procesos de la Rama como los estados electrónicos que publica cada juzgado, para que no se le pase ninguna publicación.

Si quiere probar primero, mándeme un proceso que revise a diario y mañana compara lo que le llega con lo que ve en la Rama.

Y si prefiere no recibir más mensajes, con toda confianza me avisa 🙏`;
}

/** Días desde el primer mensaje, y hasta cuándo vale la pena el seguimiento. */
const SEGUNDO_DESDE_DIAS = 3;
const SEGUNDO_HASTA_DIAS = 21;
/** Máximo por día: el pendiente acumulado sale en varios días, sin cargar el número. */
const SEGUNDO_MAX_DIA = 20;

/**
 * Una sola vez por usuario: recibió el primer "sin procesos" hace 3 a 21 días,
 * sigue sin radicados (tampoco solo en estados) y no desactivó las ofertas.
 * Solo lunes a viernes no festivos (y una vez al día).
 */
export async function enviarSegundoSinProcesos() {
  const { esDiaHabil } = await import("./dias-habiles");
  if (!esDiaHabil(new Date(Date.now() - 5 * 60 * 60 * 1000))) return { omitido: "día no hábil" };
  await ensureColumn("SiteSetting", "segundoSinProcesosFecha", "TEXT");
  const hoy = hoyBogota();
  const [s] = await prisma.$queryRawUnsafe<{ f: string | null }[]>(
    `SELECT "segundoSinProcesosFecha" AS f FROM "SiteSetting" WHERE id = 'site'`,
  );
  if (s?.f === hoy) return { omitido: "ya enviado hoy" };
  // El día se marca al final: si algo falla, la siguiente corrida lo reintenta
  // (no se repite a nadie: cada usuario recibe "sinProcesos2" una sola vez).
  const { asegurarTablasWa, encolarWhatsapp } = await import("./whatsapp");
  await asegurarTablasWa();
  await ensureColumn("User", "marketingOptOut", "BOOLEAN NOT NULL DEFAULT false");
  const candidatos = await prisma.$queryRawUnsafe<
    { id: string; firstName: string | null; lastName: string | null; name: string | null; whatsapp: string | null }[]
  >(
    `SELECT u.id, u."firstName", u."lastName", u.name, u."whatsapp"
     FROM "User" u
     JOIN (SELECT "userId", min("enviadoAt") AS f FROM "WaMensaje"
           WHERE tipo = 'sinProcesos' AND estado = 'enviado' AND "userId" IS NOT NULL
           GROUP BY 1) pr ON pr."userId" = u.id
     WHERE u.role <> 'admin'
       AND NOT u."marketingOptOut"
       AND coalesce(u."whatsapp", '') <> ''
       AND pr.f <= now() - make_interval(days => $1::int)
       AND pr.f >= now() - make_interval(days => $2::int)
       AND NOT EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = u.id)
       AND NOT EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m."userId" = u.id AND m.tipo = 'sinProcesos2')
     ORDER BY pr.f DESC`,
    SEGUNDO_DESDE_DIAS,
    SEGUNDO_HASTA_DIAS,
  );
  // Los vigilados solo en estados ya tienen procesos.
  const { conteoProcesosPorUsuario } = await import("./estados");
  const conteo = await conteoProcesosPorUsuario(candidatos.map((u) => u.id));
  const filas = candidatos
    .filter((u) => !conteo.get(u.id))
    .slice(0, SEGUNDO_MAX_DIA)
    .map((u) => ({
      tipo: "sinProcesos2",
      userId: u.id,
      telefono: (u.whatsapp ?? "").replace(/\D/g, ""),
      mensaje: textoSegundoSinProcesos(
        // "ERICK" -> "Erick" (primerNombre solo sube la inicial).
        (u.firstName ?? "").trim() ? primerApellido(u.firstName, null) : "",
        primerApellido(u.lastName, u.name),
      ),
    }));
  const encolados = await encolarWhatsapp(filas);
  await prisma.$executeRawUnsafe(
    `UPDATE "SiteSetting" SET "segundoSinProcesosFecha" = $1 WHERE id = 'site'`,
    hoy,
  );
  return { candidatos: candidatos.length, encolados };
}

// ---------- Root: todos los que siguen sin radicados (envío manual) ----------

/** El mensaje de "sin procesos" con {apellido} donde va el apellido de cada uno. */
export const PLANTILLA_SIN_PROCESOS = textoAutomatico("sinProcesos", { apellido: "{apellido}" });

/** Pone el apellido en la plantilla ("Dr(a). {apellido}" -> "Dr(a)." si no hay apellido). */
export function personalizarSinProcesos(plantilla: string, lastName: string | null, name: string | null) {
  const a = primerApellido(lastName, name);
  return a ? plantilla.replace(/\{apellido\}/g, a) : plantilla.replace(/ ?\{apellido\}/g, "");
}

export type UsuarioSinRadicados = {
  id: string;
  nombre: string;
  email: string;
  telefono: string;
  createdAt: Date;
  /** Intentó cargar procesos pero ninguno quedó. */
  intentoCarga: boolean;
  /** Último mensaje "sin procesos" que se le encoló por WhatsApp. */
  ultimoWa: Date | null;
};

/**
 * Usuarios (no root) con 0 radicados: los que en Usuarios salen con "Procesos 0".
 * Del más nuevo al más viejo.
 */
export async function usuariosSinRadicados(): Promise<UsuarioSinRadicados[]> {
  const { asegurarTablasWa } = await import("./whatsapp");
  await asegurarTablasWa();
  const filas = await prisma.$queryRawUnsafe<
    {
      id: string;
      firstName: string | null;
      lastName: string | null;
      name: string | null;
      email: string;
      whatsapp: string | null;
      createdAt: Date;
      intento: boolean;
      ultimoWa: Date | null;
    }[]
  >(
    `SELECT u.id, u."firstName", u."lastName", u.name, u.email, u."whatsapp", u."createdAt",
            EXISTS (SELECT 1 FROM "CargaProcesos" cp WHERE cp."userId" = u.id) AS intento,
            (SELECT max(m."createdAt") FROM "WaMensaje" m WHERE m."userId" = u.id AND m.tipo IN ('sinProcesos', 'sinProcesos2')) AS "ultimoWa"
     FROM "User" u
     WHERE u.role <> 'admin'
       AND NOT EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = u.id)
     ORDER BY u."createdAt" DESC`,
  );
  // Los vigilados solo en estados cuentan como radicados (el mismo conteo de Usuarios).
  const { conteoProcesosPorUsuario } = await import("./estados");
  const conteo = await conteoProcesosPorUsuario(filas.map((u) => u.id));
  return filas.filter((u) => !conteo.get(u.id)).map((u) => ({
    id: u.id,
    nombre: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.name || u.email,
    email: u.email,
    telefono: (u.whatsapp ?? "").replace(/\D/g, ""),
    createdAt: u.createdAt,
    intentoCarga: u.intento,
    ultimoWa: u.ultimoWa,
  }));
}

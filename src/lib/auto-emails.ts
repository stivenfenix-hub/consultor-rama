import "server-only";
import { LOGOS, urlAbsoluta } from "./marca";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";
import { sendMail } from "./mailer";
import { guardarAviso } from "./push";
import { registrarAvisoWhatsapp, textoAutomatico } from "./reporte-whatsapp";

// Correos automáticos que el root edita en Panel admin → Correos automáticos:
//  - "welcome": bienvenida, al activar la cuenta (confirmar el correo).
//  - "reminder": recordatorio, 24 h después de activar si aún no tiene procesos.
//  - "subEnding": la prueba o el mes pagado vence en ≤ 3 días.
//  - "subExpired": la prueba o el mes pagado ya venció.
// Formato del cuerpo:
//  - {nombre} se reemplaza por el nombre del abogado; {fecha} por la fecha de
//    vencimiento, {dias} por los días que faltan y {precio} por el valor del mes
//    (plan más sus procesos adicionales). {procesos} dice " para tus N procesos"
//    solo si pasa de los incluidos, y {acceso} es "tu prueba gratuita" o "tu plan".
//  - Una línea que solo diga [boton] se convierte en el botón grande.
//  - **texto** se muestra en negrilla. Una línea en blanco separa párrafos.

const APP_URL = process.env.APP_URL ?? "http://localhost:3000";

export type EmailKind = "welcome" | "reminder" | "subEnding" | "subExpired";
export const EMAIL_KINDS: EmailKind[] = ["welcome", "reminder", "subEnding", "subExpired"];

// A dónde lleva el botón de cada correo.
const BOTON_DESTINO: Record<EmailKind, string> = {
  welcome: "/dashboard/procesos",
  reminder: "/dashboard/procesos",
  subEnding: "/dashboard/suscripcion",
  subExpired: "/dashboard/suscripcion",
};

export type EmailVars = {
  nombre: string;
  fecha?: string;
  dias?: string;
  precio?: string;
  procesos?: string;
  acceso?: string;
};
export type EmailTemplate = { subject: string; button: string; body: string };

const FIRMA = `Atentamente,
El equipo de Estradox by UNOR Group
www.estradox.com`;

export const EMAIL_DEFAULTS: Record<EmailKind, EmailTemplate> = {
  welcome: {
    subject: "¡Bienvenido a Estradox! Tu mes gratis está activo ⚖️",
    button: "👉 Cargar mi primer radicado de 23 dígitos",
    body: `Hola, {nombre}:

A partir de hoy, tus mañanas como litigante van a cambiar. Bienvenido a Estradox.

Se acabaron las horas perdidas frente a un Excel y los errores de carga en la página de la Consulta Nacional Unificada. Nuestro sistema ya está listo para vigilar tus procesos, pero necesitamos que des el primer paso.

Para que mañana a las 7:00 a.m. recibas tu primer reporte automatizado, haz clic en el siguiente enlace y registra tu primer caso:

[boton]

**¿Qué pasa después?**

1. **Pega tus radicados:** Sube tus procesos activos en la plataforma.
2. **Relájate:** Nuestro servidor revisará la Rama Judicial por ti todos los días a primera hora.
3. **Recibe alertas:** Si un juzgado sube una actuación, te enviaremos una notificación push a tu celular y un resumen a este correo.

**Sobre tu suscripción:** Disfruta de 30 días de acceso total, 100% gratis. A partir del día 31, tu plan tendrá un valor de solo $24.900 COP mensuales (IVA y comisiones incluidas). No te preocupes, te avisaremos días antes de que termine tu prueba para que decidas si deseas continuar.

Si tienes alguna duda técnica o necesitas ayuda subiendo tus procesos, simplemente responde a este correo y nuestro equipo de soporte te ayudará de inmediato.

Muchos éxitos en tus audiencias de esta semana.

${FIRMA}`,
  },
  reminder: {
    subject: "⏳ Tu cuenta está lista, solo falta un pequeño paso...",
    button: "👉 Subir mi primer radicado ahora",
    body: `Hola, {nombre}:

Notamos que activaste tu cuenta en Estradox, pero aún no has cargado tu primer radicado judicial.

Sabemos perfectamente que el día a día de un litigante está lleno de audiencias, memoriales y clientes urgentes. Sin embargo, registrar tu primer proceso te tomará menos de 1 minuto y te ahorrará horas de revisión manual de aquí en adelante.

Para que nuestro servidor empiece a vigilar tus casos desde mañana a las 7:00 a.m., solo necesitas hacer clic aquí y pegar los 23 dígitos:

[boton]

**¿Tuviste algún problema técnico o no sabes por dónde empezar?** No te preocupes. Si la plataforma te generó un error o necesitas ayuda para cargar un listado grande de radicados, simplemente responde a este correo. Nuestro equipo de soporte técnico está listo para ayudarte a configurarlo paso a paso.

No dejes que el tiempo corra sin aprovechar tu mes de prueba gratis. ¡Automatiza tus procesos hoy mismo!

${FIRMA}`,
  },
  subEnding: {
    subject: "⏰ Tu acceso a Estradox vence el {fecha}",
    button: "👉 Pagar mi plan",
    body: `Hola, {nombre}:

Te escribimos para avisarte que {acceso} en Estradox vence el **{fecha}**.

Para que cada mañana te siga llegando el resumen de actuaciones y estados electrónicos de tus procesos, mantén tu plan activo por **{precio} COP al mes**{procesos} (IVA y comisiones incluidas). Puedes pagar con tarjeta, PSE, Nequi o Botón Bancolombia:

[boton]

Tus procesos y tu historial quedan tal como están. Si ya lo pagaste, no tienes que hacer nada. Si tienes alguna duda con el pago, responde a este correo y te ayudamos.

${FIRMA}`,
  },
  subExpired: {
    subject: "Tu acceso a Estradox venció: tus procesos siguen guardados",
    button: "👉 Activar mi plan",
    body: `Hola, {nombre}:

Te contamos que {acceso} en Estradox terminó el **{fecha}**, así que pausamos la revisión diaria de tus procesos y no recibirás alertas de actuaciones ni estados electrónicos nuevos.

Todo sigue guardado: al activar tu plan por **{precio} COP al mes**{procesos}, retomamos la vigilancia.

[boton]

Si tienes alguna duda, responde a este correo y te explicamos las opciones.

${FIRMA}`,
  },
};

// Columnas de cada plantilla en SiteSetting (creadas en tiempo de ejecución).
const COLS: Record<EmailKind, { s: string; b: string; t: string }> = {
  welcome: { s: "welcomeSubject", b: "welcomeButton", t: "welcomeBody" },
  reminder: { s: "reminderSubject", b: "reminderButton", t: "reminderBody" },
  subEnding: { s: "subEndingSubject", b: "subEndingButton", t: "subEndingBody" },
  subExpired: { s: "subExpiredSubject", b: "subExpiredButton", t: "subExpiredBody" },
};

async function ensureTemplateColumns(kind: EmailKind) {
  const c = COLS[kind];
  for (const col of [c.s, c.b, c.t]) await ensureColumn("SiteSetting", col, "TEXT");
}

/** Plantilla guardada por el root (o la de por defecto en lo que falte). */
export async function getEmailTemplate(kind: EmailKind): Promise<EmailTemplate> {
  const def = EMAIL_DEFAULTS[kind];
  try {
    await ensureTemplateColumns(kind);
    const c = COLS[kind];
    const rows = await prisma.$queryRawUnsafe<
      { s: string | null; b: string | null; t: string | null }[]
    >(
      `SELECT "${c.s}" AS s, "${c.b}" AS b, "${c.t}" AS t
       FROM "SiteSetting" WHERE id = 'site'`,
    );
    const r = rows[0];
    return {
      subject: r?.s || def.subject,
      button: r?.b || def.button,
      body: r?.t || def.body,
    };
  } catch {
    return def;
  }
}

/** Guarda la plantilla; null restaura el texto original. */
export async function saveEmailTemplate(kind: EmailKind, t: EmailTemplate | null) {
  await ensureTemplateColumns(kind);
  await prisma.siteSetting.upsert({
    where: { id: "site" },
    create: { id: "site" },
    update: {},
  });
  const c = COLS[kind];
  await prisma.$executeRawUnsafe(
    `UPDATE "SiteSetting" SET "${c.s}" = $1, "${c.b}" = $2, "${c.t}" = $3
     WHERE id = 'site'`,
    t?.subject ?? null,
    t?.button ?? null,
    t?.body ?? null,
  );
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Negrillas (**x**) y enlaces (www... / https://...) dentro de una línea ya escapada. */
function inline(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(
      /\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:])/g,
      (u) =>
        `<a href="${u.startsWith("http") ? u : `https://${u}`}" style="color:#6a2bf5">${u}</a>`,
    );
}

const BTN =
  "display:inline-block;background:linear-gradient(135deg,#8b3dff,#4b23e6);color:#fff;padding:16px 26px;border-radius:10px;text-decoration:none;font-weight:700;font-size:16px";

function reemplazar(s: string, v: EmailVars) {
  return s
    .replace(/\{nombre\}/g, v.nombre)
    .replace(/\{fecha\}/g, v.fecha ?? "")
    .replace(/\{dias\}/g, v.dias ?? "")
    .replace(/\{precio\}/g, v.precio ?? "")
    .replace(/\{procesos\}/g, v.procesos ?? "")
    .replace(/\{acceso\}/g, v.acceso ?? "tu acceso");
}

export function renderEmail(kind: EmailKind, t: EmailTemplate, vars: EmailVars) {
  const link = `${APP_URL}${BOTON_DESTINO[kind]}`;
  const body = reemplazar(t.body, vars);

  const bloques = body.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  const html = bloques
    .map((b) => {
      const txt = b.trim();
      if (!txt) return "";
      if (txt === "[boton]") {
        return `<p style="text-align:center;margin:26px 0"><a href="${link}" style="${BTN}">${escapeHtml(t.button)}</a></p>`;
      }
      const lineas = txt.split("\n").map((l) => inline(escapeHtml(l)));
      return `<p style="margin:0 0 14px;line-height:1.55">${lineas.join("<br/>")}</p>`;
    })
    .join("\n");

  const text = body
    .replace(/^\[boton\]$/m, `${t.button}: ${link}`)
    .replace(/\*\*(.+?)\*\*/g, "$1");

  return {
    subject: reemplazar(t.subject, vars),
    text,
    html: `
      <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:580px;margin:0 auto;color:#1d1b2e;font-size:15px">
        <img src="${urlAbsoluta(LOGOS.correo)}" alt="Estradox" height="28" style="margin-bottom:18px" />
        ${html}
      </div>`,
  };
}

function conExtra(t: EmailTemplate, extra?: string): EmailTemplate {
  if (!extra) return t;
  const body = t.body.replace(/\r\n/g, "\n");
  return {
    ...t,
    body: body.includes("[boton]") ? body.replace("[boton]", `${extra}\n\n[boton]`) : `${body}\n\n${extra}`,
  };
}

export async function enviarPlantilla(
  kind: EmailKind,
  userId: string,
  vars: Omit<EmailVars, "nombre"> = {},
  /** Párrafo adicional, antes del botón (p. ej. la vacancia judicial). */
  extra?: string,
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return;
  const { estaDesactivado } = await import("./cuenta-desactivada");
  if (await estaDesactivado(userId)) return;
  const nombre = user.firstName || user.name || "";
  await sendMail({
    to: user.email,
    ...renderEmail(kind, conExtra(await getEmailTemplate(kind), extra), { nombre, ...vars }),
  });
  // También queda en la campana de la plataforma (y en la app Android).
  const aviso = AVISO_APP[kind](vars);
  await guardarAviso(userId, { ...aviso, url: BOTON_DESTINO[kind], tag: kind });
}

// Texto corto de cada correo automático para la campana de notificaciones.
const AVISO_APP: Record<EmailKind, (v: Omit<EmailVars, "nombre">) => { title: string; body: string }> = {
  welcome: () => ({
    title: "¡Bienvenido a Estradox!",
    body: "Tu mes gratis está activo. Agrega tu primer radicado y te avisamos de cada actuación nueva.",
  }),
  reminder: () => ({
    title: "Agrega tu primer proceso",
    body: "Aún no has cargado ningún radicado. Te toma menos de 1 minuto y empezamos a vigilarlo desde mañana.",
  }),
  subEnding: (v) => ({
    title: `Tu acceso vence en ${v.dias} día(s)`,
    body: `Vence el ${v.fecha}. Mantén tu plan activo por ${v.precio} COP al mes${v.procesos ?? ""} para seguir recibiendo tus actuaciones.`,
  }),
  subExpired: (v) => ({
    title: "Tu acceso venció",
    body: `Venció el ${v.fecha}. Tus procesos siguen guardados: activa tu plan por ${v.precio} COP al mes${v.procesos ?? ""}.`,
  }),
};

/** Envía la bienvenida a un usuario (no lanza error: solo lo registra). */
export async function enviarBienvenida(userId: string) {
  try {
    await enviarPlantilla("welcome", userId);
  } catch (e) {
    console.error("[bienvenida] no se pudo enviar", e);
  }
  // También por WhatsApp (si ya dejó el número; con Google sale al escribirlo).
  const { enviarBienvenidaWhatsapp } = await import("./reporte-whatsapp");
  await enviarBienvenidaWhatsapp(userId);
}

// Solo cuentas activadas desde que existe el recordatorio: los usuarios
// anteriores sin procesos no lo reciben.
const RECORDATORIO_DESDE = new Date("2026-10-22T19:30:00Z");

/**
 * Recordatorio a quienes activaron la cuenta hace 24 h o más y aún no tienen
 * ningún proceso. Se envía una sola vez por usuario. Devuelve cuántos envió.
 */
export async function enviarRecordatoriosPendientes(): Promise<number> {
  await ensureColumn("User", "reminderSentAt", "TIMESTAMPTZ");
  const pendientes = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT u.id FROM "User" u
     WHERE u."emailVerified" IS NOT NULL
       AND u."emailVerified" >= $1
       AND u."emailVerified" <= now() - interval '24 hours'
       AND u."reminderSentAt" IS NULL
       AND u.role <> 'admin'
       AND NOT EXISTS (SELECT 1 FROM "Case" c WHERE c."userId" = u.id)
     LIMIT 50`,
    RECORDATORIO_DESDE,
  );
  let enviados = 0;
  for (const { id } of pendientes) {
    // Se marca antes de enviar: si el correo falla no se reintenta en bucle.
    const marcado = await prisma.$executeRawUnsafe(
      `UPDATE "User" SET "reminderSentAt" = now() WHERE id = $1 AND "reminderSentAt" IS NULL`,
      id,
    );
    if (marcado !== 1) continue;
    const { esCuentaVaciaDuplicada } = await import("./whatsapp");
    if (await esCuentaVaciaDuplicada(id).catch(() => false)) continue;
    try {
      await enviarPlantilla("reminder", id);
      enviados++;
    } catch (e) {
      console.error("[recordatorio] no se pudo enviar", id, e);
    }
  }
  return enviados;
}

/** ¿Tiene al menos 1 proceso (Rama, solo estados electrónicos o SIC)? */
async function tieneProcesos(userId: string): Promise<boolean> {
  const { conteoProcesosPorUsuario } = await import("./estados");
  if (((await conteoProcesosPorUsuario([userId]).catch(() => new Map<string, number>())).get(userId) ?? 0) > 0) return true;
  const [r] = await prisma
    .$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "SicRadicado" WHERE "userId" = $1`, userId)
    .catch(() => [{ n: 0 }]);
  return (r?.n ?? 0) > 0;
}

/** Avisos de "tu acceso vence pronto" y "tu acceso venció" (una vez por fecha). */
export async function enviarAvisosDeSuscripcion(): Promise<number> {
  const { avisosDeVencimientoPendientes, marcarAviso, getPlan, usoProcesos } = await import("./subscription");
  const { porVencer, vencidos } = await avisosDeVencimientoPendientes();
  const { precio } = await getPlan();
  const pesos = (n: number) => `$${n.toLocaleString("es-CO")}`;
  // Valor del mes de cada abogado: el plan más sus procesos adicionales (sobre los incluidos) y los de la SIC.
  const valorDe = async (userId: string) => {
    const uso = await usoProcesos(userId).catch(() => null);
    if (!uso || uso.valorMes + uso.valorSic === 0) return { precio: pesos(precio), detalle: `${pesos(precio)} COP al mes`, procesos: 0 };
    // Sin desglose (enredaba): solo el total del mes y para cuántos procesos es.
    const total = precio + uso.valorMes + uso.valorSic;
    return {
      precio: pesos(total),
      detalle: `${pesos(total)} COP al mes para sus ${uso.total + uso.sic} procesos`,
      procesos: uso.total + uso.sic,
    };
  };
  const fechaTxt = (d: Date) =>
    d.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" });
  let enviados = 0;
  for (const [lista, kind, tipo] of [
    [porVencer, "subEnding", "porVencer"],
    [vencidos, "subExpired", "vencida"],
  ] as const) {
    for (const { id, hasta, prueba, nombre } of lista) {
      // Se marca antes de enviar: si el correo falla no se reintenta en bucle.
      await marcarAviso(id, tipo, hasta);
      // Cuenta vacía duplicada (el mismo celular tiene otra cuenta con procesos): no se avisa.
      const { esCuentaVaciaDuplicada } = await import("./whatsapp");
      if (await esCuentaVaciaDuplicada(id).catch(() => false)) continue;
      // Sin ningún proceso (Rama, solo estados ni SIC) no aplican "vence pronto: siga recibiendo el
      // resumen de sus procesos" ni "pausamos la revisión de sus procesos". A ese le llegan los
      // mensajes de sin procesos y, al vencer, el "¿qué pasó?" (campana-vencido-sin-procesos).
      if (!(await tieneProcesos(id))) continue;
      const dias = Math.max(1, Math.ceil((hasta.getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
      try {
        const valor = await valorDe(id);
        // El correo dice lo mismo que el WhatsApp (en "tú"): mismo valor y prueba o plan.
        const vars = {
          fecha: fechaTxt(hasta),
          dias: String(dias),
          precio: valor.precio,
          procesos: valor.procesos ? ` para tus ${valor.procesos} procesos` : "",
          acceso: prueba ? "tu prueba gratuita" : "tu plan",
        };
        // Prueba gratis (nunca ha pagado) durante la vacancia: los días que no se cobran.
        const { vacanciaVigente, VACANCIA_CORREO_TU } = await import("./vacancia");
        await enviarPlantilla(kind, id, vars, prueba && vacanciaVigente() ? VACANCIA_CORREO_TU : undefined);
        const tipoWa = kind === "subEnding" ? "porVencer" : "vencido";
        // WhatsApp comercial (Manuela) con el enlace de suscripción.
        await registrarAvisoWhatsapp(id, tipoWa, textoAutomatico(tipoWa, { fecha: vars.fecha, dias: vars.dias, precio: vars.precio, nombre, prueba, valor: valor.detalle }));
        enviados++;
      } catch (e) {
        console.error(`[${kind}] no se pudo enviar`, id, e);
      }
    }
  }
  return enviados;
}

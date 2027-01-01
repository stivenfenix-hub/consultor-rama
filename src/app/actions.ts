"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  createSession,
  getCurrentUser,
  homePath,
  loginWithPassword,
  logout,
  requireUser,
  requireAdmin,
} from "@/lib/auth";
import { updateSiteSettings } from "@/lib/settings";
import {
  borrarEnvioPromo,
  contarAvisosNoLeidos,
  listarAvisos,
  marcarAvisoLeido,
  marcarAvisosDeRuta,
  marcarTodosLeidos,
  sendPushToUser,
  sendPushToUsers,
  type AvisoApp,
} from "@/lib/push";
import { sendMail } from "@/lib/mailer";
import {
  CUENTAS_WA,
  encolarPruebaWa,
  encolarWhatsapp,
  gestionarColaWa,
  setComandoWa,
  setMaxDiaWa,
  setPausaWa,
  setWaActuaciones,
  type CuentaWa,
} from "@/lib/whatsapp";
import {
  EMAIL_KINDS,
  renderEmail,
  saveEmailTemplate,
  type EmailKind,
} from "@/lib/auto-emails";
import {
  crearLinkDePago,
  extenderAcceso,
  extenderPrueba,
  getPlan,
  getSuscripcion,
  esMesesPaquete,
  savePlan,
  terminarAcceso,
  tieneAcceso,
} from "@/lib/subscription";
import {
  registerUser,
  resendVerification,
  requestPasswordReset,
  resetPassword,
  changePassword,
  AccountError,
  getWhatsappPorUsuario,
  normalizarWhatsapp,
  setWhatsapp,
} from "@/lib/accounts";
import { prisma } from "@/lib/db";
import { esProcesoPrivado, MSG_PRIVADO, revisarProcesoManual, tick } from "@/lib/sync-queue";
import { marcarRegistroNuevo } from "@/lib/meta-registro";
import { MSG_RAMA_ACTUALIZAR } from "@/lib/aviso-rama";
import { desactivarCuenta, MSG_CUENTA_DESACTIVADA, reactivarCuenta } from "@/lib/cuenta-desactivada";
import { textoPrivado } from "@/lib/textos-estados";
import { avisarNuevoUsuario } from "@/lib/aviso-admin";
import { registrarConsentimientoInicial, setOfertas, usuariosActivosParaAvisos, usuariosParaAvisos } from "@/lib/consent";
import {
  analizarRadicados,
  MAX_RADICADOS_POR_ENVIO,
  MAX_RADICADOS_POR_ENVIO_ROOT,
  passwordSchema,
  registerSchema,
} from "@/lib/validation";
import { estadoCarga, iniciarCargaProcesos, marcarCargaVista, marcarVistas } from "@/lib/sync";
import {
  marcarActualizacionProceso,
  proximaActualizacionProceso,
  sinLimiteManual,
  cambiarSinLimiteManual,
} from "@/lib/limits";

type ActionState = {
  error?: string;
  ok?: string;
  needsVerify?: string;
  /** Campo del formulario con el error (el formulario solo borra ese). */
  field?: string;
};

// ---------- Login ----------
export async function loginAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Ingresa correo y contraseña." };

  const res = await loginWithPassword(email, password);
  if (res.status === "invalid") return { error: "Correo o contraseña incorrectos." };
  if (res.status === "desactivada") return { error: MSG_CUENTA_DESACTIVADA };
  // Vuelve a la página del panel que pidió antes de ingresar (si la hay).
  const { destinoSeguro } = await import("@/lib/destino-login");
  redirect(destinoSeguro(String(formData.get("next") ?? "")) ?? homePath(res.role));
}

// ---------- Registro ----------
/** Las dos contraseñas del formulario ("password" y "password2") deben coincidir. */
function contrasenasNoCoinciden(formData: FormData) {
  return String(formData.get("password") ?? "") !== String(formData.get("password2") ?? "");
}
const NO_COINCIDEN = "Las contraseñas no coinciden.";

export async function registerAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Honeypot anti-bot: campo oculto que un humano nunca llena.
  if (String(formData.get("website") ?? "") !== "") {
    return { ok: "Revisa tu correo para verificar tu cuenta." };
  }
  if (contrasenasNoCoinciden(formData)) return { error: NO_COINCIDEN, field: "password2" };
  const parsed = registerSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    whatsapp: String(formData.get("whatsapp") ?? ""),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "whatsapp") {
      const { registrarIntentoWhatsapp } = await import("@/lib/whatsapp-intentos");
      await registrarIntentoWhatsapp({
        email: String(formData.get("email") ?? ""),
        origen: "correo",
        numero: String(formData.get("whatsapp") ?? ""),
        error: issue.message,
      });
    }
    return {
      error: issue?.message ?? "Datos inválidos",
      field: issue?.path[0] != null ? String(issue.path[0]) : undefined,
    };
  }
  try {
    const nuevo = await registerUser(parsed.data);
    await marcarRegistroNuevo(nuevo.id, parsed.data.email); // conversión para el Píxel de Meta
    after(() => avisarNuevoUsuario(nuevo.id, "correo"));
    // Prueba de la autorización (Ley 1581). No se bloquea el registro si falla.
    await registrarConsentimientoInicial(nuevo.id).catch((e) =>
      console.error("[consentimiento]", e),
    );
    // Sin verificación de correo: entra de una vez.
    await createSession(nuevo.id);
  } catch (err) {
    // Errores de cuenta al registrar: correo o WhatsApp ya registrados.
    if (err instanceof AccountError) {
      if (err.field === "whatsapp") {
        const { registrarIntentoWhatsapp } = await import("@/lib/whatsapp-intentos");
        await registrarIntentoWhatsapp({
          email: parsed.data.email,
          origen: "correo",
          numero: String(formData.get("whatsapp") ?? ""),
          error: err.message,
        });
      }
      return { error: err.message, field: err.field ?? "email" };
    }
    return { error: "No se pudo crear la cuenta. Intenta de nuevo." };
  }
  redirect(homePath("user"));
}

export async function resendVerificationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "");
  if (email) await resendVerification(email);
  return { ok: "Si la cuenta existe y no está verificada, te reenviamos el correo." };
}

// ---------- Olvidé mi contraseña ----------
export async function forgotAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "");
  if (email) await requestPasswordReset(email);
  return {
    ok: "Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña.",
  };
}

// ---------- Restablecer con token ----------
const resetSchema = z.object({
  token: z.string().min(10, "Token inválido"),
  password: passwordSchema,
});

export async function resetAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (contrasenasNoCoinciden(formData)) return { error: NO_COINCIDEN };
  const parsed = resetSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const ok = await resetPassword(parsed.data.token, parsed.data.password);
  if (!ok) return { error: "El enlace es inválido o ya venció. Solicita uno nuevo." };
  return { ok: "Contraseña actualizada. Ya puedes iniciar sesión." };
}

// ---------- Cambio de contraseña (autenticado) ----------
const changeSchema = z.object({
  current: z.string().min(1, "Ingresa tu contraseña actual"),
  password: passwordSchema,
});

export async function changePasswordAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  if (contrasenasNoCoinciden(formData)) return { error: NO_COINCIDEN };
  const parsed = changeSchema.safeParse({
    current: formData.get("current"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  try {
    await changePassword(user.id, parsed.data.current, parsed.data.password);
    return { ok: "Contraseña actualizada correctamente." };
  } catch (err) {
    if (err instanceof AccountError) return { error: err.message };
    return { error: "No se pudo cambiar la contraseña." };
  }
}

// ---------- Eliminar cuenta (la pide Google Play: en la app y en la web) ----------
export async function deleteAccountAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  if (user.role === "admin") return { error: "La cuenta administradora no se puede eliminar." };
  const password = String(formData.get("password") ?? "");
  const bcrypt = (await import("bcryptjs")).default;
  const ok = !!user.passwordHash && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) return { error: "La contraseña no es correcta." };
  await prisma.user.delete({ where: { id: user.id } });
  await logout();
  redirect("/login");
}

// ---------- Mi cuenta: WhatsApp ----------
export async function updateWhatsappAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const n = normalizarWhatsapp(String(formData.get("whatsapp") ?? ""));
  if (!n) return { error: "Ingresa un número de WhatsApp válido (ej. 300 123 4567)." };
  try {
    await setWhatsapp(user.id, n);
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    return { error: "No se pudo guardar el número." };
  }
  revalidatePath("/dashboard/configuracion");
  return { ok: `WhatsApp guardado: ${n}` };
}

// ---------- Admin: apariencia del sitio ----------
const hex = z.string().regex(/^#([0-9a-fA-F]{6})$/, "Color inválido (usa #RRGGBB)");
const appearanceSchema = z.object({
  brandName: z.string().min(1).max(40),
  colorAccent: hex,
  colorAccent2: hex,
  colorBg: hex,
  colorPanel: hex,
});

export async function updateAppearanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const parsed = appearanceSchema.safeParse({
    brandName: formData.get("brandName"),
    colorAccent: formData.get("colorAccent"),
    colorAccent2: formData.get("colorAccent2"),
    colorBg: formData.get("colorBg"),
    colorPanel: formData.get("colorPanel"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }

  // Los logos ya no se suben aquí: son archivos publicados (lib/marca.ts).
  const data: {
    brandName: string;
    colorAccent: string;
    colorAccent2: string;
    colorBg: string;
    colorPanel: string;
    byUrl?: string;
  } = { ...parsed.data };

  const byUrl = String(formData.get("byUrl") ?? "").trim();
  if (byUrl) {
    if (!/^https?:\/\//i.test(byUrl)) {
      return { error: "El enlace 'By' debe iniciar con http:// o https://" };
    }
    data.byUrl = byUrl;
  }

  await updateSiteSettings(data);
  revalidatePath("/", "layout");
  return { ok: "Apariencia actualizada. Los cambios ya están aplicados." };
}

// ---------- Admin: correos automáticos (bienvenida y recordatorio) ----------
const emailTemplateSchema = z.object({
  subject: z.string().trim().min(1, "Escribe el asunto").max(200),
  button: z.string().trim().min(1, "Escribe el texto del botón").max(120),
  body: z.string().trim().min(1, "Escribe el cuerpo del correo").max(10000),
});

export async function saveEmailTemplateAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const k = String(formData.get("kind") ?? "");
  const kind: EmailKind = (EMAIL_KINDS as string[]).includes(k) ? (k as EmailKind) : "welcome";
  const intent = String(formData.get("intent") ?? "save");
  if (intent === "reset") {
    await saveEmailTemplate(kind, null);
    revalidatePath("/dashboard/admin/correos");
    return { ok: "Se restauró el texto original." };
  }
  const parsed = emailTemplateSchema.safeParse({
    subject: formData.get("subject"),
    button: formData.get("button"),
    body: formData.get("body"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  await saveEmailTemplate(kind, parsed.data);
  revalidatePath("/dashboard/admin/correos");
  if (intent === "test") {
    const admin = await requireAdmin();
    const nombre = admin.firstName || admin.name || "";
    try {
      await sendMail({ to: admin.email, ...renderEmail(kind, parsed.data, {
          nombre,
          fecha: "15 de noviembre de 2026",
          dias: "3",
          precio: `$${(await getPlan()).precio.toLocaleString("es-CO")}`,
          procesos: "",
          acceso: "tu prueba gratuita",
        }) });
    } catch {
      return { error: "Se guardó, pero no se pudo enviar la prueba." };
    }
    return { ok: `Guardado y enviado de prueba a ${admin.email}.` };
  }
  return { ok: "Correo guardado." };
}

// ---------- Admin: enviar notificación (promo/info) a todos ----------
const promoSchema = z.object({
  title: z.string().min(1, "Escribe un título").max(80),
  body: z.string().min(1, "Escribe el mensaje").max(300),
  url: z.string().url("Enlace inválido").or(z.literal("")).optional(),
});

export async function enviarPromoAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const parsed = promoSchema.safeParse({
    title: formData.get("title"),
    body: formData.get("body"),
    url: formData.get("url") || "",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  // A todos los usuarios (o solo a los activos), menos quienes desactivaron ofertas en Configuración.
  const destinatarios =
    formData.get("soloActivos") === "on" ? await usuariosActivosParaAvisos() : await usuariosParaAvisos();
  const res = await sendPushToUsers(destinatarios, {
    title: parsed.data.title,
    body: parsed.data.body,
    url: parsed.data.url || "/dashboard",
    tag: "promo",
  });
  // También por el WhatsApp comercial (a quienes tienen WhatsApp registrado).
  let porWhatsapp = "";
  if (formData.get("whatsapp") === "on") {
    const telefonos = await getWhatsappPorUsuario();
    const enlace = parsed.data.url || `${process.env.APP_URL ?? "https://app.estradox.com"}/dashboard`;
    const n = await encolarWhatsapp(
      destinatarios
        .filter((id) => telefonos.has(id))
        .map((id) => ({
          tipo: "promo",
          userId: id,
          telefono: telefonos.get(id)!,
          mensaje: `*${parsed.data.title}*\n\n${parsed.data.body}\n\n👉 ${enlace}`,
        })),
    );
    porWhatsapp = n
      ? ` WhatsApp: ${n} mensaje(s) en cola.`
      : " WhatsApp: no se encoló nada (¿el WhatsApp comercial está vinculado?).";
  }
  return {
    ok: `Enviado a ${destinatarios.length} usuario(s): ${res.sent} dispositivo(s)${res.failed ? ` (${res.failed} fallidos)` : ""}.${porWhatsapp}`,
  };
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}

export async function agregarProcesoAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const sinAcceso = await bloqueoPorSuscripcion(user.id);
  if (sinAcceso) return sinAcceso;
  const { validos, invalidos } = analizarRadicados(String(formData.get("radicado") ?? ""));
  if (validos.length === 0) {
    return {
      error: invalidos.length
        ? `El radicado debe tener 23 dígitos. Revisa: ${invalidos.join(", ")}.`
        : "Ingresa uno o más radicados de 23 dígitos (separados por coma o espacio).",
    };
  }
  if (validos.length > MAX_RADICADOS_POR_ENVIO) {
    return {
      error: `Puedes agregar máximo ${MAX_RADICADOS_POR_ENVIO} procesos por vez y pegaste ${validos.length}. Agrégalos en tandas de ${MAX_RADICADOS_POR_ENVIO}.`,
    };
  }

  // Se carga en segundo plano: el abogado puede seguir usando Estradox y en
  // Procesos ve el avance; al terminar le llega notificación y aviso.
  await iniciarCargaProcesos(user.id, validos, invalidos);
  revalidatePath("/dashboard/procesos");
  return { ok: "Cargando tus procesos." }; // no se muestra: limpia el formulario y aparece la barra
}

/**
 * El root agrega radicados a la cuenta de un usuario (cuando se lo pide). Es la
 * misma carga en segundo plano que hace el abogado: en su Procesos ve el avance
 * y al terminar le llega la notificación. No se le cobra nada al root.
 */
export async function agregarProcesosAUsuarioAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const destino = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!destino) return { error: "Usuario no encontrado." };
  const { validos, invalidos } = analizarRadicados(String(formData.get("radicado") ?? ""));
  if (validos.length === 0) {
    return {
      error: invalidos.length
        ? `El radicado debe tener 23 dígitos. Revisa: ${invalidos.join(", ")}.`
        : "Ingresa uno o más radicados de 23 dígitos (separados por coma, espacio o línea).",
    };
  }
  if (validos.length > MAX_RADICADOS_POR_ENVIO_ROOT) {
    return { error: `Máximo ${MAX_RADICADOS_POR_ENVIO_ROOT} por vez (pegaste ${validos.length}). Agrégalos en tandas.` };
  }
  // Misma fila de cargas que todos (uno cada 20 s en la plataforma): no acelera la Rama.
  await iniciarCargaProcesos(userId, validos, invalidos);
  revalidatePath(`/dashboard/admin/usuarios/${userId}`);
  return {
    ok:
      `Cargando ${validos.length} radicado(s) en su cuenta, de a uno cada 20 s respetando la fila ` +
      `(unos ${Math.max(1, Math.ceil((validos.length * 20) / 60))} min). Al terminar le llega la notificación; ` +
      `el resultado queda abajo en «Cargas».` +
      (invalidos.length ? ` No válidos (no se agregaron): ${invalidos.join(", ")}.` : ""),
  };
}

export async function cerrarCargaAction(id: number) {
  const user = await requireUser();
  await marcarCargaVista(user.id, id);
  revalidatePath("/dashboard/procesos");
}

// Actualización manual de un proceso: una vez por día (el admin sin límite).
export async function refrescarProcesoAction(caseId: string): Promise<ActionState> {
  const user = await requireUser();
  const sinAcceso = await bloqueoPorSuscripcion(user.id);
  if (sinAcceso) return sinAcceso;
  const caso = await prisma.case.findFirst({
    where: { id: caseId, userId: user.id },
  });
  if (!caso) return { error: "Proceso no encontrado." };
  if (await proximaActualizacionProceso(caseId, await sinLimiteManual(user))) {
    return { error: "Este proceso ya se actualizó hoy. Podrás hacerlo de nuevo mañana." };
  }
  // Límite general: un "Actualizar" cada 3 horas en cualquiera de sus radicados.
  const { proximoActualizarUsuario, marcarActualizarUsuario, horaCo } = await import("@/lib/limits");
  const espera = await proximoActualizarUsuario(user);
  if (espera) {
    return {
      error: `Ya actualizaste un proceso hace poco. Puedes volver a usar «Actualizar» a las ${horaCo(espera)}. Mientras tanto, Estradox sigue revisando todos tus procesos automáticamente cada noche.`,
    };
  }
  await marcarActualizarUsuario(user.id);
  let resultado: ActionState;
  try {
    await revisarProcesoManual(caseId);
    await marcarActualizacionProceso(caseId); // solo cuenta si funcionó
    resultado = { ok: "Proceso actualizado." };
  } catch (err) {
    // No se gasta el intento del día. Si es privado se le dice; si la Rama no
    // respondió, NO se le muestra error: se reintenta en segundo plano y se le
    // notifica al quedar listo (regla del dueño, 7 nov 2026).
    if (esProcesoPrivado(err)) {
      // No es un error: se le explica que lo vigilamos en estados electrónicos.
      const { estadosActivo } = await import("@/lib/estados");
      resultado = { ok: textoPrivado(await estadosActivo(user.id)) };
    } else {
      resultado = { ok: MSG_RAMA_ACTUALIZAR };
      after(async () => {
        const { reintentarActualizacion } = await import("@/lib/reintentar-actualizacion");
        await reintentarActualizacion(caseId, user.id, caso.radicado);
      });
    }
  }
  // También busca en los Estados electrónicos (si los tiene activos): el VPS
  // revisa el juzgado en sus próximas vueltas y avisa si sale algo nuevo.
  try {
    const { estadosActivo, pedirActualizarRadicado, revisarDespachoDirecto } = await import("@/lib/estados");
    if (await estadosActivo(user.id)) {
      const r = await pedirActualizarRadicado(user.id, caso.radicado);
      // VPS bloqueado por el portal: la app revisa el juzgado directamente.
      if (r.estado === "directo" && r.despacho) {
        const despacho = r.despacho;
        after(async () => {
          await revisarDespachoDirecto(despacho);
        });
      }
      if (r.estado !== "no" && resultado.ok) {
        resultado = {
          ok:
            r.estado === "pedido" || r.estado === "directo"
              ? `${resultado.ok} También estamos buscando en los estados electrónicos del juzgado; te avisamos si sale algo nuevo.`
              : `${resultado.ok} Los estados electrónicos del juzgado ya estaban al día.`,
        };
      }
    }
  } catch (e) {
    console.error("[estados] actualizar desde proceso", e);
  }
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/procesos");
  revalidatePath(`/dashboard/procesos/${caseId}`);
  return resultado;
}

export async function marcarVistasAction(caseId: string) {
  const user = await requireUser();
  const caso = await prisma.case.findFirst({
    where: { id: caseId, userId: user.id },
  });
  if (!caso) return;
  await marcarVistas(caseId);
  const { marcarHallazgosVistosDelRadicado } = await import("@/lib/estados");
  await marcarHallazgosVistosDelRadicado(user.id, caso.radicado).catch(() => {});
  revalidatePath(`/dashboard/procesos/${caseId}`);
  revalidatePath("/dashboard/procesos");
  revalidatePath("/dashboard");
}

export async function eliminarProcesoAction(caseId: string) {
  const user = await requireUser();
  // Se borran todos los registros del radicado (uno por sistema de la Rama):
  // en la lista se ven como un solo proceso.
  const caso = await prisma.case.findFirst({
    where: { id: caseId, userId: user.id },
    select: { radicado: true },
  });
  if (caso) {
    await prisma.case.deleteMany({ where: { userId: user.id, radicado: caso.radicado } });
    // También sale de estados electrónicos: ya no se vigila ni cuenta en el plan.
    // Si lo vuelve a agregar, se vigila otra vez (buscarEstadosDeNuevos).
    const { dejarDeVigilar } = await import("@/lib/estados");
    await dejarDeVigilar(user.id, caso.radicado).catch((e) => console.error("[estados] al eliminar", e));
  }
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/procesos");
  redirect("/dashboard/procesos");
}

// ---------- Suscripción ----------
/** Mensaje de error si la cuenta no tiene acceso (prueba o plan vencido). */
async function bloqueoPorSuscripcion(userId: string): Promise<ActionState | null> {
  const sub = await getSuscripcion(userId);
  return tieneAcceso(sub)
    ? null
    : { error: "Tu acceso venció. Renueva tu plan en Suscripción para continuar." };
}

/** Crea el link de pago de Bold del paquete elegido y lleva al usuario al checkout. */
export async function pagarSuscripcionAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const meses = Number(formData.get("meses") ?? 1);
  if (!esMesesPaquete(meses)) return { error: "Paquete inválido." };
  let url: string;
  try {
    url = await crearLinkDePago({ id: user.id, email: user.email }, meses);
  } catch (e) {
    console.error("[bold] crear link", e);
    return { error: "No pudimos generar el pago en este momento. Intenta de nuevo en unos minutos." };
  }
  redirect(url);
}

const precioSchema = z.coerce
  .number()
  .int("El precio debe ser un número entero")
  .min(1000, "El precio mínimo es $1.000")
  .max(10_000_000);
const planSchema = z.object({
  p1: precioSchema,
  p3: precioSchema,
  p6: precioSchema,
  p12: precioSchema,
  diasPrueba: z.coerce.number().int().min(0).max(365),
  procesosIncluidos: z.coerce.number().int().min(1).max(100_000),
  precioAdicional: z.coerce.number().int().min(0).max(1_000_000),
  precioSic: z.coerce.number().int().min(0).max(1_000_000),
});

export async function savePlanAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const parsed = planSchema.safeParse({
    p1: formData.get("p1"),
    p3: formData.get("p3"),
    p6: formData.get("p6"),
    p12: formData.get("p12"),
    diasPrueba: formData.get("diasPrueba"),
    procesosIncluidos: formData.get("procesosIncluidos"),
    precioAdicional: formData.get("precioAdicional"),
    // Una pantalla abierta de antes no lo envía: que dé error, no que quede en $0.
    precioSic: formData.get("precioSic") ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const { p1, p3, p6, p12, diasPrueba, procesosIncluidos, precioAdicional, precioSic } = parsed.data;
  await savePlan({ 1: p1, 3: p3, 6: p6, 12: p12 }, diasPrueba, {
    incluidos: procesosIncluidos,
    adicional: precioAdicional,
    sic: precioSic,
  });
  revalidatePath("/dashboard/admin/suscripciones");
  return { ok: "Plan actualizado." };
}

/** El root termina el acceso de un usuario (queda vencido y solo ve el pago). */
export async function terminarAccesoAction(userId: string) {
  const admin = await requireAdmin();
  if (userId === admin.id) return;
  await terminarAcceso(userId);
  revalidatePath("/dashboard/admin/suscripciones");
}

/** El root regala días de acceso a un usuario. */
export async function regalarDiasAction(userId: string, dias: number) {
  await requireAdmin();
  if (!Number.isInteger(dias) || dias < 1 || dias > 366) return;
  await extenderAcceso(userId, { dias });
  revalidatePath("/dashboard/admin/suscripciones");
}

/** El root extiende 15 días la prueba gratis (Usuarios y Suscripciones). */
export async function extenderPruebaAction(userId: string) {
  await requireAdmin();
  await extenderPrueba(userId, 15);
  revalidatePath("/dashboard/admin/suscripciones");
  revalidatePath("/dashboard/admin/usuarios");
}

/** El root lanza una corrida de la cola nocturna ahora (prueba / ponerse al día). */
export async function ejecutarColaAction() {
  await requireAdmin();
  after(async () => {
    try {
      console.log("[cola manual]", JSON.stringify(await tick({ forzar: true })));
    } catch (e) {
      console.error("[cola manual] error", e);
    }
  });
  revalidatePath("/dashboard/admin");
}

/** El usuario activa o retira el permiso de ofertas y boletines. */
export async function updateOfertasAction(valor: boolean): Promise<ActionState> {
  const user = await requireUser();
  await setOfertas(user.id, valor);
  revalidatePath("/dashboard/configuracion");
  return {
    ok: valor
      ? "Listo: volverás a recibir ofertas y novedades de Estradox."
      : "Listo: ya no te enviaremos ofertas ni novedades.",
  };
}

/** Tras crear la cuenta con Google: guarda el WhatsApp (obligatorio) y entra. */
export async function completarRegistroAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const crudo = String(formData.get("whatsapp") ?? "");
  // Cada error queda registrado para el panel (¿error o abandono?).
  const fallo = async (error: string) => {
    const { registrarIntentoWhatsapp } = await import("@/lib/whatsapp-intentos");
    await registrarIntentoWhatsapp({ userId: user.id, email: user.email, origen: "google", numero: crudo, error });
    return { error };
  };
  const n = normalizarWhatsapp(crudo);
  if (!n) return fallo("Ingresa un número de WhatsApp válido (ej. 300 123 4567).");
  try {
    await setWhatsapp(user.id, n);
  } catch (e) {
    if (e instanceof AccountError) return fallo(e.message);
    console.error("[completar-registro]", e);
    return fallo("No se pudo guardar el número. Intenta de nuevo.");
  }
  // Registro con Google: la bienvenida por WhatsApp sale ahora que hay número.
  after(async () => {
    const { enviarBienvenidaWhatsapp } = await import("@/lib/reporte-whatsapp");
    await enviarBienvenidaWhatsapp(user.id);
  });
  redirect(homePath(user.role));
}

/**
 * Root: elimina un usuario y todo lo suyo (procesos, actuaciones, documentos,
 * pagos, avisos y sesiones de la app caen en cascada). No se puede eliminar a
 * sí mismo ni a otro administrador.
 */
export async function eliminarUsuarioAction(userId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { error: "El usuario ya no existe." };
  if (user.id === admin.id || user.role === "admin") {
    return { error: "No se puede eliminar una cuenta de administrador." };
  }
  await prisma.user.delete({ where: { id: userId } });
  revalidatePath("/dashboard/admin");
  revalidatePath("/dashboard/admin/usuarios");
  return { ok: `Usuario ${user.email} eliminado.` };
}

/**
 * Root: desactiva una cuenta en vez de eliminarla. Deja de vigilar y de escribirle
 * y no puede entrar, pero se conservan procesos, pagos, firmas y autorización de datos.
 */
/** Root: un par de cuentas con procesos repetidos no es trampa (no vuelve a avisar). */
export async function ignorarRepetidoAction(userId: string, otroUserId: string): Promise<ActionState> {
  await requireAdmin();
  const { ignorarPar } = await import("@/lib/radicados-repetidos");
  await ignorarPar(userId, otroUserId);
  revalidatePath("/dashboard/admin/usuarios/repetidos");
  return { ok: "Listo: no se vuelve a avisar por estas cuentas." };
}

export async function desactivarUsuarioAction(userId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { error: "El usuario ya no existe." };
  if (user.id === admin.id || user.role === "admin") {
    return { error: "No se puede desactivar una cuenta de administrador." };
  }
  await desactivarCuenta(userId);
  revalidatePath("/dashboard/admin/usuarios");
  revalidatePath("/dashboard/admin/usuarios/repetidos");
  return { ok: `Cuenta de ${user.email} desactivada.` };
}

export async function reactivarUsuarioAction(userId: string): Promise<ActionState> {
  await requireAdmin();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { error: "El usuario ya no existe." };
  await reactivarCuenta(userId);
  revalidatePath("/dashboard/admin/usuarios");
  revalidatePath("/dashboard/admin/usuarios/repetidos");
  return { ok: `Cuenta de ${user.email} reactivada.` };
}

/** Root: quita o devuelve el límite de actualizaciones manuales a un usuario. */
export async function sinLimiteManualAction(userId: string, valor: boolean): Promise<ActionState> {
  await requireAdmin();
  await cambiarSinLimiteManual(userId, valor);
  revalidatePath(`/dashboard/admin/usuarios/${userId}`);
  return { ok: valor ? "Sin límite de actualizaciones manuales." : "Con el límite normal." };
}

/** Root: activa la vigilancia de estados electrónicos para un usuario (en prueba). */
export async function estadosActivoAction(userId: string, valor: boolean): Promise<ActionState> {
  await requireAdmin();
  const { cambiarEstadosActivo } = await import("@/lib/estados");
  await cambiarEstadosActivo(userId, valor);
  revalidatePath(`/dashboard/admin/usuarios/${userId}`);
  return { ok: valor ? "Vigilando estados." : "Sin vigilancia de estados." };
}

// ---------- Portal socios ----------
const movSchema = z.object({
  tipo: z.enum(["gasto", "aporte", "ingreso", "liquidacion"]),
  receptorId: z.string().optional(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  monto: z.coerce.number().int("El valor debe ser entero").min(1, "Escribe el valor").max(10_000_000_000),
  concepto: z.string().trim().min(2, "Escribe el concepto").max(200),
  proveedor: z.string().trim().max(200).optional(),
  medio: z.string().trim().max(60).optional(),
  socioId: z.string().optional(),
});

async function socioDelPortal() {
  const { usuarioSocio } = await import("@/lib/socios-acceso");
  const user = await usuarioSocio();
  if (!user) throw new Error("FORBIDDEN");
  return user;
}

function leerMov(formData: FormData) {
  return movSchema.safeParse({
    tipo: formData.get("tipo"),
    fecha: formData.get("fecha"),
    monto: String(formData.get("monto") ?? "").replace(/[^\d]/g, ""),
    concepto: formData.get("concepto"),
    proveedor: formData.get("proveedor") || undefined,
    medio: formData.get("medio") || undefined,
    socioId: formData.get("socioId") || undefined,
    receptorId: formData.get("receptorId") || undefined,
  });
}

/** Pago entre socios: el que recibe debe ser otro socio. */
function receptorValido(
  tipo: string,
  receptorId: string | undefined,
  socioId: string,
  socios: { id: string }[],
): { ok: true; receptorId: string | null } | { ok: false; error: string } {
  if (tipo !== "liquidacion") return { ok: true, receptorId: null };
  if (!receptorId || receptorId === socioId || !socios.some((s) => s.id === receptorId)) {
    return { ok: false, error: "Elige a cuál socio se le pagó (debe ser otro socio)." };
  }
  return { ok: true, receptorId };
}

/** Socio: confirma (y corrige) lo que leyó la IA de un comprobante. */
export async function confirmarMovimientoAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await socioDelPortal();
  const { confirmarMovimiento, movimiento } = await import("@/lib/socios");
  const { listaSocios } = await import("@/lib/subscription");
  const id = Number(formData.get("id"));
  const m = await movimiento(id);
  if (!m) return { error: "El movimiento ya no existe." };
  if (user.role !== "admin" && m.socioId !== user.id && m.creadoPor !== user.id) {
    return { error: "Solo puedes editar tus propios movimientos." };
  }
  const p = leerMov(formData);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const socios = await listaSocios();
  const socioId = user.role === "admin" && socios.some((s) => s.id === p.data.socioId) ? p.data.socioId! : m.socioId;
  const rec = receptorValido(p.data.tipo, p.data.receptorId, socioId, socios);
  if (!rec.ok) return { error: rec.error };
  await confirmarMovimiento(id, {
    ...p.data,
    proveedor: p.data.proveedor ?? null,
    medio: p.data.medio ?? null,
    socioId,
    receptorId: rec.receptorId,
  });
  revalidatePath("/dashboard/socios");
  return { ok: "Movimiento confirmado." };
}

/** Socio: agrega un movimiento sin comprobante (p. ej. efectivo). */
export async function movimientoManualAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await socioDelPortal();
  const { crearManual } = await import("@/lib/socios");
  const { listaSocios } = await import("@/lib/subscription");
  const p = leerMov(formData);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const socios = await listaSocios();
  const socioId = user.role === "admin" && socios.some((s) => s.id === p.data.socioId) ? p.data.socioId! : user.id;
  const rec = receptorValido(p.data.tipo, p.data.receptorId, socioId, socios);
  if (!rec.ok) return { error: rec.error };
  await crearManual(socioId, user.id, {
    ...p.data,
    proveedor: p.data.proveedor ?? null,
    medio: p.data.medio ?? null,
    receptorId: rec.receptorId,
  });
  revalidatePath("/dashboard/socios");
  return { ok: "Movimiento agregado." };
}

/** Socio: borra un movimiento suyo (el root, cualquiera). El archivo en Drive se conserva. */
/** El abogado quita un radicado de estados electrónicos (deja de vigilarse). */
export async function quitarDeEstadosAction(radicado: string): Promise<ActionState> {
  const user = await requireUser();
  if (!/^\d{23}$/.test(radicado)) return { error: "Radicado no válido." };
  const { dejarDeVigilar } = await import("@/lib/estados");
  await dejarDeVigilar(user.id, radicado);
  revalidatePath("/dashboard/procesos");
  revalidatePath("/dashboard/estados");
  return { ok: "Quitado de Estados electrónicos (Publicaciones Procesales)." };
}

export async function borrarMovimientoAction(id: number): Promise<ActionState> {
  const user = await socioDelPortal();
  const { borrarMovimiento, movimiento } = await import("@/lib/socios");
  const m = await movimiento(id);
  if (!m) return { ok: "Ya no existe." };
  if (user.role !== "admin" && m.socioId !== user.id && m.creadoPor !== user.id) {
    return { error: "Solo puedes borrar tus propios movimientos." };
  }
  await borrarMovimiento(id);
  revalidatePath("/dashboard/socios");
  return { ok: "Movimiento borrado." };
}

/** Root: marca a un usuario como socio de Estradox (sin cobro + portal de socios). */
export async function socioAction(userId: string, valor: boolean): Promise<ActionState> {
  await requireAdmin();
  const { cambiarSocio } = await import("@/lib/subscription");
  await cambiarSocio(userId, valor);
  revalidatePath(`/dashboard/admin/usuarios/${userId}`);
  return { ok: valor ? "Ahora es socio." : "Ya no es socio." };
}

/** Root: corre ya la revisión de estados (sin esperar la noche). */
export async function revisarEstadosAhoraAction(): Promise<ActionState> {
  await requireAdmin();
  // La revisión la hace el VPS: aquí solo se dejan pedidos todos los juzgados.
  const { pedirRevisionDeTodos } = await import("@/lib/estados");
  const n = await pedirRevisionDeTodos();
  return {
    ok: `Pedida la revisión de ${n} juzgado(s). El servidor los revisa de a uno (unos segundos a minutos cada uno); recarga esta página para ver el avance.`,
  };
}

// ---------- Campana de notificaciones ----------
/**
 * Cuántos avisos sin leer tiene. Con `ruta` (la página que acaba de abrir),
 * primero marca como leídos los avisos que llevan a esa página.
 */
export async function contarAvisosAction(ruta?: string): Promise<number> {
  const user = await getCurrentUser();
  if (!user) return 0;
  if (ruta) await marcarAvisosDeRuta(user.id, ruta).catch(() => {});
  return contarAvisosNoLeidos(user.id, limiteCampana(user.role)).catch(() => 0);
}

// El root recibe muchos avisos (cada registro nuevo): su campana muestra solo los últimos 10.
const limiteCampana = (role: string) => (role === "admin" ? 10 : undefined);

export async function listarAvisosAction(): Promise<AvisoApp[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  return listarAvisos(user.id, limiteCampana(user.role)).catch(() => []);
}

export async function marcarAvisoLeidoAction(id: number) {
  const user = await getCurrentUser();
  if (user) await marcarAvisoLeido(user.id, id).catch(() => {});
}

export async function marcarTodosLeidosAction() {
  const user = await getCurrentUser();
  if (user) await marcarTodosLeidos(user.id).catch(() => {});
}

/** Root: borra una notificación enviada (deja de verse en las campanas). */
export async function borrarEnvioPromoAction(clave: string): Promise<ActionState> {
  await requireAdmin();
  try {
    const n = await borrarEnvioPromo(clave);
    revalidatePath("/dashboard/admin/notificaciones");
    return { ok: `Notificación borrada (${n} aviso(s)).` };
  } catch {
    return { error: "No se pudo borrar." };
  }
}

// ---------- WhatsApp propio (root) ----------
export async function controlWhatsappAction(
  cuenta: CuentaWa,
  accion: "pausar" | "reanudar" | "desvincular" | "reintentar" | "vaciar",
): Promise<ActionState> {
  await requireAdmin();
  if (!CUENTAS_WA.includes(cuenta)) return { error: "Cuenta inválida." };
  if (accion === "pausar" || accion === "reanudar") await setPausaWa(cuenta, accion === "pausar");
  else if (accion === "desvincular") await setComandoWa(cuenta, "desvincular");
  else await gestionarColaWa(cuenta, accion);
  return { ok: "Listo." };
}

export async function maxDiaWhatsappAction(cuenta: CuentaWa, maxDia: number): Promise<ActionState> {
  await requireAdmin();
  if (!CUENTAS_WA.includes(cuenta)) return { error: "Cuenta inválida." };
  const n = Math.round(Number(maxDia));
  if (!Number.isFinite(n) || n < 1 || n > 1000) return { error: "Escribe un número entre 1 y 1000." };
  await setMaxDiaWa(cuenta, n);
  return { ok: `Máximo por día: ${n}.` };
}

export async function pruebaWhatsappAction(cuenta: CuentaWa, telefono: string): Promise<ActionState> {
  await requireAdmin();
  if (!CUENTAS_WA.includes(cuenta)) return { error: "Cuenta inválida." };
  const n = normalizarWhatsapp(telefono);
  if (!n) return { error: "Escribe un número válido (ej. 300 123 4567)." };
  await encolarPruebaWa(
    cuenta,
    n,
    `Mensaje de prueba de Estradox (${cuenta === "avisos" ? "WhatsApp de avisos" : "WhatsApp comercial"}). Si te llegó, ya está funcionando ✅`,
  );
  return { ok: "Prueba en cola: sale en menos de un minuto si el WhatsApp está conectado (8 a.m. a 8 p.m.)." };
}

/** El abogado activa o desactiva recibir las actuaciones nuevas por WhatsApp. */
export async function waActuacionesAction(valor: boolean): Promise<ActionState> {
  const user = await requireUser();
  await setWaActuaciones(user.id, valor);
  revalidatePath("/dashboard/configuracion");
  return {
    ok: valor
      ? "¡Listo! Te enviaremos las actuaciones nuevas por WhatsApp."
      : "Listo, ya no te enviaremos actuaciones por WhatsApp.",
  };
}

/** Registro marcado como sospechoso: el usuario corrige su nombre desde el aviso. */
export async function corregirNombreAction(
  firstName: string,
  lastName: string,
): Promise<ActionState & { sigue?: boolean }> {
  const user = await requireUser();
  const f = firstName.trim().slice(0, 80);
  const l = lastName.trim().slice(0, 80);
  if (!f || !l) return { error: "Escribe tu nombre y tu apellido." };
  const { motivosSospecha } = await import("@/lib/sospechoso");
  const motivos = motivosSospecha({ firstName: f, lastName: l, email: user.email });
  const nombreMal = motivosSospecha({ firstName: f, lastName: l, email: "valido@ejemplo.com" }).length > 0;
  if (nombreMal) return { error: "Ese nombre no parece real. Escribe tu nombre y apellido completos." };
  await prisma.user.update({
    where: { id: user.id },
    data: { firstName: f, lastName: l, name: `${f} ${l}` },
  });
  revalidatePath("/dashboard", "layout");
  // Si el problema es el correo, cambiar el nombre no basta.
  return motivos.length > 0
    ? { ok: "Nombre actualizado.", sigue: true }
    : { ok: "¡Gracias! Tus datos quedaron actualizados." };
}

/** Push de prueba al propio root, para confirmar que le llegan al celular. */
export async function pruebaPushAction(): Promise<ActionState> {
  const user = await requireAdmin();
  const n = await prisma.pushSubscription.count({ where: { userId: user.id } });
  if (n === 0) {
    return { error: "No tienes ningún dispositivo con notificaciones activas. Ábrelo en tu celular y actívalas en Configuración." };
  }
  const hora = new Date().toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });
  const r = await sendPushToUser(user.id, {
    title: "🔔 Prueba de notificación",
    body: `Si ves esto, las notificaciones te están llegando bien (enviada a las ${hora}).`,
    url: "/dashboard/admin/notificaciones",
    tag: `prueba-${Date.now()}`,
  });
  revalidatePath("/dashboard/admin/notificaciones");
  return r.sent > 0
    ? { ok: `Enviada a ${r.sent} dispositivo(s)${r.failed ? ` (${r.failed} con falla)` : ""}. Revisa tu celular en unos segundos.` }
    : { error: "No se pudo entregar a ningún dispositivo. Vuelve a activar las notificaciones en tu celular (Configuración)." };
}

/**
 * Borra de Supabase las copias viejas de los logos e íconos (base64). Ya son
 * archivos publicados en Hostinger (public/marca) y el código no las lee.
 */
export async function limpiarLogosBdAction(): Promise<ActionState> {
  await requireAdmin();
  await prisma.$executeRawUnsafe(
    `UPDATE "SiteSetting" SET "logoDataUrl" = NULL, "emailLogoDataUrl" = NULL, "byLogoDataUrl" = NULL,
       "notifIconDataUrl" = NULL, "notifBadgeDataUrl" = NULL WHERE id = 'site'`,
  );
  await prisma
    .$executeRawUnsafe(`UPDATE "SiteSetting" SET "faviconDataUrl" = NULL WHERE id = 'site'`)
    .catch(() => {}); // la columna puede no existir
  revalidatePath("/dashboard/admin/base-datos");
  return { ok: "Listo: Supabase ya no guarda ningún logo ni ícono." };
}

/** Estado de una carga de procesos (aviso flotante de escritorio). */
export async function estadoCargaAction(id: number) {
  const user = await requireUser();
  return estadoCarga(user.id, id);
}

/** Root: WhatsApp (cola comercial) con mensaje editable a los elegidos que siguen con 0 radicados. */
export async function enviarWaSinRadicadosAction(ids: string[], plantilla: string): Promise<ActionState> {
  await requireAdmin();
  const texto = plantilla.trim();
  if (texto.length < 10) return { error: "Escribe el mensaje." };
  if (texto.length > 3000) return { error: "El mensaje es muy largo (máximo 3000 caracteres)." };
  if (!Array.isArray(ids) || ids.length === 0) return { error: "Elige al menos un usuario." };
  const { usuariosSinRadicados, personalizarSinProcesos } = await import("@/lib/reporte-whatsapp");
  const { encolarWhatsapp, estadoWhatsapp } = await import("@/lib/whatsapp");
  const comercial = (await estadoWhatsapp()).find((e) => e.cuenta === "comercial");
  if (!comercial?.numero) return { error: "El WhatsApp comercial no está vinculado: vincúlalo en WhatsApp primero." };
  // Se vuelve a mirar: solo a quienes siguen con 0 radicados y tienen número.
  const elegidos = new Set(ids);
  const usuarios = (await usuariosSinRadicados()).filter((u) => elegidos.has(u.id) && u.telefono);
  const nombres = await prisma.user.findMany({
    where: { id: { in: usuarios.map((u) => u.id) } },
    select: { id: true, lastName: true, name: true },
  });
  const porId = new Map(nombres.map((u) => [u.id, u]));
  const n = await encolarWhatsapp(
    usuarios.map((u) => ({
      userId: u.id,
      tipo: "sinProcesos",
      telefono: u.telefono,
      mensaje: personalizarSinProcesos(texto, porId.get(u.id)?.lastName ?? null, porId.get(u.id)?.name ?? null),
    })),
  );
  revalidatePath("/dashboard/admin/usuarios/sin-radicados");
  revalidatePath("/dashboard/admin/whatsapp");
  const omitidos = ids.length - usuarios.length;
  const repetidos = usuarios.length - n;
  return {
    ok:
      `${n} mensaje(s) en la cola del WhatsApp comercial; salen despacio (máximo ${comercial.maxDia} al día).` +
      (repetidos > 0 ? ` ${repetidos} ya habían recibido ese mismo mensaje en las últimas 20 horas.` : "") +
      (omitidos > 0 ? ` ${omitidos} omitido(s): sin número o ya agregaron radicados.` : ""),
  };
}

import "server-only";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";
import { CUENTAS_WA, estadoWhatsapp, type CuentaWa } from "./whatsapp";

/** Cuánto puede estar sin conexión (con la sesión vinculada) antes de avisar: los cortes cortos se arreglan solos. */
const GRACIA_MIN = 10;
/** Mientras siga caído se recuerda cada tantas horas (solo de 6 a. m. a 9 p. m.). */
const REPETIR_HORAS = 6;
/** Un resumen de actuaciones que lleva más de esto esperando ya no se envía (al abogado le llegó por correo). */
const VENCE_HORAS = 72;

const NOMBRE: Record<CuentaWa, string> = { avisos: "de notificaciones", comercial: "comercial" };

/**
 * Avisa al root (push y campanita) cuando un WhatsApp se desvincula o se cae, y
 * cuando vuelve. 12 dic 2026: el de notificaciones se desvinculó el viernes a las
 * 9 a. m., nadie lo supo y el resumen del sábado se perdió. Lo llama el cron (5 min).
 */
export async function avisarCaidaWhatsapp() {
  const cuentas = await estadoWhatsapp(); // asegura las tablas
  await ensureColumn("WaEstado", "caidaDesde", "TIMESTAMPTZ");
  await ensureColumn("WaEstado", "caidaAvisadaAt", "TIMESTAMPTZ");

  await prisma.$executeRawUnsafe(
    `UPDATE "WaMensaje" SET estado = 'cancelado', error = 'WhatsApp desconectado más de ${VENCE_HORAS} h'
     WHERE cuenta = 'avisos' AND tipo = 'actuaciones' AND estado = 'pendiente'
       AND "createdAt" < now() - make_interval(hours => ${VENCE_HORAS})`,
  );

  const filas = await prisma.$queryRawUnsafe<
    { cuenta: CuentaWa; minutos: number | null; horasAviso: number | null; vinculada: boolean }[]
  >(
    `SELECT e.cuenta,
       (EXTRACT(EPOCH FROM now() - e."caidaDesde") / 60)::float8 AS minutos,
       (EXTRACT(EPOCH FROM now() - e."caidaAvisadaAt") / 3600)::float8 AS "horasAviso",
       (e.numero IS NOT NULL OR EXISTS (SELECT 1 FROM "WaMensaje" m WHERE m.cuenta = e.cuenta AND m.estado = 'enviado')) AS vinculada
     FROM "WaEstado" e WHERE e.cuenta = ANY($1::text[])`,
    CUENTAS_WA,
  );
  const hora = Number(
    new Date().toLocaleString("en-US", { timeZone: "America/Bogota", hour: "numeric", hourCycle: "h23" }),
  );
  let admins: string[] | null = null;
  const avisar = async (cuenta: CuentaWa, title: string, body: string) => {
    admins ??= (await prisma.user.findMany({ where: { role: "admin" }, select: { id: true } })).map((u) => u.id);
    const { sendPushToUsers } = await import("./push");
    await sendPushToUsers(admins, { title, body, url: "/dashboard/admin/whatsapp", tag: `whatsapp-caida-${cuenta}` }).catch(
      (e) => console.error("[whatsapp] aviso caída", e),
    );
  };

  const caidas: string[] = [];
  for (const f of filas) {
    const e = cuentas.find((c) => c.cuenta === f.cuenta);
    if (!e || !f.vinculada) continue; // nunca se ha vinculado
    const desvinculado = !e.numero;
    const bien = !desvinculado && e.estado === "conectado" && e.servicioActivo;
    if (bien) {
      if (f.minutos === null) continue;
      await prisma.$executeRawUnsafe(
        `UPDATE "WaEstado" SET "caidaDesde" = NULL, "caidaAvisadaAt" = NULL WHERE cuenta = $1`,
        f.cuenta,
      );
      if (f.horasAviso !== null) {
        await avisar(
          f.cuenta,
          "✅ WhatsApp conectado de nuevo",
          `El WhatsApp ${NOMBRE[f.cuenta]} volvió a conectarse.` +
            (e.pendientes ? ` Van saliendo ${e.pendientes} mensaje(s) que estaban en espera.` : ""),
        );
      }
      continue;
    }
    caidas.push(f.cuenta);
    if (f.minutos === null) {
      await prisma.$executeRawUnsafe(`UPDATE "WaEstado" SET "caidaDesde" = now() WHERE cuenta = $1`, f.cuenta);
    }
    // Desvinculado no se arregla solo: se avisa de una. Un corte de conexión, pasados unos minutos.
    if (!desvinculado && (f.minutos ?? 0) < GRACIA_MIN) continue;
    const toca = f.horasAviso === null || (f.horasAviso >= REPETIR_HORAS && hora >= 6 && hora < 21);
    if (!toca) continue;
    await avisar(
      f.cuenta,
      `🚨 WhatsApp ${NOMBRE[f.cuenta]} desconectado`,
      (desvinculado
        ? "Se cerró la sesión: hay que volver a escanear el QR en Panel admin → WhatsApp."
        : "Lleva varios minutos sin conexión. Revisa que el teléfono tenga internet.") +
        (e.pendientes ? ` Hay ${e.pendientes} mensaje(s) en espera` : " Los mensajes quedan en espera") +
        " y salen solos al reconectarlo.",
    );
    await prisma.$executeRawUnsafe(`UPDATE "WaEstado" SET "caidaAvisadaAt" = now() WHERE cuenta = $1`, f.cuenta);
  }
  return { caidas };
}

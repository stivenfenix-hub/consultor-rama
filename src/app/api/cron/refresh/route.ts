import { after, NextRequest, NextResponse } from "next/server";
import { tick } from "@/lib/sync-queue";

/**
 * Cron de sincronización: se llama cada 5 minutos, todo el día.
 *   curl -H "Authorization: Bearer <CRON_SECRET>" .../api/cron/refresh
 *
 * El código decide qué hacer según la hora de Bogotá (ver lib/sync-queue.ts):
 * de 6 p.m. a 6:45 a.m. revisa procesos por lotes y desde las 7 a.m. envía el
 * resumen diario. Fuera de esos horarios la corrida no consulta la Rama.
 * Recordatorios, avisos de suscripción y pagos van en /api/cron/recordatorios.
 */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  // El proxy de Hostinger corta las peticiones a los 60 s, así que se responde
  // de inmediato y la corrida sigue en segundo plano.
  after(async () => {
    try {
      const info = await tick();
      console.log("[cron]", JSON.stringify(info));
    } catch (e) {
      console.error("[cron] error", e);
    }
  });
  // Portal socios: comprobantes que siguen en la base (Drive no conectado o falló).
  after(async () => {
    try {
      const { subirPendientesADrive } = await import("@/lib/socios");
      const n = await subirPendientesADrive();
      if (n) console.log("[socios] subidos a Drive", n);
    } catch (e) {
      console.error("[socios] drive", e);
    }
  });
  // Campañas del root: 2 o 3 correos por corrida, de a poco durante el día.
  after(async () => {
    try {
      const { procesarCorreosCampana } = await import("@/lib/campanas");
      const n = await procesarCorreosCampana();
      if (n) console.log("[campana] correos enviados", n);
    } catch (e) {
      console.error("[campana] correos", e);
    }
  });
  // Campaña de la SIC por WhatsApp: pasa de a uno a la cola del comercial.
  after(async () => {
    try {
      const { liberarWhatsappSic } = await import("@/lib/campanas");
      await liberarWhatsappSic();
    } catch (e) {
      console.error("[campana sic] whatsapp", e);
    }
  });
  // Estados electrónicos: aviso al root si el portal bloqueó al VPS (o volvió).
  after(async () => {
    try {
      const { avisarBloqueosEstados } = await import("@/lib/estados-avisos");
      await avisarBloqueosEstados();
    } catch (e) {
      console.error("[estados] avisos de bloqueo", e);
    }
  });
  // Procesos ante la SIC: lee sus estados y fijaciones en lista (cada media hora, días hábiles).
  after(async () => {
    try {
      const { revisarSic } = await import("@/lib/sic");
      const r = await revisarSic();
      if (r?.nuevas) console.log("[sic] publicaciones nuevas", r.nuevas);
    } catch (e) {
      console.error("[sic]", e);
    }
  });
  // Estados electrónicos: los revisa el VPS (estados-worker), no Hostinger.
  return NextResponse.json({ ok: true, mensaje: "Corrida iniciada en segundo plano." }, { status: 202 });
}

export const GET = handle;
export const POST = handle;

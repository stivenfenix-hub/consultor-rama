/**
 * Servicio de estados electrónicos de Estradox (corre en el VPS, no en Hostinger).
 *
 * Usa el mismo código de la app (src/lib/estados.ts): revisa las 24 horas, en
 * ciclos que empiezan a las 6 p. m. de cada día hábil, cada juzgado una vez por
 * ciclo y su último estado; los pedidos (radicados recién agregados o
 * "Actualizar") van primero a cualquier hora. Los
 * hallazgos quedan en la base y salen en el resumen de las 7 a. m. (correo,
 * WhatsApp y notificación), que sigue enviando la app.
 *
 * Variables (.env): DATABASE_URL, ESTRADOX_DB_POOL, ESTADOS_DESPACHOS_POR_CORRIDA,
 * ESTADOS_PAUSA_MS. Ver README.md.
 */
import { revisarEstados, soltarLockAlApagar } from "../src/lib/estados";

const ESPERA_SIN_TRABAJO_MS = 60_000; // nada pendiente: vuelve a mirar en 1 minuto
// Hubo juzgados: la siguiente tanda espera lo mismo que entre un juzgado y otro
// (ESTADOS_PAUSA_MIN/MAX_MS). 21 dic 2026: antes eran 5 s fijos y, con la descarga
// inteligente, los juzgados salían en ráfagas que hacían que el portal bloqueara.
const PAUSA_MIN_MS = Number(process.env.ESTADOS_PAUSA_MIN_MS) || 15_000;
const PAUSA_MAX_MS = Math.max(PAUSA_MIN_MS, Number(process.env.ESTADOS_PAUSA_MAX_MS) || 25_000);
const esperaConTrabajo = () => PAUSA_MIN_MS + Math.random() * (PAUSA_MAX_MS - PAUSA_MIN_MS);

let parar = false;
// Al apagar (pm2 restart) se suelta el candado de la corrida en curso; si no, el
// servicio nuevo esperaría hasta 20 min a que venciera.
for (const s of ["SIGINT", "SIGTERM"] as const)
  process.on(s, () => {
    parar = true;
    void soltarLockAlApagar().finally(() => process.exit(0));
  });

const log = (msg: string, extra?: unknown) =>
  console.log(
    `[${new Date().toLocaleString("es-CO", { timeZone: "America/Bogota" })}] ${msg}`,
    extra === undefined ? "" : JSON.stringify(extra),
  );

log("Servicio de estados electrónicos iniciado");
// (21 nov 2026) Ya no se recruzan al arrancar todos los despachos con hallazgos:
// releía de Supabase todos los textos guardados en cada reinicio (egress).
while (!parar) {
  let hubo = false;
  try {
    const info = await revisarEstados();
    if ("omitido" in info) {
      if (!String(info.omitido).startsWith("ciclo no hábil")) log(`omitido: ${info.omitido}`);
    } else {
      hubo = (info.revisados?.length ?? 0) > 0;
      if (hubo) log(`revisados ${info.revisados!.length} de ${info.despachos} juzgados`, info.revisados);
    }
  } catch (e) {
    log("error", e instanceof Error ? e.message : String(e));
  }
  await new Promise((r) => setTimeout(r, hubo ? esperaConTrabajo() : ESPERA_SIN_TRABAJO_MS));
}
log("Servicio detenido");
process.exit(0);

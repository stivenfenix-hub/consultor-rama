/**
 * Vacancia judicial de fin de año (8 dic 2026, pedido del dueño): del 18 de
 * diciembre al lunes 4 de enero los juzgados salen a vacaciones, así que esos días no
 * se cobran. A quien NUNCA ha pagado y activa su plan, se le suman al plan los
 * días de vacancia que caen dentro del periodo que paga (hasta 18 días).
 *
 * Los mensajes de cobro (WhatsApp y correo) lo anuncian, con emojis de Navidad,
 * mientras la vacancia no haya terminado; después del 4 de enero vuelven solos
 * al texto normal y el pago ya no suma nada.
 */

/** 18 dic 2026, 00:00 Bogotá. */
export const VACANCIA_DESDE = new Date("2026-12-18T05:00:00Z");
/** 5 ene 2027, 00:00 Bogotá (el lunes 4 de enero es el último día que no se cobra; antes era el 9). */
export const VACANCIA_HASTA = new Date("2027-01-05T05:00:00Z");
const DIA_MS = 24 * 60 * 60 * 1000;

/** ¿Se anuncia todavía (la vacancia no ha terminado)? */
export function vacanciaVigente(ahora = new Date()) {
  return ahora < VACANCIA_HASTA;
}

/** Días de vacancia que caen dentro de [desde, hasta): los que se suman al plan. */
export function diasDeVacancia(desde: Date, hasta: Date) {
  const ini = Math.max(desde.getTime(), VACANCIA_DESDE.getTime());
  const fin = Math.min(hasta.getTime(), VACANCIA_HASTA.getTime());
  return fin > ini ? Math.ceil((fin - ini) / DIA_MS) : 0;
}

/** Párrafo para WhatsApp (texto plano). */
export const VACANCIA_WA = `🎄 Buena noticia: del 18 de diciembre al lunes 4 de enero los juzgados salen a vacaciones, así que esos días no se le cobran 🎁. Si activa su plan ahora, le sumamos esos días gratis a su plan ⛄✨`;

/** Párrafo para correo (admite **negrita**). */
export const VACANCIA_CORREO = `🎄 **Buena noticia:** del **18 de diciembre al lunes 4 de enero** los juzgados salen a vacaciones, así que esos días **no se le cobran** 🎁. Si activa su plan ahora, le sumamos esos días gratis a su plan ⛄✨`;

/** Párrafo para los correos automáticos de suscripción (van en "tú"). */
export const VACANCIA_CORREO_TU = `🎄 **Buena noticia:** del **18 de diciembre al lunes 4 de enero** los juzgados salen a vacaciones, así que esos días **no se te cobran** 🎁. Si activas tu plan ahora, te sumamos esos días gratis a tu plan ⛄✨`;

/**
 * Días que se suman a un plan pagado de [desde, hasta): los de vacancia dentro del
 * periodo, contando también los que entran al alargarlo (pagar un mes el 8 de
 * diciembre termina en plena vacancia; con la suma, los días que entran también cuentan).
 */
export function diasExtraPorVacancia(desde: Date, hasta: Date) {
  let extra = 0;
  for (let i = 0; i < 5; i++) {
    const n = diasDeVacancia(desde, new Date(hasta.getTime() + extra * DIA_MS));
    if (n === extra) break;
    extra = n;
  }
  return extra;
}

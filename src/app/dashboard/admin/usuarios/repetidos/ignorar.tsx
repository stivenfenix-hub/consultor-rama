"use client";

import { ignorarRepetidoAction } from "@/app/actions";
import { BotonConfirmar } from "@/components/boton-confirmar";

/** "No es trampa": deja de avisar por este par de cuentas (p. ej. abogados de partes contrarias). */
export function IgnorarPar({ userId, otroUserId }: { userId: string; otroUserId: string }) {
  return (
    <BotonConfirmar
      texto="No es trampa"
      confirmar="Sí, no es trampa"
      title="No vuelve a avisar por estas dos cuentas"
      pregunta="No se vuelve a avisar por estas dos cuentas (por ejemplo, son abogados de partes contrarias)."
      accion={() => ignorarRepetidoAction(userId, otroUserId)}
    />
  );
}

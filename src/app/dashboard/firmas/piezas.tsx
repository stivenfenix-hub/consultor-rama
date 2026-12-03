"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BotonConfirmar } from "@/components/boton-confirmar";
import { Icon } from "@/components/icon";
import { eliminarBorradorAction, recordarAction } from "./actions";

/** Refresca la página cada pocos segundos mientras haya firmas pendientes (trazabilidad en vivo). */
export function EnVivo({ cada = 8 }: { cada?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, cada * 1000);
    return () => clearInterval(t);
  }, [router, cada]);
  return (
    <span className="firma-envivo" title="Se actualiza solo">
      <i /> En vivo
    </span>
  );
}

export function Recordar({ id }: { id: string }) {
  const [r, setR] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        className="btn secondary small"
        disabled={pending}
        onClick={() => start(async () => setR(await recordarAction(id)))}
      >
        <Icon name="bell" size={14} /> {pending ? "Enviando…" : "Enviar recordatorio"}
      </button>
      {r && <span className={`small ${r.error ? "error" : "ok"}`}>{r.error ?? r.ok}</span>}
    </>
  );
}

export function EliminarBorrador({ id, conPago }: { id: string; conPago: boolean }) {
  return (
    <BotonConfirmar
      peligro
      texto="Eliminar"
      pregunta={`El borrador se borra y no se puede recuperar.${conPago ? " Si ya abriste el enlace de pago, no lo pagues." : ""}`}
      confirmar="Sí, eliminar"
      accion={() => eliminarBorradorAction(id)}
    />
  );
}

/** Copia el enlace personal de un firmante (para enviárselo por otro medio). */
export function CopiarEnlace({ url }: { url: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button
      type="button"
      className="btn secondary small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setCopiado(true);
          setTimeout(() => setCopiado(false), 2000);
        } catch {
          prompt("Copia el enlace:", url);
        }
      }}
    >
      {copiado ? "✓ Copiado" : "Copiar enlace"}
    </button>
  );
}

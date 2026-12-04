"use client";

import { useActionState } from "react";
import { BotonConfirmar } from "@/components/boton-confirmar";
import { agregarSicAction, quitarSicAction } from "./actions";

export function AgregarSic() {
  const [r, accion, pending] = useActionState(agregarSicAction, {});
  return (
    <form action={accion}>
      <label className="small" style={{ display: "block", marginBottom: 8 }}>
        Radicado de la SIC (año y número). Si son varios, uno por renglón.
        <textarea name="radicados" rows={2} placeholder="24-323077" required />
      </label>
      <button className="btn" type="submit" disabled={pending}>
        {pending ? "Agregando…" : "Vigilar"}
      </button>
      {(r.ok || r.error) && <div className={`small ${r.error ? "error" : "ok"}`} style={{ marginTop: 8 }}>{r.error ?? r.ok}</div>}
    </form>
  );
}

export function QuitarSic({ radicado }: { radicado: string }) {
  return (
    <BotonConfirmar
      texto="Quitar"
      pregunta="Dejamos de vigilar este radicado de la SIC."
      confirmar="Sí, quitar"
      accion={() => quitarSicAction(radicado)}
    />
  );
}

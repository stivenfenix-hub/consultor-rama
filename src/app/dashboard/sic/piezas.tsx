"use client";

import { useActionState } from "react";
import { BotonConfirmar } from "@/components/boton-confirmar";
import { agregarSicAction, quitarSicAction } from "./actions";

/** Logo de la entidad, pequeño y sobre blanco (en el tema oscuro no se leería). */
export function LogoSic() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/marca/sic.png"
      alt="Superintendencia de Industria y Comercio"
      title="Superintendencia de Industria y Comercio"
      style={{ height: 34, width: "auto", background: "#fff", borderRadius: 6, padding: "4px 8px" }}
    />
  );
}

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

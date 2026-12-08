"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Paquete = { meses: number; precio: number };

const pesos = (n: number) => `$${n.toLocaleString("es-CO")}`;
const hoyBogota = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

/** Root: registrar un pago hecho por fuera de Bold (con comprobante) y activar el paquete. */
export function PagoManual({ userId, paquetes, metodos }: { userId: string; paquetes: Paquete[]; metodos: readonly string[] }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [meses, setMeses] = useState(paquetes[0]?.meses ?? 1);
  const [monto, setMonto] = useState(String(paquetes[0]?.precio ?? ""));
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});

  return (
    <form
      ref={ref}
      onSubmit={async (ev) => {
        ev.preventDefault();
        setEnviando(true);
        setMsg({});
        try {
          const r = await fetch("/api/admin/pago-manual", { method: "POST", body: new FormData(ev.currentTarget) });
          const j = (await r.json().catch(() => ({}))) as { ok?: string; error?: string };
          if (!r.ok || j.error) setMsg({ error: j.error ?? "No se pudo registrar el pago." });
          else {
            setMsg({ ok: j.ok });
            ref.current?.reset();
            setMeses(paquetes[0]?.meses ?? 1);
            setMonto(String(paquetes[0]?.precio ?? ""));
            router.refresh();
          }
        } catch {
          setMsg({ error: "No se pudo registrar el pago. Revisa tu conexión." });
        } finally {
          setEnviando(false);
        }
      }}
    >
      <input type="hidden" name="userId" value={userId} />
      <div className="pago-manual-grid">
        <label>
          <span className="small muted">Paquete que pagó</span>
          <select
            name="meses"
            value={meses}
            onChange={(e) => {
              const m = Number(e.target.value);
              setMeses(m);
              const p = paquetes.find((x) => x.meses === m);
              if (p) setMonto(String(p.precio));
            }}
          >
            {paquetes.map((p) => (
              <option key={p.meses} value={p.meses}>
                {p.meses === 1 ? "1 mes" : `${p.meses} meses`} · {pesos(p.precio)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="small muted">Valor pagado (COP)</span>
          <input name="monto" inputMode="numeric" required value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d]/g, ""))} />
        </label>
        <label>
          <span className="small muted">Fecha del pago</span>
          <input name="fecha" type="date" required defaultValue={hoyBogota()} max={hoyBogota()} />
        </label>
        <label>
          <span className="small muted">Método</span>
          <select name="metodo" defaultValue={metodos[0]}>
            {metodos.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </label>
      </div>
      <label style={{ display: "block", marginTop: 10 }}>
        <span className="small muted">Comprobante (foto o PDF, máx. 10 MB; opcional si fue en efectivo)</span>
        <input name="comprobante" type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" />
      </label>
      <label style={{ display: "block", marginTop: 10 }}>
        <span className="small muted">Nota (opcional)</span>
        <input name="nota" maxLength={500} placeholder="Ej.: transferencia Bancolombia, ref. 123456" />
      </label>
      <p className="muted small" style={{ margin: "8px 0 0" }}>
        Al registrarlo se le activa el paquete de inmediato: los meses se suman desde que termina su acceso actual (o
        desde hoy si ya venció), igual que un pago por Bold.
      </p>
      <button className="btn" type="submit" disabled={enviando} style={{ marginTop: 10 }}>
        {enviando ? "Registrando…" : "Registrar pago y activar plan"}
      </button>
      {msg.ok && <div className="ok small">{msg.ok}</div>}
      {msg.error && <div className="error small">{msg.error}</div>}
    </form>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { paresRepetidos } from "@/lib/radicados-repetidos";
import { DesactivarUsuario } from "../desactivar-usuario";
import { IgnorarPar } from "./ignorar";

const fecha = (d: Date) =>
  new Date(d).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Bogota" });

/** Root: cuentas que cargaron procesos que otra cuenta ya tenía (posible cuenta para no pagar). */
export default async function Repetidos() {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/dashboard");
  const pares = await paresRepetidos();
  const pendientes = pares.filter((p) => !p.ignorado);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link prefetch={false} href="/dashboard/admin/usuarios" className="small muted">← Usuarios</Link>
          <h1 style={{ marginTop: 4 }}>Procesos repetidos entre cuentas ({pendientes.length})</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Cuentas que cargaron procesos que otra cuenta ya tenía. Puede ser alguien que creó otra cuenta para no
            pagar, o simplemente el abogado de la otra parte. Revisa las señales y decide: desactivar la cuenta nueva
            (se conserva todo y se puede reactivar) o marcar «No es trampa» para no volver a avisar.
          </p>
        </div>
      </div>

      {pares.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>No hay procesos repetidos entre cuentas.</p>
        </div>
      )}

      {pares.map((p) => (
        <div key={`${p.userId}-${p.otroUserId}`} className="card" style={p.ignorado ? { opacity: 0.6 } : undefined}>
          <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <strong>
              {p.ignorado ? "✔️ Revisado: no es trampa" : p.probable ? "🚨 Posible cuenta para no pagar" : "⚠️ Proceso repetido"}
            </strong>
            <span className="muted small">
              {p.radicados.length} proceso(s) en común
            </span>
          </div>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="table">
              <thead>
                <tr><th></th><th>Cuenta</th><th>Creada</th><th></th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className="small muted">Los cargó después</td>
                  <td>
                    <Link prefetch={false} href={`/dashboard/admin/usuarios/${p.userId}`}>{p.nombre}</Link>
                    <div className="small muted">{p.email}</div>
                  </td>
                  <td className="small">{fecha(p.creada)}</td>
                  <td>
                    <DesactivarUsuario id={p.userId} email={p.email} desactivada={p.desactivada} />
                  </td>
                </tr>
                <tr>
                  <td className="small muted">Ya los tenía</td>
                  <td>
                    <Link prefetch={false} href={`/dashboard/admin/usuarios/${p.otroUserId}`}>{p.otroNombre}</Link>
                    <div className="small muted">{p.otroEmail}</div>
                  </td>
                  <td className="small">{fecha(p.otroCreada)}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
          {p.senales.length > 0 && (
            <ul className="small" style={{ margin: "10px 0 0", paddingLeft: 18 }}>
              {p.senales.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          <details style={{ marginTop: 8 }}>
            <summary className="small">Ver radicados en común</summary>
            <div className="small radicado" style={{ marginTop: 6 }}>
              {p.radicados.map((r) => (
                <div key={r}>{r}</div>
              ))}
            </div>
          </details>
          {!p.ignorado && (
            <div style={{ marginTop: 10 }}>
              <IgnorarPar userId={p.userId} otroUserId={p.otroUserId} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { detalleCargasUsuario } from "@/lib/sync";
import { sinLimiteManual } from "@/lib/limits";
import { esSocio } from "@/lib/subscription";
import { resumenFirmas } from "@/lib/firmas";
import { StatTile } from "@/components/charts";
import { Interruptor } from "./sin-limite";
import { RevisarEstadosAhora } from "./revisar-estados";
import { AgregarRadicados } from "./agregar-radicados";
import { MAX_RADICADOS_POR_ENVIO_ROOT } from "@/lib/validation";
import { estadosActivo, hallazgosDelUsuario, totalHallazgos, vigiladosDelUsuario } from "@/lib/estados";
import { Paginador, POR_PAGINA, paginaDe } from "@/components/paginador";
import { explicacionCorta, separarEstados } from "@/lib/textos-estados";
import { detalleSicUsuario } from "@/lib/sic";
import { getPlan, getSuscripcion } from "@/lib/subscription";
import { METODOS_PAGO_MANUAL, pagosParaRoot } from "@/lib/pagos-manuales";
import { PagoManual } from "./pago-manual";

const hora = (d: Date | null) =>
  d ? new Date(d).toLocaleString("es-CO", { timeZone: "America/Bogota" }) : "—";

/** Cada lista va de a 20 con su propia página en la URL. */
type Params = { ph?: string; pd?: string; pp?: string; pr?: string; pc?: string; ps?: string; psc?: string };

/** Root: qué pasó con cada carga de procesos de un usuario (para dar soporte). */
export default async function CargasUsuario({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<Params>;
}) {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/dashboard");
  const { userId } = await params;
  const sp = await searchParams;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, firstName: true, lastName: true, role: true },
  });
  if (!user) notFound();

  const desdeDe = (v: string | undefined) => (Math.max(1, Number(v) || 1) - 1) * POR_PAGINA;
  const [detalle, libre, estados, socio, firmas, sic, plan, sub, pagos] = await Promise.all([
    detalleCargasUsuario(userId, { cargas: desdeDe(sp.pc), reintentos: desdeDe(sp.pr), procesos: desdeDe(sp.pp) }),
    sinLimiteManual({ id: userId, role: user.role }),
    estadosActivo(userId),
    esSocio(userId),
    resumenFirmas(userId).catch(() => null),
    detalleSicUsuario(userId, { radicados: desdeDe(sp.ps), cargas: desdeDe(sp.psc) }).catch(() => null),
    getPlan(),
    getSuscripcion(userId),
    pagosParaRoot(userId).catch(() => []),
  ]);
  const { cargas, reintentos, procesos, totales } = detalle;
  const pagC = paginaDe(sp.pc, totales.cargas);
  const pagR = paginaDe(sp.pr, totales.reintentos);
  const pagP = paginaDe(sp.pp, totales.procesos);
  const pagS = paginaDe(sp.ps, sic?.totales.radicados ?? 0);
  const pagSC = paginaDe(sp.psc, sic?.totales.cargas ?? 0);

  const totalH = estados ? await totalHallazgos(userId) : 0;
  const pagH = paginaDe(sp.ph, totalH);
  const [hallazgos, vigilados] = estados
    ? await Promise.all([hallazgosDelUsuario(userId, POR_PAGINA, pagH.desde), vigiladosDelUsuario(userId)])
    : [[], []];
  const despachos = [...new Map(vigilados.map((v) => [v.despacho, v])).values()];
  // Radicados que la Rama no tiene y solo se vigilan en estados electrónicos:
  // también son procesos de su lista (como en Usuarios → Procesos).
  const enRama = new Set(
    (
      await prisma.case.findMany({ where: { userId }, select: { radicado: true }, distinct: ["radicado"] })
    ).map((c) => c.radicado),
  );
  const soloEstados = [...new Map(vigilados.filter((v) => !enRama.has(v.radicado)).map((v) => [v.radicado, v])).values()];
  const pagD = paginaDe(sp.pd, despachos.length);

  // Enlace a otra página de una lista, sin perder la página de las demás.
  const href = (clave: keyof Params, p: number) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== clave && Number(v) > 1) s.set(k, v);
    if (p > 1) s.set(clave, String(p));
    const t = s.toString();
    return `/dashboard/admin/usuarios/${userId}${t ? `?${t}` : ""}`;
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link prefetch={false} href="/dashboard/admin/usuarios" className="small muted">← Usuarios</Link>
          <h1 style={{ marginTop: 4 }}>
            {[user.firstName, user.lastName].filter(Boolean).join(" ") || user.email}
          </h1>
          <p className="muted small" style={{ margin: 0 }}>{user.email}</p>
        </div>
      </div>

      {firmas && (
        <section className="stat-grid">
          <StatTile label="Firmas electrónicas enviadas" value={firmas.enviados} accent="var(--accent)" />
          <StatTile label="Completadas" value={firmas.completados} accent="var(--green)" />
          <StatTile label="Personas que firmaron" value={firmas.firmantes} />
          <StatTile
            label="Pagado por firmas"
            value={`$${firmas.ingresos.toLocaleString("es-CO")}`}
            hint={`${firmas.pagados} pagada(s) · ${firmas.gratis} gratis`}
          />
        </section>
      )}

      <div className="card">
        {user.role !== "admin" && <Interruptor userId={userId} valor={socio} tipo="socio" />}
        <div style={{ height: 8 }} />
        {user.role !== "admin" && <Interruptor userId={userId} valor={libre} tipo="sinLimite" />}
        <div style={{ height: 8 }} />
        <Interruptor userId={userId} valor={estados} tipo="estados" />
      </div>

      {user.role !== "admin" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Pagos</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            {sub.estado === "vencida" ? "Acceso vencido" : sub.estado === "prueba" ? "En prueba gratis" : "Plan pagado"}
            {sub.accesoHasta && ` · ${sub.estado === "vencida" ? "venció" : "hasta"} el ${new Date(sub.accesoHasta).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" })}`}
          </p>
          {pagos.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Fecha</th><th>Paquete</th><th>Valor</th><th>Medio</th><th>Comprobante</th></tr></thead>
                <tbody>
                  {pagos.map((p) => (
                    <tr key={p.id}>
                      <td className="small">{new Date(p.paidAt ?? p.createdAt).toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}</td>
                      <td className="small">{p.tipo === "plan" ? (p.meses === 1 ? "1 mes" : `${p.meses} meses`) : p.tipo === "adicionales" ? "Adicionales" : "Firma"}</td>
                      <td>${p.amount.toLocaleString("es-CO")}</td>
                      <td className="small">
                        {p.paymentId === "manual" ? `${p.metodo ?? "Manual"} (manual)` : "Bold"}
                        {p.nota && <div className="muted">{p.nota}</div>}
                      </td>
                      <td className="small">
                        {p.comprobante ? (
                          <a href={`/api/admin/pago-manual?id=${encodeURIComponent(p.id)}`} target="_blank" rel="noopener noreferrer">Ver</a>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h3 style={{ marginBottom: 6 }}>Registrar pago manual</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            Para cuando no pudo pagar por Bold (transferencia, Nequi, efectivo…). Adjunta el comprobante.
          </p>
          <PagoManual userId={userId} paquetes={plan.paquetes} metodos={METODOS_PAGO_MANUAL} />
        </div>
      )}

      {user.role !== "admin" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Agregar radicados a esta cuenta</h2>
          <AgregarRadicados
            userId={userId}
            nombre={user.firstName || user.email}
            max={MAX_RADICADOS_POR_ENVIO_ROOT}
          />
        </div>
      )}

      {estados && (
        <div className="card">
          <h2>Estados electrónicos: hallazgos ({totalH})</h2>
          {hallazgos.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Radicado</th><th>Publicación</th><th>Extracto</th></tr></thead>
                <tbody>
                  {hallazgos.map((h) => (
                    <tr key={h.id}>
                      <td className="radicado">{h.radicado}</td>
                      <td className="small">
                        {h.url ? <a href={h.url} target="_blank" rel="noopener noreferrer">{h.titulo}</a> : h.titulo}
                      </td>
                      <td className="small muted">{h.extracto?.slice(0, 200)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Paginador pagina={pagH.pagina} paginas={pagH.paginas} hrefDe={(p) => href("ph", p)} />
          <h2 style={{ marginTop: 16 }}>Juzgados revisados ({despachos.length})</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Se revisan solos cada noche (6 p. m. a 6:45 a. m.). El botón corre la revisión ya, para todos los usuarios en prueba.
          </p>
          <RevisarEstadosAhora />
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Despacho</th><th>Radicados</th><th>Última revisión</th><th>Publicaciones</th><th>Error</th></tr></thead>
              <tbody>
                {despachos.slice(pagD.desde, pagD.desde + POR_PAGINA).map((v) => (
                  <tr key={v.despacho}>
                    <td>
                      {v.despacho}
                      {v.juzgado && <div className="small muted">{v.juzgado}</div>}
                    </td>
                    <td>{vigilados.filter((x) => x.despacho === v.despacho).length}</td>
                    <td className="small">{hora(v.revisadoAt ?? null)}</td>
                    <td>{v.publicaciones ?? "—"}</td>
                    <td className="small">{v.ultimoError ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paginador pagina={pagD.pagina} paginas={pagD.paginas} hrefDe={(p) => href("pd", p)} />
        </div>
      )}

      <div className="card">
        <h2>Procesos en su lista ({enRama.size + soloEstados.length})</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          {enRama.size} en la Rama (Consulta Nacional) · {soloEstados.length} solo en estados electrónicos
        </p>
        {procesos.length === 0 && soloEstados.length === 0 ? (
          <p className="muted small">No tiene procesos.</p>
        ) : procesos.length === 0 ? null : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Radicado</th><th>Sistema</th><th>Actuaciones</th><th>Error</th></tr></thead>
              <tbody>
                {procesos.map((p) => (
                  <tr key={p.id}>
                    <td className="radicado">{p.radicado}</td>
                    <td className="muted">{p.ubicacion?.replace(/^Software:\s*/i, "") ?? "—"}</td>
                    <td>{p.actuaciones}</td>
                    <td className="small">{p.lastError ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Paginador pagina={pagP.pagina} paginas={pagP.paginas} hrefDe={(p) => href("pp", p)} />
        {soloEstados.length > 0 && (
          <>
            <h3 style={{ marginTop: 16 }}>Solo en estados electrónicos ({soloEstados.length})</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              La Consulta Nacional no los tiene (privados o el juzgado no sube actuaciones): se vigilan en las publicaciones del juzgado.
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Radicado</th><th>Juzgado</th><th>Última revisión</th></tr></thead>
                <tbody>
                  {soloEstados.map((v) => (
                    <tr key={v.radicado}>
                      <td className="radicado">{v.radicado}</td>
                      <td className="small">{v.juzgado ?? v.despacho}</td>
                      <td className="small muted">{hora(v.revisadoAt ?? null)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {sic && (
        <div className="card" id="sic">
          <h2>Procesos en la SIC ({sic.totales.radicados})</h2>
          {sic.radicados.length === 0 ? (
            <p className="muted small">No tiene radicados de la SIC.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Radicado</th><th>Partes</th><th>Agregado</th><th>Publicaciones</th><th>Última</th></tr></thead>
                <tbody>
                  {sic.radicados.map((r) => (
                    <tr key={r.radicado}>
                      <td className="radicado">{r.radicado}</td>
                      <td className="small">{r.partes ?? <span className="muted">Aún no sale en la SIC</span>}</td>
                      <td className="small muted">{hora(r.createdAt)}</td>
                      <td>{r.publicaciones}</td>
                      <td className="small muted">
                        {r.ultima ? new Date(r.ultima).toLocaleDateString("es-CO", { timeZone: "UTC" }) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Paginador pagina={pagS.pagina} paginas={pagS.paginas} hrefDe={(p) => href("ps", p)} />
          <h2 style={{ marginTop: 16 }}>Cargas a la SIC ({sic.totales.cargas})</h2>
          <p className="muted small" style={{ marginTop: 0 }}>Se guardan desde el 5 de diciembre de 2026.</p>
          {sic.cargas.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Fecha</th><th>Lo que escribió</th><th>Resultado</th></tr></thead>
                <tbody>
                  {sic.cargas.map((c) => (
                    <tr key={c.id}>
                      <td className="muted">{hora(c.createdAt)}</td>
                      <td className="small" style={{ wordBreak: "break-all", whiteSpace: "pre-wrap" }}>{c.texto}</td>
                      <td className="small">
                        {c.invalidos ? (
                          <span className="error">No se agregó nada: no parecen radicados de la SIC: {c.invalidos}</span>
                        ) : (
                          <>
                            {c.agregados > 0 && <div>{c.agregados} agregado(s)</div>}
                            {c.repetidos > 0 && <div className="muted">{c.repetidos} ya los tenía</div>}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Paginador pagina={pagSC.pagina} paginas={pagSC.paginas} hrefDe={(p) => href("psc", p)} />
        </div>
      )}

      <div className="card">
        <h2>Reintentos automáticos ({totales.reintentos})</h2>
        {reintentos.length === 0 ? (
          <p className="muted small">Ninguno pendiente.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Radicado</th><th>Intentos</th><th>Próximo</th><th>Último error</th></tr></thead>
              <tbody>
                {reintentos.map((r) => (
                  <tr key={r.radicado}>
                    <td className="radicado">{r.radicado}</td>
                    <td>{r.intentos}</td>
                    <td className="muted">{hora(r.proximoAt)}</td>
                    <td className="small">{r.ultimoError ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Paginador pagina={pagR.pagina} paginas={pagR.paginas} hrefDe={(p) => href("pr", p)} />
      </div>

      <div className="card">
        <h2>Cargas ({totales.cargas})</h2>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Fecha</th><th>Radicados</th><th>Resultado</th><th>Detalle técnico</th></tr></thead>
            <tbody>
              {cargas.map((c) => (
                <tr key={c.id}>
                  <td className="muted">{hora(c.createdAt)}</td>
                  <td className="small" style={{ wordBreak: "break-all" }}>
                    {c.radicados ?? `${c.total} (no se guardaba cuáles)`}
                  </td>
                  <td className="small">
                    {(() => {
                      // Los que la Consulta Nacional no tiene no son error: se vigilan en estados.
                      const { radicados, resto } = separarEstados(c.error);
                      return (
                        <>
                          {c.ok && <div>{c.ok}</div>}
                          {radicados.length > 0 && (
                            <div style={{ color: "var(--accent)" }}>
                              {estados
                                ? explicacionCorta(radicados)
                                : `La Consulta Nacional no tiene: ${radicados.join(", ")} (estados electrónicos apagado para este usuario).`}
                            </div>
                          )}
                          {resto && <div className="error">{resto}</div>}
                          {!c.ok && !c.error && <span className="muted">{c.estado}</span>}
                        </>
                      );
                    })()}
                  </td>
                  <td className="small muted" style={{ whiteSpace: "pre-wrap" }}>{c.detalle ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Paginador pagina={pagC.pagina} paginas={pagC.paginas} hrefDe={(p) => href("pc", p)} />
      </div>
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { Paginador, POR_PAGINA, paginaDe } from "@/components/paginador";
import { getCurrentUser } from "@/lib/auth";
import { normalizar } from "@/lib/case-detail";
import { estadoSic, radicadosSic, tituloSic } from "@/lib/sic";
import { esSocio, getPlan, getSuscripcion } from "@/lib/subscription";
import { DesplegarAgregar } from "../procesos/desplegar-agregar";
import { AgregarSic, LogoSic } from "./piezas";

export const metadata = { title: "Procesos en la SIC" };
export const dynamic = "force-dynamic";

const fecha = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString("es-CO", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "—";

type Filtro = "todos" | "novedades" | "aldia";

/** Radicados ante la SIC, con el mismo buscador, filtros y tarjetas de Procesos. */
export default async function SicPage({
  searchParams,
}: {
  searchParams: Promise<{ filtro?: string; pagina?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Beta: todavía no se le muestra al socio.
  if (user.role !== "admin" && (await esSocio(user.id))) redirect("/dashboard");
  const [todos, estado, sub, plan] = await Promise.all([
    radicadosSic(user.id),
    estadoSic(),
    getSuscripcion(user.id),
    getPlan(),
  ]);
  const precio = `$${plan.precioSic.toLocaleString("es-CO")}`;

  const { filtro: f, pagina: pg, q: qRaw } = await searchParams;
  const q = String(qRaw ?? "").trim().slice(0, 100);
  // Buscador: todas las palabras deben estar en el radicado, las partes, la clase o lo publicado.
  const palabras = normalizar(q).split(/\s+/).filter(Boolean);
  const radicados = todos.filter((r) => {
    const t = normalizar(
      [r.radicado, r.radicado.replace("-", ""), ...r.apariciones.flatMap((a) => [a.demandante, a.demandado, a.clase, a.titulo, a.detalle])].join(" "),
    );
    return palabras.every((p) => t.includes(p));
  });
  const filtro: Filtro = f === "novedades" || f === "aldia" ? f : "todos";
  const conNovedades = radicados.filter((r) => r.apariciones.some((a) => a.nueva));
  const alDia = radicados.filter((r) => !r.apariciones.some((a) => a.nueva));
  const filtrados = filtro === "novedades" ? conNovedades : filtro === "aldia" ? alDia : radicados;
  const pag = paginaDe(pg, filtrados.length);
  const lista = filtrados.slice(pag.desde, pag.desde + POR_PAGINA);
  const href = (key: Filtro, busca = q, pagina = 1) => {
    const s = new URLSearchParams({
      ...(key !== "todos" && { filtro: key }),
      ...(busca && { q: busca }),
      ...(pagina > 1 && { pagina: String(pagina) }),
    }).toString();
    return `/dashboard/sic${s ? `?${s}` : ""}`;
  };
  const pestanas: { key: Filtro; label: string; n: number }[] = [
    { key: "todos", label: "Todos", n: radicados.length },
    { key: "novedades", label: "Con novedades", n: conNovedades.length },
    { key: "aldia", label: "Al día", n: alDia.length },
  ];

  return (
    <div className="page">
      <DesplegarAgregar titulo={
          <span className="row wrap" style={{ gap: 10 }}>
            Procesos en la SIC <LogoSic />
          </span>
        } abierto={todos.length === 0}>
        <div className="card">
          <h2>Agregar proceso de la SIC</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Vigilamos tus procesos de protección al consumidor, competencia desleal y propiedad industrial en los
            estados y fijaciones en lista que publica la Superintendencia de Industria y Comercio. Si sale alguno, te
            avisamos en el resumen de la mañana.
          </p>
          {sub.estado !== "admin" && (
            <p className="small">
              {sub.estado === "prueba" ? (
                <>
                  <b>En tu prueba gratis agrega todos los que quieras, sin costo.</b> Después, cada radicado vale {precio} al
                  mes y se suma a tu plan.
                </>
              ) : (
                <>Cada radicado vale <b>{precio} al mes</b> y se suma a tu plan.</>
              )}
            </p>
          )}
          <AgregarSic />
        </div>
      </DesplegarAgregar>
      {user.role === "admin" && estado?.ultimoError && (
        <p className="error small">Solo root · último error: {estado.ultimoError}</p>
      )}

      {todos.length > 0 && (
        <>
          <form method="get" action="/dashboard/sic" className="procesos-buscar" role="search">
            {filtro !== "todos" && <input type="hidden" name="filtro" value={filtro} />}
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Buscar por radicado, parte o palabra"
              aria-label="Buscar procesos de la SIC"
              maxLength={100}
            />
            <button type="submit" className="btn">Buscar</button>
            {q && <Link prefetch={false} href={href(filtro, "")} className="btn secondary">Limpiar</Link>}
          </form>
          {q && (
            <p className="muted small" style={{ margin: "0 0 10px" }}>
              {radicados.length === 0 ? `No encontramos procesos para «${q}».` : `${radicados.length} proceso(s) para «${q}».`}
            </p>
          )}
          <nav className="tabbar tabbar-3">
            {pestanas.map((p) => (
              <Link key={p.key} prefetch={false} href={href(p.key)} className={`tab ${filtro === p.key ? "active" : ""}`} scroll={false}>
                {p.label}
                <span className="tab-count">{p.n}</span>
              </Link>
            ))}
          </nav>
          {!q && lista.length === 0 && (
            <p className="muted">
              {filtro === "novedades"
                ? "No hay novedades sin revisar. Todos tus procesos están al día."
                : "Todos tus procesos tienen novedades por revisar."}
            </p>
          )}
        </>
      )}

      {lista.map((r) => {
        const titulo = tituloSic(r.apariciones);
        const ultima = r.apariciones[0];
        const nuevas = r.apariciones.filter((a) => a.nueva).length;
        return (
          <Link key={r.radicado} prefetch={false} href={`/dashboard/sic/${r.radicado}`} className="case case-con-ultima">
            <div className="case-info">
              {titulo && <div className="case-titulo" title={titulo}>{titulo}</div>}
              <div className="row wrap">
                <span className="radicado">{r.radicado}</span>
                {nuevas > 0 && <span className="badge new">{nuevas} {nuevas === 1 ? "nueva" : "nuevas"}</span>}
              </div>
              <div className="muted small" style={{ marginTop: 6 }}>
                {r.apariciones.find((a) => a.clase)?.clase ?? "Superintendencia de Industria y Comercio"}
              </div>
            </div>
            <div className="case-ultima" title={ultima?.detalle ?? undefined}>
              {ultima ? (
                <>
                  <div className="muted small">Últ. actuación · {fecha(ultima.fecha)}</div>
                  <div className="case-ultima-nombre">{ultima.titulo}</div>
                  {ultima.detalle && <div className="muted small case-ultima-nota">{ultima.detalle}</div>}
                </>
              ) : (
                <div className="muted small">✅ Vigilado. Aún no hay avisos; te notificamos apenas la SIC publique algo.</div>
              )}
            </div>
          </Link>
        );
      })}
      <Paginador pagina={pag.pagina} paginas={pag.paginas} hrefDe={(p) => href(filtro, q, p)} />

      <p className="muted small">
        {estado?.titulo && <>Último estado revisado: <b>{estado.titulo}</b> del {fecha(estado.fecha)}. </>}
        Esta vigilancia es una ayuda y no reemplaza la consulta directa en la SIC. El expediente completo se ve en la{" "}
        <a href="https://consultatramites.sic.gov.co/consulta-externa" target="_blank" rel="noreferrer">Consulta de Trámites</a>{" "}
        de la SIC.
      </p>
    </div>
  );
}

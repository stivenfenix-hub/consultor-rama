import Link from "next/link";
import { getAdminStats } from "@/lib/admin";
import { StatTile } from "@/components/charts";
import { Icon } from "@/components/icon";
import { estadoSincronizacion } from "@/lib/sync-queue";
import { estadoRama } from "@/lib/monitor-rama";
import { bloqueoPortal, estadoEstadosNoche } from "@/lib/estados";
import { resumenFirmas } from "@/lib/firmas";
import { resumenSic } from "@/lib/sic";
import { getPlan } from "@/lib/subscription";
import { RunSyncButton } from "./run-sync-button";

const TZ = "America/Bogota";
const hora = (d: Date | string | null) =>
  d
    ? new Date(d).toLocaleString("es-CO", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "—";

export default async function AdminDashboard() {
  const [s, sync, rama, estados, firmas, sic, { precioSic }] = await Promise.all([
    getAdminStats(),
    estadoSincronizacion().catch(() => null),
    estadoRama().catch(() => null),
    estadoEstadosNoche().catch(() => null),
    resumenFirmas().catch(() => null),
    resumenSic().catch(() => null),
    getPlan(),
  ]);
  // Bloqueos activos del portal de estados (VPS / Hostinger).
  const bloqueos = (
    await Promise.all(["vps", "hostinger"].map((s) => bloqueoPortal(s).then((b) => (b ? { salida: s, ...b } : null)).catch(() => null)))
  ).filter((b): b is NonNullable<typeof b> => !!b && !b.levantado && b.intentos >= 2);
  const ramaCaida = !!rama && rama.fallas > 0;
  // El cron corre cada 5 minutos: si lleva más de 20 sin correr, nada se está revisando.
  const cronParado =
    !!sync?.ultimaCorridaAt && Date.now() - new Date(sync.ultimaCorridaAt).getTime() > 20 * 60_000;
  const cola = sync?.ultimaCorrida?.cola as
    | string
    | { revisados: number; actuacionesNuevas: number; consultas: number }
    | undefined;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Panel de administración</h1>
      </div>

      <section className="stat-grid">
        <StatTile label="Usuarios totales" value={s.totalUsuarios} />
        <StatTile
          label="Activos (30 días)"
          value={s.activos30}
          accent="var(--green)"
        />
        <StatTile label="Verificados" value={s.verificados} />
        <StatTile label="Nuevos este mes" value={s.nuevosMes} accent="var(--accent)" />
      </section>

      <section className="stat-grid">
        <StatTile label="Procesos totales" value={s.totalProcesos} />
        <StatTile label="Actuaciones totales" value={s.totalActuaciones} />
        <StatTile label="Administradores" value={s.admins} />
        <StatTile
          label="Ingresos por suscripciones"
          value={`$${s.suscripciones.total.toLocaleString("es-CO")}`}
          accent="var(--green)"
          hint={`${s.suscripciones.pagos} pago(s) aprobados por Bold`}
        />
      </section>

      {firmas && (
        <section className="stat-grid">
          <StatTile
            label="Firmas electrónicas"
            value={firmas.enviados}
            accent="var(--accent)"
            hint="Documentos enviados a firmar por todos los usuarios"
          />
          <StatTile label="Completadas (firmaron todos)" value={firmas.completados} accent="var(--green)" />
          <StatTile label="Pagadas / gratis" value={`${firmas.pagados} / ${firmas.gratis}`} />
          <StatTile label="Ingresos por firmas" value={`$${firmas.ingresos.toLocaleString("es-CO")}`} />
        </section>
      )}

      {rama?.revisadaAt && (
        <section className="card">
          <h2>Rama Judicial</h2>
          {ramaCaida ? (
            <div className="error small" style={{ marginTop: 0 }}>
              <b>⚠️ No está respondiendo</b> desde {hora(rama.caidaDesde)} ({rama.fallas} revisión(es)
              seguidas con falla). {rama.error}
              {rama.fallas < 3 && " Si sigue así 15 minutos, te llega la alerta."}
            </div>
          ) : (
            <p className="ok small" style={{ marginTop: 0 }}>
              ✅ Funcionando. Respondió en {((rama.ms ?? 0) / 1000).toFixed(1)} s.
            </p>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Se revisa cada 5 minutos, día y noche. Última revisión: {hora(rama.revisadaAt)}
            {rama.okAt && ` · última vez bien: ${hora(rama.okAt)}`}. Si falla 15 minutos seguidos te
            aviso por la campana, notificación y correo, y otra vez cuando vuelva.
          </p>
          {cronParado && (
            <div className="error small">
              ⚠️ La revisión automática (cron) no corre desde {hora(sync!.ultimaCorridaAt)}. Revisa el
              cron en Hostinger.
            </div>
          )}
        </section>
      )}

      {sync && (
        <section className="card">
          <h2>Sincronización nocturna</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Revisa los procesos de 6:00 p.m. a 6:45 a.m. y envía el resumen a las 7:00 a.m.
            Noche actual desde {hora(sync.desde)}.
          </p>
          <div className="stat-grid">
            <StatTile label="Revisados esta noche" value={`${sync.revisados} / ${sync.total}`} accent="var(--green)" />
            <StatTile label="Por revisar ahora" value={sync.pendientes} />
            <StatTile
              label="Con error"
              value={sync.errores + sync.bloqueados}
              accent={sync.errores + sync.bloqueados > 0 ? "var(--amber)" : undefined}
            />
            <StatTile label="Avisos para las 7 a.m." value={sync.avisosPendientes} accent="var(--accent)" />
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            Última corrida: <b>{hora(sync.ultimaCorridaAt)}</b>
            {typeof cola === "string" && <span className="muted"> · {cola}</span>}
            {typeof cola === "object" && (
              <span className="muted">
                {" "}· {cola.revisados} revisados,{" "}
                {cola.actuacionesNuevas} actuaciones nuevas,{" "}
                {cola.consultas} consultas a la Rama
              </span>
            )}
          </p>
          <RunSyncButton />
          {sync.privados > 0 && (
            <p className="muted small" style={{ margin: "8px 0 0" }}>
              🔒 {sync.privados} proceso(s) privado(s): la Rama no publica sus actuaciones. Se
              revisan una vez por semana.
            </p>
          )}
          {sync.pausaHasta && (
            <div className="error small">
              La Rama Judicial pidió frenar las consultas. Se reanuda a las {hora(sync.pausaHasta)}.
            </div>
          )}
          {sync.fallidos.length > 0 && (
            <details className="acordeon" style={{ marginTop: 10 }}>
            <summary>Ver radicados con error ({sync.fallidos.length})</summary>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Radicado</th>
                    <th>Intentos</th>
                    <th>Próximo intento</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {sync.fallidos.map((f) => (
                    <tr key={f.radicado}>
                      <td style={{ fontFamily: "monospace" }}>{f.radicado}</td>
                      <td>{f.intentos}</td>
                      <td className="muted">{hora(f.proxima)}</td>
                      <td className="muted small">{f.error ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </details>
          )}
        </section>
      )}

      {estados && (
        <section className="card">
          <h2>Estados electrónicos</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Los revisa el servidor VPS (no Hostinger) las 24 horas, en ciclos que empiezan a las 6:00 p.m. de cada día
            hábil: los juzgados activos cada ciclo y los quietos ciclo de por medio (máx. 90 por hora y 1.080 por
            ciclo), solo su último estado. Los pedidos («Actualizar», radicados nuevos) van primero, a cualquier hora.
            Lo que encuentra sale en el resumen de las 7:00 a.m.{" "}
            {estados.usuarios} usuario(s) con estados · {estados.radicados} radicado(s) vigilado(s).
          </p>
          {bloqueos.map((b) => (
            <div key={b.salida} className="error small" style={{ marginBottom: 10 }}>
              ⚠️ El portal de Publicaciones Procesales bloqueó {b.salida === "vps" ? "el VPS" : "Hostinger"} (
              {b.status ?? 403}) desde {hora(b.desde)}.{" "}
              {new Date(b.hasta).getTime() > Date.now()
                ? `En pausa hasta ${hora(b.hasta)}; después prueba con una consulta cada 3 horas.`
                : "Probando con una consulta cada 3 horas hasta que responda."}{" "}
              {b.salida === "vps" && "Mientras tanto, el «Actualizar» de los abogados se hace desde Hostinger (con tope diario)."}
            </div>
          ))}
          <div className="stat-grid">
            <StatTile
              label="Revisados desde las 6 p.m."
              value={`${estados.revisados} / ${estados.despachos}`}
              hint={`Faltan ${estados.porRevisar} por revisar en este ciclo (los quietos van ciclo de por medio)`}
              accent="var(--green)"
            />
            <StatTile label="Pedidos por revisar" value={estados.pedidos} />
            <StatTile
              label="Con error del portal"
              value={estados.conError}
              accent={estados.conError > 0 ? "var(--amber)" : undefined}
            />
            <StatTile
              label="Encontrados desde las 6 p.m."
              value={estados.hallazgosNoche}
              accent="var(--accent)"
            />
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            Última revisión de un juzgado (VPS u Hostinger): <b>{hora(estados.ultimaActividad)}</b>
            <span className="muted"> · {estados.porAvisar} hallazgo(s) por avisar en el próximo resumen</span>
          </p>
          <p className="small" style={{ margin: "6px 0 0" }}>
            {estados.ahora ? (
              <>
                ⏳ Ahora: juzgado <span style={{ fontFamily: "monospace" }}>{estados.ahora.despacho}</span>
                {estados.ahora.pdf != null
                  ? ` · leyendo PDF ${estados.ahora.pdf} de ${estados.ahora.total}${estados.ahora.fecha ? ` del estado del ${estados.ahora.fecha}` : ""}`
                  : " · buscando sus publicaciones en el portal"}
                <span className="muted"> (actualizado {hora(estados.ahora.at)})</span>
              </>
            ) : (
              <span className="muted">Ahora: sin actividad en los últimos 10 minutos.</span>
            )}
          </p>
          {estados.detenido && !bloqueos.some((b) => b.salida === "vps") && (
            <div className="error small">
              ⚠️ El servicio de estados del VPS no revisa nada hace más de 20 minutos y hay juzgados pendientes.
              Revisa el VPS (pm2 status estradox-estados).
            </div>
          )}
          {estados.errores.length > 0 && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Juzgado</th>
                    <th>Cuándo</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {estados.errores.map((e) => (
                    <tr key={e.despacho}>
                      <td style={{ fontFamily: "monospace" }}>{e.despacho}</td>
                      <td className="muted">{hora(e.errorAt)}</td>
                      <td className="muted small">{e.error ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {sic && (
        <section className="card">
          <h2>Procesos en la SIC</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Lee los estados y fijaciones en lista de la SIC cada media hora, los días hábiles de 5:00 a.m. a 6:00 p.m., y
            los cruza con los radicados vigilados. Lo que encuentra sale en el resumen de las 7:00 a.m. {sic.usuarios}{" "}
            usuario(s) · {sic.radicados} radicado(s) vigilado(s).
          </p>
          <div className="stat-grid">
            <StatTile label="Publicaciones revisadas (24 h)" value={sic.revisadas} accent="var(--green)" />
            <StatTile label="Por revisar" value={sic.pendientes} />
            <StatTile label="Con error" value={sic.ultimoError ? 1 : 0} accent={sic.ultimoError ? "var(--amber)" : undefined} />
            <StatTile label="Encontrados (24 h)" value={sic.encontrados} accent="var(--accent)" />
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            Última revisión: <b>{hora(sic.revisadoAt)}</b>
            <span className="muted"> · {sic.porAvisar} hallazgo(s) por avisar en el próximo resumen</span>
          </p>
          <p className="small" style={{ margin: "6px 0 0" }}>
            Facturación: {sic.facturables} radicado(s) de clientes con plan pago × ${precioSic.toLocaleString("es-CO")} ={" "}
            <b>${(sic.facturables * precioSic).toLocaleString("es-CO")} al mes</b>
          </p>
          {sic.ultimoError && (
            <div className="error small">
              {sic.ultimoError} · próximo intento: {hora(sic.proximaAt)}
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h2>Accesos rápidos</h2>
        <div className="row wrap" style={{ gap: 10, marginTop: 8 }}>
          <Link prefetch={false} href="/dashboard/admin/usuarios" className="btn secondary">
            <Icon name="users" /> Ver usuarios
          </Link>
          <Link prefetch={false} href="/dashboard/admin/apariencia" className="btn secondary">
            <Icon name="palette" /> Apariencia del sitio
          </Link>
        </div>
      </section>
    </div>
  );
}

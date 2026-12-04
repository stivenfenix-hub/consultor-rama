"use client";

import { useEffect, useState } from "react";

/**
 * Cada publicación cambia los identificadores de los botones que guardan o envían.
 * Si alguien tenía la página abierta desde antes, el servidor rechaza esa acción
 * (no se hace nada) y Next tumbaba la página con un error. Aquí se detecta ese
 * rechazo y se pide recargar, dejando la página quieta para poder copiar lo escrito.
 */
export function VersionNueva() {
  const [ver, setVer] = useState(false);

  useEffect(() => {
    const original = window.fetch;
    const conAviso: typeof fetch = async (...args) => {
      const r = await original.apply(window, args);
      if (r.headers.get("x-nextjs-action-not-found") !== "1") return r;
      setVer(true);
      // Sin respuesta, Next no lanza el error: la página sigue abierta hasta recargar.
      return new Promise<Response>(() => {});
    };
    window.fetch = conAviso;
    return () => {
      if (window.fetch === conAviso) window.fetch = original;
    };
  }, []);

  if (!ver) return null;
  return (
    <div className="version-nueva" role="alert">
      <div>
        <b>Estradox se actualizó y esto no se guardó ni se envió.</b>
        <div className="small">Si escribiste algo, cópialo. Luego recarga la página y vuelve a intentarlo.</div>
      </div>
      <button type="button" className="btn" onClick={() => window.location.reload()}>
        Recargar
      </button>
    </div>
  );
}

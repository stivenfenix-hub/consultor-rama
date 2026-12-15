"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Barra de progreso arriba de la pantalla desde el instante del clic en un
 * enlace interno hasta que llega la nueva página (complementa loading.tsx,
 * que tarda unos cientos de ms en aparecer).
 *
 * También en la misma página con otra búsqueda (15 dic 2026): "Siguiente",
 * "Anterior" y los filtros de Usuarios solo cambian el ?pagina=…; ahí no sale
 * loading.tsx y, si el servidor tardaba 2-3 s, el clic parecía no hacer nada.
 */
export function NavProgress() {
  return (
    <Suspense fallback={null}>
      <Barra />
    </Suspense>
  );
}

function Barra() {
  const pathname = usePathname();
  const busqueda = useSearchParams().toString();
  const [activo, setActivo] = useState(false);
  const [, setLatido] = useState(0);

  useEffect(() => setActivo(false), [pathname, busqueda]);

  useEffect(() => {
    // En fase de captura: <Link> cancela el clic nativo (preventDefault) antes de que llegue a document.
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      // Mismo destino (o solo un #ancla): no hay navegación que esperar.
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
      setActivo(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Por si la navegación no ocurre (error, enlace cancelado): se apaga sola.
  useEffect(() => {
    if (!activo) return;
    const t = setTimeout(() => setActivo(false), 15_000);
    // Latido mientras carga (15 dic 2026): la respuesta del servidor llegaba en
    // menos de 1 s, pero React no pintaba la página nueva hasta la siguiente
    // actualización de pantalla (medido: 15 s, cuando se apagaba la barra; antes
    // de la barra, hasta el próximo clic). Un render cada 300 ms la deja salir.
    const latido = setInterval(() => setLatido((n) => n + 1), 300);
    return () => {
      clearTimeout(t);
      clearInterval(latido);
    };
  }, [activo]);

  return activo ? <div className="carga-pagina" aria-hidden /> : null;
}

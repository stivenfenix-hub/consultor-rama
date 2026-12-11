import "server-only";
import { prisma } from "./db";
import { ensureColumn } from "./runtime-columns";

/**
 * Despacho donde está HOY el proceso según la Rama (codDespachoCompleto, 12 dígitos).
 * Cuando el proceso sube a un tribunal (apelación, "…-02"), los estados los publica
 * el tribunal y no el juzgado del número: la vigilancia de estados mira también
 * este despacho (ver seguimientos en estados.ts). 11 dic 2026.
 */
export async function guardarDespachoActual(ids: string[], codigo: string | null | undefined) {
  const cod = (codigo ?? "").trim();
  if (ids.length === 0 || !/^\d{12}$/.test(cod)) return;
  try {
    await ensureColumn("Case", "codDespacho", "TEXT");
    await prisma.$executeRawUnsafe(
      `UPDATE "Case" SET "codDespacho" = $2 WHERE id = ANY($1::text[]) AND "codDespacho" IS DISTINCT FROM $2`,
      ids,
      cod,
    );
  } catch (e) {
    console.error("[despacho actual]", e);
  }
}

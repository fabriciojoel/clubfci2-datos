// Escala de 7 colores (nv1 = mejor … nv7 = peor) para notas y puntajes:
// 2 verdes (oscuro mejor), 3 amarillos (más naranja peor), 2 rojos (más oscuro peor).
// Las notas usan las 7 familias de la escala de FIX (AAA, AA, A, BBB, BB, B, CCC o menor).
import { CFG } from "@clubfci/js/config.js";
const FAM = ["AAA", "AA", "A", "BBB", "BB", "B"];

export function nvNota(nota) {
  const b = String(nota || "").replace(/\(.*?\)/g, "").replace(/\.ar$/, "").replace(/^ML\s+/, "").trim();
  if (!b) return "";
  const i = FAM.indexOf(b.replace(/[+-]$/, ""));
  if (i >= 0) return "nv" + (i + 1);
  return /^(CCC|CC|C|RD|D|E)$/.test(b) ? "nv7" : "";
}

// Puntaje 0-100; los cortes 67 y 33 son los de siempre (fuerte / débil).
export function nvPuntaje(p) {
  if (p == null || isNaN(p)) return "";
  const i = CFG.puntaje.cortes.findIndex((c) => p >= c);   // cortes en js/config.js (los pisa data/calculo.json)
  return "nv" + (i < 0 ? 7 : i + 1);
}

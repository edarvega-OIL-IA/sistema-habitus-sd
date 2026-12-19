// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\next.config.ts
import type { NextConfig } from "next";

// Rubros que tienen (o tuvieron) enlaces del tipo /tienda?rubro=X. Cada uno se redirige
// de forma permanente a su URL limpia /tienda/<slug>. Se lista a mano (y no se importa
// de src/lib) porque este archivo se evalúa fuera del alias "@/".
// Si se crea un rubro nuevo no pasa nada grave: su enlace viejo sigue funcionando como
// filtro en el navegador, solo que sin redirección. Para sumarlo, agregarlo a esta lista.
const RUBROS_CON_CATEGORIA = [
  "Geles",
  "Proteínas",
  "Salud y bienestar",
  "Barras de proteína",
  "Pre-entrenamiento",
  "Bebidas Isotónicas",
  "Creatinas",
  "Aminoácidos",
  "Foods",
  "Shakers",
  "Colágenos",
  "Quemadores",
  "Pro Hormonal",
  "Energía",
  "Proteínas Vegetales",
  "Óxido Nítrico",
  "Combos",
  "Glutamina",
  "Multivitamínicos",
  "Sales",
];

// Mismo cálculo que slugify() de src/lib/slug.ts (copiado a propósito, ver arriba).
function slugify(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const nextConfig: NextConfig = {
  async redirects() {
    return RUBROS_CON_CATEGORIA.map((rubro) => ({
      source: "/tienda",
      // Solo el caso simple: ?rubro=X y nada más. Si el enlace trae marca, búsqueda,
      // orden o stock se deja como está (filtro en el navegador) para no perder esos filtros.
      has: [{ type: "query" as const, key: "rubro", value: rubro }],
      missing: [
        { type: "query" as const, key: "marca" },
        { type: "query" as const, key: "q" },
        { type: "query" as const, key: "orden" },
        { type: "query" as const, key: "stock" },
      ],
      destination: `/tienda/${slugify(rubro)}`,
      permanent: true, // Next responde 308: para Google equivale a una 301
    }));
  },
};

export default nextConfig;

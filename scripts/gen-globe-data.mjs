// Gera os dados do globo da Visão Geral (src/lib/overview/globe-data.json):
// - pontos de terra numa grade de ~1,2° (lat/lon × 10, inteiros)
// - centro aproximado de cada país (ISO alpha-2 → [lat, lon])
//
// As bibliotecas NÃO são dependências do projeto; instale numa pasta à parte:
//   npm i --prefix /tmp/globe world-atlas@2.0.2 topojson-client@3.1.0 d3-geo@3.1.1 world-countries@5.1.0
//   node scripts/gen-globe-data.mjs /tmp/globe
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const base = process.argv[2];
if (!base) throw new Error("Passe a pasta onde instalou as bibliotecas.");
const require = createRequire(path.join(path.resolve(base), "package.json"));

const { feature } = require("topojson-client");
const { geoContains } = require("d3-geo");
const land = feature(require("world-atlas/land-50m.json"), "land");
const countries = require("world-countries");

const STEP = 1.2;
const dots = [];
for (let lat = -58; lat <= 82; lat += STEP) {
  const ring = Math.cos((lat * Math.PI) / 180);
  const lonStep = STEP / Math.max(ring, 0.2);
  for (let lon = -180; lon < 180; lon += lonStep) {
    if (geoContains(land, [lon, lat])) dots.push(Math.round(lat * 10), Math.round(lon * 10));
  }
}

const centers = {};
for (const c of countries) {
  if (c.cca2 && Array.isArray(c.latlng) && c.latlng.length === 2) {
    centers[c.cca2] = [Math.round(c.latlng[0] * 10) / 10, Math.round(c.latlng[1] * 10) / 10];
  }
}

const out = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..", "src", "lib", "overview", "globe-data.json");
writeFileSync(out, JSON.stringify({ dots, centers }));
console.log(`${dots.length / 2} pontos de terra, ${Object.keys(centers).length} países → ${out}`);

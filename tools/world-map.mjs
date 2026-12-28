// Builds the map behind /visited-countries/: assets/visited-countries/world.svg.
// One <path> per country, with all of its islands in it (Sardinia and Sicily are part of IT, Crete of GR...).
// You only need this to change the map itself. Visits live in data/visited_countries.yaml.
//
// Borders: Natural Earth 1:50m (public domain), through the world-atlas package.
// Usage, from the repo root:
//   npm i --prefix /tmp/world-map world-atlas@2.0.2 topojson-client@3 topojson-server@3 topojson-simplify@3 d3-geo@3 i18n-iso-countries@7
//   node tools/world-map.mjs /tmp/world-map/node_modules
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const modules = process.argv[2];
if (!modules) {
  console.error("usage: node tools/world-map.mjs <node_modules with the packages above>");
  process.exit(1);
}
const require = createRequire(resolve(modules, "x.js"));
const load = async (name) => {
  const pkg = JSON.parse(readFileSync(resolve(modules, name, "package.json"), "utf8"));
  const entry = pkg.exports?.default || pkg.module || pkg.main;
  return import(resolve(modules, name, entry));
};
const { feature } = await load("topojson-client");
const { topology } = await load("topojson-server");
const { presimplify, simplify } = await load("topojson-simplify");
const { merge } = await load("topojson-client");
const { geoEqualEarth, geoPath, geoContains, geoGraticule } = await load("d3-geo");
const iso = require("i18n-iso-countries");
const atlas = JSON.parse(readFileSync(resolve(modules, "world-atlas/countries-50m.json"), "utf8"));

// Areas that Natural Earth keeps apart, joined to the country they belong to.
const JOIN = { "Åland": "FI", "Somaliland": "SO", "N. Cyprus": "CY", "Ashmore and Cartier Is.": "AU", "Kosovo": "XK" };
const SKIP = new Set(["Antarctica", "Siachen Glacier"]);
const NAMES = { CZ: "Czechia", AE: "United Arab Emirates", IR: "Iran", RU: "Russia", US: "United States", GB: "United Kingdom",
  TR: "Turkey", XK: "Kosovo", CD: "DR Congo", CG: "Congo", SY: "Syria", KR: "South Korea", KP: "North Korea", LA: "Laos",
  VN: "Vietnam", TZ: "Tanzania", MD: "Moldova", BO: "Bolivia", VE: "Venezuela", BN: "Brunei", MK: "North Macedonia",
  PS: "Palestine", TW: "Taiwan", CN: "China", FM: "Micronesia", GM: "Gambia", VA: "Vatican City", FK: "Falkland Islands", CI: "Côte d’Ivoire" };

const parts = {};
for (const f of feature(atlas, atlas.objects.countries).features) {
  const n = f.properties.name;
  if (SKIP.has(n)) continue;
  const code = JOIN[n] || iso.numericToAlpha2(f.id);
  if (!code) { console.warn("no code, left out:", n); continue; }
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  (parts[code] ||= []).push(...polys);
}

// Crimea is Ukraine under UN resolution 68/262; Natural Earth draws who controls it.
const crimea = parts.RU.filter((p) => geoContains({ type: "Polygon", coordinates: p }, [34.3, 45.2]));
if (crimea.length === 1 && crimea[0][0].length < 500) {
  parts.RU = parts.RU.filter((p) => p !== crimea[0]);
  parts.UA.push(crimea[0]);
}

const features = Object.entries(parts).map(([id, coordinates]) => ({ type: "Feature", id, properties: {}, geometry: { type: "MultiPolygon", coordinates } }));
let topo = topology({ c: { type: "FeatureCollection", features } }, 1e6);
topo = simplify(presimplify(topo), 0.03);

// layouts/partials/map-point.html repeats this projection to place the dots and stamps: change both together.
const projection = geoEqualEarth().scale(1000).translate([0, 0]).rotate([-11, 0]);
const path = geoPath(projection).digits(0);
const shapes = topo.objects.c.geometries.map((g) => {
  const geometry = merge(topo, [g]); // merge drops the inner border where areas were joined
  return { id: g.id, name: NAMES[g.id] || iso.getName(g.id, "en") || g.id, d: path(geometry), area: path.area(geometry) };
}).filter((s) => s.d).sort((a, b) => b.area - a.area); // small countries last, so they stay on top

mkdirSync("assets/visited-countries", { recursive: true });
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const lines = `<path class="graticule" d="${path(geoGraticule().step([15, 15])())}"/>\n`;
const out = lines + shapes.map((s) => `<path id="c-${s.id}" data-name="${esc(s.name)}" d="${s.d}"/>`).join("\n");
writeFileSync("assets/visited-countries/world.svg", out + "\n");
console.log(shapes.length, "countries and territories,", Math.round(out.length / 1024), "KB; islands in IT:", parts.IT.length);

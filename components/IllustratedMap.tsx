"use client";

import { ReactNode, RefObject, useEffect, useImperativeHandle, useRef } from "react";
import * as d3 from "d3";

type LonLat = [number, number];

export type MapPoint = {
  id: number;
  city: string;
  ll: LonLat;
  exact: boolean; // false: only the city is known and ll is its center
  color: string;
  today: boolean;
  tip: string;
};

// zoom levels are standard web-map levels (11 = city, 16 = a few streets)
type ZoomOptions = { max?: number; min?: number; popup?: boolean };

export type MapHandle = {
  zoomTo: (lls: LonLat[], options?: ZoomOptions) => void;
  reset: () => void;
};

type Props = {
  points: MapPoint[];
  cityLabels: Record<string, string>;
  cityCenters: Record<string, LonLat>;
  selectedCity: string | null;
  highlightId: number | null;
  popupIds: number[];
  popup: ReactNode;
  viewer: { ll: LonLat; label: string } | null;
  // open=false: the map is zooming into the group instead of opening it
  onMarkerClick: (city: string, points: MapPoint[], open: boolean) => void;
  onClosePopup: () => void;
  handleRef: RefObject<MapHandle | null>;
  className?: string;
  children?: ReactNode;
};

type Unit = {
  m: MapPoint[];
  x: number;
  y: number;
  whole: boolean; // holds everything its cities have
  approx: boolean; // only items without a location
  fan: [number, number]; // pixels away from the true point
  used?: boolean;
};
type Cluster = Unit & {
  main: string;
  cities: string[];
  named: boolean;
  name: string;
  w: number;
  key: string;
  o: [number, number];
};
type Tile = { key: string; z: number; x: number; y: number; done: boolean };
type Rect = [number, number, number, number];
type Label = { k: string; x: number; y: number; fs: number; t: string; sel?: boolean; nb?: boolean; sea?: boolean };

const TILE_ZOOM = 10; // street tiles fade in over the level above this one
const SPLIT_ZOOM = 12; // from here on a city is never collapsed into one tag
const FAN_ZOOM = 15; // from here on pins sharing one point are drawn side by side
const MAX_ZOOM = 17;
const APPROX_RADIUS_M = 200;

// hand-drawn water bodies (Kinneret, Dead Sea north + south basins) - the
// world atlas has no inland water at this scale
const LAKES: LonLat[][] = [
  [[35.53, 32.72], [35.57, 32.71], [35.61, 32.735], [35.625, 32.79], [35.615, 32.85], [35.585, 32.88], [35.55, 32.87], [35.53, 32.83], [35.522, 32.775]],
  [[35.47, 31.76], [35.53, 31.765], [35.57, 31.68], [35.575, 31.56], [35.545, 31.5], [35.5, 31.47], [35.455, 31.48], [35.43, 31.56], [35.44, 31.68]],
  [[35.405, 31.24], [35.43, 31.24], [35.44, 31.17], [35.415, 31.13], [35.395, 31.17]],
];
const BOATS = [
  { ll: [33.85, 32.25] as LonLat, c: "#c9552b", flip: false },
  { ll: [34.2, 33.05] as LonLat, c: "#3e6b4a", flip: true },
];
const NEIGHBORS: [string, LonLat][] = [
  ["מצרים", [33.9, 30.4]],
  ["ירדן", [35.95, 31.0]],
  ["לבנון", [35.62, 33.55]],
  ["סוריה", [36.15, 33.25]],
];

const ink = "#2a2a20";
const countLabel = (n: number) => (n === 1 ? "מוצר אחד" : `${n} מוצרים`);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isTag = (c: Cluster) => c.m.length > 1 || c.approx;
const overlaps = (a: Rect, b: Rect) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];

// web-map zoom level at which the projection scaled by k draws the world
export const zoomLevel = (proj: d3.GeoProjection, k: number) => Math.log2((2 * Math.PI * proj.scale() * k) / 256);

// screen position of the world's top-left corner and the size of one tile at
// level z: d3's mercator is the same square world the tiles are cut from
export function tileGrid(proj: d3.GeoProjection, t: d3.ZoomTransform, z: number) {
  const half = Math.PI * proj.scale();
  const [tx, ty] = proj.translate();
  return { x: t.applyX(tx - half), y: t.applyY(ty - half), size: (2 * half * t.k) / 2 ** z };
}

function sailBoat(node: SVGGElement, flip: boolean, pos: d3.Selection<SVGGElement, unknown, null, undefined>) {
  const n = node as SVGGElement & { _busy?: boolean };
  if (n._busy || reducedMotion()) return;
  n._busy = true;
  const d = flip ? 1 : -1;
  n.animate(
    [
      { transform: "translate(0,0)" },
      { transform: `translate(${d * 46}px,-2px) rotate(${d * 4}deg)`, offset: 0.3 },
      { transform: `translate(${d * 50}px,0)`, offset: 0.55 },
      { transform: "translate(0,0)" },
    ],
    { duration: 3400, easing: "ease-in-out" }
  ).onfinish = () => {
    n._busy = false;
  };
  const wake = pos
    .append("path")
    .attr("d", "M-6 10 q6 -4 12 0")
    .attr("fill", "none")
    .attr("stroke", "#3e6b4a")
    .attr("stroke-width", 1.2)
    .style("pointer-events", "none");
  wake.transition().duration(900).attr("transform", `translate(${-d * 18},2)`).attr("opacity", 0).remove();
}

type MapApi = MapHandle & { paint: () => void; destroy: () => void };

// all of the d3 drawing lives outside React: it owns the SVG and reads the
// latest props through getProps() whenever it repaints
function mountMap(
  wrap: HTMLDivElement,
  svgEl: SVGSVGElement,
  tip: HTMLDivElement,
  pop: HTMLDivElement,
  credit: HTMLElement,
  getProps: () => Props
): MapApi {
  const svg = d3.select(svgEl);
  let geo: { land: d3.GeoPermissibleObjects | null; neighbors: d3.GeoPermissibleObjects | null } | null = null;
  let proj: d3.GeoProjection | null = null;
  let T = d3.zoomIdentity;
  let target: d3.ZoomTransform | null = null; // where a running zoom animation will land
  let focusPopup = false;
  const tiles = new Map<string, Tile>();
  let W = 0;
  let H = 0;
  let lastW = 0;
  let lastH = 0;
  let disposed = false;

  svg.html(`<defs>
<filter id="fs-ink"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="2"/><feDisplacementMap in="SourceGraphic" scale="1.6"/></filter>
<filter id="fs-wash" filterRes="200"><feTurbulence type="fractalNoise" baseFrequency=".012" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 .24  0 0 0 0 .42  0 0 0 0 .29  0 0 0 -1.1 .75"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<pattern id="fs-waves" width="46" height="26" patternUnits="userSpaceOnUse"><path d="M4 13 q5 -5 10 0 t10 0" fill="none" stroke="rgba(62,107,74,.45)" stroke-width="1.3" stroke-linecap="round"/><path d="M27 2 q4 -4 8 0" fill="none" stroke="rgba(62,107,74,.3)" stroke-width="1.1" stroke-linecap="round"/></pattern>
<clipPath id="fs-lakeclip"><path class="lakeclip"/></clipPath>
</defs>
<rect class="sea" fill="#cfd8c3"/><rect class="seawash" fill="#000" filter="url(#fs-wash)"/><rect class="seawv" fill="url(#fs-waves)"/>
<g class="world"><path class="nb" fill="#e4dcc4" stroke="rgba(42,42,32,.35)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="4 3"/>
<path class="land" fill="#f5edd6" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
<path class="lakes" fill="#cfd8c3" stroke="${ink}" stroke-width="1.1" vector-effect="non-scaling-stroke"/></g>
<g clip-path="url(#fs-lakeclip)"><rect class="lakewv" fill="url(#fs-waves)"/></g><g class="map-tiles"></g><g class="deco"></g><g class="labels"></g><g class="near"></g><g class="me"></g><g class="marks"></g>`);

  const zoom = d3
    .zoom<SVGSVGElement, unknown>()
    .clickDistance(8)
    .tapDistance(12)
    .on("zoom", (e: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
      T = e.transform;
      svg.select(".world").attr("transform", T.toString());
      svg.select(".lakeclip").attr("transform", T.toString());
      paint();
    });
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("click", (e: MouseEvent) => {
    if (!(e.target as Element).closest(".mk")) getProps().onClosePopup();
  });

  const level = (k = T.k) => zoomLevel(proj!, k);
  const scaleAt = (z: number) => (256 * 2 ** z) / (2 * Math.PI * proj!.scale());

  function fly(t: d3.ZoomTransform, ms: number) {
    target = t;
    const landed = () => {
      if (target !== t) return;
      target = null;
      paint();
    };
    if (reducedMotion()) {
      zoom.transform(svg, t);
      landed();
    } else {
      zoom.transform(svg.transition().duration(ms).ease(d3.easeCubicInOut).on("end interrupt", landed), t);
    }
  }
  function zoomTo(lls: LonLat[], { max = 16, min = 0, popup = false }: ZoomOptions = {}) {
    if (!proj || !lls.length) return;
    const p = lls.map((c) => proj!(c)!);
    const [x0, x1] = d3.extent(p, (a) => a[0]) as [number, number];
    const [y0, y1] = d3.extent(p, (a) => a[1]) as [number, number];
    const fit = Math.min(
      (W - Math.min(180, W * 0.35)) / Math.max(x1 - x0, 1e-6),
      (H - Math.min(200, H * 0.4)) / Math.max(y1 - y0, 1e-6)
    );
    const k = clamp(Math.max(Math.min(fit, scaleAt(max)), scaleAt(min)), 1, scaleAt(MAX_ZOOM));
    // on a short map the pin goes lower, to leave room for its popup
    const cy = popup ? Math.min(H - 36, Math.max(H / 2 + 30, 300)) : H / 2 + 15;
    fly(d3.zoomIdentity.translate(W / 2, cy).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2), 1000);
  }
  function reset() {
    fly(d3.zoomIdentity, 700);
  }
  const zoomBy = (f: number) => zoom.scaleBy(reducedMotion() ? svg : svg.transition().duration(300), f);
  (wrap.querySelector(".zin") as HTMLButtonElement).onclick = () => zoomBy(2);
  (wrap.querySelector(".zout") as HTMLButtonElement).onclick = () => zoomBy(0.5);
  (wrap.querySelector(".zreset") as HTMLButtonElement).onclick = () => {
    getProps().onClosePopup();
    reset();
  };

  function onKeyDown(e: KeyboardEvent) {
    const [id] = getProps().popupIds;
    if (e.key !== "Escape" || id === undefined) return;
    if (pop.contains(document.activeElement)) markerOf(id)?.focus({ preventScroll: true });
    getProps().onClosePopup();
  }
  document.addEventListener("keydown", onKeyDown);

  function layout(force = false) {
    W = wrap.clientWidth;
    H = wrap.clientHeight;
    if (!geo || !W || !H) return;
    if (!force && W === lastW && H === lastH && proj) return;
    const resized = W !== lastW || H !== lastH;
    // a resize (or a phone's address bar sliding away) keeps the same place in view
    const view = target ?? T;
    const kept = proj && view.k > 1.01 ? { ll: proj.invert!(view.invert([lastW / 2, lastH / 2]))!, z: level(view.k) } : null;
    lastW = W;
    lastH = H;
    svg.attr("viewBox", `0 0 ${W} ${H}`);
    svg.selectAll(".sea,.seawash").attr("width", W).attr("height", H);
    svg.select(".seawv").attr("x", -20).attr("width", W + 40).attr("height", H);
    proj = d3.geoMercator().fitExtent(
      [[70, 30], [W - 30, H - 44]],
      { type: "MultiPoint", coordinates: [[34.27, 29.49], [35.9, 33.33]] }
    );
    const path = d3.geoPath(proj);
    svg.select(".land").attr("d", geo.land && path(geo.land));
    svg.select(".nb").attr("d", geo.neighbors && path(geo.neighbors));
    const line = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.5));
    const lakes = LAKES.map((l) => line(l.map((c) => proj!(c)!))).join(" ");
    svg.select(".lakes").attr("d", lakes);
    svg.select(".lakeclip").attr("d", lakes).attr("transform", T.toString());
    svg.select(".lakewv").attr("x", -20).attr("width", W + 40).attr("height", H);
    zoom.scaleExtent([1, scaleAt(MAX_ZOOM)]).translateExtent([[-W * 0.3, -H * 0.3], [W * 1.3, H * 1.3]]).extent([[0, 0], [W, H]]);

    const deco = svg.select<SVGGElement>(".deco");
    deco.selectAll("*").remove();
    for (const boat of BOATS) {
      const pos = deco.append("g").attr("class", "sp").datum(boat) as unknown as d3.Selection<SVGGElement, unknown, null, undefined>;
      const anim = pos.append("g").attr("class", "sea-boat");
      const art = anim
        .append("g")
        .attr("transform", boat.flip ? "scale(-1,1)" : null)
        .append("g")
        .attr("class", "bob")
        .attr("filter", "url(#fs-ink)");
      art.append("path").attr("d", "M-16 0 L16 0 L10 8 L-10 8 Z").attr("fill", boat.c).attr("stroke", ink).attr("stroke-width", 1.2);
      art.append("path").attr("d", "M0 0 V-22 L13 -4 Z").attr("fill", "#faf8f3").attr("stroke", ink).attr("stroke-width", 1.2);
      art.append("rect").attr("x", -20).attr("y", -26).attr("width", 40).attr("height", 38).attr("fill", "transparent");
      anim.on("click", function (ev: MouseEvent) {
        ev.stopPropagation();
        sailBoat(this, boat.flip, pos);
      });
    }
    const compass = deco.append("g").attr("transform", `translate(${W - 46},${H - 80})`).attr("filter", "url(#fs-ink)");
    compass.append("circle").attr("r", 20).attr("fill", "rgba(250,248,240,.75)").attr("stroke", ink).attr("stroke-width", 1.2);
    compass.append("path").attr("d", "M0 -16 L5 0 L0 16 L-5 0 Z").attr("fill", "none").attr("stroke", ink).attr("stroke-width", 1.2);
    compass.append("path").attr("d", "M0 -16 L5 0 L-5 0 Z").attr("fill", "#c9552b");
    compass.append("text").attr("class", "f-amatic").attr("y", -25).attr("text-anchor", "middle").attr("font-weight", 700).attr("font-size", 19).attr("fill", ink).text("צפון");

    if (!resized) return paint();
    svg.interrupt();
    let next = d3.zoomIdentity;
    if (kept) {
      const [x, y] = proj(kept.ll)!;
      next = next.translate(W / 2, H / 2).scale(clamp(scaleAt(kept.z), 1, scaleAt(MAX_ZOOM))).translate(-x, -y);
    }
    zoom.transform(svg, next);
  }

  // OpenStreetMap streets under the pins, only from city zoom and up
  function paintTiles() {
    if (!proj || disposed) return;
    const opacity = clamp(level() - TILE_ZOOM, 0, 1);
    // while flying, load the tiles of the destination and not of every level on the way
    const goal = target ?? T;
    const wanted = level(goal.k) > TILE_ZOOM;
    const z = clamp(Math.round(level(goal.k)), 0, 19);
    const need = new Set<string>();
    if (wanted) {
      const g = tileGrid(proj, goal, z);
      const last = 2 ** z - 1;
      const range = (from: number, length: number) =>
        d3.range(clamp(Math.floor(-from / g.size), 0, last), clamp(Math.floor((length - from) / g.size), 0, last) + 1);
      for (const x of range(g.x, W)) {
        for (const y of range(g.y, H)) {
          const key = `${z}/${x}/${y}`;
          need.add(key);
          if (!tiles.has(key)) tiles.set(key, { key, z, x, y, done: false });
        }
      }
    }
    // tiles of the previous level stay underneath until the new ones have arrived
    const keepOld = opacity > 0 && (!wanted || target !== null || [...need].some((key) => !tiles.get(key)!.done));
    for (const [key, t] of tiles) {
      if (!need.has(key) && !(keepOld && t.done && (t.z !== z || target))) tiles.delete(key);
    }
    // edges are snapped to device pixels, so neighbours share them with no hairline
    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const settle = (t: Tile) => {
      t.done = true;
      paintTiles();
    };
    svg
      .select(".map-tiles")
      .attr("opacity", opacity)
      .selectAll<SVGImageElement, Tile>("image")
      .data([...tiles.values()].sort((a, b) => Number(a.z === z) - Number(b.z === z)), (t) => t.key)
      .join((enter) =>
        enter
          .append("image")
          .attr("preserveAspectRatio", "none")
          .on("load", (_e, t) => settle(t))
          .on("error", function (_e, t) {
            this.style.display = "none"; // the drawn map shows through
            settle(t);
          })
          .attr("href", (t) => `https://tile.openstreetmap.org/${t.key}.png`)
      )
      .each(function (t) {
        const g = tileGrid(proj!, T, t.z);
        const x = snap(g.x + t.x * g.size);
        const y = snap(g.y + t.y * g.size);
        this.setAttribute("x", String(x));
        this.setAttribute("y", String(y));
        this.setAttribute("width", String(snap(g.x + (t.x + 1) * g.size) - x));
        this.setAttribute("height", String(snap(g.y + (t.y + 1) * g.size) - y));
      });
    credit.hidden = opacity === 0;
  }

  // group nearby points so markers never overlap: whole cities collapse
  // into one tag when zoomed out, and split back into pins as you zoom in.
  // Items without a location join their city's tag only in the country view;
  // closer in they get a tag of their own, apart from the real pins.
  function clusters(country: boolean): Cluster[] {
    const { points } = getProps();
    const z = level();
    const units: Unit[] = [];
    for (const [, all] of d3.groups(points, (p) => p.city)) {
      const ps: Unit[] = [];
      for (const [, same] of d3.groups(all, (p) => `${p.exact}${p.ll}`)) {
        const [px, py] = proj!(same[0].ll)!;
        const x = T.applyX(px);
        const y = T.applyY(py);
        const base = { whole: false, approx: !same[0].exact };
        if (base.approx || same.length === 1 || z < FAN_ZOOM) {
          ps.push({ ...base, m: same, x, y, fan: [0, 0] });
          continue;
        }
        // zooming can't separate pins that share a point: small rows around it
        const cols = Math.ceil(Math.sqrt(same.length));
        const rows = Math.ceil(same.length / cols);
        same.forEach((p, i) => {
          const row = Math.floor(i / cols);
          const inRow = Math.min(cols, same.length - row * cols);
          const fan: [number, number] = [((i % cols) - (inRow - 1) / 2) * 25, (row - (rows - 1) / 2) * 33];
          ps.push({ ...base, m: [p], x: x + fan[0], y: y + fan[1], fan });
        });
      }
      const group = country ? ps : ps.filter((p) => !p.approx);
      const mid = group.length ? centroid(group) : null;
      if (mid && z < SPLIT_ZOOM && group.every((p) => Math.hypot(p.x - mid.x, p.y - mid.y) < 70)) {
        units.push({ ...mid, whole: true, fan: [0, 0] }, ...ps.filter((p) => !group.includes(p)));
      } else {
        units.push(...ps);
      }
    }
    const out: Cluster[] = [];
    units.sort((a, b) => b.m.length - a.m.length);
    for (const p of units) {
      if (p.used) continue;
      const g = [p];
      p.used = true;
      for (const q of units) {
        if (q.used || !(country || p.approx === q.approx)) continue;
        const cities = p.whole && q.whole && p.m.length > 1 && q.m.length > 1;
        const reach = cities ? (T.k < 2.5 ? 50 : 44) : 16;
        if (Math.hypot(p.x - q.x, p.y - q.y) < reach) {
          g.push(q);
          q.used = true;
        }
      }
      out.push(describe(g.length === 1 ? p : { ...centroid(g), whole: g.every((u) => u.whole), fan: [0, 0] }, country));
    }
    return out;
  }

  function centroid(g: Unit[]) {
    const m = g.flatMap((u) => u.m);
    return {
      m,
      x: d3.sum(g, (u) => u.x * u.m.length) / m.length,
      y: d3.sum(g, (u) => u.y * u.m.length) / m.length,
      approx: g.every((u) => u.approx),
    };
  }

  function describe(c: Unit, country: boolean): Cluster {
    const { cityLabels } = getProps();
    const n = c.m.length;
    const cities = d3.rollups(c.m, (v) => v.length, (i) => i.city).sort((a, b) => b[1] - a[1]).map((b) => b[0]);
    const alone = c.approx && !country;
    const named = alone || (n > 1 && c.whole && !(T.k < 2.5 && n < 4));
    const name = alone
      ? `${n === 1 ? "מוצר" : "מוצרים"} ללא מיקום מדויק`
      : (cities.length > 1 ? "סביבת " : "") + (cityLabels[cities[0]] ?? cities[0]);
    return {
      ...c,
      main: cities[0],
      cities,
      named,
      name,
      w: n === 1 && !c.approx ? 18 : named ? name.length * 8.6 + 44 : 32,
      key: c.m.map((i) => i.id).sort((a, b) => a - b).join("-") + (named ? "n" : "") + (alone ? "a" : ""),
      o: [0, 0],
    };
  }

  function describeForReader(c: Cluster) {
    if (c.m.length === 1) return c.m[0].tip;
    const { cityLabels } = getProps();
    const rough = c.m.filter((i) => !i.exact).length;
    const where = c.cities.map((city) => cityLabels[city] ?? city).join(", ");
    return `${countLabel(c.m.length)} · ${where}${rough ? ` · ${rough === c.m.length ? "" : `${rough} מהם `}ללא מיקום מדויק` : ""}`;
  }

  const markerOf = (id: number) =>
    svg.selectAll<SVGGElement, Cluster>("g.mk").filter((d) => d.m.some((i) => i.id === id)).node();

  function activate(d: Cluster) {
    tip.style.opacity = "0";
    const lls = d.m.map((i) => i.ll);
    const z = level();
    const splits = d.m.length > 1 && z < MAX_ZOOM - 0.01 && !(d.approx && z >= TILE_ZOOM);
    if (splits) focusPopup = false;
    if (splits) zoomTo(lls, d.approx ? { max: 13 } : { min: z + 1 });
    else if (d.m.length === 1 && z < 13) zoomTo(lls, { max: d.approx ? 13 : 16, popup: true });
    getProps().onMarkerClick(d.main, d.m, !splits);
  }

  function showTip(d: Cluster) {
    tip.textContent = describeForReader(d);
    const half = tip.offsetWidth / 2 + 6;
    tip.style.left = clamp(d.x + d.o[0], half, Math.max(half, W - half)) + "px";
    tip.style.top = d.y + (isTag(d) ? d.o[1] - 16 : -24) + "px";
    tip.style.opacity = "1";
  }

  function paint() {
    if (!proj || disposed) return;
    const { points, cityLabels, cityCenters, selectedCity, highlightId, popupIds, viewer } = getProps();
    const k = T.k;
    const country = level() < TILE_ZOOM;
    const streets = level() >= TILE_ZOOM + 0.5;
    paintTiles();
    svg.select(".deco").selectAll(".sp").attr("visibility", streets ? "hidden" : null);
    let cl = clusters(country);
    svg.selectAll<SVGGElement, (typeof BOATS)[number]>(".sp").attr("transform", (o) => {
      const p = proj!(o.ll)!;
      return `translate(${T.applyX(p[0])},${T.applyY(p[1])})`;
    });

    const offsets = (c: Cluster): [number, number][] => {
      const near: [number, number][] = [[0, -24], [0, 24], [c.w / 2 + 14, 0], [-c.w / 2 - 14, 0]];
      return c.approx && !country ? [...near, [0, -58], [0, 58], [0, -92], [0, 92]] : near;
    };
    const rectAt = (c: Cluster, o: [number, number]): Rect =>
      isTag(c) ? [c.x + o[0] - c.w / 2 - 3, c.y + o[1] - 18, c.w + 6, 36] : [c.x - 11, c.y - 26, 22, 30];

    // place each tag on a free side of its anchor; if none is free, fold it into its neighbor
    for (let guard = 0; guard < 200; guard++) {
      cl.sort((p, q) => Number(p.approx && !country) - Number(q.approx && !country) || q.m.length - p.m.length);
      const placed: { c: Cluster; r: Rect; a: Rect }[] = [];
      let merged = false;
      for (const c of cl) {
        const anchor: Rect = [c.x - 4, c.y - 4, 8, 8];
        const opts: [number, number][] = isTag(c) ? offsets(c) : [[0, 0]];
        const o = opts.find((o) => {
          const r = rectAt(c, o);
          // a real pin may stand right on the city center; the no-location tag just moves aside
          const covered = (p: { r: Rect }) => !(c.approx && !country) && overlaps(anchor, p.r);
          return !placed.some((p) => overlaps(r, p.r) || covered(p) || overlaps(r, p.a));
        });
        const r0 = rectAt(c, opts[0]);
        const host =
          !o &&
          placed
            .filter((p) => country || p.c.approx === c.approx)
            .find((p) => overlaps(r0, p.r) || overlaps(anchor, p.r) || overlaps(r0, p.a))?.c;
        if (!host) {
          c.o = o || opts[0];
          placed.push({ c, r: rectAt(c, c.o), a: anchor });
          continue;
        }
        const both = describe({ ...centroid([host, c]), whole: host.whole && c.whole, fan: [0, 0] }, country);
        cl = cl.filter((other) => other !== host && other !== c).concat(both);
        merged = true;
        break;
      }
      if (!merged) break;
    }
    // only what is in view, real pins drawn last so nothing hides them
    const shown = cl
      .filter((c) => overlaps(rectAt(c, c.o), [0, 0, W, H]))
      .sort((a, b) => Number(b.approx) - Number(a.approx));

    // the ~200 m the real address may be away from a selected pin
    const open = popupIds.length === 1 ? points.find((p) => p.id === popupIds[0]) : undefined;
    svg
      .select(".near")
      .selectAll("circle")
      .data(open?.exact ? [open.ll] : [])
      .join("circle")
      .attr("cx", (ll) => T.applyX(proj!(ll)![0]))
      .attr("cy", (ll) => T.applyY(proj!(ll)![1]))
      .attr("r", (ll) => (APPROX_RADIUS_M * proj!.scale() * k) / (6378137 * Math.cos((ll[1] * Math.PI) / 180)));

    svg
      .select(".me")
      .selectAll<SVGGElement, NonNullable<Props["viewer"]>>("g")
      .data(viewer ? [viewer] : [])
      .join((enter) => {
        const g = enter.append("g");
        g.append("circle").attr("class", "ring").attr("r", 15);
        g.append("circle").attr("class", "core").attr("r", 6.5);
        g.append("text").attr("class", "f-amatic halo").attr("y", 32).attr("text-anchor", "middle").attr("font-weight", 700).attr("font-size", 21);
        return g;
      })
      .attr("transform", (v) => {
        const [x, y] = proj!(v.ll)!;
        return `translate(${T.applyX(x)},${T.applyY(y)})`;
      })
      .select("text")
      .text((v) => v.label);

    // a focused marker may be replaced below (regrouped); its successor takes the focus
    const active = document.activeElement;
    const focused = active?.classList.contains("mk") && svgEl.contains(active) ? (d3.select(active).datum() as Cluster).m[0].id : null;

    svg
      .select(".marks")
      .selectAll<SVGGElement, Cluster>("g.mk")
      .data(shown, (d) => `${d.key}@${d.o}@${d.fan}`)
      .join((enter) => {
        const g = enter.append("g").attr("class", "mk").attr("tabindex", 0).attr("role", "button");
        g.each(function (d) {
          const [fx, fy] = d.fan;
          if (fx || fy) d3.select(this).append("line").attr("x2", -fx).attr("y2", -fy).attr("stroke", ink).attr("stroke-width", 1).attr("opacity", 0.5);
          const inner = d3.select(this).append("g").attr("class", "in");
          if (isTag(d)) {
            const w = d.w;
            const top = -15;
            const [ox, oy] = d.o;
            const ex = Math.sign(ox) * 14;
            const ey = oy - Math.sign(oy) * 15;
            inner.append("line").attr("x1", 0).attr("y1", 0).attr("x2", ex).attr("y2", ey).attr("stroke", ink).attr("stroke-width", 1.3);
            inner.append("circle").attr("r", 3).attr("fill", ink);
            inner.append("circle").attr("r", 14).attr("fill", "transparent");
            const tag = inner.append("g").attr("transform", `translate(${ox},${oy})`);
            tag.append("rect").attr("x", -w / 2 - 3).attr("y", top - 3).attr("width", w + 6).attr("height", 36).attr("fill", "transparent");
            tag.append("rect").attr("class", "body").attr("x", -w / 2).attr("y", top).attr("width", w).attr("height", 30).attr("rx", 4).attr("stroke-dasharray", d.approx ? "5 4" : null);
            const cx = d.named ? -w / 2 + 17 : 0;
            tag.append("text").attr("class", "num f-karantina").attr("x", cx).attr("y", top + 24).attr("text-anchor", "middle").attr("font-weight", 700).attr("font-size", 27).text(d.m.length);
            if (d.named) {
              tag.append("line").attr("class", "sep").attr("x1", -w / 2 + 34).attr("x2", -w / 2 + 34).attr("y1", top + 6).attr("y2", top + 24).attr("stroke-width", 1);
              tag.append("text").attr("class", "cn f-amatic").attr("x", w / 2 - 9).attr("y", top + 22).attr("text-anchor", "end").attr("font-weight", 700).attr("font-size", 23).text(d.name);
            }
          } else {
            const it = d.m[0];
            inner.append("circle").attr("r", 16).attr("cy", -12).attr("fill", "transparent");
            inner.append("ellipse").attr("rx", 4).attr("ry", 1.6).attr("fill", "rgba(42,42,32,.25)");
            inner
              .append("path")
              .attr("class", "body")
              .attr("d", "M0 0 C-1.5 -5 -7.5 -8.5 -7.5 -14.5 A7.5 7.5 0 1 1 7.5 -14.5 C7.5 -8.5 1.5 -5 0 0 Z")
              .attr("fill", it.color)
              .attr("stroke", ink)
              .attr("stroke-width", 1.3);
            inner.append("circle").attr("cy", -14.5).attr("r", 2.8).attr("fill", "#faf8f3").attr("stroke", ink).attr("stroke-width", 1);
            if (it.today) inner.append("circle").attr("cx", 6.5).attr("cy", -21).attr("r", 3.2).attr("fill", "#c9552b").attr("stroke", "#faf8f3").attr("stroke-width", 1.2);
          }
        });
        g.on("mouseenter focus", (_e, d) => showTip(d))
          .on("mouseleave blur", () => {
            tip.style.opacity = "0";
          })
          .on("click", (_e, d) => activate(d))
          .on("keydown", (e: KeyboardEvent, d) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            focusPopup = true;
            activate(d);
          });
        return g;
      })
      .attr("transform", (d) => `translate(${d.x},${d.y})`)
      .attr("aria-label", describeForReader)
      .each(function (d) {
        const g = d3.select(this);
        const hl = d.m.some((i) => i.id === highlightId || popupIds.includes(i.id));
        const sel = !d.approx && selectedCity !== null && d.cities.includes(selectedCity);
        if (isTag(d)) {
          g.select(".body").attr("fill", sel ? "#c9552b" : "#faf6ea").attr("stroke", hl ? "#c9552b" : ink).attr("stroke-width", hl ? 2.6 : 1.3);
          g.selectAll(".num,.cn").attr("fill", sel ? "#faf8f3" : ink);
          g.select(".sep").attr("stroke", sel ? "rgba(250,248,243,.5)" : "rgba(42,42,32,.3)");
        } else {
          g.select(".body").attr("stroke", hl ? "#c9552b" : ink).attr("stroke-width", hl ? 2.6 : 1.3);
          g.select(".in").attr("transform", hl ? "scale(1.25)" : null);
        }
      });

    if (focused !== null && !active!.isConnected) markerOf(focused)?.focus({ preventScroll: true });

    // labels go wherever there's still room after the markers; the street tiles bring their own
    const taken: Rect[] = shown.map((c) => rectAt(c, c.o));
    const claim = (x: number, y: number, w: number, h: number) => {
      const r: Rect = [x, y, w, h];
      if (x < 0 || x + w > W || y < 0 || y + h > H || taken.some((b) => overlaps(r, b))) return false;
      taken.push(r);
      return true;
    };
    if (viewer) {
      const [x, y] = proj(viewer.ll)!;
      const w = viewer.label.length * 9;
      const fits = claim(T.applyX(x) - w / 2, T.applyY(y) + 15, w, 24);
      svg.select(".me text").style("display", fits ? "inline" : "none");
    }
    const labels: Label[] = [];
    svg.selectAll<SVGGElement, (typeof BOATS)[number]>(".sp").style("display", (o) => {
      const p = proj!(o.ll)!;
      const x = T.applyX(p[0]);
      const y = T.applyY(p[1]);
      return taken.some((r) => overlaps([x - 22, y - 28, 44, 40], r)) ? "none" : null;
    });
    if (k >= 2.5 && !streets) {
      const tagged = new Set(cl.filter((c) => c.named).flatMap((c) => c.cities));
      const cityGroups = d3
        .groups(points, (i) => i.city)
        .filter(([c, its]) => !tagged.has(c) && (its.length > 1 || k >= 8))
        .sort((a, b) => b[1].length - a[1].length);
      for (const [c] of cityGroups) {
        const center = cityCenters[c];
        if (!center) continue;
        const [px, py] = proj(center)!;
        const cx = T.applyX(px);
        const cy = T.applyY(py);
        const label = cityLabels[c] ?? c;
        const w = label.length * 12 + 10;
        for (const [ox, oy] of [[0, 0], [0, -46], [0, 46], [w / 2 + 40, 0], [-w / 2 - 40, 0]]) {
          if (claim(cx + ox - w / 2, cy + oy - 16, w, 32)) {
            labels.push({ k: "c" + c, x: cx + ox, y: cy + oy + 11, fs: 34, sel: c === selectedCity, t: label });
            break;
          }
        }
      }
    }
    for (const [name, ll] of streets ? [] : NEIGHBORS) {
      const [x, y] = proj(ll)!;
      const sx = T.applyX(x);
      const sy = T.applyY(y);
      const w = name.length * 12;
      if (claim(sx - w / 2, sy - 20, w, 24)) labels.push({ k: "nb" + name, x: sx, y: sy, fs: 24, nb: true, t: name });
    }
    const [seaPx, seaPy] = proj([34.3, 32.55])!;
    const seaX = T.applyX(seaPx);
    const seaY = T.applyY(seaPy);
    if (k < 3 && claim(seaX - 60, seaY - 30, 120, 36)) {
      labels.push({ k: "sea", x: Math.max(70, seaX), y: seaY, fs: Math.max(28, Math.min(40, H / 18)), sea: true, t: "הים התיכון" });
    }
    svg
      .select(".labels")
      .selectAll<SVGTextElement, Label>("text")
      .data(labels, (d) => d.k)
      .join("text")
      .attr("class", (d) => (d.nb || d.sea ? "f-amatic" : "f-amatic halo"))
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .attr("text-anchor", "middle")
      .attr("font-weight", 700)
      .attr("font-size", (d) => d.fs)
      .attr("fill", (d) => (d.sea ? "rgba(42,74,52,.75)" : d.nb ? "rgba(42,42,32,.4)" : d.sel ? "#c9552b" : ink))
      .attr("transform", (d) => (d.sea ? `rotate(-8 ${d.x} ${d.y})` : null))
      .text((d) => d.t);

    placePopup(shown);
  }

  // above the marker when there is room, else below, always fully inside the map
  function placePopup(shown: Cluster[]) {
    const { points, popupIds } = getProps();
    const point = points.find((p) => p.id === popupIds[0]);
    pop.style.display = point ? "block" : "none";
    if (!point) return;
    const marker = shown.find((c) => c.m.some((i) => i.id === point.id));
    const [px, py] = proj!(point.ll)!;
    const tag = marker && isTag(marker);
    const x = marker ? marker.x + marker.o[0] : T.applyX(px);
    const y = marker ? marker.y + marker.o[1] : T.applyY(py);
    // panned out of view, or still on the way there
    const away = x < 0 || x > W || y < 0 || y > H;
    pop.style.visibility = away ? "hidden" : "visible";
    pop.style.setProperty("--pop-max", `${H - 16}px`);
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const above = y - (tag ? 28 : 44) - h;
    const below = y + (tag ? 28 : 16);
    const side = above >= 8 ? "above" : below + h <= H - 8 ? "below" : "over";
    const left = clamp(x - w / 2, 8, Math.max(8, W - w - 8));
    pop.dataset.side = side;
    pop.style.left = left + "px";
    pop.style.top = (side === "below" ? below : Math.max(8, Math.min(above, H - h - 8))) + "px";
    pop.style.setProperty("--arrow-x", `${clamp(x - left, 14, w - 14)}px`);
    if (focusPopup && !away && !target) {
      focusPopup = false;
      pop.focus({ preventScroll: true });
    }
  }

  fetch("/map/israel.json")
    .then((r) => r.json())
    .catch(() => ({ land: null, neighbors: null })) // pins and streets work without the drawing
    .then((data) => {
      if (disposed) return;
      geo = data;
      layout(true);
    });
  const observer = new ResizeObserver(() => layout());
  observer.observe(wrap);

  return {
    paint,
    zoomTo,
    reset,
    destroy() {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("keydown", onKeyDown);
      svg.on(".zoom", null).interrupt();
    },
  };
}

export default function IllustratedMap(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const creditRef = useRef<HTMLAnchorElement>(null);
  const propsRef = useRef(props);
  const apiRef = useRef<MapApi | null>(null);

  useImperativeHandle(props.handleRef, () => ({
    zoomTo: (lls, options) => apiRef.current?.zoomTo(lls, options),
    reset: () => apiRef.current?.reset(),
  }));

  // props reach the d3 side through this ref on every render
  useEffect(() => {
    propsRef.current = props;
    apiRef.current?.paint();
  });

  useEffect(() => {
    const api = mountMap(wrapRef.current!, svgRef.current!, tipRef.current!, popRef.current!, creditRef.current!, () => propsRef.current);
    apiRef.current = api;
    return () => {
      api.destroy();
      apiRef.current = null;
    };
  }, []);

  return (
    <div ref={wrapRef} className={`illustrated-map relative overflow-clip bg-sand min-w-0 ${props.className ?? ""}`}>
      <svg
        ref={svgRef}
        role="group"
        aria-label="מפת המוצרים"
        className="absolute inset-0 w-full h-full block touch-none"
        style={{ direction: "ltr" }}
      />
      <div ref={tipRef} className="map-tip" aria-hidden="true" />
      <div ref={popRef} className="map-pop" role="dialog" aria-label="פרטי מוצר" tabIndex={-1}>
        <div className="map-pop-body">{props.popup}</div>
        <button type="button" onClick={props.onClosePopup} aria-label="סגירה" className="map-pop-close">
          ×
        </button>
      </div>
      {props.children}
      <a
        ref={creditRef}
        hidden
        dir="ltr"
        className="map-credit"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
      >
        © OpenStreetMap contributors
      </a>
      <div className="map-zoom">
        <button type="button" className="zin" aria-label="התקרבות">+</button>
        <button type="button" className="zout" aria-label="התרחקות">−</button>
        <button type="button" className="zreset text-[15px]" aria-label="כל הארץ">⤢</button>
      </div>
    </div>
  );
}

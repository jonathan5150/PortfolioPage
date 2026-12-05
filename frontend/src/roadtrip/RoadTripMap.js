import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { decodePolyline, fullRoute, whatsHere } from './geo';
import { legPoints, routeKey } from './tripModel';

// The map behind the whole page (Leaflet). It draws the trip: a numbered pin
// for each destination, the driving route of each leg, small diamonds for
// stops along the way and dots for things to do at the selected destination.
// Tapping a pin or a route opens it in the panel; a long press (or right
// click) on the map offers to add that spot.

// Esri's free basemaps (no key; CARTO's now need one)
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const esri = (service, options = {}) =>
  L.tileLayer(`${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`, {
    maxZoom: 19,
    attribution: 'Tiles &copy; <a href="https://www.esri.com">Esri</a> &amp; contributors',
    ...options,
  });
// place names go in their own layer: over the map, under the routes
const TILES = {
  Dark: () =>
    L.layerGroup([
      esri('Canvas/World_Dark_Gray_Base', { maxNativeZoom: 16 }),
      esri('Canvas/World_Dark_Gray_Reference', { maxNativeZoom: 16, pane: 'rt-names' }),
    ]),
  Streets: () => esri('World_Street_Map'),
  Satellite: () => L.layerGroup([esri('World_Imagery'), esri('Reference/World_Boundaries_and_Places', { pane: 'rt-names' })]),
};
const TILE_KEY = 'roadtrip:tiles';

const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const pinIcon = (label, classes) =>
  L.divIcon({ className: '', html: `<div class="rt-pin ${classes}"><span>${esc(label)}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
const stopIcon = (selected) => L.divIcon({ className: '', html: `<div class="rt-stop${selected ? ' is-selected' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });
const todoIcon = (done) => L.divIcon({ className: '', html: `<div class="rt-todo${done ? ' is-done' : ''}"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] });

// the line a leg is drawn with: the full route, the trip's short copy of it,
// or a dashed straight line while there's no route yet
const legLine = (trip, index) => {
  const points = legPoints(trip, index);
  const key = routeKey(points);
  const full = fullRoute(key);
  if (full) return { line: full, routed: true };
  const route = trip.places[index].leg.route;
  if (route?.key === key && route.poly) return { line: decodePolyline(route.poly), routed: true };
  return { line: points, routed: false };
};

// ---------- destination names that don't overlap ----------
// Each destination's name sits beside its pin. Leaflet centres it on the pin
// (direction 'center') and this moves it with margins: to the right if that
// spot is free, else the left, above, below or a corner, avoiding the pins and
// the names already placed (the selected destination's first, then in trip
// order). If every spot overlaps something it takes the one that overlaps
// least. Run after drawing and after each zoom (panning moves everything
// together, so nothing changes then).
const PIN_R = 15; // half a pin (30px)
const LABEL_GAP = 4;
const overlap = (a, b) =>
  Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
const boxAt = (x, y, w, h) => ({ l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 });
const arrangeLabels = (map, pins) => {
  const items = pins
    .map((p) => ({ ...p, el: p.marker.getTooltip()?.getElement() }))
    .filter((p) => p.el && map.hasLayer(p.marker));
  if (!items.length) return;
  items.forEach((p) => {
    p.pt = map.latLngToContainerPoint(p.marker.getLatLng());
    p.w = p.el.offsetWidth;
    p.h = p.el.offsetHeight;
  });
  const taken = items.map((p) => boxAt(p.pt.x, p.pt.y, PIN_R * 2, PIN_R * 2));
  const order = [...items].sort((a, b) => b.priority - a.priority || a.index - b.index);
  order.forEach((p) => {
    const sideX = PIN_R + LABEL_GAP + p.w / 2;
    const sideY = PIN_R + LABEL_GAP + p.h / 2;
    const cornerX = PIN_R * 0.7 + p.w / 2;
    const cornerY = PIN_R * 0.7 + p.h / 2;
    const spots = [
      [sideX, 0],
      [-sideX, 0],
      [0, -sideY],
      [0, sideY],
      [cornerX, -cornerY],
      [-cornerX, -cornerY],
      [cornerX, cornerY],
      [-cornerX, cornerY],
    ];
    let best = null;
    spots.some(([dx, dy]) => {
      const box = boxAt(p.pt.x + dx, p.pt.y + dy, p.w, p.h);
      const hit = taken.reduce((sum, t) => sum + overlap(box, t), 0);
      if (!best || hit < best.hit) best = { dx, dy, box, hit };
      return hit === 0;
    });
    taken.push(best.box);
    p.el.style.marginLeft = `${Math.round(best.dx)}px`;
    p.el.style.marginTop = `${Math.round(best.dy)}px`;
  });
};

export default function RoadTripMap({ trip, selection, onSelect, addOptions, onAdd, fitRequest, getInsets, routesTick }) {
  const box = useRef(null);
  const mapRef = useRef(null);
  const layers = useRef(null);
  const placePins = useRef([]); // { marker, index, priority } for arrangeLabels
  const latest = useRef({});
  latest.current = { onSelect, addOptions, onAdd, getInsets, trip };

  // what the map shows of the trip (typing a note doesn't redraw it)
  const geoKey = useMemo(
    () =>
      trip
        ? JSON.stringify(
            trip.places.map((p) => [
              p.id, p.name, p.lat, p.lng, p.nights, p.leg.route?.key,
              p.leg.stops.map((s) => [s.name, s.lat, s.lng]),
              p.todos.map((t) => [t.text, t.lat, t.lng, t.done]),
            ]),
          )
        : '',
    [trip],
  );

  // ---------- the map, once ----------
  useEffect(() => {
    const map = L.map(box.current, {
      zoomControl: false,
      attributionControl: false,
      worldCopyJump: true,
      tapHold: true,
      zoomSnap: 0.25,
    }).setView([39.5, -97], 4);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.attribution({ position: 'bottomright', prefix: '<a href="https://leafletjs.com">Leaflet</a>' }).addTo(map);

    const names = map.createPane('rt-names');
    names.style.zIndex = 250;
    names.style.pointerEvents = 'none';
    const bases = {};
    Object.entries(TILES).forEach(([name, make]) => {
      bases[name] = make();
    });
    let chosen = 'Dark';
    try {
      chosen = bases[window.localStorage.getItem(TILE_KEY)] ? window.localStorage.getItem(TILE_KEY) : 'Dark';
    } catch {
      // storage blocked
    }
    bases[chosen].addTo(map);
    L.control.layers(bases, null, { position: 'topright' }).addTo(map);
    map.on('baselayerchange', (e) => {
      try {
        window.localStorage.setItem(TILE_KEY, e.name);
      } catch {
        // storage blocked
      }
    });

    layers.current = {
      routes: L.layerGroup().addTo(map),
      marks: L.layerGroup().addTo(map),
      renderer: L.canvas({ padding: 0.5, tolerance: 12 }),
    };

    // long press / right click: add this spot
    map.on('contextmenu', async (e) => {
      const { lat, lng } = e.latlng;
      const popup = L.popup({ className: 'rt-popup', closeButton: true, autoPanPadding: [20, 80] })
        .setLatLng(e.latlng)
        .setContent('<div class="rt-popup-body"><div class="rt-popup-title">Looking it up…</div></div>')
        .openOn(map);
      const hit = await whatsHere(lat, lng);
      if (!map.hasLayer(popup)) return;
      const body = document.createElement('div');
      body.className = 'rt-popup-body';
      body.innerHTML = `<div class="rt-popup-title">${esc(hit.name)}</div><div class="rt-popup-detail">${esc(hit.detail)}</div>`;
      (latest.current.addOptions?.() || []).forEach((option) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rt-popup-btn';
        button.textContent = option.label;
        button.addEventListener('click', () => {
          map.closePopup(popup);
          latest.current.onAdd?.(option.kind, hit);
        });
        body.appendChild(button);
      });
      popup.setContent(body);
    });

    mapRef.current = map;
    map.on('zoomend', () => arrangeLabels(map, placePins.current));
    // the page's height changes as a phone's address bar comes and goes
    const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resize.observe(box.current);
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---------- drawing the trip ----------
  const selKey = selection ? `${selection.type}:${selection.id}` : '';
  useEffect(() => {
    const map = mapRef.current;
    const { trip } = latest.current;
    if (!map || !trip) return;
    const { routes, marks, renderer } = layers.current;
    routes.clearLayers();
    marks.clearLayers();
    const select = (sel) => latest.current.onSelect?.(sel);

    trip.places.forEach((place, i) => {
      if (i === 0) return;
      const selected = selection?.type === 'leg' && selection.id === place.id;
      const { line, routed } = legLine(trip, i);
      const casing = L.polyline(line, { renderer, color: '#0b0b0b', weight: selected ? 10 : 8, opacity: 0.7, interactive: false });
      const main = L.polyline(line, {
        renderer,
        color: selected ? '#f5d16b' : '#e63946',
        weight: selected ? 6 : 4,
        opacity: routed ? 0.95 : 0.7,
        dashArray: routed ? null : '6 9',
        lineCap: 'round',
      });
      main.on('click', (e) => {
        L.DomEvent.stop(e);
        select({ type: 'leg', id: place.id });
      });
      routes.addLayer(casing);
      routes.addLayer(main);

      place.leg.stops.forEach((stop) => {
        const m = L.marker([stop.lat, stop.lng], { icon: stopIcon(selected), zIndexOffset: 100 });
        m.bindTooltip(esc(stop.name), { direction: 'top', offset: [0, -6], className: 'rt-label', permanent: selected });
        m.on('click', () => select({ type: 'leg', id: place.id }));
        marks.addLayer(m);
      });
    });

    placePins.current = [];
    trip.places.forEach((place, i) => {
      const selected = selection?.type === 'place' && selection.id === place.id;
      const near = selection?.type === 'leg' && (selection.id === place.id || trip.places[i + 1]?.id === selection.id);
      const classes = [i === 0 ? 'is-start' : '', selected ? 'is-selected' : '', near ? 'is-near' : '', place.nights ? 'is-stay' : '']
        .filter(Boolean)
        .join(' ');
      const m = L.marker([place.lat, place.lng], { icon: pinIcon(i + 1, classes), zIndexOffset: selected ? 1000 : 500 });
      m.bindTooltip(esc(place.name), { direction: 'center', offset: [0, 0], className: 'rt-label rt-label-place', permanent: true });
      m.on('click', () => select({ type: 'place', id: place.id }));
      marks.addLayer(m);
      placePins.current.push({ marker: m, index: i, priority: selected || near ? 1 : 0 });

      if (selected) {
        place.todos.forEach((todo) => {
          if (!Number.isFinite(todo.lat)) return;
          const t = L.marker([todo.lat, todo.lng], { icon: todoIcon(todo.done), zIndexOffset: 800 });
          t.bindTooltip(esc(todo.text), { direction: 'top', offset: [0, -5], className: 'rt-label', permanent: true });
          marks.addLayer(t);
        });
      }
    });
    arrangeLabels(map, placePins.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoKey, selKey, routesTick]);

  // ---------- moving the view ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !trip || !fitRequest) return;
    const points = [];
    const { kind } = fitRequest;
    let maxZoom = 12;
    if (kind === 'point') {
      points.push([fitRequest.lat, fitRequest.lng]);
      maxZoom = 14;
    } else if (kind === 'place') {
      const place = trip.places.find((p) => p.id === fitRequest.id);
      if (place) {
        points.push([place.lat, place.lng]);
        place.todos.forEach((t) => Number.isFinite(t.lat) && points.push([t.lat, t.lng]));
        maxZoom = place.todos.some((t) => Number.isFinite(t.lat)) ? 14 : 11;
      }
    } else if (kind === 'leg') {
      const index = trip.places.findIndex((p) => p.id === fitRequest.id);
      if (index > 0) points.push(...legLine(trip, index).line);
    } else {
      trip.places.forEach((p) => {
        points.push([p.lat, p.lng]);
        p.leg.stops.forEach((s) => points.push([s.lat, s.lng]));
      });
      maxZoom = 10;
    }
    if (!points.length) return;
    const inset = latest.current.getInsets?.() || { top: 0, left: 0, right: 0, bottom: 0 };
    const pad = 36;
    map.flyToBounds(L.latLngBounds(points), {
      paddingTopLeft: [inset.left + pad, inset.top + pad],
      paddingBottomRight: [inset.right + pad, inset.bottom + pad],
      maxZoom,
      duration: fitRequest.instant ? 0 : 0.7,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequest]);

  return <div className="rt-map" ref={box} />;
}

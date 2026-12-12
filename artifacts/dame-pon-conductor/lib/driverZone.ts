// "Dónde recibir viajes" for the driver, anchored to a fixed home zone:
//  * Zona municipal (X km) · Municipio y pueblos limítrofes (X km) · Toda la isla.
//  * Out-of-zone requests can still be shown (flagged) when the driver opts in,
//    so a well-paid trip to another town is never hidden.
//  * After finishing outside the zone the driver chooses: return to the zone
//    (only trips that bring them back, plus their zone) or stay and work there
//    (the zone moves to where they are).

export type ZoneMode = 'municipio' | 'limitrofes' | 'isla';
export interface ZoneAnchor { latitude: number; longitude: number; label: string }
export interface DriverZone {
  mode: ZoneMode;
  km: { municipio: number; limitrofes: number };
  anchor: ZoneAnchor | null;
  outOfZoneAlerts: boolean;
  returning: boolean;
}
export const ZONE_KEY = 'pahora.driver.zone.v2';
export const KM_CHOICES = { municipio: [5, 8, 10, 15], limitrofes: [15, 20, 25, 35, 45] } as const;
export const DEFAULT_ZONE: DriverZone = { mode: 'municipio', km: { municipio: 10, limitrofes: 25 }, anchor: null, outOfZoneAlerts: true, returning: false };

type Point = { latitude: number; longitude: number };
export const kmBetween = (a: Point, b: Point) => {
  const r = (d: number) => d * Math.PI / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const valid = (p: { latitude?: unknown; longitude?: unknown } | null | undefined): p is Point =>
  !!p && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude));
const pt = (lat: unknown, lng: unknown) => ({ latitude: Number(lat), longitude: Number(lng) });

export const zoneRadiusKm = (zone: DriverZone) => zone.mode === 'isla' ? Infinity : zone.km[zone.mode];
export function isInsideZone(zone: DriverZone, point: Point | null | undefined): boolean {
  if (zone.mode === 'isla' || !zone.anchor || !valid(point)) return true;
  return kmBetween(zone.anchor, point) <= zoneRadiusKm(zone);
}

export function parseZone(raw: string | null): DriverZone {
  try {
    const value = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return DEFAULT_ZONE;
    const mode: ZoneMode = ['municipio', 'limitrofes', 'isla'].includes(value.mode) ? value.mode : DEFAULT_ZONE.mode;
    const num = (v: unknown, fallback: number) => Number.isFinite(Number(v)) && Number(v) >= 1 && Number(v) <= 100 ? Number(v) : fallback;
    const anchor = valid(value.anchor) ? { ...pt(value.anchor.latitude, value.anchor.longitude), label: String(value.anchor.label ?? 'Mi zona').slice(0, 60) } : null;
    return { mode, km: { municipio: num(value.km?.municipio, 10), limitrofes: num(value.km?.limitrofes, 25) }, anchor,
      outOfZoneAlerts: value.outOfZoneAlerts !== false, returning: value.returning === true };
  } catch { return DEFAULT_ZONE; }
}

export type ZoneTag = 'zone' | 'outside' | 'homeward';
export interface ClassifiedTrip<T> { trip: T; km: number | null; tag: ZoneTag; outsideKm: number | null }

/** Which requests the driver sees, nearest first; in-zone before out-of-zone. */
export function classifyTrips<T extends { pickup_lat?: unknown; pickup_lng?: unknown; dropoff_lat?: unknown; dropoff_lng?: unknown }>(
  trips: T[], zone: DriverZone, driver: Point | null,
): ClassifiedTrip<T>[] {
  const away = zone.returning && !!driver && !isInsideZone(zone, driver);
  const list: ClassifiedTrip<T>[] = [];
  for (const trip of trips) {
    const pickup = pt(trip.pickup_lat, trip.pickup_lng), dropoff = pt(trip.dropoff_lat, trip.dropoff_lng);
    const km = driver && valid(pickup) ? kmBetween(driver, pickup) : null;
    const pickupIn = isInsideZone(zone, pickup);
    let tag: ZoneTag | null = null;
    if (away) {
      // Heading home: trips that end in the zone, picked up reasonably near.
      if (isInsideZone(zone, dropoff) && (km == null || km <= 15)) tag = 'homeward';
      else if (pickupIn) tag = 'zone';
      else if (zone.outOfZoneAlerts) tag = 'outside';
    } else if (pickupIn) tag = 'zone';
    else if (zone.outOfZoneAlerts) tag = 'outside';
    if (!tag) continue;
    const outsideKm = tag === 'outside' && zone.anchor && valid(pickup) ? Math.max(0, kmBetween(zone.anchor, pickup) - zoneRadiusKm(zone)) : null;
    list.push({ trip, km, tag, outsideKm });
  }
  const rank = (tag: ZoneTag) => tag === 'outside' ? 1 : 0;
  return list.sort((a, b) => rank(a.tag) - rank(b.tag) || (a.km ?? 1e9) - (b.km ?? 1e9));
}

/** After a completed trip: ask only if it ended outside the zone. */
export function needsZoneDecision(zone: DriverZone, dropoff: Point | null | undefined): boolean {
  return zone.mode !== 'isla' && !!zone.anchor && valid(dropoff) && !isInsideZone(zone, dropoff);
}

import { createMapTransport, isPuertoRicoPoint, PHOTON_URL, PR_BBOX, RouteError } from './roadRouting';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const [W,S,E,N] = PR_BBOX.split(',');
export interface AddressResult { latitude: number; longitude: number; address: string }
export function photonAddresses(json: any): AddressResult[] {
  if (!Array.isArray(json?.features)) throw new RouteError('unavailable');
  const found = new Map<string,AddressResult>();
  for (const feature of json.features) {
    const p = feature?.properties;
    const xy = feature?.geometry?.coordinates;
    if (!p || feature.geometry.type !== 'Point' || !Array.isArray(xy)
      || !isPuertoRicoPoint({longitude:xy[0],latitude:xy[1]})) continue;
    // A municipality centroid is not a confirmed pickup/dropoff address.
    if (p.osm_key==='boundary' || (p.osm_key==='place' && !['house','isolated_dwelling'].includes(p.osm_value))) continue;
    if (['city','town','village','state','county','country','municipality','suburb','district',
      'administrative','postcode','postal_code','island','hamlet','locality','neighbourhood'].includes(p.osm_value)) continue;
    const street = [p.housenumber,p.street].filter(Boolean).join(' ');
    const address = [...new Set([p.name,street,p.city ?? p.town ?? p.district,p.postcode,'Puerto Rico']
      .filter((v): v is string => typeof v === 'string' && !!v.trim()))].join(', ');
    if (!p.name && !street) continue;
    const result = {longitude:xy[0],latitude:xy[1],address};
    found.set(`${address}:${xy[0]}:${xy[1]}`,result);
  }
  return [...found.values()];
}
const AREA_TYPES = ['city','town','village','state','county','country','municipality','suburb','district',
  'administrative','postcode','postal_code','island','hamlet','locality','neighbourhood','quarter','region'];
/** Backup provider (OpenStreetMap Nominatim) used only when Photon is slow or down. */
export function nominatimAddresses(json: any): AddressResult[] {
  if (!Array.isArray(json)) throw new RouteError('unavailable');
  const found = new Map<string,AddressResult>();
  for (const item of json) {
    const latitude = Number(item?.lat), longitude = Number(item?.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !isPuertoRicoPoint({latitude,longitude})) continue;
    if (item.category==='boundary' || item.addresstype && AREA_TYPES.includes(item.addresstype)
      || (item.category==='place' && !['house','isolated_dwelling'].includes(item.type))) continue;
    const a = item.address ?? {};
    const street = [a.house_number,a.road].filter(Boolean).join(' ');
    const address = [...new Set([item.name,street,a.city ?? a.town ?? a.village ?? a.municipality,a.postcode,'Puerto Rico']
      .filter((v): v is string => typeof v === 'string' && !!v.trim()))].join(', ');
    if (!item.name && !street) continue;
    found.set(`${address}:${longitude}:${latitude}`,{latitude,longitude,address});
  }
  return [...found.values()];
}
const nominatimUrl = (q: string) => `${NOMINATIM_URL}?q=${encodeURIComponent(q)}&format=jsonv2&addressdetails=1`
  + `&countrycodes=pr&limit=6&accept-language=es&bounded=1&viewbox=${W},${N},${E},${S}`;
export function createAddressSearch(transport = createMapTransport(fetch, 6_000), now = Date.now,
  backup: ((url: string, signal?: AbortSignal) => Promise<any>) | null = createMapTransport(fetch, 8_000)) {
  const cache = new Map<string,{at:number;results:AddressResult[]}>();
  return async (query: string, signal?: AbortSignal) => {
    if (signal?.aborted) throw new RouteError('cancelled');
    const trimmed = query.trim().normalize('NFC');
    if (trimmed.length<3) return [];
    if (trimmed.length>180) throw new RouteError('invalid_destination');
    const key = trimmed.toLocaleLowerCase('es-PR');
    const previous = cache.get(key);
    if (previous && now()-previous.at<5*60_000) return previous.results.map(v=>({...v}));
    let results: AddressResult[];
    try {
      const json = await transport(`${PHOTON_URL}?q=${encodeURIComponent(`${trimmed}, Puerto Rico`)}&limit=6&bbox=${PR_BBOX}`,signal);
      if (signal?.aborted) throw new RouteError('cancelled');
      results = photonAddresses(json);
    } catch (error) {
      if (signal?.aborted || !backup || !(error instanceof RouteError)
        || !['slow','unavailable','offline'].includes(error.code)) throw error;
      // Photon's free public server is often slow: ask the backup before giving up.
      const json = await backup(nominatimUrl(trimmed),signal);
      if (signal?.aborted) throw new RouteError('cancelled');
      results = nominatimAddresses(json);
    }
    cache.delete(key); cache.set(key,{at:now(),results});
    while(cache.size>32) cache.delete(cache.keys().next().value!);
    return results.map(v=>({...v}));
  };
}
export const searchAddresses = createAddressSearch();

/** Street address of a map point ("Fija el punto"). Photon first, Nominatim as backup. */
export function reverseAddressFromPhoton(json: any, point: { latitude: number; longitude: number }): string | null {
  const p = json?.features?.[0]?.properties;
  if (!p) return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const parts = [...new Set([street || p.name, p.city ?? p.town ?? p.district ?? p.county]
    .filter((v): v is string => typeof v === 'string' && !!v.trim()))];
  return parts.length ? `${parts.join(', ')}, PR` : null;
}
export function reverseAddressFromNominatim(json: any): string | null {
  const a = json?.address;
  if (!a) return null;
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const parts = [...new Set([street || json.name, a.city ?? a.town ?? a.village ?? a.municipality]
    .filter((v): v is string => typeof v === 'string' && !!v.trim()))];
  return parts.length ? `${parts.join(', ')}, PR` : null;
}
export function createReverseGeocoder(transport = createMapTransport(fetch, 6_000),
  backup: ((url: string, signal?: AbortSignal) => Promise<any>) | null = createMapTransport(fetch, 8_000)) {
  return async (point: { latitude: number; longitude: number }, signal?: AbortSignal): Promise<AddressResult> => {
    if (!isPuertoRicoPoint(point)) throw new RouteError('invalid_origin');
    const fallback = `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;
    let address: string | null = null;
    try {
      address = reverseAddressFromPhoton(await transport(
        `https://photon.komoot.io/reverse?lat=${point.latitude}&lon=${point.longitude}&limit=1&lang=default`, signal), point);
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    if (!address && backup) {
      try {
        address = reverseAddressFromNominatim(await backup(
          `https://nominatim.openstreetmap.org/reverse?lat=${point.latitude}&lon=${point.longitude}&format=jsonv2&accept-language=es&zoom=18`, signal));
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }
    return { latitude: point.latitude, longitude: point.longitude, address: address ?? fallback };
  };
}
export const reverseGeocode = createReverseGeocoder();

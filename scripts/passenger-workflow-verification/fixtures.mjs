// Synthetic local-only extension of the existing phase 4/5 fixture contracts.
// No real identities, credentials, fare approval, GPS, database or remote fetch.
import { initial as baseInitial, respond as baseRespond } from '../ui-verification/fixtures.mjs';
export { session, ids } from '../ui-verification/fixtures.mjs';
export function initial() {
  return { ...baseInitial(), authRole: 'pasajero', roadError: false, searchError: false,
    quoteInvalid: false, legacyLoseResponse: false, legacyReadErrors: 0, legacyResponseLost: false,
    lastRoad: null };
}
export async function respond(state, target, method, body, headers = {}) {
  const u = new URL(target, 'http://fixture.local'), p = u.pathname;
  const record = () => state.requests.push({ path: p, method, body });
  const ok = (data, status = 200) => ({ status, data });
  if (u.hostname.includes('photon')) {
    record();
    if (state.searchError) return ok({ error: 'Synthetic search outage' }, 599);
    const query = u.searchParams.get('q') ?? '';
    const which = /parque/i.test(query) ? 'Parque' : /(museo|destino|ponce)/i.test(query) ? 'Museo' : 'Plaza';
    const coordinates = which === 'Parque' ? [-66.094, 18.4598]
      : which === 'Museo' ? [-66.1001, 18.4621] : [-66.1057, 18.4655];
    return ok({ features: [{ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: {
      name: which === 'Plaza' ? 'Plaza Ficticia' : `${which} Ficticio`,
      street: 'Calle Prueba', housenumber: '10', city: 'San Juan', state: 'Puerto Rico',
      country: 'United States', countrycode: 'US', osm_key: 'amenity', osm_value: 'museum',
    } }] });
  }
  if (p.includes('/route/v1/')) {
    record();
    if (state.roadError) return ok({ error: 'Synthetic road outage' }, 599);
    const match = decodeURIComponent(p).match(/\/driving\/([^/]+)/);
    const ends = match?.[1].split(';').map(point => point.split(',').map(Number));
    if (!ends || ends.length !== 2 || ends.some(point => point.length !== 2 || point.some(n => !Number.isFinite(n)))) {
      return ok({ code: 'InvalidQuery' }, 400);
    }
    const [origin, destination] = ends;
    const coordinates = [origin, [(origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2 + .0001], destination];
    state.lastRoad = { origin, destination, coordinates };
    return ok({ code: 'Ok', waypoints: ends.map(location => ({ distance: 0, location })),
      routes: [{ distance: 2400, duration: 300, legs: [{ steps: [{ mode: 'driving' }] }],
        geometry: { type: 'LineString', coordinates } }] });
  }
  if (p === '/api/quotes') {
    const reply = await baseRespond(state, target, method, body, headers);
    if (state.quoteInvalid && reply.status === 200) return ok({ ...reply.data, totalCents: 'invalid' });
    return reply;
  }
  if (p === '/api/quotes/confirm') {
    const reply = await baseRespond(state, target, method, body, headers);
    const quote = state.quotes.find(item => item.id === body?.quoteId);
    const trip = state.trips.find(item => item.quote_id === quote?.id);
    if (quote && trip) Object.assign(trip, {
      pickup_lat: quote.origin.latitude, pickup_lng: quote.origin.longitude,
      dropoff_lat: quote.destination.latitude, dropoff_lng: quote.destination.longitude,
    });
    return reply;
  }
  if (p === '/rest/v1/trips' && method === 'POST') {
    if (body?.id && state.trips.some(trip => trip.id === body.id)) {
      record(); return ok({ code: '23505', message: 'Synthetic duplicate primary key' }, 409);
    }
    const reply = await baseRespond(state, target, method, body, headers);
    if (state.legacyLoseResponse) {
      state.legacyLoseResponse = false; state.legacyResponseLost = true;
      return ok({}, 599); // Server committed; only its response is lost.
    }
    return reply;
  }
  if (/\/rest\/v1\/(passenger_trips|trips)$/.test(p) && method === 'GET') {
    if (state.legacyResponseLost && state.legacyReadErrors > 0) {
      --state.legacyReadErrors; record(); return ok({ code: '08006', message: 'Synthetic read outage' }, 503);
    }
    const reply = await baseRespond(state, target, method, body, headers);
    const owner = u.searchParams.get('passenger_id')?.replace(/^eq\./, '');
    if (!owner) return reply;
    if (Array.isArray(reply.data)) return ok(reply.data.filter(trip => trip.passenger_id === owner));
    return ok(reply.data?.passenger_id === owner ? reply.data : null);
  }
  return baseRespond(state, target, method, body, headers);
}

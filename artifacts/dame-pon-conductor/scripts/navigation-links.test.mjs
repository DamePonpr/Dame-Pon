import test from 'node:test';
import assert from 'node:assert/strict';
import { navigationUrls } from '../lib/navigationLinks.ts';

test('enlaces de Waze y Google Maps con las coordenadas del destino', () => {
  const urls = navigationUrls({ latitude: 18.4268, longitude: -66.0607 });
  assert.equal(urls.waze, 'https://waze.com/ul?ll=18.4268%2C-66.0607&navigate=yes');
  assert.equal(urls.google, 'https://www.google.com/maps/dir/?api=1&destination=18.4268%2C-66.0607&travelmode=driving');
});

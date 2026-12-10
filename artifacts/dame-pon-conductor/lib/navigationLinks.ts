/** Universal links: they open the installed app, or the website if it isn't installed. */
export function navigationUrls(point: { latitude: number; longitude: number }) {
  const ll = `${point.latitude},${point.longitude}`;
  return {
    waze: `https://waze.com/ul?ll=${encodeURIComponent(ll)}&navigate=yes`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ll)}&travelmode=driving`,
  };
}

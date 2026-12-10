// Keeps the driver's GPS flowing while a trip is active and the driver is in
// Waze / Google Maps. Android runs it as a foreground service with a visible
// notification, which only needs the "while using the app" permission
// (expo-location skips the background-permission check when a foreground
// service is used). Locations are handed to DriverPresenceContext, which
// publishes them through the same presence session as the in-app watcher.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

export const TRIP_LOCATION_TASK = 'pahora-trip-location';

type Listener = (location: Location.LocationObject) => void;
const listeners = new Set<Listener>();

// Must run at module load (imported from app/_layout.tsx) so Android can
// deliver locations even when the task fires before any screen mounts.
if (!TaskManager.isTaskDefined(TRIP_LOCATION_TASK)) {
  TaskManager.defineTask(TRIP_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
    const latest = locations?.[locations.length - 1];
    if (!latest) return;
    for (const listener of listeners) {
      try { listener(latest); } catch { /* a failing listener must not stop the others */ }
    }
  });
}

export function onTripLocation(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function isRunning() {
  return Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK).catch(() => false);
}

export async function startTripLocationService() {
  if (await isRunning()) return;
  await Location.startLocationUpdatesAsync(TRIP_LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 5_000,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'Pa’Hora Conductor · viaje en curso',
      notificationBody: 'Compartiendo tu ubicación con el pasajero mientras dure el viaje.',
      notificationColor: '#0B1B2B',
      killServiceOnDestroy: true,
    },
  });
}

export async function stopTripLocationService() {
  if (await isRunning()) await Location.stopLocationUpdatesAsync(TRIP_LOCATION_TASK);
}

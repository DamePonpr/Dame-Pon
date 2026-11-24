import { useEffect, useState } from 'react';
import {
  getAvailableRideCategories,
  type RideAvailability,
} from '../lib/rideService';
import type { PassengerRideOption } from '../lib/passengerBooking';

export type RideAvailabilityViewStatus =
  | RideAvailability['status']
  | 'idle'
  | 'loading'
  | 'error'
  | 'stale';

const freshnessWindowMs = 30_000;
const clock = () => Date.now();

export function useRideAvailability(
  userId: string,
  origin: { latitude: number; longitude: number; address?: string } | null,
  destination: { latitude: number; longitude: number; address?: string } | null,
  active = true,
) {
  const key = JSON.stringify([
    userId,
    origin?.latitude, origin?.longitude, origin?.address,
    destination?.latitude, destination?.longitude, destination?.address,
    active,
  ]);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(clock());
  const [state, setState] = useState<{
    key: string;
    data: RideAvailability | null;
    error: string | null;
    loading: boolean;
  }>({ key: '', data: null, error: null, loading: false });

  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 5_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!active || !userId || !origin || !destination) {
      setState({ key, data: null, error: null, loading: false });
      return;
    }
    let current = true;
    setState({ key, data: null, error: null, loading: true });
    void getAvailableRideCategories(origin, destination).then((result) => {
      if (!current) return;
      setState({
        key,
        data: result.data,
        error: result.error,
        loading: false,
      });
    }).catch(() => {
      if (!current) return;
      setState({
        key,
        data: null,
        error: 'No se pudo consultar la disponibilidad. Revisa tu conexión e inténtalo de nuevo.',
        loading: false,
      });
    });
    return () => {
      current = false;
    };
  // The stable serialized key fences late responses after route edits.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const current = state.key === key ? state : null;
  const checkedAtMs = current?.data?.checkedAt ? Date.parse(current.data.checkedAt) : NaN;
  const availabilityCurrent = Number.isFinite(checkedAtMs)
    && checkedAtMs <= now
    && now - checkedAtMs < freshnessWindowMs;
  const stale = current?.data?.status === 'available' && !availabilityCurrent;
  const categories: PassengerRideOption[] = current?.data?.status === 'available' && availabilityCurrent
    ? current.data.categories.map((category) => ({
      id: category.vehicleType,
      vehicleType: category.vehicleType,
      minimumSeatCapacity: category.minimumSeatCapacity,
      maximumSeatCapacity: category.maximumSeatCapacity,
      availableVehicleCount: category.availableVehicleCount,
      checkedAt: current.data!.checkedAt!,
      enabled: true,
      availabilityVerified: true,
    }))
    : [];

  const status: RideAvailabilityViewStatus = !active || !origin || !destination
    ? 'idle'
    : !current
      ? 'loading'
      : current.loading
        ? 'loading'
        : current.error
          ? 'error'
          : stale
            ? 'stale'
            : current.data?.status ?? 'error';

  const messages: Record<RideAvailabilityViewStatus, string> = {
    idle: 'Confirma una ruta válida para consultar vehículos.',
    loading: 'Comprobando vehículos aprobados, activos y elegibles para esta ruta…',
    available: 'Disponibilidad verificada ahora. La unidad se confirma al asignarse; no hay ETA de recogida.',
    unavailable: 'No hay viajes disponibles para esta ruta y cobertura en este momento.',
    dispatch_disabled: 'La verificación de disponibilidad aún no está activa. No se mostrarán categorías ni se confirmará una solicitud.',
    geography_unavailable: 'La cobertura municipal oficial aún no está completa. No se pueden verificar opciones.',
    municipality_unverified: 'No se pudo ubicar con certeza uno de los extremos en un municipio. Ajusta el punto del mapa.',
    error: current?.error ?? 'No se pudo consultar la disponibilidad. Revisa tu conexión e inténtalo de nuevo.',
    stale: 'La disponibilidad venció. Actualízala antes de continuar.',
  };

  return {
    status,
    categories,
    checkedAt: current?.data?.checkedAt ?? null,
    message: messages[status],
    loading: status === 'loading',
    retry: () => setAttempt((value) => value + 1),
    isCurrent: status === 'available' && categories.length > 0,
  };
}

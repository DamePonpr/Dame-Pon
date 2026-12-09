import { useEffect, useState } from 'react';

import { estimateFare, loadFareConfig, ruleFor, type FareConfig, type FareEstimate } from '../lib/fareEstimate';
import type { VehicleType } from '../lib/rideService';

/** Price estimate for a road route, from the fare table in Supabase. */
export function useFareEstimate(
  distanceMeters: number | null | undefined,
  durationSeconds: number | null | undefined,
  vehicleType: VehicleType | null | undefined = 'sedan',
): { estimate: FareEstimate | null; loading: boolean; error: string | null } {
  const [config, setConfig] = useState<FareConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void loadFareConfig().then(result => {
      if (!alive) return;
      setConfig(result.data);
      setError(result.error);
      setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  const rule = ruleFor(config, vehicleType);
  const estimate = rule && distanceMeters != null && durationSeconds != null
    ? estimateFare(rule, config!.settings, distanceMeters, durationSeconds)
    : null;
  return { estimate, loading, error };
}

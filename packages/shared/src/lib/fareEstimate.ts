import { supabase } from './supabase';
import type { VehicleType } from './rideService';

export const METERS_PER_MILE = 1609.344;
export const BRAND_NAME = 'Pa’Hora';

/** Fare rule names in the database may still say "Dame Pon"; show the current brand. */
export function brandFareName(name: string) {
  return name.replace(/^Dame Pon/i, BRAND_NAME);
}

export interface FareRule {
  vehicleType: VehicleType;
  name: string;
  baseCents: number;
  perKmCents: number;
  perMinCents: number;
  minimumCents: number;
}

export interface FareSettings {
  platformCommissionPct: number;
  insuranceFeeCents: number;
  demandMultiplier: number;
  demandMultiplierCap: number;
}

export interface FareEstimate {
  vehicleType: VehicleType;
  name: string;
  miles: number;
  minutes: number;
  baseCents: number;
  distanceCents: number;
  timeCents: number;
  minimumApplied: boolean;
  demandMultiplier: number;
  rideCents: number;
  insuranceCents: number;
  totalCents: number;
  driverCents: number;
  platformCents: number;
  commissionPct: number;
}

const DEFAULT_SETTINGS: FareSettings = {
  platformCommissionPct: 30,
  insuranceFeeCents: 20,
  demandMultiplier: 1,
  demandMultiplierCap: 1.5,
};

const finiteNonNegative = (value: number) => Number.isFinite(value) && value >= 0;

/**
 * Estimated fare for a road route. The ride amount (base + distance + time,
 * never below the minimum, times the capped demand multiplier) is split between
 * driver and platform; the insurance fee goes entirely to the platform policy.
 */
export function estimateFare(
  rule: FareRule,
  settings: FareSettings,
  distanceMeters: number,
  durationSeconds: number,
): FareEstimate | null {
  if (!finiteNonNegative(distanceMeters) || !finiteNonNegative(durationSeconds)) return null;
  if (![rule.baseCents, rule.perKmCents, rule.perMinCents, rule.minimumCents].every(finiteNonNegative)) return null;
  const km = distanceMeters / 1000;
  const minutes = durationSeconds / 60;
  const baseCents = Math.round(rule.baseCents);
  const distanceCents = Math.round(rule.perKmCents * km);
  const timeCents = Math.round(rule.perMinCents * minutes);
  const subtotal = baseCents + distanceCents + timeCents;
  const minimumApplied = subtotal < rule.minimumCents;
  const cap = Math.max(1, settings.demandMultiplierCap);
  const demandMultiplier = Math.min(Math.max(1, settings.demandMultiplier), cap);
  const rideCents = Math.round(Math.max(subtotal, rule.minimumCents) * demandMultiplier);
  const insuranceCents = Math.max(0, Math.round(settings.insuranceFeeCents));
  const pct = Math.min(Math.max(settings.platformCommissionPct, 0), 100);
  const driverCents = Math.round(rideCents * (100 - pct) / 100);
  return {
    vehicleType: rule.vehicleType,
    name: rule.name,
    miles: distanceMeters / METERS_PER_MILE,
    minutes,
    baseCents,
    distanceCents,
    timeCents,
    minimumApplied,
    demandMultiplier,
    rideCents,
    insuranceCents,
    totalCents: rideCents + insuranceCents,
    driverCents,
    platformCents: rideCents - driverCents + insuranceCents,
    commissionPct: pct,
  };
}

/** Applies a server-fixed total (fare_estimate/fare_final) to a route estimate. */
export function withFixedTotal(estimate: FareEstimate, totalCents: number): FareEstimate {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) return estimate;
  const rideCents = Math.max(0, totalCents - estimate.insuranceCents);
  const driverCents = Math.round(rideCents * (100 - estimate.commissionPct) / 100);
  return { ...estimate, rideCents, totalCents, driverCents, platformCents: totalCents - driverCents };
}

export function formatUsd(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export interface FareConfig { rules: FareRule[]; settings: FareSettings }

let cachedConfig: { at: number; value: FareConfig } | null = null;

/** Global (all-municipality) active rules plus platform settings, cached for 5 minutes. */
export async function loadFareConfig(force = false): Promise<{ data: FareConfig | null; error: string | null }> {
  if (!force && cachedConfig && Date.now() - cachedConfig.at < 5 * 60_000) return { data: cachedConfig.value, error: null };
  const [rulesResult, settingsResult] = await Promise.all([
    supabase.from('fare_rules')
      .select('nombre,vehicle_type,base_cents,per_km_cents,per_min_cents,minimum_cents')
      .is('municipio_id', null)
      .eq('is_active', true),
    supabase.from('fare_settings')
      .select('platform_commission_pct,insurance_fee_cents,demand_multiplier,demand_multiplier_cap')
      .maybeSingle(),
  ]);
  if (rulesResult.error) return { data: null, error: 'No pudimos cargar las tarifas.' };
  const rules = (rulesResult.data ?? []).map((row): FareRule => ({
    vehicleType: row.vehicle_type as VehicleType,
    name: brandFareName(String(row.nombre ?? 'Dame Pon')),
    baseCents: Number(row.base_cents),
    perKmCents: Number(row.per_km_cents),
    perMinCents: Number(row.per_min_cents),
    minimumCents: Number(row.minimum_cents),
  }));
  const s = settingsResult.data;
  const settings: FareSettings = s ? {
    platformCommissionPct: Number(s.platform_commission_pct),
    insuranceFeeCents: Number(s.insurance_fee_cents),
    demandMultiplier: Number(s.demand_multiplier),
    demandMultiplierCap: Number(s.demand_multiplier_cap),
  } : DEFAULT_SETTINGS;
  const value = { rules, settings };
  cachedConfig = { at: Date.now(), value };
  return { data: value, error: null };
}

export function ruleFor(config: FareConfig | null, vehicleType: VehicleType | null | undefined) {
  if (!config) return null;
  return config.rules.find(rule => rule.vehicleType === (vehicleType ?? 'sedan'))
    ?? config.rules.find(rule => rule.vehicleType === 'sedan')
    ?? null;
}

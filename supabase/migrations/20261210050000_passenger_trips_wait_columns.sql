-- The passenger app reads its trips through this view; expose the waiting
-- charge columns added by 20261209130000_trip_wait_fee.sql.
create or replace view public.passenger_trips with (security_invoker = true) as
 select id, status, passenger_id, driver_id, pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng, fare_estimate, fare_final, distance_km,
    requested_at, accepted_at, started_at, completed_at, municipio, allow_cross_municipio,
    municipio_origen, municipio_destino, arrived_at, cancelled_at, cancelled_by, cancel_reason,
    payment_status, passenger_pin, wait_seconds, wait_fee_cents
   from public.trips
  where passenger_id = auth.uid();

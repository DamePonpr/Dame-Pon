import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Map as MapLibreMap,
  Marker,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type LngLat,
  type LngLatBounds,
} from '@maplibre/maplibre-react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useColors } from '../hooks/useColors';
import { isPuertoRicoPoint, type RoadRoute, type RoadPoint } from '../lib/roadRouting';

interface LiveRideMapProps {
  passengerLocation: Coordinate | null;
  driverLocation: Coordinate | null;
  pickupLocation: Coordinate | null;
  driverVehicleColor?: string | null;
  route?:RoadRoute|null;
  routePoints?:{origin:RoadPoint;destination:RoadPoint}|null;
  cameraBottomPadding?:number;
  onMapPress?: (point: RoadPoint) => void;
  /** Rounded positions of free drivers near the pickup (car icons). */
  nearbyCars?: Coordinate[];
  /** "Fija el punto": the map centers here and reports its center after each pan. */
  centerPicker?: { initial: Coordinate; onCenterChange: (point: RoadPoint) => void } | null;
}

interface Coordinate {
  latitude: number;
  longitude: number;
}

const OPENFREEMAP_LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright';
const OPENFREEMAP_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const PUERTO_RICO_CENTER: LngLat = [-66.5901, 18.2208];

function toLngLat(location: Coordinate): LngLat {
  return [location.longitude, location.latitude];
}

function getBounds(locations: Coordinate[]): LngLatBounds {
  const longitudes = locations.map(({ longitude }) => longitude);
  const latitudes = locations.map(({ latitude }) => latitude);
  const minLongitude = Math.min(...longitudes);
  const maxLongitude = Math.max(...longitudes);
  const minLatitude = Math.min(...latitudes);
  const maxLatitude = Math.max(...latitudes);
  const longitudePadding = Math.max((maxLongitude - minLongitude) * 0.15, 0.002);
  const latitudePadding = Math.max((maxLatitude - minLatitude) * 0.15, 0.002);
  return [
    minLongitude - longitudePadding,
    minLatitude - latitudePadding,
    maxLongitude + longitudePadding,
    maxLatitude + latitudePadding,
  ];
}

function calculateBearing(previous: Coordinate, current: Coordinate) {
  const latitude = (current.latitude * Math.PI) / 180;
  const longitudeDelta = ((current.longitude - previous.longitude) * Math.PI) / 180;
  const latitudeDelta = ((current.latitude - previous.latitude) * Math.PI) / 180;
  const bearing = (Math.atan2(
    Math.sin(longitudeDelta) * Math.cos(latitude),
    Math.cos((previous.latitude * Math.PI) / 180) * Math.sin(latitude)
      - Math.sin((previous.latitude * Math.PI) / 180) * Math.cos(latitude) * Math.cos(longitudeDelta),
  ) * 180) / Math.PI;
  return (bearing + 360) % 360;
}

export function LiveRideMap({ passengerLocation, driverLocation, pickupLocation, driverVehicleColor,route,routePoints,cameraBottomPadding=32,onMapPress,nearbyCars,centerPicker }: LiveRideMapProps) {
  const colors = useColors();
  const cameraRef = useRef<CameraRef>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [driverHeading, setDriverHeading] = useState(0);
  const previousDriverLocation = useRef<Coordinate | null>(null);
  const mapStyle = colors.isDark ? OPENFREEMAP_DARK_STYLE : OPENFREEMAP_LIGHT_STYLE;
  const validPassengerLocation = isPuertoRicoPoint(passengerLocation) ? passengerLocation : null;
  const validDriverLocation = isPuertoRicoPoint(driverLocation) ? driverLocation : null;
  const validPickupLocation = isPuertoRicoPoint(pickupLocation) ? pickupLocation : null;
  const locations = useMemo(
    () => [...[passengerLocation, driverLocation, pickupLocation,routePoints?.origin,routePoints?.destination].filter(
      (location): location is Coordinate => isPuertoRicoPoint(location),
    ),...(route?.coordinates.map(([longitude,latitude])=>({longitude,latitude}))??[])],
    [driverLocation, passengerLocation, pickupLocation,route,routePoints?.origin.latitude,routePoints?.origin.longitude,
      routePoints?.destination.latitude,routePoints?.destination.longitude],
  );
  const initialLocation = centerPicker?.initial ?? locations[0];
  const pickerActive = !!centerPicker;
  useEffect(() => {
    if (!mapReady || !centerPicker) return;
    cameraRef.current?.easeTo({ center: toLngLat(centerPicker.initial), zoom: 17, duration: 400 });
  // Recenter only when the starting point itself changes (e.g. "mi ubicación").
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, centerPicker?.initial.latitude, centerPicker?.initial.longitude]);

  useEffect(() => {
    if (validDriverLocation && previousDriverLocation.current) {
      const movedDistance = Math.abs(validDriverLocation.latitude - previousDriverLocation.current.latitude)
        + Math.abs(validDriverLocation.longitude - previousDriverLocation.current.longitude);
      if (movedDistance > 0.000001) setDriverHeading(calculateBearing(previousDriverLocation.current, validDriverLocation));
    }
    previousDriverLocation.current = validDriverLocation;
  }, [validDriverLocation]);

  useEffect(() => {
    if (!mapReady || locations.length === 0 || pickerActive) return;
    if (locations.length === 1) {
      cameraRef.current?.easeTo({
        center: toLngLat(locations[0]),
        zoom: 14,
        duration: 650,
      });
      return;
    }
    cameraRef.current?.fitBounds(getBounds(locations), {
      padding: { top: 32, right: 32, bottom: cameraBottomPadding, left: 32 },
      duration: 650,
    });
  }, [locations, mapReady,cameraBottomPadding,pickerActive]);

  const ornamentBottom = cameraBottomPadding > 32 ? cameraBottomPadding : 8;
  return (
    <View style={styles.container}>
      <MapLibreMap
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        // No MapLibre logo or (i) button (owner's request). The map data license
        // (OpenStreetMap / OpenFreeMap) still needs credit: a small text below.
        attribution={false}
        logo={false}
        compass={false}
        scaleBar={false}
        onDidFinishLoadingMap={() => {
          setMapError(false);
          setMapReady(true);
        }}
        onDidFailLoadingMap={() => setMapError(true)}
        onRegionDidChange={centerPicker ? (event) => {
          const [longitude, latitude] = event.nativeEvent.center;
          centerPicker.onCenterChange({ latitude, longitude });
        } : undefined}
        onPress={onMapPress ? (event) => {
          const [longitude, latitude] = event.nativeEvent.lngLat;
          onMapPress({ latitude, longitude });
        } : undefined}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: initialLocation ? toLngLat(initialLocation) : PUERTO_RICO_CENTER,
            zoom: initialLocation ? 14 : 8,
          }}
        />
        {route ? <GeoJSONSource id="road-route" data={{type:'Feature',properties:{},
          geometry:{type:'LineString',coordinates:route.coordinates}}}>
          <Layer id="road-route-line" type="line" paint={{'line-color':colors.primary,'line-width':5}}
            layout={{'line-join':'round','line-cap':'round'}}/>
        </GeoJSONSource> : null}
        {!pickerActive && routePoints && !validPickupLocation && isPuertoRicoPoint(routePoints.origin) ? <Marker id="route-origin" lngLat={toLngLat(routePoints.origin)}>
          <View style={[styles.pickupMarker,{backgroundColor:colors.primaryForeground,borderColor:colors.primary}]}><Text style={{color:colors.primary}}>A</Text></View>
        </Marker> : null}
        {!pickerActive && routePoints && isPuertoRicoPoint(routePoints.destination) ? <Marker id="route-destination" lngLat={toLngLat(routePoints.destination)}>
          <View style={[styles.pickupMarker,{backgroundColor:colors.primary,borderColor:colors.primaryForeground}]}><Text style={{color:colors.primaryForeground}}>B</Text></View>
        </Marker> : null}
        {!pickerActive ? (nearbyCars ?? []).filter(car => isPuertoRicoPoint(car)).map((car, index) => (
          <Marker key={`car-${index}`} id={`nearby-car-${index}`} lngLat={toLngLat(car)}>
            <View style={styles.nearbyCar}><MaterialCommunityIcons name="car-side" size={26} color="#FFFFFF" /></View>
          </Marker>
        )) : null}
        {!pickerActive && validPassengerLocation ? (
          <Marker
            id="passenger-location"
            lngLat={toLngLat(validPassengerLocation)}
          >
            <View style={[styles.marker, { backgroundColor: colors.primary, borderColor: colors.primaryForeground }]}>
              <View style={[styles.markerCore, { backgroundColor: colors.primaryForeground }]} />
            </View>
          </Marker>
        ) : null}
        {!pickerActive && !validPassengerLocation && validPickupLocation ? (
          <Marker
            id="pickup-location"
            lngLat={toLngLat(validPickupLocation)}
          >
            <View style={[styles.pickupMarker, { backgroundColor: colors.primaryForeground, borderColor: colors.primary }]}>
              <View style={[styles.pickupCore, { backgroundColor: colors.primary }]} />
            </View>
          </Marker>
        ) : null}
        {validDriverLocation ? (
          <Marker
            id="assigned-driver-location"
            lngLat={toLngLat(validDriverLocation)}
          >
            <View
              style={[
                styles.driverMarker,
                {
                  backgroundColor: driverVehicleColor || colors.primary,
                  borderColor: colors.primaryForeground,
                  transform: [{ rotate: `${driverHeading}deg` }],
                },
              ]}
            >
              <Text style={[styles.driverIcon, { color: colors.primaryForeground }]}>▰</Text>
            </View>
          </Marker>
        ) : null}
      </MapLibreMap>
      {pickerActive ? <View pointerEvents="none" style={styles.centerPinWrap}>
        <View style={[styles.centerPinHead, { backgroundColor: colors.foreground }]}><View style={[styles.centerPinDot, { backgroundColor: colors.background }]} /></View>
        <View style={[styles.centerPinStem, { backgroundColor: colors.foreground }]} />
      </View> : null}
      <Text pointerEvents="none" testID="map-credit" accessibilityLabel="Datos del mapa: OpenStreetMap y OpenFreeMap"
        style={[styles.credit, { bottom: ornamentBottom, color: colors.mutedForeground }]}>© OpenStreetMap · OpenFreeMap</Text>
      {mapError ? (
        <View style={[styles.statusOverlay, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.statusTitle, { color: colors.foreground }]}>Mapa temporalmente fuera de línea</Text>
          <Text style={[styles.statusText, { color: colors.mutedForeground }]}>
            Conservamos tu viaje activo. Revisa tu conexión para volver a ver las calles y las ubicaciones.
          </Text>
        </View>
      ) : null}
      {!mapReady && !mapError ? (
        <View style={[styles.loadingOverlay, { backgroundColor: colors.card }]}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>Cargando mapa…</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  credit: { position: 'absolute', right: 10, fontSize: 9, opacity: .7 },
  nearbyCar: { shadowColor: '#000', shadowOpacity: .5, shadowRadius: 3, elevation: 3 },
  centerPinWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingBottom: 58 },
  centerPinHead: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  centerPinDot: { width: 8, height: 8, borderRadius: 2 },
  centerPinStem: { width: 3, height: 26 },
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  marker: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 3,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  markerCore: {
    borderRadius: 5,
    height: 10,
    width: 10,
  },
  pickupMarker: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 2,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  pickupCore: {
    borderRadius: 4,
    height: 8,
    width: 8,
  },
  driverMarker: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 3,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  driverIcon: {
    fontSize: 20,
    fontWeight: '800',
  },
  statusOverlay: {
    alignSelf: 'center',
    borderRadius: 14,
    borderWidth: 1,
    bottom: 16,
    left: 16,
    padding: 12,
    position: 'absolute',
    right: 16,
  },
  statusTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 3,
  },
  statusText: {
    fontSize: 12,
    lineHeight: 17,
  },
  loadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    position: 'absolute',
    inset: 0,
  },
  loadingText: {
    fontSize: 12,
  },
});
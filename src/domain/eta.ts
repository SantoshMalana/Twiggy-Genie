import { settings } from "../settings";

export interface Point {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

/** Straight-line distance between two points on Earth (haversine formula). */
export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: Point, to: Point): number {
  return ((distanceKm(from, to) * settings.eta.roadFactor) / settings.eta.speedKmh) * 60;
}

/**
 * The kitchen cooks dishes at the same time, so the slowest dish sets the prep
 * time. We round up, because arriving late is worse than arriving early.
 */
export function etaMinutes(prepMinutes: number[], restaurant: Point, user: Point): number {
  return Math.ceil(Math.max(0, ...prepMinutes) + travelMinutes(restaurant, user));
}

/** Average position of a list of places. Used for users who give no address. */
export function centreOf(places: Point[]): Point {
  if (places.length === 0) throw new Error("Cannot find the centre of no places");
  return {
    lat: places.reduce((sum, p) => sum + p.lat, 0) / places.length,
    lng: places.reduce((sum, p) => sum + p.lng, 0) / places.length,
  };
}

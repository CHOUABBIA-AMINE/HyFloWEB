import type { Position } from 'geojson';
import type { LngLatBoundsLike } from 'maplibre-gl';

type Region = [west: number, south: number, east: number, north: number];

const defaultRegion: Region = [-20, 14, 36, 49];
const latitudeLimit = 85.05112878;
const maxViewportDimension = 4096;
export const regionalMaxZoom = 18;

function mercatorY(latitude: number) {
  const radians = latitude * Math.PI / 180;
  return Math.asinh(Math.tan(radians));
}

function minimumZoom(region: Region, width: number, height: number) {
  const [west, south, east, north] = region;
  const worldWidth = (east - west) / 360;
  const worldHeight = (mercatorY(north) - mercatorY(south)) / (2 * Math.PI);
  return Math.max(2, Math.log2(Math.max(width / worldWidth, height / worldHeight) / 512));
}

export function parseMapRegion(raw: string | undefined): { region: Region; invalid: boolean } {
  if (raw === undefined) return { region: defaultRegion, invalid: false };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { region: defaultRegion, invalid: true };
  }
  if (Array.isArray(value) && value.length === 4
      && value.every(item => typeof item === 'number' && Number.isFinite(item))) {
    const region = value as Region;
    const [west, south, east, north] = region;
    if (west >= -180 && east <= 180 && west < east && south >= -latitudeLimit
        && north <= latitudeLimit && south < north
        && minimumZoom(region, maxViewportDimension, maxViewportDimension) <= regionalMaxZoom) {
      return { region, invalid: false };
    }
  }
  return { region: defaultRegion, invalid: true };
}

const { region, invalid } = parseMapRegion(import.meta.env?.VITE_HYFLO_MAP_REGION);
const [west, south, east, north] = region;
const southY = mercatorY(south);
const northY = mercatorY(north);
const latitudeAtY = (y: number) => Math.atan(Math.sinh(y)) * 180 / Math.PI;

export const mapRegionInvalid = invalid;
export const regionalBounds: LngLatBoundsLike = region;
export const regionalCenter: [number, number] = [(west + east) / 2, latitudeAtY((southY + northY) / 2)];
export const regionalMinimumZoom = (width: number, height: number) =>
  Math.min(regionalMaxZoom, minimumZoom(region, width, height));

export function inMapRegion([lon, lat]: Position) {
  return lon >= west && lon <= east && lat >= south && lat <= north;
}

// Clip projected line segments only for camera fitting. The rendered geometry retains its original endpoints.
export function regionalLinePositions(positions: Position[]): Position[] {
  if (positions.every(inMapRegion)) return positions;
  const fit: Position[] = [];
  for (let i = 1; i < positions.length; i++) {
    const [x1, lat1] = positions[i - 1];
    const [x2, lat2] = positions[i];
    const y1 = mercatorY(lat1);
    const dx = x2 - x1;
    const dy = mercatorY(lat2) - y1;
    let start = 0;
    let end = 1;
    for (const [direction, distance] of [[-dx, x1 - west], [dx, east - x1], [-dy, y1 - southY], [dy, northY - y1]]) {
      if (direction < 0) start = Math.max(start, distance / direction);
      else if (direction > 0) end = Math.min(end, distance / direction);
      else if (distance < 0) { start = 1; end = 0; break; }
    }
    if (start <= end) {
      for (const ratio of [start, end]) {
        fit.push([Math.max(west, Math.min(east, x1 + ratio * dx)),
          Math.max(south, Math.min(north, latitudeAtY(y1 + ratio * dy)))]);
      }
    }
  }
  return fit;
}

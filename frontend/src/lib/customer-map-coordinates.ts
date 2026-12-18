/** API map coordinates must be finite numbers within geographic bounds. Zero is valid. */
export function validCustomerCoordinates(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

/** Older detail endpoints may send decimal strings; never coerce blanks or booleans to zero. */
export function parseCustomerCoordinates(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const number = (value: unknown): number | null => {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string' || !/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(value.trim())) return null;
    return Number(value);
  };
  const a = number(lat), b = number(lng);
  return a !== null && b !== null && validCustomerCoordinates(a, b) ? { lat: a, lng: b } : null;
}

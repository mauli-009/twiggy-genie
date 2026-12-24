export const CITY_CENTERS: Record<string, { lat: number; lng: number; address: string }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871, address: "Indiranagar 100ft Rd, Bengaluru" },
  Mumbai: { lat: 19.059, lng: 72.8782, address: "Bandra West, Mumbai" },
  Delhi: { lat: 28.6225, lng: 77.2146, address: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.3892, lng: 78.4804, address: "Banjara Hills Rd 12, Hyderabad" },
  Pune: { lat: 18.5116, lng: 73.8745, address: "Koregaon Park, Pune" },
  Chennai: { lat: 13.0689, lng: 80.2747, address: "T. Nagar, Chennai" },
};

export function getCityCenter(city: string): { lat: number; lng: number; address: string } {
  const normalized = Object.keys(CITY_CENTERS).find(
    (c) => c.toLowerCase() === city.trim().toLowerCase()
  );
  return CITY_CENTERS[normalized ?? "Bengaluru"];
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA = prep_minutes + distance-based travel time.
 * Urban India courier model: ~2.4 min/km + 2 min rider pickup buffer, capped reasonably.
 */
export function calculateDeliveryEta(
  prepMinutes: number,
  distanceKm: number
): number {
  const travelMinutes = Math.max(4, Math.min(35, Math.round(distanceKm * 2.4 + 2)));
  return prepMinutes + travelMinutes;
}

export function calculateDeliveryFee(distanceKm: number, subtotal: number): number {
  if (subtotal >= 500) return 0; // Free delivery above ₹500
  return Math.min(60, Math.max(20, Math.round(15 + distanceKm * 4)));
}

export function calculateTaxes(subtotal: number): number {
  return Math.round(subtotal * 0.05); // 5% GST
}

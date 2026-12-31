/**
 * Registry of Google Maps Platform service names mapped to human-readable labels.
 * Includes both current APIs and legacy backend service names.
 */
export const MAPS_PLATFORM_APIS: Readonly<Record<string, string>> = {
  'maps-backend.googleapis.com': 'Maps JavaScript API',
  'maps-embed-backend.googleapis.com': 'Maps Embed API',
  'static-maps-backend.googleapis.com': 'Maps Static API',
  'street-view-image-backend.googleapis.com': 'Street View Static API',
  'maps-android-backend.googleapis.com': 'Maps SDK for Android',
  'maps-ios-backend.googleapis.com': 'Maps SDK for iOS',
  'places.googleapis.com': 'Places API (New)',
  'places-backend.googleapis.com': 'Places API (Legacy)',
  'geocoding-backend.googleapis.com': 'Geocoding API',
  'geolocation.googleapis.com': 'Geolocation API',
  'routes.googleapis.com': 'Routes API',
  'directions-backend.googleapis.com': 'Directions API (Legacy)',
  'distance-matrix-backend.googleapis.com': 'Distance Matrix API (Legacy)',
  'roads.googleapis.com': 'Roads API',
  'routeoptimization.googleapis.com': 'Route Optimization API',
  'elevation-backend.googleapis.com': 'Elevation API',
  'timezone-backend.googleapis.com': 'Time Zone API',
  'addressvalidation.googleapis.com': 'Address Validation API',
  'tile.googleapis.com': 'Map Tiles API',
  'aerialview.googleapis.com': 'Aerial View API',
  'airquality.googleapis.com': 'Air Quality API',
  'pollen.googleapis.com': 'Pollen API',
  'solar.googleapis.com': 'Solar API',
  'weather.googleapis.com': 'Weather API',
  'mapsplatformdatasets.googleapis.com': 'Maps Datasets API',
  'areainsights.googleapis.com': 'Places Aggregate API',
  'navigationsdk.googleapis.com': 'Navigation SDK',
};

/**
 * Returns true if the given Google Cloud service name is a Maps Platform API.
 */
export function isMapsApi(serviceName: string): boolean {
  return Object.prototype.hasOwnProperty.call(MAPS_PLATFORM_APIS, serviceName);
}

/**
 * Returns the friendly display name for a Maps Platform service name,
 * falling back to the raw service name if unrecognized.
 */
export function getMapsApiLabel(serviceName: string): string {
  return MAPS_PLATFORM_APIS[serviceName] ?? serviceName;
}

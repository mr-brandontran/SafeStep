// City configurations with bounding boxes and API endpoints
module.exports = {
  'sf': {
    name: 'San Francisco',
    bounds: { north: 37.84, south: 37.70, east: -122.35, west: -122.52 },
    center: { lat: 37.7749, lng: -122.4194 },
    api: {
      url: 'https://data.sfgov.org/resource/wg3w-h783.json',
      dateField: 'incident_datetime',
      latField: 'latitude',
      lonField: 'longitude',
      categoryField: 'incident_category'
    }
  },
  'nyc': {
    name: 'New York City',
    bounds: { north: 40.92, south: 40.48, east: -73.70, west: -74.26 },
    center: { lat: 40.7128, lng: -73.9352 },
    api: {
      url: 'https://data.cityofnewyork.us/resource/qgea-i56i.json',
      dateField: 'cmplnt_fr_dt',
      latField: 'latitude',
      lonField: 'longitude',
      categoryField: 'ofns_desc'
    }
  },
  'la': {
    name: 'Los Angeles',
    bounds: { north: 34.34, south: 33.70, east: -118.14, west: -118.68 },
    center: { lat: 34.0522, lng: -118.2437 },
    api: {
      url: 'https://data.lacity.org/resource/2nrs-mtv8.json',
      dateField: 'date_occ',
      latField: 'lat',
      lonField: 'lon',
      categoryField: 'crm_cd_desc'
    }
  }
};


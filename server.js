const express = require('express');
const path = require('path');
const https = require('https');
const fs = require('fs');
const axios = require('axios');
const Anthropic = require('@anthropic-ai/sdk');
const querystring = require('querystring');
require('dotenv').config();

const app = express();
const PORT = 3000;

// Currents API Configuration
const CURRENTS_API_KEY = process.env.CURRENTS_API_KEY || '';

// Claude API Configuration
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const anthropic = new Anthropic({
  apiKey: ANTHROPIC_API_KEY,
});

// Cache for real-time news incidents
let newsIncidentsCache = null;
let newsTimestamp = null;
const NEWS_CACHE_DURATION = 1000 * 60 * 2; // 2 minutes

// Cache for crime data (multi-city)
let crimeDataCache = {}; // Object with city keys: { 'sf': [...], 'nyc': [...] }
let cacheTimestamp = {};
const CACHE_DURATION = 1000 * 60 * 60 * 24; // 24 hours

// Helper function to get city-specific cache file path
function getCityCacheFile(cityKey) {
  const dataDir = path.join(__dirname, 'data', cityKey);
  // Ensure directory exists
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return path.join(dataDir, 'cache.json');
}

// City definitions with bounding boxes and API endpoints
const CITY_CONFIGS = {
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
      url: 'https://data.cityofnewyork.us/resource/qgea-i56i.json', // NYPD Complaint Data Historic (more recent data)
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

// Serve static files from public directory
app.use(express.static('public'));

// Parse JSON bodies
app.use(express.json());

// Helper function to normalize crime data from different city APIs
function normalizeCrimeData(rawData, cityKey) {
  const config = CITY_CONFIGS[cityKey];
  if (!config) return [];
  
  return rawData.map(incident => {
    // Handle field name variations (LA API might return different case/format)
    let lat = parseFloat(incident[config.api.latField]);
    let lon = parseFloat(incident[config.api.lonField]);
    
    // Try alternative field names for LA
    if (cityKey === 'la' && (isNaN(lat) || isNaN(lon))) {
      lat = parseFloat(incident['LAT']) || parseFloat(incident['latitude']) || lat;
      lon = parseFloat(incident['LON']) || parseFloat(incident['longitude']) || lon;
    }
    
    // Skip if no valid coordinates
    // For NYC, latitude/longitude might be strings, so we need to be more flexible
    if (isNaN(lat) || isNaN(lon) || lat === 0 || lon === 0) {
      // Try alternative field names for NYC
      if (cityKey === 'nyc') {
        lat = parseFloat(incident['lat']) || parseFloat(incident['LAT']) || lat;
        lon = parseFloat(incident['lon']) || parseFloat(incident['LON']) || lon;
      }
      // Final check - skip if still invalid
      if (isNaN(lat) || isNaN(lon) || lat === 0 || lon === 0) {
        return null;
      }
    }
    
    // Normalize date - try multiple field name variations
    let dateStr = incident[config.api.dateField];
    if ((!dateStr || String(dateStr).trim() === '' || dateStr === null || dateStr === undefined) && cityKey === 'la') {
      // Try alternative field names for LA date
      dateStr = incident['DATE OCC'] || incident['date occ'] || incident['date_occurred'] || dateStr;
    }
    
    if (!dateStr || String(dateStr).trim() === '' || dateStr === null || dateStr === undefined) {
      return null;
    }
    
    // Handle different date formats
    let incidentDate;
    if (String(dateStr).includes('T')) {
      incidentDate = new Date(dateStr);
    } else {
      incidentDate = new Date(String(dateStr) + 'T00:00:00');
    }
    
    // For LA, combine date_occ with time_occ for accurate time
    if (cityKey === 'la' && incident['time_occ']) {
      const timeOcc = String(incident['time_occ']).trim().padStart(4, '0'); // Pad to 4 digits (e.g., "845" -> "0845")
      if (timeOcc.length === 4) {
        // time_occ is in HHMM format (e.g., "0845" = 8:45 AM, "1845" = 6:45 PM)
        const hours = parseInt(timeOcc.substring(0, 2), 10);
        const minutes = parseInt(timeOcc.substring(2, 4), 10);
        
        // Validate hours (0-23) and minutes (0-59)
        if (!isNaN(hours) && !isNaN(minutes) && hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
          // Create new date with the time from time_occ
          // time_occ is in Pacific time, so create date in Pacific timezone
          const dateStrOnly = String(dateStr).split('T')[0]; // Get just the date part
          const timeString = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
          // Create date string in Pacific timezone format (America/Los_Angeles)
          // We'll use ISO format without timezone and let JavaScript handle it, but we need to account for Pacific time
          // For LA, time_occ is in Pacific time, so we store it as if it's Pacific
          // When this gets serialized to ISO, it will be in UTC, but we'll use local time filtering on frontend
          incidentDate = new Date(`${dateStrOnly}T${timeString}`);
        }
      }
    }
    
    // For NYC, combine cmplnt_fr_dt with cmplnt_fr_tm for accurate time
    if (cityKey === 'nyc' && incident['cmplnt_fr_tm']) {
      const timeStr = String(incident['cmplnt_fr_tm']).trim();
      // NYC time format is "HH:MM:SS" (e.g., "00:30:00", "14:45:00")
      if (timeStr && timeStr !== '(null)' && timeStr.includes(':')) {
        const timeParts = timeStr.split(':');
        if (timeParts.length >= 2) {
          const hours = parseInt(timeParts[0], 10);
          const minutes = parseInt(timeParts[1], 10);
          
          // Validate hours (0-23) and minutes (0-59)
          if (!isNaN(hours) && !isNaN(minutes) && hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
            const dateStrOnly = String(dateStr).split('T')[0]; // Get just the date part
            const timeString = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
            // Create date in Eastern time (NYC timezone)
            incidentDate = new Date(`${dateStrOnly}T${timeString}`);
          }
        }
      }
    }
    
    // Skip invalid dates
    if (isNaN(incidentDate.getTime())) {
      return null;
    }
    
    // Normalize category - try multiple field name variations
    let category = incident[config.api.categoryField];
    if ((!category || category === null || category === undefined) && cityKey === 'la') {
      // Try alternative field names for LA category
      category = incident['Crm Cd Desc'] || incident['crm_cd_desc'] || incident['CRIME DESCRIPTION'] || category;
    }
    category = category || 'Other';
    
    // Build normalized incident object
    const normalizedIncident = {
      latitude: lat,
      longitude: lon,
      incident_datetime: incidentDate.toISOString(),
      incident_category: category,
      city: cityKey,
      cityName: config.name,
      raw: incident // Keep raw data for reference (includes time fields for time-based filtering)
    };
    
    return normalizedIncident;
  }).filter(item => item !== null);
}

// Function to fetch crime data from a specific city API
function fetchCityCrimeData(cityKey) {
  return new Promise((resolve, reject) => {
    const config = CITY_CONFIGS[cityKey];
    if (!config) {
      reject(new Error(`Unknown city: ${cityKey}`));
      return;
    }
    
    console.log(`🔄 Fetching crime data for ${config.name}...`);
    
    // Calculate date 14 days ago (past 2 weeks - more current and relevant)
    const date14DaysAgo = new Date();
    date14DaysAgo.setDate(date14DaysAgo.getDate() - 14);
    const dateString = date14DaysAgo.toISOString().split('T')[0];
    
    // Build API URL based on city
    let url;
    
    if (cityKey === 'sf') {
      url = `${config.api.url}?$where=${config.api.dateField}>='${dateString}'&$limit=50000`;
    } else if (cityKey === 'nyc') {
      // NYC API uses Socrata SoQL - get the most recent records (no date filter)
      // The API may have delayed data, so we'll get whatever is most recent and sort/filter on backend
      url = `${config.api.url}?$order=${config.api.dateField} DESC&$limit=10000`;
    } else if (cityKey === 'la') {
      // LA API uses Socrata SoQL - just get the most recent records (no date filter)
      // The API may have delayed data, so we'll get whatever is most recent and sort/filter on backend
      url = `${config.api.url}?$order=date_occ DESC&$limit=10000`;
    } else {
      url = config.api.url;
    }
    
    https.get(url, (apiRes) => {
      let data = '';
      
      apiRes.on('data', (chunk) => {
        data += chunk;
      });
      
      apiRes.on('end', () => {
        try {
          if (apiRes.statusCode !== 200) {
            console.error(`❌ ${config.name}: API returned status ${apiRes.statusCode}`);
            console.error(`   Response: ${data.substring(0, 300)}`);
            resolve([]);
            return;
          }
          
          // Parse JSON data
          const rawData = JSON.parse(data);
          if (!Array.isArray(rawData)) {
            console.error(`❌ ${config.name}: API returned non-array data`);
            console.error(`   Response type: ${typeof rawData}, preview: ${JSON.stringify(rawData).substring(0, 200)}`);
            resolve([]);
            return;
          }
          
          console.log(`📥 ${config.name}: Received ${rawData.length} raw incidents from API`);
          
          // Debug: Log sample raw data for NYC
          if (cityKey === 'nyc' && rawData.length > 0) {
            const sample = rawData[0];
            console.log(`🔍 NYC Sample: lat=${sample.latitude}, lon=${sample.longitude}, date=${sample.cmplnt_fr_dt}, time=${sample.cmplnt_fr_tm}`);
          }
          
          let normalizedData = normalizeCrimeData(rawData, cityKey);
          
          // Debug: Log normalization results
          if (cityKey === 'nyc') {
            console.log(`✅ NYC: Normalized ${normalizedData.length} incidents from ${rawData.length} raw records`);
            if (normalizedData.length === 0 && rawData.length > 0) {
              console.warn(`⚠️ NYC: All incidents filtered out during normalization. Check coordinate parsing.`);
            }
          }
          
          // For LA and NYC, use the most recent data available (API may be delayed)
          // Sort by date and take the most recent incidents (up to 5000 for heatmap)
          if (cityKey === 'la' || cityKey === 'nyc') {
            // Sort by date (most recent first)
            normalizedData.sort((a, b) => {
              const dateA = new Date(a.incident_datetime);
              const dateB = new Date(b.incident_datetime);
              return dateB - dateA;
            });
            
            // Take the most recent 5000 incidents for heatmap
            normalizedData = normalizedData.slice(0, 5000);
            
            console.log(`🔍 ${config.name}: Using ${normalizedData.length} most recent incidents (API data may be delayed)`);
            
            if (normalizedData.length > 0) {
              const mostRecent = new Date(normalizedData[0].incident_datetime);
              const oldest = new Date(normalizedData[normalizedData.length - 1].incident_datetime);
              const daysDiff = Math.round((mostRecent - oldest) / (1000 * 60 * 60 * 24));
              console.log(`📅 ${config.name}: Date range ${mostRecent.toISOString().split('T')[0]} to ${oldest.toISOString().split('T')[0]} (${daysDiff} days)`);
            }
          }
          
          console.log(`✅ ${config.name}: Loaded ${normalizedData.length} normalized incidents (from ${rawData.length} records before normalization)`);
          
          if (normalizedData.length === 0 && rawData.length > 0) {
            console.error(`⚠️ ${config.name}: Normalization returned 0 results from ${rawData.length} records`);
            console.error(`   Sample raw record: ${JSON.stringify(rawData[0]).substring(0, 300)}`);
          }
          
          resolve(normalizedData);
        } catch (error) {
          console.error(`❌ Error parsing ${config.name} data:`, error.message);
          console.error(`   Response preview: ${data.substring(0, 200)}...`);
          resolve([]); // Return empty array on error, don't fail completely
        }
      });
    }).on('error', (error) => {
      console.error(`❌ Error fetching ${config.name} data:`, error.message);
      resolve([]); // Return empty array on error
    });
  });
}

// Function to load crime data from all cities with caching (city-specific cache files)
async function loadCrimeData(cityKeys = ['sf', 'nyc']) {
  console.log('🔄 Loading crime data for cities:', cityKeys.join(', '));
  
  // Check each city's cache file individually
  const citiesToFetch = [];
  const cachedData = {};
  
  for (const cityKey of cityKeys) {
    const cityCacheFile = getCityCacheFile(cityKey);
    
    if (fs.existsSync(cityCacheFile)) {
      try {
        const cacheStats = fs.statSync(cityCacheFile);
        const cacheAge = Date.now() - cacheStats.mtimeMs;
        
        if (cacheAge < CACHE_DURATION) {
          console.log(`📦 Loading ${CITY_CONFIGS[cityKey].name} data from cache...`);
          const cached = JSON.parse(fs.readFileSync(cityCacheFile, 'utf8'));
          
          // Handle old format (array) or new format (object with incidents/timestamp)
          if (Array.isArray(cached)) {
            crimeDataCache[cityKey] = cached;
            cacheTimestamp[cityKey] = Date.now();
          } else if (cached.incidents) {
            crimeDataCache[cityKey] = cached.incidents;
            cacheTimestamp[cityKey] = cached.timestamp || Date.now();
          } else {
            crimeDataCache[cityKey] = cached;
            cacheTimestamp[cityKey] = Date.now();
          }
          
          console.log(`✅ ${CITY_CONFIGS[cityKey].name}: ${crimeDataCache[cityKey].length} incidents from cache (${Math.round(cacheAge / 1000 / 60)} min old)`);
          continue;
        } else {
          console.log(`⏰ ${CITY_CONFIGS[cityKey].name} cache expired (${Math.round(cacheAge / 1000 / 60 / 60)} hours old), fetching fresh data...`);
        }
      } catch (error) {
        console.log(`⚠️ Error reading ${CITY_CONFIGS[cityKey].name} cache, fetching fresh data:`, error.message);
      }
    } else {
      console.log(`📥 No cache file found for ${CITY_CONFIGS[cityKey].name}, downloading...`);
    }
    
    citiesToFetch.push(cityKey);
  }
  
  // Fetch fresh data for cities that need it
  if (citiesToFetch.length > 0) {
    console.log(`🔄 Fetching fresh crime data for: ${citiesToFetch.map(k => CITY_CONFIGS[k].name).join(', ')}...`);
    
    try {
      const fetchPromises = citiesToFetch.map(cityKey => fetchCityCrimeData(cityKey));
      const results = await Promise.all(fetchPromises);
      
      // Store data by city and save to individual cache files
      citiesToFetch.forEach((cityKey, index) => {
        const data = results[index] || [];
        crimeDataCache[cityKey] = data;
        cacheTimestamp[cityKey] = Date.now();
        
        // Save to city-specific cache file
        const cityCacheFile = getCityCacheFile(cityKey);
        const cacheData = {
          incidents: data,
          timestamp: cacheTimestamp[cityKey],
          downloadDate: new Date().toISOString(),
          city: cityKey,
          cityName: CITY_CONFIGS[cityKey].name
        };
        
        fs.writeFileSync(cityCacheFile, JSON.stringify(cacheData, null, 2), 'utf8');
        console.log(`💾 Saved ${data.length} incidents to ${cityKey}/cache.json`);
      });
    } catch (error) {
      console.error('❌ Error loading crime data:', error);
      throw error;
    }
  }
  
  const totalIncidents = Object.values(crimeDataCache).reduce((sum, arr) => sum + (arr?.length || 0), 0);
  console.log(`✅ Crime data loaded: ${totalIncidents} total incidents from ${cityKeys.length} cities`);
  
  return crimeDataCache;
}

// Main route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// API endpoint to fetch crime data (all cities or specific city)
app.get('/api/crime-data', async (req, res) => {
  try {
    const { city, lat, lon } = req.query;
    
    // Determine which cities to load based on location or city parameter
    let citiesToLoad = ['sf', 'nyc', 'la'];
    
    if (city) {
      // Specific city requested
      citiesToLoad = [city.toLowerCase()];
    } else if (lat && lon) {
      // Determine city based on coordinates
      const latitude = parseFloat(lat);
      const longitude = parseFloat(lon);
      
      citiesToLoad = [];
      for (const [cityKey, config] of Object.entries(CITY_CONFIGS)) {
        if (latitude >= config.bounds.south && latitude <= config.bounds.north &&
            longitude >= config.bounds.west && longitude <= config.bounds.east) {
          citiesToLoad.push(cityKey);
        }
      }
      
      // If no city matched, load all (or default to SF)
      if (citiesToLoad.length === 0) {
        citiesToLoad = ['sf', 'nyc', 'la'];
      }
    }
    
    // Load data for requested cities
    let dataToReturn = [];
    
    for (const cityKey of citiesToLoad) {
      if (!crimeDataCache[cityKey] || crimeDataCache[cityKey].length === 0) {
        // Load if not cached
        await loadCrimeData([cityKey]);
      }
      
      if (crimeDataCache[cityKey] && crimeDataCache[cityKey].length > 0) {
        let cityData = crimeDataCache[cityKey];
        const firstItem = cityData[0];
        const config = CITY_CONFIGS[cityKey];
        
        // Check if data needs normalization (has raw field but not normalized field)
        if (config && firstItem) {
          // Check multiple conditions for raw data
          const hasRawLat = firstItem[config.api.latField] !== undefined;
          const hasNormalizedLat = firstItem.latitude !== undefined;
          
          if (hasRawLat && !hasNormalizedLat) {
            // Data not normalized, normalize it now
            console.log(`🔄 Normalizing raw data for ${cityKey} (${cityData.length} items)...`);
            cityData = normalizeCrimeData(cityData, cityKey);
            // Update cache with normalized data
            crimeDataCache[cityKey] = cityData;
          }
        }
        
        dataToReturn = dataToReturn.concat(cityData);
      }
    }
    
    console.log(`📦 Returning ${dataToReturn.length} normalized incidents from ${citiesToLoad.join(', ')}`);
    
    
    console.log(`📤 API Response: Returning ${dataToReturn.length} total incidents for request lat=${lat}, lon=${lon}`);
    res.json(dataToReturn);
    
  } catch (error) {
    console.error('Error in /api/crime-data:', error);
    res.status(500).json({ error: 'Failed to load crime data' });
  }
});

// Helper function to calculate distance between two points (Haversine formula)
function getDistance(lat1, lon1, lat2, lon2) {
  const R = 3959; // Earth's radius in miles
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

// API endpoint for location-based crime queries
app.get('/api/crimes-nearby', async (req, res) => {
  try {
    const { lat, lon, radius = 0.5 } = req.query;
    
    if (!lat || !lon) {
      return res.status(400).json({ error: 'Latitude and longitude are required' });
    }

    const latitude = parseFloat(lat);
    const longitude = parseFloat(lon);
    const radiusMiles = parseFloat(radius);

    console.log(`🔍 Searching crimes near (${latitude}, ${longitude}) within ${radiusMiles} miles`);

    // Determine which city data to use based on location
    let dataToSearch = [];
    
    // Check which city this location belongs to
    for (const [cityKey, config] of Object.entries(CITY_CONFIGS)) {
      if (latitude >= config.bounds.south && latitude <= config.bounds.north &&
          longitude >= config.bounds.west && longitude <= config.bounds.east) {
        // Load city data if not cached
        if (!crimeDataCache[cityKey] || crimeDataCache[cityKey].length === 0) {
          await loadCrimeData([cityKey]);
        }
        dataToSearch = crimeDataCache[cityKey] || [];
        break;
      }
    }
    
    // If no city matched, use all cached data
    if (dataToSearch.length === 0) {
      dataToSearch = Object.values(crimeDataCache).flat();
    }
    
    if (dataToSearch.length === 0) {
      return res.status(503).json({ error: 'Crime data not yet loaded. Please wait a moment.' });
    }

    // Filter crimes within radius using JavaScript
    const nearbyCrimes = dataToSearch.filter(incident => {
      if (!incident.latitude || !incident.longitude) return false;
      const distance = getDistance(
        latitude, 
        longitude, 
        parseFloat(incident.latitude), 
        parseFloat(incident.longitude)
      );
      return distance <= radiusMiles;
    });

    console.log(`✅ Found ${nearbyCrimes.length} crimes within ${radiusMiles} miles`);

    res.json({
      crimes: nearbyCrimes,
      count: nearbyCrimes.length,
      location: { lat: latitude, lon: longitude },
      radius: radiusMiles,
      source: 'javascript'
    });

  } catch (error) {
    console.error('Error in /api/crimes-nearby:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Real-time news incidents endpoint
app.get('/api/news-incidents', async (req, res) => {
  try {
    // Return cached data if available and fresh
    if (newsIncidentsCache && newsTimestamp && (Date.now() - newsTimestamp < NEWS_CACHE_DURATION)) {
      console.log('📦 Returning cached news incidents');
      return res.json(newsIncidentsCache);
    }

    if (!CURRENTS_API_KEY) {
      console.log('⚠️  Currents API key not configured, returning empty response');
      return res.json({
        incidents: [],
        lastChecked: Date.now(),
        hoursChecked: 24,
        enabled: false
      });
    }

    console.log('📰 Fetching real-time crime news from Currents API...');
    
    // Simplified query for better API response
    const response = await axios.get('https://api.currentsapi.services/v1/search', {
      params: {
        keywords: 'San Francisco crime',
        language: 'en',
        apiKey: CURRENTS_API_KEY
      },
      timeout: 30000
    });

    const articles = response.data.news || [];
    
    // Parse articles into incidents
    const incidents = articles.slice(0, 10).map((article, index) => {
      const text = `${article.title} ${article.description}`.toLowerCase();
      let neighborhood = 'San Francisco';
      
      // Check for neighborhood mentions
      const neighborhoods = ['tenderloin', 'fisherman\'s wharf', 'presidio heights', 'mission', 'castro', 'haight', 'richmond', 'sunset'];
      for (const hood of neighborhoods) {
        if (text.includes(hood)) {
          neighborhood = hood.charAt(0).toUpperCase() + hood.slice(1);
          break;
        }
      }
      
      return {
        id: `news-${index}`,
        type: 'news',
        title: article.title,
        description: article.description,
        source: article.author || 'Currents',
        url: article.url,
        publishedAt: article.published,
        timestamp: new Date(article.published).getTime(),
        neighborhood: neighborhood
      };
    });

    console.log(`✅ Fetched ${incidents.length} news incidents from Currents`);
    
    const result = {
      incidents: incidents,
      lastChecked: Date.now(),
      hoursChecked: 24,
      enabled: true
    };
    
    newsIncidentsCache = result;
    newsTimestamp = Date.now();
    
    res.json(result);
  } catch (error) {
    console.error('Error fetching news incidents:', error.message);
    res.json({
      incidents: [],
      lastChecked: Date.now(),
      hoursChecked: 24,
      enabled: true,
      error: error.message
    });
  }
});

// Claude Chat API endpoint
app.post('/api/chat', async (req, res) => {
  try {
    const { message, userLocation, familyLocations } = req.body;

    if (!ANTHROPIC_API_KEY) {
      return res.json({ 
        response: "Sorry, I'm taking a coffee break right now ☕ (API not configured)" 
      });
    }

    // Build context from your data
    const context = {
      userLocation: userLocation || "San Francisco",
      familyLocations: familyLocations || [],
      currentTime: new Date().toLocaleTimeString(),
      crimeDataAvailable: crimeDataCache ? crimeDataCache.length : 0,
      recentNews: newsIncidentsCache ? newsIncidentsCache.incidents.length : 0
    };

    // Witty system prompt for concise, humorous responses
    const systemPrompt = `You're a professional San Francisco safety advisor who gives ONE-SENTENCE responses with subtle humor (2% more than normal). 
    You have access to ${context.crimeDataAvailable} crime incidents and ${context.recentNews} recent news items.
    Be helpful, informative, and slightly more engaging than typical safety advice. Examples:
    - "Union Square is generally safe during the day, but exercise extra caution after dark"
    - "The Tenderloin has higher crime rates, especially at night - consider alternative routes"
    - "Your family appears to be in relatively safe areas based on recent data"`;

    const response = await anthropic.messages.create({
      model: "claude-3-haiku-20240307", // Fastest, cheapest model
      max_tokens: 100, // Keep responses short
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: `Context: ${JSON.stringify(context)}\n\nUser question: ${message}`
        }
      ]
    });

    res.json({ 
      response: response.content[0].text,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Claude API error:', error.message);
    res.json({ 
      response: "Oops, I'm having a brain freeze 🧠❄️ (API error - try again in a sec)",
      error: error.message 
    });
  }
});

// Helper function to get nearby crimes
function getNearbyCrimes(lat, lon, radiusMiles) {
  // Find which city this location belongs to
  let dataToSearch = [];
  for (const [cityKey, config] of Object.entries(CITY_CONFIGS)) {
    if (lat >= config.bounds.south && lat <= config.bounds.north &&
        lon >= config.bounds.west && lon <= config.bounds.east) {
      dataToSearch = crimeDataCache[cityKey] || [];
      break;
    }
  }
  
  // If no city matched, search all cities
  if (dataToSearch.length === 0) {
    dataToSearch = Object.values(crimeDataCache).flat();
  }
  
  if (dataToSearch.length === 0) return [];
  
  return dataToSearch.filter(incident => {
    if (!incident.latitude || !incident.longitude) return false;
    const distance = getDistance(lat, lon, parseFloat(incident.latitude), parseFloat(incident.longitude));
    return distance <= radiusMiles;
  });
}

// Helper function to analyze crime patterns
function analyzeCrimePatterns(crimes) {
  if (!crimes || crimes.length === 0) {
    return { totalCrimes: 0, crimeTypes: {}, recentCrimes: 0 };
  }
  
  const crimeTypes = {};
  let recentCrimes = 0;
  const now = Date.now();
  const sevenDaysAgo = now - (7 * 24 * 60 * 60 * 1000);
  
  crimes.forEach(crime => {
    const category = crime.incident_category || 'Other';
    crimeTypes[category] = (crimeTypes[category] || 0) + 1;
    
    const crimeDate = new Date(crime.incident_datetime).getTime();
    if (crimeDate > sevenDaysAgo) {
      recentCrimes++;
    }
  });
  
  return {
    totalCrimes: crimes.length,
    crimeTypes: crimeTypes,
    recentCrimes: recentCrimes,
    topCrimeType: Object.keys(crimeTypes).reduce((a, b) => crimeTypes[a] > crimeTypes[b] ? a : b, 'Other')
  };
}

// Helper function to get relevant news
function getRelevantNews(location) {
  if (!newsIncidentsCache || !newsIncidentsCache.incidents) return [];
  
  const locationLower = location.toLowerCase();
  return newsIncidentsCache.incidents.filter(incident => {
    const title = (incident.title || '').toLowerCase();
    const description = (incident.description || '').toLowerCase();
    return title.includes(locationLower) || description.includes(locationLower);
  });
}

// Danger level explanation endpoint
app.post('/api/explain-danger', async (req, res) => {
  try {
    const { location, dangerLevel, lat, lon } = req.body;

    if (!ANTHROPIC_API_KEY) {
      return res.json({ 
        explanation: "Unable to generate explanation at this time (API not configured)" 
      });
    }

    // Get nearby crimes within 0.5 mile radius
    const nearbyCrimes = getNearbyCrimes(lat, lon, 0.5);
    
    // Analyze crime patterns
    const crimeAnalysis = analyzeCrimePatterns(nearbyCrimes);
    
    // Get relevant news incidents
    const relevantNews = getRelevantNews(location);
    
    // Build context for Claude
    const context = {
      location: location,
      dangerLevel: dangerLevel,
      crimeStats: crimeAnalysis,
      recentNews: relevantNews,
      currentTime: new Date().toLocaleTimeString(),
      totalCrimes: nearbyCrimes.length
    };

    const systemPrompt = `You are a professional safety advisor. Explain why this location has this danger level in 3-4 concise sentences. 
    Focus on: (1) Specific crime trends/patterns in the area (2) Notable crime types and frequency (3) Recent incident activity 
    (4) Contextual risk factors. Be factual and direct.`;

    const response = await anthropic.messages.create({
      model: "claude-3-haiku-20240307",
      max_tokens: 150,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: `Location: ${location}\nDanger Level: ${dangerLevel}\nData: ${JSON.stringify(context)}`
        }
      ]
    });

    res.json({ 
      explanation: response.content[0].text,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Danger explanation error:', error.message);
    res.json({ 
      explanation: "Unable to generate explanation at this time. Please try again later.",
      error: error.message 
    });
  }
});

app.listen(PORT, async () => {
  console.log(`🚀 FamilyCircle running on http://localhost:${PORT}`);
  console.log(`📱 Login at: http://localhost:${PORT}/auth.html`);
  console.log(`🗺️  Main app: http://localhost:${PORT}/index.html`);
  console.log(`📊 Crime data endpoint: /api/crime-data`);
  console.log(`📰 News incidents endpoint: /api/news-incidents`);
  console.log(`⚠️ Danger explanation endpoint: /api/explain-danger`);
  console.log(`🤖 Chat endpoint: /api/chat`);
  console.log('\n✨ Firebase authentication and real-time tracking enabled!');
  console.log(`\n⚙️  Configuration:`);
  console.log(`   - Currents API: ${CURRENTS_API_KEY ? '✅ Configured' : '❌ Not configured'}`);
  console.log(`   - Claude API: ${ANTHROPIC_API_KEY ? '✅ Configured' : '❌ Not configured'}`);
  if (!CURRENTS_API_KEY || !ANTHROPIC_API_KEY) {
    console.log(`\n⚠️  To enable all features, check your .env file`);
  }
  console.log('');
  
  // Load crime data on startup (all cities)
  try {
    await loadCrimeData(['sf', 'nyc', 'la']);
    const totalIncidents = Object.values(crimeDataCache).reduce((sum, arr) => sum + arr.length, 0);
    console.log(`✅ Server ready! ${totalIncidents} crime incidents loaded from 3 cities.\n`);
  } catch (error) {
    console.error('⚠️ Warning: Could not load crime data on startup:', error.message);
    console.log('   Crime data will be loaded on first request.\n');
  }
});


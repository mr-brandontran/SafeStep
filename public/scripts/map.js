// Map and Heatmap Functions for SafeStep

// Global map instance (will be set by initMap)
let map;

// Global state for heatmap
let allCrimeData = null;
let heatmapEnabled = false;
let heatmapLayer = null;
let lastLoadedCity = null;

// Global state for time-based heatmap
let timeBasedHeatmapEnabled = false;
let timeBasedHeatmapLayer = null;
let timeBasedRefreshTimer = null;

// Global state for crime pins
let crimePinsEnabled = false;
let crimeMarkers = [];

// Constants for heatmap
const GEOGRAPHIC_RADIUS_METERS = 600; // Fixed 600m geographic radius
const GRID_SIZE = 0.003; // ~300m grid cells

// Function to convert geographic radius (meters) to pixel radius at current zoom
function getPixelRadiusForGeographic(zoomLevel) {
  const metersPerPixel = 156543.03392 / Math.pow(2, zoomLevel);
  return GEOGRAPHIC_RADIUS_METERS / metersPerPixel;
}

// Initialize Google Map - called by Google Maps API callback
window.initMap = function() {
  map = new google.maps.Map(document.getElementById('map'), {
    center: { lat: 37.7965, lng: -122.4186 },
    zoom: 13,
    mapTypeId: 'roadmap',
    styles: [
      {
        featureType: 'poi',
        elementType: 'labels',
        stylers: [{ visibility: 'off' }]
      }
    ]
  });
  
  console.log('✅ Google Maps initialized');
  
  // Listen for map center changes to reload heatmap data if city changes
  let mapCenterChangeTimer = null;
  google.maps.event.addListener(map, 'center_changed', () => {
    clearTimeout(mapCenterChangeTimer);
    mapCenterChangeTimer = setTimeout(() => {
      if ((heatmapEnabled || timeBasedHeatmapEnabled) && map) {
        const center = map.getCenter();
        const currentCity = window.detectCity(center.lat(), center.lng());
        if (currentCity && lastLoadedCity !== currentCity) {
          console.log(`🔄 City changed from ${lastLoadedCity} to ${currentCity}, reloading heatmap data...`);
          loadCrimeDataForHeatmap().then(() => {
            if (heatmapEnabled) {
              console.log(`🔥 Regenerating heatmap for ${currentCity} with ${allCrimeData ? allCrimeData.length : 0} incidents`);
              if (heatmapLayer) {
                heatmapLayer.setMap(null);
                heatmapLayer = null;
              }
              createHeatmap(allCrimeData || []);
            }
            if (timeBasedHeatmapEnabled) {
              refreshTimeBasedHeatmap();
            }
          });
        }
      }
    }, 1000);
  });
  
  // Initialize app when map is ready
  if (window.initializeApp) {
    window.initializeApp();
  }
};

// Load crime data for heatmap
async function loadCrimeDataForHeatmap() {
  try {
    if (!map) {
      console.error('Map not initialized');
      return;
    }
    
    const center = map.getCenter();
    const lat = center.lat();
    const lon = center.lng();
    const currentCity = window.detectCity(lat, lon);
    
    console.log(`🔥 Loading crime data for heatmap (past 2 weeks) at (${lat}, ${lon}) - City: ${currentCity || 'unknown'}...`);
    
    const cityParam = currentCity ? `&city=${currentCity}` : '';
    const response = await fetch(`/api/crime-data?lat=${lat}&lon=${lon}${cityParam}`);
    if (!response.ok) {
      throw new Error(`API error: ${response.status} ${response.statusText}`);
    }
    allCrimeData = await response.json();
    lastLoadedCity = currentCity;
    console.log(`✅ Loaded ${allCrimeData.length} incidents from past 2 weeks for heatmap (City: ${currentCity || 'unknown'})`);
    
    if (allCrimeData.length === 0) {
      console.warn(`⚠️ No crime data found for location (${lat}, ${lon}). Check if this city is supported.`);
    }
  } catch (error) {
    console.error('❌ Failed to load heatmap data:', error);
    allCrimeData = [];
    lastLoadedCity = null;
  }
}

// Filter crime data by time of day (current time ±30 minutes)
function filterCrimesByTime(crimeData) {
  if (!crimeData || crimeData.length === 0) return [];
  
  const now = new Date();
  const currentHour = now.getHours();
  const currentMinute = now.getMinutes();
  const currentTimeMinutes = currentHour * 60 + currentMinute;
  
  const windowStart = currentTimeMinutes - 30;
  const windowEnd = currentTimeMinutes + 30;
  
  console.log(`⏰ Filtering by time: Current local time is ${String(currentHour).padStart(2, '0')}:${String(currentMinute).padStart(2, '0')} (${currentTimeMinutes} minutes), window: ${windowStart}-${windowEnd}`);
  
  return crimeData.filter(incident => {
    if (!incident.incident_datetime) return false;
    
    let incidentHour, incidentMinute;
    
    if (incident.city === 'la' && incident.raw && incident.raw.time_occ) {
      const timeOcc = String(incident.raw.time_occ).trim().padStart(4, '0');
      if (timeOcc.length === 4) {
        incidentHour = parseInt(timeOcc.substring(0, 2), 10);
        incidentMinute = parseInt(timeOcc.substring(2, 4), 10);
      } else {
        const incidentDate = new Date(incident.incident_datetime);
        incidentHour = incidentDate.getHours();
        incidentMinute = incidentDate.getMinutes();
      }
    } else if (incident.city === 'nyc' && incident.raw && incident.raw.cmplnt_fr_tm) {
      const timeStr = String(incident.raw.cmplnt_fr_tm).trim();
      if (timeStr && timeStr !== '(null)' && timeStr.includes(':')) {
        const timeParts = timeStr.split(':');
        if (timeParts.length >= 2) {
          incidentHour = parseInt(timeParts[0], 10);
          incidentMinute = parseInt(timeParts[1], 10);
        } else {
          const incidentDate = new Date(incident.incident_datetime);
          incidentHour = incidentDate.getHours();
          incidentMinute = incidentDate.getMinutes();
        }
      } else {
        const incidentDate = new Date(incident.incident_datetime);
        incidentHour = incidentDate.getHours();
        incidentMinute = incidentDate.getMinutes();
      }
    } else {
      const incidentDate = new Date(incident.incident_datetime);
      incidentHour = incidentDate.getHours();
      incidentMinute = incidentDate.getMinutes();
    }
    
    if (isNaN(incidentHour) || isNaN(incidentMinute)) return false;
    
    const incidentTimeMinutes = incidentHour * 60 + incidentMinute;
    
    let inWindow = false;
    if (windowStart < 0) {
      inWindow = incidentTimeMinutes >= (windowStart + 1440) || incidentTimeMinutes <= windowEnd;
    } else if (windowEnd >= 1440) {
      inWindow = incidentTimeMinutes >= windowStart || incidentTimeMinutes <= (windowEnd - 1440);
    } else {
      inWindow = incidentTimeMinutes >= windowStart && incidentTimeMinutes <= windowEnd;
    }
    
    return inWindow;
  });
}

// Create heatmap from crime data
function createHeatmap(dataToUse = null, isTimeBased = false) {
  const dataSource = dataToUse || allCrimeData;
  const targetLayer = isTimeBased ? timeBasedHeatmapLayer : heatmapLayer;
  
  if (targetLayer) {
    if (isTimeBased) {
      timeBasedHeatmapLayer.setMap(null);
    } else {
      heatmapLayer.setMap(null);
    }
  }

  if (!dataSource || dataSource.length === 0) {
    console.error('No crime data available for heatmap');
    return;
  }

  if (!map) {
    console.error('Map not initialized');
    return;
  }

  try {
    const incidents = [];
    dataSource.forEach(incident => {
      if (!incident.latitude || !incident.longitude) return;
      const lat = parseFloat(incident.latitude);
      const lon = parseFloat(incident.longitude);
      if (isNaN(lat) || isNaN(lon)) return;
      incidents.push({ lat, lon });
    });
    
    const citiesInData = [...new Set(dataSource.map(d => d.city || 'unknown'))];
    console.log(`📍 Calculating density for ${incidents.length} incidents using grid cells... (Cities: ${citiesInData.join(', ')})`);
    
    const gridCounts = new Map();
    incidents.forEach(incident => {
      const gridLat = Math.floor(incident.lat / GRID_SIZE);
      const gridLon = Math.floor(incident.lon / GRID_SIZE);
      const gridKey = `${gridLat},${gridLon}`;
      gridCounts.set(gridKey, (gridCounts.get(gridKey) || 0) + 1);
    });
    
    const heatPoints = [];
    const counts = Array.from(gridCounts.values());
    const maxCount = Math.max(...counts, 1);
    const sortedCounts = [...counts].sort((a, b) => b - a);
    const percentile95 = sortedCounts[Math.floor(sortedCounts.length * 0.05)] || maxCount;
    const percentile75 = sortedCounts[Math.floor(sortedCounts.length * 0.25)] || maxCount * 0.5;
    const percentile50 = sortedCounts[Math.floor(sortedCounts.length * 0.50)] || maxCount * 0.3;
    const percentile25 = sortedCounts[Math.floor(sortedCounts.length * 0.75)] || maxCount * 0.15;
    
    const redThreshold = Math.max(percentile95, 30);
    const orangeRedThreshold = Math.max(percentile75, 20);
    const yellowThreshold = Math.max(percentile50, 12);
    const yellowGreenThreshold = Math.max(percentile25, 6);
    
    gridCounts.forEach((count, gridKey) => {
      const [gridLat, gridLon] = gridKey.split(',').map(Number);
      const centerLat = (gridLat * GRID_SIZE) + (GRID_SIZE / 2);
      const centerLon = (gridLon * GRID_SIZE) + (GRID_SIZE / 2);
      
      let intensity = 0;
      if (count >= redThreshold) {
        intensity = 1.0;
      } else if (count >= orangeRedThreshold) {
        intensity = 0.75;
      } else if (count >= yellowThreshold) {
        intensity = 0.5;
      } else if (count >= yellowGreenThreshold) {
        intensity = 0.3;
      } else if (count >= 3) {
        intensity = 0.2;
      } else {
        intensity = 0.15;
      }
      
      heatPoints.push({
        location: new google.maps.LatLng(centerLat, centerLon),
        weight: intensity
      });
    });

    const currentZoom = map.getZoom();
    const pixelRadius = getPixelRadiusForGeographic(currentZoom);
    
    const newHeatmapLayer = new google.maps.visualization.HeatmapLayer({
      data: heatPoints,
      map: map,
      radius: pixelRadius,
      opacity: 0.75,
      maxIntensity: 1.0,
      dissipating: true,
      gradient: [
        'rgba(0, 0, 0, 0)',
        'rgba(76, 175, 80, 0.5)',
        'rgba(102, 187, 106, 0.55)',
        'rgba(154, 205, 50, 0.6)',
        'rgba(255, 255, 0, 0.8)',
        'rgba(255, 200, 0, 0.9)',
        'rgba(255, 140, 0, 1)',
        'rgba(255, 100, 0, 1)',
        'rgba(255, 69, 0, 1)',
        'rgba(255, 0, 0, 1)',
        'rgba(200, 0, 0, 1)',
        'rgba(178, 34, 34, 1)',
        'rgba(139, 0, 0, 1)'
      ]
    });
    
    if (isTimeBased) {
      timeBasedHeatmapLayer = newHeatmapLayer;
    } else {
      heatmapLayer = newHeatmapLayer;
    }
    
    const listenerKey = isTimeBased ? '_timeBasedHeatmapZoomListener' : '_heatmapZoomListener';
    if (map[listenerKey]) {
      google.maps.event.removeListener(map[listenerKey]);
    }
    map[listenerKey] = google.maps.event.addListener(map, 'zoom_changed', () => {
      const activeLayer = isTimeBased ? timeBasedHeatmapLayer : heatmapLayer;
      const isEnabled = isTimeBased ? timeBasedHeatmapEnabled : heatmapEnabled;
      
      if (activeLayer && isEnabled) {
        try {
          const newZoom = map.getZoom();
          if (isNaN(newZoom) || newZoom < 0 || newZoom > 20) return;
          const newPixelRadius = getPixelRadiusForGeographic(newZoom);
          if (isNaN(newPixelRadius) || newPixelRadius <= 0 || newPixelRadius > 10000) return;
          activeLayer.set('radius', newPixelRadius);
        } catch (error) {
          console.error('Error updating heatmap radius on zoom:', error);
        }
      }
    });

    console.log(`🔥 Heatmap created successfully! (${GEOGRAPHIC_RADIUS_METERS}m geographic radius, ${Math.round(pixelRadius)}px at zoom ${currentZoom})`);
  } catch (error) {
    console.error('❌ Error creating heatmap:', error);
    alert('Error creating heatmap. Check console for details.');
  }
}

// Toggle heatmap visibility
async function toggleHeatmap() {
  if (timeBasedHeatmapEnabled) {
    toggleTimeBasedHeatmap();
  }
  
  heatmapEnabled = !heatmapEnabled;
  const toggleBtn = document.getElementById('heatmap-toggle');
  const toggleSwitch = document.getElementById('heatmap-switch');
  
  if (heatmapEnabled) {
    const center = map.getCenter();
    const currentCity = window.detectCity(center.lat(), center.lng());
    const needsReload = !allCrimeData || allCrimeData.length === 0 || lastLoadedCity !== currentCity;
    
    if (needsReload) {
      toggleBtn.disabled = true;
      window.showToast('Loading crime data...', 'info');
      await loadCrimeDataForHeatmap();
      toggleBtn.disabled = false;
    }
    createHeatmap(allCrimeData);
    toggleBtn.classList.add('bg-primary/10', 'border-primary');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(16px)';
    }
    toggleSwitch.classList.add('bg-primary');
    window.showToast('Crime heatmap enabled', 'success');
  } else {
    if (heatmapLayer) {
      heatmapLayer.setMap(null);
      heatmapLayer = null;
    }
    toggleBtn.classList.remove('bg-primary/10', 'border-primary');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(0)';
    }
    toggleSwitch.classList.remove('bg-primary');
  }
  
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// Refresh time-based heatmap with current time filter
function refreshTimeBasedHeatmap() {
  if (!allCrimeData || allCrimeData.length === 0) {
    console.error('No crime data available for time-based heatmap');
    return;
  }
  
  const timeFilteredData = filterCrimesByTime(allCrimeData);
  console.log(`⏰ Filtered ${timeFilteredData.length} crimes from ${allCrimeData.length} total (current time ±30 min)`);
  
  if (timeFilteredData.length === 0) {
    console.warn('⚠️ No crimes found for current time window. Try regular heatmap instead.');
    alert('No crime data available for the current time window (±30 minutes).\nTry the regular heatmap to see all crime data.');
    if (timeBasedHeatmapLayer) {
      timeBasedHeatmapLayer.setMap(null);
      timeBasedHeatmapLayer = null;
    }
    return;
  }
  
  createTimeBasedHeatmap(timeFilteredData);
}

// Create time-based heatmap from filtered crime data
function createTimeBasedHeatmap(timeFilteredData) {
  if (timeBasedHeatmapLayer) {
    timeBasedHeatmapLayer.setMap(null);
  }

  if (!map) {
    console.error('Map not initialized');
    return;
  }

  try {
    createHeatmap(timeFilteredData, true);
  } catch (error) {
    console.error('❌ Error creating time-based heatmap:', error);
    alert('Error creating time-based heatmap. Check console for details.');
  }
}

// Toggle time-based heatmap
async function toggleTimeBasedHeatmap() {
  if (heatmapEnabled) {
    toggleHeatmap();
  }
  
  timeBasedHeatmapEnabled = !timeBasedHeatmapEnabled;
  const toggleBtn = document.getElementById('time-heatmap-toggle');
  const toggleSwitch = document.getElementById('time-heatmap-switch');
  
  if (timeBasedHeatmapEnabled) {
    const center = map.getCenter();
    const currentCity = window.detectCity(center.lat(), center.lng());
    const needsReload = !allCrimeData || allCrimeData.length === 0 || lastLoadedCity !== currentCity;
    
    if (needsReload) {
      toggleBtn.disabled = true;
      window.showToast('Loading crime data...', 'info');
      await loadCrimeDataForHeatmap();
      toggleBtn.disabled = false;
    }
    
    refreshTimeBasedHeatmap();
    
    if (timeBasedRefreshTimer) {
      clearInterval(timeBasedRefreshTimer);
    }
    timeBasedRefreshTimer = setInterval(() => {
      if (timeBasedHeatmapEnabled) {
        console.log('⏰ Auto-refreshing time-based heatmap (30 min interval)...');
        refreshTimeBasedHeatmap();
      }
    }, 30 * 60 * 1000);
    
    toggleBtn.classList.add('bg-warning/10', 'border-warning');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(16px)';
    }
    toggleSwitch.classList.add('bg-warning');
    window.showToast('Time-based risk enabled', 'success');
  } else {
    if (timeBasedHeatmapLayer) {
      timeBasedHeatmapLayer.setMap(null);
      timeBasedHeatmapLayer = null;
    }
    if (timeBasedRefreshTimer) {
      clearInterval(timeBasedRefreshTimer);
      timeBasedRefreshTimer = null;
    }
    toggleBtn.classList.remove('bg-warning/10', 'border-warning');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(0)';
    }
    toggleSwitch.classList.remove('bg-warning');
  }
  
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// Toggle crime location pins
function toggleCrimePins() {
  crimePinsEnabled = !crimePinsEnabled;
  const toggleBtn = document.getElementById('pin-crimes-toggle');
  const toggleSwitch = document.getElementById('pin-crimes-switch');
  
  if (crimePinsEnabled) {
    createCrimePins();
    toggleBtn.classList.add('bg-primary/10', 'border-primary');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(16px)';
    }
    toggleSwitch.classList.add('bg-primary');
    window.showToast('Crime pins enabled', 'success');
  } else {
    removeCrimePins();
    toggleBtn.classList.remove('bg-primary/10', 'border-primary');
    const switchInner = toggleSwitch.querySelector('div');
    if (switchInner) {
      switchInner.style.transform = 'translateX(0)';
    }
    toggleSwitch.classList.remove('bg-primary');
  }
  
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// Create markers for all crime locations
function createCrimePins() {
  if (!allCrimeData || allCrimeData.length === 0) {
    console.error('No crime data available for pins');
    alert('No crime data available. Please:\n1. Make sure you\'re viewing a supported city (SF, LA, NYC)\n2. Toggle heatmap ON first to load data\n3. Then try pins again');
    return;
  }

  if (!map) {
    console.error('Map not initialized');
    return;
  }

  removeCrimePins();

  console.log(`📍 Creating pins for ${allCrimeData.length} crime locations...`);

  allCrimeData.forEach((incident) => {
    if (!incident.latitude || !incident.longitude) return;
    
    const lat = parseFloat(incident.latitude);
    const lon = parseFloat(incident.longitude);
    
    if (isNaN(lat) || isNaN(lon)) return;

    const markerIcon = {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(`
        <svg width="12" height="12" xmlns="http://www.w3.org/2000/svg">
          <circle cx="6" cy="6" r="5" fill="#FF0000" stroke="white" stroke-width="1" opacity="0.8"/>
        </svg>
      `),
      scaledSize: new google.maps.Size(12, 12),
      anchor: new google.maps.Point(6, 6)
    };

    const marker = new google.maps.Marker({
      position: { lat: lat, lng: lon },
      map: map,
      icon: markerIcon,
      title: `${incident.incident_category || 'Crime'} - ${new Date(incident.incident_datetime).toLocaleDateString()}`
    });

    const infoWindow = new google.maps.InfoWindow({
      content: `
        <div style="font-size: 12px; padding: 4px;">
          <b>${incident.incident_category || 'Crime Incident'}</b><br>
          ${incident.incident_subcategory ? `<small>${incident.incident_subcategory}</small><br>` : ''}
          ${incident.incident_description ? `<small>${incident.incident_description}</small><br>` : ''}
          <small style="color: #666;">
            ${new Date(incident.incident_datetime).toLocaleString()}
          </small>
        </div>
      `
    });

    marker.addListener('click', () => {
      infoWindow.open(map, marker);
    });

    crimeMarkers.push({ marker, infoWindow });
  });

  console.log(`✅ Created ${crimeMarkers.length} crime location pins`);
}

// Remove all crime pins
function removeCrimePins() {
  crimeMarkers.forEach(({ marker, infoWindow }) => {
    marker.setMap(null);
    infoWindow.close();
  });
  crimeMarkers = [];
  console.log('📍 Removed all crime location pins');
}

// Toggle sidebar
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const toggleIcon = document.getElementById('sidebar-toggle-icon');
  const expandButton = document.getElementById('sidebar-expand');
  
  const isCollapsed = sidebar.classList.contains('w-0');
  
  if (isCollapsed) {
    sidebar.classList.remove('w-0', 'overflow-hidden');
    sidebar.classList.add('w-[280px]');
    if (expandButton) expandButton.style.display = 'none';
    if (toggleIcon) {
      toggleIcon.setAttribute('data-lucide', 'chevron-left');
    }
  } else {
    sidebar.classList.remove('w-[280px]');
    sidebar.classList.add('w-0', 'overflow-hidden');
    if (expandButton) expandButton.style.display = 'block';
    if (toggleIcon) {
      toggleIcon.setAttribute('data-lucide', 'chevron-right');
    }
  }
  
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// Toggle section collapse/expand
function toggleSection(sectionId) {
  const content = document.getElementById(`${sectionId}-content`);
  const arrow = document.getElementById(`${sectionId}-arrow`);
  
  content.classList.toggle('max-h-0');
  content.classList.toggle('opacity-0');
  content.classList.toggle('overflow-hidden');
  
  if (arrow) {
    arrow.classList.toggle('rotate-180');
  }
}

// Make functions globally accessible
window.loadCrimeDataForHeatmap = loadCrimeDataForHeatmap;
window.toggleHeatmap = toggleHeatmap;
window.toggleTimeBasedHeatmap = toggleTimeBasedHeatmap;
window.toggleCrimePins = toggleCrimePins;
window.toggleSidebar = toggleSidebar;
window.toggleSection = toggleSection;
window.createHeatmap = createHeatmap;
window.refreshTimeBasedHeatmap = refreshTimeBasedHeatmap;
window.createTimeBasedHeatmap = createTimeBasedHeatmap;
window.createCrimePins = createCrimePins;
window.removeCrimePins = removeCrimePins;
window.filterCrimesByTime = filterCrimesByTime;

// Export map instance and state for other modules
Object.defineProperty(window, 'map', {
  get: () => map,
  set: (value) => { map = value; }
});

// Export state for other modules
window.mapState = {
  get map() { return map; },
  set map(value) { map = value; },
  get allCrimeData() { return allCrimeData; },
  set allCrimeData(value) { allCrimeData = value; },
  get heatmapEnabled() { return heatmapEnabled; },
  get timeBasedHeatmapEnabled() { return timeBasedHeatmapEnabled; },
  get lastLoadedCity() { return lastLoadedCity; },
  set lastLoadedCity(value) { lastLoadedCity = value; }
};


// Utility Functions for SafeStep

// Crime weights (severity scale)
const crimeWeights = {
  'Homicide': 100,
  'Rape': 95,
  'Kidnapping': 90,
  'Robbery': 80,
  'Assault': 70,
  'Human Trafficking': 95,
  'Sex Offense': 85,
  'Weapons Offense': 75,
  'Arson': 65,
  'Burglary': 30,
  'Carjacking': 70,
  'Motor Vehicle Theft': 30,
  'Larceny Theft': 25,
  'Drug Offense': 15,
  'Stolen Property': 40,
  'Embezzlement': 25,
  'Vandalism': 20,
  'Trespassing': 15,
  'Disorderly Conduct': 12,
  'Fraud': 18,
  'Forgery': 15,
  'Prostitution': 10,
  'Traffic Violation': 5,
  'Suspicious Activity': 8,
  'Other': 10
};

// Calculate distance between two points using Haversine formula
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

// Get recency factor based on days ago (optimized for 14-day window)
function getRecencyFactor(daysAgo) {
  if (daysAgo <= 1) return 2.0;      // Last 24 hours - highest weight
  if (daysAgo <= 3) return 1.5;     // Last 3 days - very high
  if (daysAgo <= 7) return 1.2;      // Last week - high
  if (daysAgo <= 14) return 1.0;     // Last 2 weeks - standard
  return 0.1; // Older than 14 days
}

// Get time of day multiplier
function getTimeMultiplier(hour) {
  if (hour >= 22 || hour < 5) return 1.3;
  if (hour >= 18 && hour < 22) return 1.15;
  if (hour >= 5 && hour < 8) return 0.9;
  return 1.0;
}

// Core risk calculation logic
function calculateRiskScoreFromIncidents(nearbyIncidents, radiusMiles = 0.5) {
  let rawScore = 0;
  let violentCount = 0;
  let propertyCount = 0;
  let otherCount = 0;
  
  nearbyIncidents.forEach(incident => {
    const category = incident.incident_category || 'Other';
    const weight = crimeWeights[category] || 10;
    
    const incidentDate = new Date(incident.incident_datetime);
    const daysAgo = (Date.now() - incidentDate.getTime()) / (1000 * 60 * 60 * 24);
    const recency = getRecencyFactor(daysAgo);
    
    const hour = incidentDate.getHours();
    const timeMultiplier = getTimeMultiplier(hour);
    
    const incidentScore = weight * recency * timeMultiplier;
    rawScore += incidentScore;
    
    if (weight >= 70) violentCount++;
    else if (weight >= 25) propertyCount++;
    else otherCount++;
  });
  
  // Normalize based on 14-day window (actual data timeframe)
  const normalizedScore = rawScore / 14;
  const density = nearbyIncidents.length / (Math.PI * radiusMiles * radiusMiles);
  const densityBoost = Math.min(1 + (density / 100), 2.0);
  const finalScore = Math.round(normalizedScore * densityBoost);
  
  // Debug logging
  if (nearbyIncidents.length > 0) {
    console.log(`📊 Risk calculation: ${nearbyIncidents.length} incidents, rawScore=${rawScore.toFixed(1)}, normalized=${normalizedScore.toFixed(1)}, density=${density.toFixed(1)}, boost=${densityBoost.toFixed(2)}, final=${finalScore}`);
  }
  
  return {
    score: finalScore,
    violentCrimes: violentCount,
    propertyCrimes: propertyCount,
    otherCrimes: otherCount,
    totalIncidents: nearbyIncidents.length,
    density: density.toFixed(1)
  };
}

// Get risk level from score
function getRiskLevel(score) {
  if (score >= 50) {
    return { level: 'EXTREME', color: '#8B0000', emoji: '🔴', description: 'Very dangerous', class: 'danger' };
  }
  if (score >= 30) {
    return { level: 'VERY HIGH', color: '#FF0000', emoji: '🔴', description: 'High crime area', class: 'danger' };
  }
  if (score >= 20) {
    return { level: 'HIGH', color: '#FF4500', emoji: '🟠', description: 'Elevated risk', class: 'high' };
  }
  if (score >= 12) {
    return { level: 'MODERATE', color: '#FFA500', emoji: '🟡', description: 'Moderate risk', class: 'moderate' };
  }
  if (score >= 6) {
    return { level: 'LOW', color: '#FFD700', emoji: '🟡', description: 'Low risk', class: 'low' };
  }
  if (score >= 2) {
    return { level: 'VERY LOW', color: '#90EE90', emoji: '🟢', description: 'Very safe', class: 'safe' };
  }
  return { level: 'MINIMAL', color: '#00AA00', emoji: '🟢', description: 'Extremely safe', class: 'safe' };
}

// Get risk color class from score
function getRiskColorClass(score) {
  if (score >= 30) return 'danger';
  if (score >= 20) return 'high';
  if (score >= 12) return 'moderate';
  if (score >= 6) return 'low';
  return 'safe';
}

// Determine which city based on coordinates
function detectCity(lat, lon) {
  // SF bounds
  if (lat >= 37.70 && lat <= 37.84 && lon >= -122.52 && lon <= -122.35) {
    return 'sf';
  }
  // NYC bounds
  if (lat >= 40.48 && lat <= 40.92 && lon >= -74.26 && lon <= -73.70) {
    return 'nyc';
  }
  // LA bounds
  if (lat >= 33.70 && lat <= 34.34 && lon >= -118.68 && lon <= -118.14) {
    return 'la';
  }
  return null;
}

// Toast Notification System
function showToast(message, type = 'info', duration = 3000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  const icons = {
    success: '✅',
    error: '❌',
    info: 'ℹ️'
  };
  
  toast.innerHTML = `
    <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
    <span>${message}</span>
  `;
  
  container.appendChild(toast);
  
  // Trigger animation
  setTimeout(() => toast.classList.add('show'), 10);
  
  // Remove after duration
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => container.removeChild(toast), 300);
  }, duration);
}

// Mobile Menu Toggle
function toggleMobileMenu() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('mobile-overlay');
  
  if (sidebar.classList.contains('mobile-open')) {
    sidebar.classList.remove('mobile-open');
    overlay.classList.remove('active');
  } else {
    sidebar.classList.add('mobile-open');
    overlay.classList.add('active');
  }
}

// Helper function to lighten/darken color
function adjustColorBrightness(color, percent) {
  const num = parseInt(color.replace('#', ''), 16);
  const amt = Math.round(2.55 * percent);
  const R = (num >> 16) + amt;
  const G = (num >> 8 & 0x00FF) + amt;
  const B = (num & 0x0000FF) + amt;
  return '#' + (0x1000000 + (R < 255 ? R < 1 ? 0 : R : 255) * 0x10000 +
    (G < 255 ? G < 1 ? 0 : G : 255) * 0x100 +
    (B < 255 ? B < 1 ? 0 : B : 255))
    .toString(16).slice(1);
}

// Make functions globally accessible
window.crimeWeights = crimeWeights;
window.getDistance = getDistance;
window.getRecencyFactor = getRecencyFactor;
window.getTimeMultiplier = getTimeMultiplier;
window.calculateRiskScoreFromIncidents = calculateRiskScoreFromIncidents;
window.getRiskLevel = getRiskLevel;
window.getRiskColorClass = getRiskColorClass;
window.detectCity = detectCity;
window.showToast = showToast;
window.toggleMobileMenu = toggleMobileMenu;
window.adjustColorBrightness = adjustColorBrightness;


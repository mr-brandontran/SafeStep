# SafeStep - Location Safety Tracking App

A real-time family location sharing application with crime risk assessment for San Francisco, New York City, and Los Angeles.

## Features

- **Real-time Location Tracking**: Share locations with family members
- **Crime Risk Assessment**: Get safety scores based on recent crime data
- **Multi-City Support**: Works with SF, NYC, and LA crime data
- **Interactive Maps**: Google Maps integration with heatmaps and crime pins
- **Family Management**: Create family groups and invite members
- **Demo Mode**: Test the app without authentication

## Project Structure

```
/
├── config/
│   └── cities.js          # City configurations (bounds, API endpoints)
├── public/
│   ├── styles/
│   │   └── main.css       # Extracted CSS styles
│   ├── scripts/           # JavaScript modules (to be created)
│   ├── assets/
│   │   └── logo.png
│   ├── index.html         # Main app page
│   ├── auth.html          # Login/signup page
│   └── join-family.html   # Family setup page
├── data/                  # Crime data cache (gitignored)
│   ├── sf/cache.json
│   ├── nyc/cache.json
│   └── la/cache.json
├── server.js              # Express server
├── package.json
└── .env                   # Environment variables (not in repo)
```

## Setup

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Configure Environment Variables**
   Create a `.env` file (no required variables for basic operation):
   ```
   # Optional: Add any environment variables here
   ```

3. **Start the Server**
   ```bash
   npm start
   ```

4. **Access the App**
   - Main app: http://localhost:3000
   - Login: http://localhost:3000/auth.html
   - Demo mode: Click "Skip Login" button

## Tech Stack

- **Backend**: Node.js, Express.js
- **Frontend**: HTML5, Tailwind CSS, Vanilla JavaScript
- **Database**: Firebase Realtime Database
- **Authentication**: Firebase Auth
- **Maps**: Google Maps API

## API Endpoints

- `GET /api/crime-data` - Fetch crime data for cities
- `GET /api/crimes-nearby` - Get crimes near a location

## Data Sources

- **San Francisco**: data.sfgov.org
- **New York City**: data.cityofnewyork.us
- **Los Angeles**: data.lacity.org

## Notes

- Crime data is cached for 24 hours
- Cache files are stored in `data/[city]/cache.json`
- Demo mode bypasses Firebase authentication

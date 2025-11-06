# City Data Directories

This directory contains city-specific data files and cache files.

## Structure

```
data/
├── sf/          # San Francisco data
│   └── cache.json
└── nyc/         # New York City data
    └── cache.json
```

## Cache Files

Each city has its own cache file (`cache.json`) that stores:
- Crime incident data
- Timestamp of last fetch
- Download date
- City metadata

Cache files are automatically generated when data is fetched from the city APIs and are used to avoid repeated API calls (24-hour cache duration).

## Notes

- Cache files are excluded from git (see `.gitignore`)
- Cache files are automatically created when the server fetches fresh data
- Each city's cache is managed independently


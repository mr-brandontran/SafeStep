# Google Maps API Setup Guide

This application now uses Google Maps instead of OpenStreetMap. Follow these steps to set up your API key.

## Step 1: Get a Google Maps API Key

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Enable the required APIs:
   - **Maps JavaScript API** (required)
   - **Geocoding API** (required for address search)
   - **Places API** (optional, but recommended)
4. Go to **Credentials** → **Create Credentials** → **API Key**
5. Copy your API key

## Step 2: Configure API Key Restrictions (Recommended)

1. Click on your API key to edit it
2. Under **Application restrictions**, select **HTTP referrers (web sites)**
3. Add your domain(s):
   - `localhost:*` (for local development)
   - `your-domain.com/*` (for production)
4. Under **API restrictions**, select **Restrict key**
5. Choose:
   - Maps JavaScript API
   - Geocoding API
   - (Optional) Places API
6. Save

## Step 3: Add API Key to Your App

Open `public/index.html` and find line 9:

```html
<script src="https://maps.googleapis.com/maps/api/js?key=YOUR_GOOGLE_MAPS_API_KEY&libraries=visualization,places&callback=initMap" async defer></script>
```

Replace `YOUR_GOOGLE_MAPS_API_KEY` with your actual API key:

```html
<script src="https://maps.googleapis.com/maps/api/js?key=AIzaSyYourActualKeyHere&libraries=visualization,places&callback=initMap" async defer></script>
```

## Step 4: Test Your Setup

1. Start your server: `npm start`
2. Open `http://localhost:3000` in your browser
3. Check the browser console for any API errors
4. Try searching for a location
5. Click on the map to add a location

## Pricing

Google Maps offers a **$200/month free credit** which covers:
- ~28,000 map loads
- ~40,000 geocoding requests

After the free tier:
- Maps JavaScript API: ~$7 per 1,000 loads
- Geocoding API: $5 per 1,000 requests

For most small applications, you'll stay within the free tier.

## Troubleshooting

### "This page can't load Google Maps correctly"
- Check that your API key is correct
- Verify that Maps JavaScript API is enabled
- Check API key restrictions

### "Geocoding failed"
- Verify Geocoding API is enabled
- Check browser console for error messages
- Ensure API key restrictions allow your domain

### Map not loading
- Check browser console for errors
- Verify `initMap` function is defined globally
- Check that Google Maps script is loading (Network tab)

## Security Notes

- **Never commit your API key to version control**
- Use environment variables or server-side configuration for production
- Always set API key restrictions
- Monitor your API usage in Google Cloud Console

## Additional Resources

- [Google Maps JavaScript API Docs](https://developers.google.com/maps/documentation/javascript)
- [Geocoding API Docs](https://developers.google.com/maps/documentation/geocoding)
- [Pricing Information](https://developers.google.com/maps/billing-and-pricing/pricing)


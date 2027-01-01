import requests
import re
import difflib

def sanitize_city(city_name):
    if not city_name:
        return ""
    # শুধু অক্ষর, সংখ্যা, স্পেস, কমা এবং ড্যাশ অনুমোদিত (ইনজেকশন প্রতিরোধে)
    cleaned = re.sub(r'[^a-zA-Z0-9\s,\-\.]', '', str(city_name))
    return cleaned.strip()[:50]


GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"


def suggest_city(name):
    """Up to two closest real city names the geocoder knows (may be empty).

    The geocoder has no fuzzy search, so ask it for a few names that start
    like the query and pick the closest ones by edit distance.
    """
    try:
        candidates = []
        for n in (4, 3, 2):
            prefix = name[:n]
            if len(prefix) < 2:
                continue
            res = requests.get(GEO_URL, params={"name": prefix, "count": 20}, timeout=5).json()
            for item in (res.get("results") or []) if isinstance(res, dict) else []:
                c = item.get("name")
                if c:
                    candidates.append(c)
            if candidates:
                break
        if not candidates:
            return []
        # the geocoder lists many places with the same name (London UK, London
        # Canada ...), so drop repeats before picking the closest two
        candidates = list(dict.fromkeys(candidates))
        return difflib.get_close_matches(name, candidates, n=2, cutoff=0.4)
    except Exception:
        return []

def get_real_storm_data(city=None, lat=None, lon=None):
    try:
        location_name = "Unknown"
        clean_city = sanitize_city(city)
        
        if clean_city:
            geo_url = "https://geocoding-api.open-meteo.com/v1/search"
            # SECURITY FIX: Using params dictionary to prevent URL Parameter Pollution
            try:
                geo_res = requests.get(geo_url, params={"name": clean_city, "count": 1}, timeout=5).json()
            except Exception:
                geo_res = {}
            if isinstance(geo_res, dict) and geo_res.get("results"):
                lat = float(geo_res["results"][0]["latitude"])
                lon = float(geo_res["results"][0]["longitude"])
                location_name = sanitize_city(geo_res["results"][0]["name"])
            elif lat is not None and lon is not None:
                # The name is only a label (the browser reverse-geocodes a
                # place like "Andaman Sea", which is not a city). The
                # coordinates it sent are still good, so use them.
                lat = max(-90.0, min(90.0, float(lat)))
                lon = max(-180.0, min(180.0, float(lon)))
                location_name = clean_city
            else:
                return {"error": "City not found", "suggestions": suggest_city(clean_city)}
        elif lat is not None and lon is not None:
            # SECURITY FIX: Ensure lat and lon are valid floats within geographical bounds
            lat = max(-90.0, min(90.0, float(lat)))
            lon = max(-180.0, min(180.0, float(lon)))
            location_name = "Precise GPS Location"
        else:
            # SECURITY FIX: Switched to HTTPS endpoint (ipinfo.io) instead of unencrypted HTTP
            # If the IP lookup fails, fall back to the default coordinates instead of
            # failing the whole request (weather data is still useful without a city name).
            try:
                loc_res = requests.get("https://ipinfo.io/json", timeout=5).json()
                if not isinstance(loc_res, dict):
                    loc_res = {}
            except Exception:
                loc_res = {}
            loc_coords = loc_res.get("loc", "20.59,78.96").split(",")
            lat = float(loc_coords[0]) if len(loc_coords) == 2 else 20.59
            lon = float(loc_coords[1]) if len(loc_coords) == 2 else 78.96
            location_name = sanitize_city(loc_res.get("city", "")) or "Approximate Location"

        url = "https://api.open-meteo.com/v1/forecast"
        weather_params = {
            "latitude": lat,
            "longitude": lon,
            "current": "temperature_2m,relative_humidity_2m,precipitation,surface_pressure,weather_code,wind_speed_10m",
            "hourly": "precipitation_probability,cape",
            "forecast_hours": 24,
            "timezone": "auto"
        }
        weather_res = requests.get(url, params=weather_params, timeout=5).json()
        current = weather_res.get("current", {})
        hourly = weather_res.get("hourly", {})
        
        tz_name = weather_res.get("timezone", "UTC")
        tz_abbr = weather_res.get("timezone_abbreviation", "UTC")
        
        wmo_code = current.get("weather_code", 0)
        
        if wmo_code in [95, 96, 99]:
            storm_status = "THUNDERSTORM DETECTED"
            risk_level = "CRITICAL"
            chart_val = 100 
        elif wmo_code >= 50:
            storm_status = "Rain / Heavy Precipitation"
            risk_level = "ELEVATED"
            chart_val = 50   
        else:
            storm_status = "Clear / No Storm Activity"
            risk_level = "LOW"
            chart_val = 10   
            
        rain_chance = hourly.get("precipitation_probability", [0])[0] if "precipitation_probability" in hourly else 0
        cape_val = hourly.get("cape", [0])[0] if "cape" in hourly else 0

        # 24-hour trend: rain probability and CAPE for each of the next 24 hours
        hourly_times = hourly.get("time", []) or []
        hourly_rain = hourly.get("precipitation_probability", []) or []
        hourly_cape = hourly.get("cape", []) or []
        trend = [
            {
                "time": hourly_times[i],
                "rain": hourly_rain[i] if i < len(hourly_rain) and hourly_rain[i] is not None else 0,
                "cape": hourly_cape[i] if i < len(hourly_cape) and hourly_cape[i] is not None else 0,
            }
            for i in range(min(24, len(hourly_times)))
        ]

        return {
            "location": location_name,
            "timezone": tz_name,
            "timezone_abbr": tz_abbr,
            "temperature": current.get("temperature_2m", 0),
            "temp": current.get("temperature_2m", 0),
            "wind": current.get("wind_speed_10m", 0),
            "humidity": current.get("relative_humidity_2m", 0),
            "pressure": current.get("surface_pressure", 0),
            "cape": cape_val,
            "rain_chance": rain_chance,
            "status": storm_status,
            "risk": risk_level,
            "chart_val": chart_val,
            "trend": trend,
            "lat": lat,
            "lon": lon
        }
    except Exception:
        # SECURITY FIX: Do not expose raw exception details to the client
        return {
            "location": "Offline/Error", 
            "timezone": "UTC",
            "timezone_abbr": "UTC",
            "temperature": 0, 
            "temp": 0,
            "wind": 0, 
            "humidity": 0,
            "pressure": 0,
            "cape": 0,
            "rain_chance": 0,
            "status": "API Error", 
            "risk": "UNKNOWN", 
            "chart_val": 0
    }

def get_frequency():
    """Legacy helper for the desktop scripts (gui_app.py, lightning_alert.py):
    a rough lightning frequency in Hz, from the CAPE at the caller's location."""
    data = get_real_storm_data()
    cape = data.get("cape") or 0
    try:
        return round(max(0.0, min(150.0, float(cape) / 20.0)), 1)
    except (TypeError, ValueError):
        return 0.0

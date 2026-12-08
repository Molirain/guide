import type { WeatherData } from '@/types';

const WEATHER_CACHE_KEY = 'focusguide:weather:v1';
const WEATHER_TTL_MS = 30 * 60 * 1000; // 30 minutes

export interface GeoCityResult {
  id: number;
  name: string;
  country: string;
  admin1?: string;
  latitude: number;
  longitude: number;
}

export function readCachedWeather(city: string, lat: number, lon: number): WeatherData | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as WeatherData;
    const sameCoords = Math.abs(data.latitude - lat) < 0.05 && Math.abs(data.longitude - lon) < 0.05;
    if (
      (sameCoords || data.city === city) &&
      Date.now() - data.fetchedAt < WEATHER_TTL_MS
    ) {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchOpenMeteoWeather(
  city: string,
  latitude: number,
  longitude: number,
  force = false,
): Promise<WeatherData> {
  if (!force) {
    const cached = readCachedWeather(city, latitude, longitude);
    if (cached) return cached;
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(latitude)}` +
    `&longitude=${encodeURIComponent(longitude)}` +
    `&current=temperature_2m,weather_code,is_day` +
    `&daily=temperature_2m_max,temperature_2m_min` +
    `&timezone=auto&forecast_days=1`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Open-Meteo HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    current?: {
      temperature_2m?: number;
      weather_code?: number;
      is_day?: number;
    };
    daily?: {
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
    };
  };

  const data: WeatherData = {
    city,
    latitude,
    longitude,
    temperature: Math.round(json.current?.temperature_2m ?? 20),
    tempMax: Math.round(json.daily?.temperature_2m_max?.[0] ?? 24),
    tempMin: Math.round(json.daily?.temperature_2m_min?.[0] ?? 15),
    weatherCode: json.current?.weather_code ?? 0,
    isDay: (json.current?.is_day ?? 1) === 1,
    fetchedAt: Date.now(),
  };

  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota errors.
  }

  return data;
}

export async function searchCities(query: string): Promise<GeoCityResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=6&language=zh&format=json`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const json = (await res.json()) as { results?: GeoCityResult[] };
  return json.results || [];
}

export function describeWeatherCode(code: number): { label: string; kind: 'sun' | 'partly' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog' } {
  if (code === 0) return { label: '晴', kind: 'sun' };
  if (code <= 2) return { label: '多云', kind: 'partly' };
  if (code === 3) return { label: '阴', kind: 'cloud' };
  if (code === 45 || code === 48) return { label: '雾', kind: 'fog' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { label: '雨', kind: 'rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: '雪', kind: 'snow' };
  if (code >= 95) return { label: '雷雨', kind: 'storm' };
  return { label: '多云', kind: 'partly' };
}

export function formatTemp(celsius: number, unit: 'C' | 'F'): string {
  if (unit === 'F') {
    return `${Math.round((celsius * 9) / 5 + 32)}°F`;
  }
  return `${Math.round(celsius)}°C`;
}

import { weatherHint, type Weather, type WeatherHint } from "../domain/weather";
import { getProfile } from "./accounts";
import type { Ctx } from "./context";

/*
 * Weather from Open-Meteo, a free service for non-commercial use that needs no
 * key (open-meteo.com, CC BY 4.0). Answers are kept for 30 minutes, so a busy
 * page cannot use up its limits. If it does not answer, the page shows nothing.
 */

const KEEP_MS = 30 * 60 * 1000;
const kept = new Map<string, { at: number; weather: Weather }>();

export async function weatherHere(ctx: Ctx, fetcher: typeof fetch = fetch): Promise<WeatherHint | null> {
  const profile = await getProfile(ctx.db, ctx.userId);
  const key = `${profile.lat.toFixed(1)},${profile.lng.toFixed(1)}`;
  let entry = kept.get(key);
  if (!entry || ctx.now.getTime() - entry.at > KEEP_MS) {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${profile.lat.toFixed(3)}&longitude=${profile.lng.toFixed(3)}` +
      "&current=temperature_2m,weather_code&timezone=Asia%2FKolkata";
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) return null;
      const body = (await response.json()) as { current?: { temperature_2m?: number; weather_code?: number } };
      const { temperature_2m, weather_code } = body.current ?? {};
      if (typeof temperature_2m !== "number" || typeof weather_code !== "number") return null;
      entry = { at: ctx.now.getTime(), weather: { temperature: temperature_2m, code: weather_code } };
      kept.set(key, entry);
    } catch {
      return null;
    }
  }
  return weatherHint(profile.city, entry.weather);
}

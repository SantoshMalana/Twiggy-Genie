/** The current weather where the user is, as the weather service reports it. */
export interface Weather {
  temperature: number;
  /** A WMO weather code. */
  code: number;
}

export interface WeatherHint {
  mood: "rain" | "hot" | "cool" | "mild";
  text: string;
  /** Something to ask Genie, sent when the user taps it. */
  idea?: string;
}

const RAIN = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 97, 99]);

/**
 * Turns the weather into a food idea. Plain rules, no AI. Every idea names
 * dishes that the menus really have, and Genie still checks them against the
 * user's diet and allergies like any other request.
 */
export function weatherHint(city: string, weather: Weather): WeatherHint {
  const degrees = `${Math.round(weather.temperature)}°C`;
  if (RAIN.has(weather.code)) {
    return { mood: "rain", text: `It's raining in ${city}. Something hot?`, idea: "Something hot for the rain, like vada pav or pav bhaji" };
  }
  if (weather.temperature >= 32) {
    return { mood: "hot", text: `It's ${degrees} in ${city}. Something cool and light?`, idea: "Something cool and light, like a dessert or a salad" };
  }
  if (weather.temperature <= 18) {
    return { mood: "cool", text: `A cool ${degrees} in ${city}. Something warm?`, idea: "Something warm, like dal makhani or biryani" };
  }
  return { mood: "mild", text: `A pleasant ${degrees} in ${city}.` };
}

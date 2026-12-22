/**
 * One line of JSON per request, so Vercel's log search can filter by any field
 * and the eval report can add up times. Never log tokens, emails or passwords.
 */
export function logEvent(event: {
  kind: "http" | "tool" | "llm";
  name: string;
  result: string;
  ms: number;
  [extra: string]: string | number | undefined;
}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
}

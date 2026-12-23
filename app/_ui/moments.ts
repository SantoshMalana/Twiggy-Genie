/**
 * A greeting and ideas that fit the time of day in India. Worked out in
 * India's time zone, so the server and the browser agree.
 */
export function moment(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
  if (hour >= 5 && hour < 11) {
    return {
      greeting: "Good morning! Breakfast?",
      ideas: ["Idli or dosa, not too spicy", "Aloo paratha under ₹250", "Kuch halka sa nashta"],
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      greeting: "Good afternoon! Lunch time?",
      ideas: ["A filling lunch under ₹300", "Biryani that arrives in 30 minutes", "Thali chahiye, zyada teekha nahi"],
    };
  }
  if (hour >= 16 && hour < 19) {
    return {
      greeting: "Evening snack?",
      ideas: ["Something spicy under ₹200", "Pav bhaji or chaat", "Kuch chatpata khilao"],
    };
  }
  if (hour >= 19 && hour < 23) {
    return {
      greeting: "Good evening! What's for dinner?",
      ideas: ["Dinner under ₹400 that arrives fast", "Something spicy under ₹300", "Kuch meetha bhi chahiye"],
    };
  }
  return {
    greeting: "Late-night cravings?",
    ideas: ["Something sweet", "A quick bite that arrives fast", "Kuch halka khilao"],
  };
}

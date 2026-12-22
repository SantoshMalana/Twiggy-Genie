/** Every number we chose ourselves lives here, so it is easy to find and change. */
export const settings = {
  eta: {
    roadFactor: 1.3, // roads are longer than a straight line
    speedKmh: 25, // a delivery rider in city traffic
  },
  order: {
    highValuePaise: 2_000_00, // the brief: ask again above ₹2,000
    confirmationMinutes: 10,
    maxQuantity: 20, // also enforced by the database
    // Seconds after ordering when each status starts. A demo delivery takes 4 minutes.
    timelineSeconds: {
      PLACED: 0,
      ACCEPTED: 20,
      PREPARING: 90, // cancelling is possible until here
      OUT_FOR_DELIVERY: 150,
      DELIVERED: 240,
    },
  },
  tokenDays: { login: 7, mcp: 60, eval: 7 },
  search: {
    defaultLimit: 5,
    maxLimit: 10,
    dishesPerRestaurant: 3,
    wordSimilarity: 0.5, // "biriyani" still finds "biryani"
  },
} as const;

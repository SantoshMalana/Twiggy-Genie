/** 2448 becomes ₹2,448. Prices are stored in paise, so divide by 100 first. */
export function rupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

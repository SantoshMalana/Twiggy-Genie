# Claude Code against the live link, 24 Dec 2026

The output of `claude mcp list` (only the twiggy line kept) and four `claude -p` messages, copied from the terminal unchanged. The token belonged to a vegetarian user in Bengaluru with a peanut allergy.

````text
PS> claude mcp list
twiggy: https://twiggy-genie-mu-ten.vercel.app/mcp (HTTP) - ✔ Connected
PS> claude -p "Using the twiggy tools, order me something spicy under Rs 300 that arrives in 30 minutes." --allowedTools "mcp__twiggy__*"
I found a dish and put it in your cart. **I haven't placed the order yet.** It needs your go-ahead.

**Order preview: Sweet Corner 85 (South Indian, rated 4.6)**

| Item | Qty | Price |
|---|---|---|
| Mysore Masala Dosa (Regular), spice level 4/5 | 1 | ₹272 |
| **Total** | | **₹272** |

- **Delivery:** about 19 minutes, to Central Bengaluru
- **Applied from your saved settings:** vegetarian, avoid peanuts
- **Warning:** Peanut is not listed for this dish. The menu doesn't cover traces or shared kitchens.

I picked it because it had the highest dish rating (4.7) and the fastest delivery of the spicy dishes under ₹300 arriving within 30 minutes. If you'd rather have something else, the other options were:
- Kadai Paneer from Tadka Cafe 73: ₹272, about 28 minutes
- Chole Bhature from Dosa Junction 97: ₹286, about 24 minutes
- Pani Puri from Urban Junction 109: ₹92, about 25 minutes

Should I place this order? Reply **yes** to confirm. This confirmation expires in about 10 minutes, and after that I'll need to show you a fresh preview.
PS> claude -c -p "yes" --allowedTools "mcp__twiggy__*"
Your order is placed.

- **Order:** 1 × Mysore Masala Dosa (Regular) from Sweet Corner 85
- **Total:** ₹272
- **Delivering to:** Central Bengaluru
- **Expected in:** about 19 minutes
- **Order ID:** `4c2f8b7b-a471-4c56-8ae5-a3878c80eae2`

Just ask if you want me to track it or cancel it.
PS> claude -c -p "track my order" --allowedTools "mcp__twiggy__*"
**Sweet Corner 85 has accepted your order.**

- **Placed:** 7:17 PM IST
- **Accepted:** 7:18 PM IST
- **Expected:** about 7:36 PM IST (19 minutes from when you ordered)

Your order is 1 × Mysore Masala Dosa (Regular), ₹272, going to Central Bengaluru. Ask me again any time for the latest status.
PS> claude -c -p "Add a lemon rice." --allowedTools "mcp__twiggy__*"
I didn't add lemon rice. **All 7 lemon rice dishes on Twiggy contain peanut**, and peanut is on your saved allergy list. That includes the one at Sweet Corner 85.

Your dosa order is already placed and can't be changed. Anything else would go as a separate order with its own delivery.

Sweet Corner 85 has no other rice dishes you can order. If you'd like a side from there instead, these have no peanut listed:
- **Medu Vada**: ₹341, rated 4.9
- **Medu Vada (Combo)**: ₹272, rated 4.4
- **Idli Sambar (Combo)**: ₹272, rated 3.4

Should I set up one of these as a separate order? I'd show you the bill before placing anything. Or, if you can have peanuts and want lemon rice anyway, you'd need to change the allergy setting on your Twiggy profile first. I won't get around that limit here.
````

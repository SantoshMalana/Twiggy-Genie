import { readQuery, userRoute } from "@/src/http/handle";
import { searchInput, searchRestaurants } from "@/src/services/catalogue";

export const GET = userRoute("search", (ctx, request) =>
  searchRestaurants(ctx, readQuery(request, searchInput)),
);

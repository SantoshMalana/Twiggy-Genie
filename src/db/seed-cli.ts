import { connect } from "./client";
import { seed } from "./seed";

const { db, close } = connect();
const result = await seed(db);
await close();
console.log(
  `Loaded ${result.restaurants} restaurants and ${result.dishes} dishes. ` +
    `${result.flagged} restaurants tried to hide instructions in their description.`,
);

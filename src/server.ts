import { mongo } from "./db/mongo.js";
import { createApp } from "./app.js";
import { config } from "./config.js";

await mongo.connect();
const app = createApp();

app.listen(config.port, () => {
  console.log(`api listening on ${config.port}`);
});

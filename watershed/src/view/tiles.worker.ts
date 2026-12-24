import { bake } from "./bake.ts";

const tiles = bake();
self.postMessage(tiles, [tiles.cloud.buffer, tiles.rock.buffer, tiles.cedar.buffer, tiles.house.buffer]);

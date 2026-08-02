import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Script } from "node:vm";

const directory = "apps-script";
const files = readdirSync(directory).filter((name) => name.endsWith(".gs"));

for (const file of files) {
  const path = join(directory, file);
  new Script(readFileSync(path, "utf8"), { filename: path });
}

console.log(`checked ${files.length} Apps Script files`);

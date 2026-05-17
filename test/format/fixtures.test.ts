import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import * as prettier from "prettier";

import plugin from "../../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, "__fixtures__");

interface Fixture {
  name: string;
  input: string;
  options: Record<string, unknown>;
}

const loadFixtures = (): Fixture[] => {
  if (!fs.existsSync(FIXTURES)) return [];
  const out: Fixture[] = [];
  for (const dir of fs.readdirSync(FIXTURES)) {
    const dirPath = path.join(FIXTURES, dir);
    if (!fs.statSync(dirPath).isDirectory()) continue;
    const inputPath = path.join(dirPath, "input.as");
    if (!fs.existsSync(inputPath)) continue;
    const optsPath = path.join(dirPath, "options.json");
    const options = fs.existsSync(optsPath)
      ? (JSON.parse(fs.readFileSync(optsPath, "utf8")) as Record<
          string,
          unknown
        >)
      : {};
    out.push({
      name: dir,
      input: fs.readFileSync(inputPath, "utf8"),
      options,
    });
  }
  return out;
};

const format = (src: string, opts: Record<string, unknown>) =>
  prettier.format(src, {
    parser: "angelscript",
    plugins: [plugin as unknown as prettier.Plugin],
    ...opts,
  });

describe("format fixtures", () => {
  const fixtures = loadFixtures();
  if (fixtures.length === 0) {
    it.skip("no fixtures present", () => undefined);
    return;
  }
  for (const fx of fixtures) {
    it(`formats ${fx.name}`, async () => {
      const out = await format(fx.input, fx.options);
      expect(out).toMatchSnapshot();
      // Idempotency: running format again must not change output.
      const out2 = await format(out, fx.options);
      expect(out2).toBe(out);
    });
  }
});

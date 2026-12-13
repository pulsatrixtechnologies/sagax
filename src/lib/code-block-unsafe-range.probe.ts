// Child of the fence-meta regression test. Imports the real parser.
// The parent kills this process when its deadline passes.
import { parseCodeFenceMeta } from "./code-block";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk);

try {
  const metas = JSON.parse(Buffer.concat(chunks).toString()) as string[];
  const parsed = metas.map((meta) => parseCodeFenceMeta(meta));
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(JSON.stringify(parsed), (error) => (error ? reject(error) : resolve()));
  });
  process.exit(0);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

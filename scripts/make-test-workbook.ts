/**
 * Builds a small test workbook whose creators and manager are all YOUR OWN inbox,
 * using Gmail plus-addresses (you+cr-001@gmail.com …). Safe for testing real sending.
 *   npm run test-workbook -- you@gmail.com [count]
 * Output: data/glowleaf-test-campaign.xlsx (git-ignored, never uploaded).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { buildWorkbookBytes, sampleSheets } from "../src/lib/domain/sample-workbook";

const [email, countArg] = process.argv.slice(2);
if (!email || !/^[^\s@+]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: npm run test-workbook -- you@gmail.com [count]   (plain address, no +tag)");
  process.exit(1);
}
const count = Math.min(12, Math.max(1, Number(countArg ?? 4) || 4));
const [local, domain] = email.toLowerCase().split("@");
const plus = (tag: string) => `${local}+${tag}@${domain}`;

const s = sampleSheets();
const creators = s.Creators.slice(0, count + 1).map((row, i) => (i === 0 ? row : [...row.slice(0, 2), plus(String(row[0]).toLowerCase()), ...row.slice(3)]));
const invitations = s.Invitations.slice(0, count + 1).map((row, i) => (i === 0 ? row : [...row.slice(0, 6), plus("manager")]));

mkdirSync("data", { recursive: true });
writeFileSync("data/glowleaf-test-campaign.xlsx", buildWorkbookBytes({ Creators: creators, Invitations: invitations }));
console.log(`Wrote data/glowleaf-test-campaign.xlsx with ${count} creators.`);
console.log(`Creators: ${creators.slice(1).map((r) => r[2]).join(", ")}`);
console.log(`Manager:  ${plus("manager")}`);

/** Writes downloadable sample workbooks to public/samples. Run: npm run samples */
import { writeFileSync } from "node:fs";
import { buildWorkbookBytes, sampleSheets } from "../src/lib/domain/sample-workbook";

const out = (name: string, bytes: Uint8Array) => {
  writeFileSync(`public/samples/${name}`, bytes);
  console.log(`wrote public/samples/${name}`);
};

out("glowleaf-sample-campaign.xlsx", buildWorkbookBytes(sampleSheets()));

// Deliberately broken copy: shows several validation errors at once.
const bad = sampleSheets();
bad.Creators = bad.Creators.map((r) => [...r]);
bad.Invitations = bad.Invitations.map((r) => [...r]);
bad.Creators[2][2] = "";            // CR-002 missing email
bad.Creators[4][5] = 5000;          // CR-004 max fee below standard
bad.Invitations[3][0] = "INV-001";  // duplicate invite ID
bad.Invitations[5][1] = "CR-404";   // unknown creator
bad.Invitations[7][6] = "";         // missing manager email
out("glowleaf-invalid-example.xlsx", buildWorkbookBytes(bad));

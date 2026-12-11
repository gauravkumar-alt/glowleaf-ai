/**
 * Sample campaign data (fictional creators, example.com addresses so nothing real is ever emailed)
 * plus a helper that turns plain rows into .xlsx bytes. Used by tests, sample downloads and the simulator.
 */
import * as XLSX from "xlsx";

export type Row = (string | number | null)[];
export type SheetSpec = Record<string, Row[]>; // sheet name -> rows (first row = headers)

export const CREATOR_HEADERS = ["Creator ID", "Creator Name", "Email", "Niche", "Standard Fee", "Maximum Approved Fee"];
export const INVITATION_HEADERS = ["Invite ID", "Creator ID", "Campaign", "Product", "Deliverables", "Posting Deadline", "Manager Email"];

export const MANAGER_EMAIL = "brand.manager@glowleaf.example.com";
const CAMPAIGN = "Monsoon Glow 2027";
const PRODUCT = "Glowleaf Niacinamide Dew Serum";
const DELIVERABLES = "1 Instagram Reel + 2 Stories";
const DEADLINE = "2027-01-15";

const CREATORS: [string, string, string, number, number][] = [
  ["CR-001", "Aanya Mehra", "Skincare", 12000, 15000],
  ["CR-002", "Rohan Iyer", "Men's grooming", 10000, 13000],
  ["CR-003", "Kavya Nair", "Clean beauty", 15000, 18000],
  ["CR-004", "Ishita Kapoor", "Lifestyle", 9000, 11000],
  ["CR-005", "Arjun Desai", "Fitness", 8000, 10000],
  ["CR-006", "Meera Joshi", "Skincare", 14000, 17000],
  ["CR-007", "Zara Shaikh", "Makeup", 11000, 14000],
  ["CR-008", "Vikram Rao", "Wellness", 7000, 9000],
  ["CR-009", "Sana Qureshi", "Beauty reviews", 13000, 16000],
  ["CR-010", "Neha Bhatt", "Ayurveda", 10000, 12500],
  ["CR-011", "Kabir Malhotra", "Travel", 9500, 12000],
  ["CR-012", "Diya Sen", "Skincare", 12500, 15500],
];

export function sampleCreatorRows(): Row[] {
  return [
    CREATOR_HEADERS,
    ...CREATORS.map(([id, name, niche, std, max]) => [
      id,
      name,
      `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
      niche,
      std,
      max,
    ]),
  ];
}

export function sampleInvitationRows(): Row[] {
  return [
    INVITATION_HEADERS,
    ...CREATORS.map(([id], i) => [
      `INV-${String(i + 1).padStart(3, "0")}`,
      id,
      CAMPAIGN,
      PRODUCT,
      DELIVERABLES,
      DEADLINE,
      MANAGER_EMAIL,
    ]),
  ];
}

export function sampleSheets(): SheetSpec {
  return { Creators: sampleCreatorRows(), Invitations: sampleInvitationRows() };
}

export function buildWorkbookBytes(sheets: SheetSpec): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(out);
}

// ---------------------------------------------------------------- Mesa template sample
/** Mesa's input template headers (snake_case, no Product column). */
export const MESA_CREATOR_HEADERS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
export const MESA_INVITATION_HEADERS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

/** The 12-creator sample in Mesa's template format: public/samples/glowleaf-sample-data.xlsx and "Check sample data". */
export const MESA_SAMPLE_CREATORS: [string, string, string, number, number, string][] = [
  ["C001", "Riya Kapoor", "Skincare", 10000, 14000, "1 Reel and 2 Stories"],
  ["C002", "Aanya Mehra", "Skincare", 12000, 15000, "1 Reel and 2 Stories"],
  ["C003", "Rohan Iyer", "Men's grooming", 10000, 13000, "1 Reel"],
  ["C004", "Kavya Nair", "Clean beauty", 15000, 18000, "1 Reel and 3 Stories"],
  ["C005", "Ishita Kapoor", "Lifestyle", 9000, 11000, "2 Stories"],
  ["C006", "Arjun Desai", "Fitness", 8000, 10000, "1 Reel"],
  ["C007", "Meera Joshi", "Skincare", 14000, 17000, "1 Reel and 2 Stories"],
  ["C008", "Zara Shaikh", "Makeup", 11000, 14000, "1 Reel"],
  ["C009", "Vikram Rao", "Wellness", 7000, 9000, "2 Stories"],
  ["C010", "Sana Qureshi", "Beauty reviews", 13000, 16000, "1 Reel and 2 Stories"],
  ["C011", "Neha Bhatt", "Ayurveda", 10000, 12500, "1 Reel"],
  ["C012", "Kabir Malhotra", "Men's grooming", 9500, 12000, "1 Reel and 1 Story"],
];
export const MESA_SAMPLE_CAMPAIGN = "Glow Serum Launch";
export const MESA_SAMPLE_MANAGER = "manager@example.com";

export function mesaSampleSheets(): SheetSpec {
  return {
    Creators: [
      MESA_CREATOR_HEADERS,
      ...MESA_SAMPLE_CREATORS.map(([id, name, niche, std, max]) => [id, name, `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`, niche, std, max]),
    ],
    Invitations: [
      MESA_INVITATION_HEADERS,
      ...MESA_SAMPLE_CREATORS.map(([id, , , , , deliverables], i) => [
        `INV-${String(i + 1).padStart(3, "0")}`,
        id,
        MESA_SAMPLE_CAMPAIGN,
        deliverables,
        "2027-01-15",
        MESA_SAMPLE_MANAGER,
      ]),
    ],
  };
}

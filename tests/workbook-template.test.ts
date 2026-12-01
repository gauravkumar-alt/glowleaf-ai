/** Mesa's official input template (snake_case headers, no Product column) must be accepted as-is. */
import { describe, expect, it } from "vitest";
import { initialOfferBody } from "@/lib/domain/emails";
import { createRecord } from "@/lib/domain/engine";
import { buildWorkbookBytes } from "@/lib/domain/sample-workbook";
import { validateWorkbookBuffer } from "@/lib/domain/workbook";

const mesaTemplate = () => ({
  Creators: [
    ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"],
    ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
  ],
  Invitations: [
    ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"],
    ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2027-12-15", "manager@example.com"],
  ],
});

describe("Mesa input template", () => {
  it("validates with snake_case headers, post_deadline and no Product column", () => {
    const r = validateWorkbookBuffer(buildWorkbookBytes(mesaTemplate()), { today: "2027-01-01" });
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.invitations[0]).toMatchObject({ inviteId: "INV-001", product: "", postingDeadline: "2027-12-15", deliverables: "1 Reel and 2 Stories" });
    expect(r.creators[0]).toMatchObject({ creatorId: "C001", standardFee: 10000, maxFee: 14000 });
  });

  it("the offer email leaves out the Product line when there is no product", () => {
    const r = validateWorkbookBuffer(buildWorkbookBytes(mesaTemplate()), { today: "2027-01-01" });
    const body = initialOfferBody(createRecord("c", r.creators[0], r.invitations[0], "2027-01-01T00:00:00Z"));
    expect(body).not.toMatch(/Product:/);
    expect(body).toMatch(/Deliverables: 1 Reel and 2 Stories/);
  });

  it("a Product column that is present must still be filled in", () => {
    const t = mesaTemplate();
    t.Invitations[0].splice(3, 0, "product");
    t.Invitations[1].splice(3, 0, "");
    const r = validateWorkbookBuffer(buildWorkbookBytes(t), { today: "2027-01-01" });
    expect(r.valid).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: "MISSING_VALUE", column: "Product" });
  });
});

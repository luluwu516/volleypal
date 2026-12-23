import { describe, it, expect } from "vitest";
import { Envelope } from "../lib/forms/envelope";

// What the Apps Script scripts actually post. JSON.stringify keeps null
// properties, so an unset Script Property arrives as null, not missing.
const post = (o: object) => Envelope.safeParse(JSON.parse(JSON.stringify(o)));

describe("form webhook envelope", () => {
  it("accepts null tournament_id (team form script without TOURNAMENT_ID)", () => {
    const r = post({
      tournament_id: null,
      submitted_at: "2027-01-10T18:00:00.000Z",
      form_response_id: "2_ABaOnud:1799604000000",
      form_type: "team_registration",
      responses: { 隊伍名稱: ["測試隊"] },
    });
    expect(r.success).toBe(true);
    expect(r.data?.form_response_id).toBe("2_ABaOnud:1799604000000");
  });

  it("accepts what testOnFormSubmit sends: form_response_id null", () => {
    const r = post({
      tournament_id: "11111111-1111-4111-8111-111111111111",
      submitted_at: new Date().toISOString(),
      form_response_id: null,
      form_type: "registration",
      responses: { "姓名 / Legal Name": ["測試球員"] },
    });
    expect(r.success).toBe(true);
    expect(r.data?.form_response_id).toBeNull();
  });

  it("accepts every optional field as null or missing", () => {
    expect(
      post({ tournament_id: null, submitted_at: null, form_type: null, form_response_id: null, responses: {} })
        .success,
    ).toBe(true);
    expect(post({ responses: {} }).success).toBe(true);
  });

  it("treats a blank form_response_id as none, so two blanks don't collide", () => {
    expect(post({ form_response_id: "", responses: {} }).data?.form_response_id).toBeNull();
    expect(post({ form_response_id: "  ", responses: {} }).data?.form_response_id).toBeNull();
  });

  it("still rejects a body without responses", () => {
    expect(post({ form_type: "registration" }).success).toBe(false);
    expect(post({ responses: null }).success).toBe(false);
  });
});

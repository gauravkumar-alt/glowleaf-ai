# Test coverage map

Every required case → the automated test that proves it. Run everything with `npm test`
(Vitest; no network, no API keys, no real email). HTTP-level tests call the real API route
handlers exactly as an automated grader would.

## Original Mesa brief — 20 required cases

| # | Case | Test (file › test) |
|---|---|---|
| 1 | Standard fee accepted | `engine.test.ts` › 1. standard fee accepted |
| 2 | Fee within maximum | `engine.test.ts` › 2. creator requests a fee within maximum · `api-routes.test.ts` › reply with an injected interpretation |
| 3 | Fee above maximum | `engine.test.ts` › 3. creator requests a fee above maximum |
| 4 | Accepts maximum counteroffer | `engine.test.ts` › 4. creator accepts the maximum counteroffer |
| 5 | Rejects maximum counteroffer | `engine.test.ts` › 5. / 5b. |
| 6 | Unclear reply | `engine.test.ts` › 6. unclear reply → one clarification; still unclear → DECLINED |
| 7 | Remains unresponsive | `engine.test.ts` › 7. · `api-routes.test.ts` › timeout: one reminder, then NO_RESPONSE |
| 8 | Reminder sent only once | `engine.test.ts` › 8. · `email-reliability.test.ts` › simultaneous timeouts send only one reminder |
| 9 | Opt-out | `engine.test.ts` › 9. / 9b. · `api-routes.test.ts` › natural-language reply |
| 10 | Exclusivity request | `engine.test.ts` › 10. · `report.test.ts` › escalation emails … every required section |
| 11 | Paid-ad usage request | `engine.test.ts` › 11. |
| 12 | Missing creator ID | `workbook.test.ts` › 12a / 12b / 12c |
| 13 | Missing manager email | `workbook.test.ts` › 13. |
| 14 | Missing email | `workbook.test.ts` › 14. · `api-routes.test.ts` › invalid workbook → located, explained errors |
| 15 | Duplicate invitation ID | `workbook.test.ts` › 15. |
| 16 | Invalid workbook | `workbook.test.ts` › 16a–16g · `api-routes.test.ts` › not an Excel file |
| 17 | Maximum below standard | `workbook.test.ts` › 17. |
| 18 | Invitations tracked independently | `engine.test.ts` › 18. · `reply-matching.test.ts` (two campaigns) |
| 19 | No contact after terminal status | `engine.test.ts` › 19. (×4 statuses) + 3,000-run invariant test |
| 20 | Summary format and statuses | `report.test.ts` › summary formatting (required case 20) · `api-routes.test.ts` › report |

## Audit list (improvement brief)

| Case | Test (file › test) |
|---|---|
| Standard fee acceptance | `engine.test.ts` › 1. |
| Counteroffer within maximum | `engine.test.ts` › 2. · `money-safety.test.ts` › past rates and ruled-out amounts |
| Counteroffer above maximum | `engine.test.ts` › 3. |
| Acceptance of maximum | `engine.test.ts` › 4. / 5d. |
| Rejection of maximum | `engine.test.ts` › 5. / 5b. |
| Unclear reply | `engine.test.ts` › 6. · `money-safety.test.ts` › D3 hedged yes |
| Unclear reply twice | `engine.test.ts` › 6. (second half) · `service.test.ts` › two identical replies without a messageId |
| Opt-out | `engine.test.ts` › 9. |
| Exclusivity request | `engine.test.ts` › 10. |
| Content usage request | `engine.test.ts` › 11. |
| No response | `engine.test.ts` › 7. |
| Reminder | `engine.test.ts` › 8. · `service.test.ts` › runDueFollowUps |
| Duplicate replies | `engine.test.ts` › duplicate delivery … ignored · `api-routes.test.ts` › reply (repeat messageId) |
| Duplicate webhook | `email-reliability.test.ts` › same webhook delivered twice · `reply-matching.test.ts` › same unmatched email delivered twice |
| Late reply | `escalation-decisions.test.ts` › later reply on an escalated invitation · `engine.test.ts` › 19. |
| Late opt-out | `money-safety.test.ts` › D5 / D5b · `reply-matching.test.ts` › late opt-out via reply address |
| Prompt injection | `money-safety.test.ts` › D7 · `claude-interpreter.test.ts` › fences the creator's text |
| Quoted conversation history | `money-safety.test.ts` › D1 · reply cleaning |
| Multiple invitations | `engine.test.ts` › 18. · `reply-matching.test.ts` › D4 |
| Duplicate creator invitations | `validation-robustness.test.ts` › same creator invited twice |
| Missing creator | `workbook.test.ts` › 12b (unknown creator) |
| Missing email | `workbook.test.ts` › 14. |
| Missing manager email | `workbook.test.ts` › 13. |
| Invalid fee | `workbook.test.ts` › rejects invalid standard fee (×4) |
| Maximum lower than standard | `workbook.test.ts` › 17. |
| Invalid workbook | `workbook.test.ts` › 16a–16c |
| Missing sheet | `workbook.test.ts` › 16d / 16e |
| Missing columns | `workbook.test.ts` › 16f |
| Duplicate IDs | `workbook.test.ts` › 15. · rejects duplicate Creator IDs |
| Invalid dates | `validation-robustness.test.ts` › posting deadlines |
| Invalid file format | `workbook.test.ts` › 16a · `api-routes.test.ts` › not an Excel file |
| Campaign retry | `api-routes.test.ts` › 200 on retry with the same key · `service.test.ts` › idempotent start |
| Repeated upload | `validation-robustness.test.ts` › already started / same data never starts twice |
| Summary generation | `report.test.ts` (all) · `api-routes.test.ts` › report |
| Escalation email generation | `engine.test.ts` › 10. · `report.test.ts` › escalation emails · `escalation-decisions.test.ts` › link |
| Email retry | `email-reliability.test.ts` › temporary error retried · retryFailedEmails |
| Duplicate send prevention | `email-reliability.test.ts` › duplicate protection (5 race tests) · `service.test.ts` › concurrent dispatch |

## Other safety nets
- `engine.test.ts` › **invariants under random conversations**: 3,000 random conversations; never above max, ≤ 5 creator emails, ≤ 1 reminder/counter/clarification, nothing after a final status.
- `migration.test.ts`: the Supabase SQL runs on real Postgres (PGlite): idempotent, version conflicts, outbox claiming.
- `repository.contract.test.ts`: one storage contract run against memory, local file, and (optionally) live Supabase.
- `scripts/eval-ai.ts` (`npm run eval:ai`): reply-reading accuracy on 30 realistic replies.

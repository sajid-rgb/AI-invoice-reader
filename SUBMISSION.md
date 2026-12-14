# Submission

- Name: Md. Sajidur Rahman
- Submission date (YYYY-MM-DD): 2026-12-14
- Hours actually spent: 7.5
- Repository / how to run it: `node main.mjs` (see `README.md`; set `GEMINI_API_KEY` in `.env`)
- Demo video: https://www.loom.com/share/56339a0892e4437ea11ceff191aa8d90

## 1. Understanding the request

The client asked to "read invoices with AI and enter them into the accounting system automatically" because accounting staff are manually typing supplier invoices one by one, causing month-end overtime and a near-miss double payment from a typo.

The real problem to solve is not pure OCR—it is **safe, auditable intake triage**:

1. Eliminate repetitive manual typing across mixed PDFs, scans, and handwritten edits via batch extraction and structured mapping.
2. Prevent silent financial errors (wrong supplier, arithmetic mismatch, missing due date, or duplicate/typo double-entry) by enforcing deterministic checks before anything reaches the ledger.
3. Keep humans in the loop precisely where AI or document quality is uncertain, with a side-by-side preview and editable review form.

## 2. What you would have asked the client

| What you wanted to ask                                                                                                 | The assumption you made                                                                                                                                                     | Why                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Should high-confidence invoices post automatically without human click, or should staff always approve before posting? | Default to human-triggered batch posting ("Review & Post" / "Post Verified"), with an explicit opt-in toggle for auto-posting `>=85%` verified invoices.                    | Silent financial posting is risky early in rollout; letting staff opt into auto-posting once they trust accuracy balances speed and safety. |
| How should handwritten corrections or memos on scanned invoices be treated?                                            | Extract legible final values, cap confidence below 85%, flag `confidenceNotes`, and force human review.                                                                     | Handwritten overrides can be legitimate approvals or informal notes; automated posting should never assume intent on handwritten edits.     |
| What happens when an invoice comes from a supplier not yet in the partner master?                                      | Surface an explicit validation error in the review modal so staff resolve the supplier before posting.                                                                      | Posting under a guessed partner corrupts accounts payable; the master list is the source of truth.                                          |
| Do invoices contain mixed tax rates (8% reduced vs 10% standard), discounts, or tax-inclusive line prices?             | Support line-level tax codes (`T10`/`T08`), handle pre-discount lines by adding a discount line item when `lineSum - discount == subtotal`, and flag mismatches for review. | The accounting API recalculates totals from line items (`math.floor` per tax code), so line items must reconcile exactly.                   |
| How should duplicate/typo double-payments be caught if the invoice number has a slight OCR difference?                 | Check both exact `(partner_code, invoice_number)` and near-duplicates (ignoring `-`/spaces, `O`/`0` & `I`/`1` confusion, 1-char typos, or same supplier+date+total).        | Exact API duplicate checks catch identical retries, but OCR/typing typos require fuzzy matching before posting.                             |

## 3. Scoping decisions

**What you built**

- Single-command 3-service runner (`node main.mjs`) starting React UI, Express API, and Python Accounting API.
- Multimodal extraction (`server/src/modules/invoice/invoice.service.ts`) supporting text PDFs, scanned PDFs, and images via Gemini structured JSON output with model fallback.
- Deterministic verification & duplicate risk engine (`server/src/modules/invoice/invoice.verify.ts` and `client/src/utils/format.ts`) checking line-sum vs subtotal, per-tax-code floor tax calculation, date validity, vendor-only partner matching, and exact/near-duplicate detection.
- Multi-file batch queue with `Ready` vs `Needs Review` triage, optional auto-post for verified `>=85%` invoices, side-by-side zoomable preview, an editable review modal, **Acknowledge & Submit** for line-rounding discrepancies, **Skip for now** + duplicate-skip toast with **Previous / Next** navigation, and an automatic **Batch Summary** view once all items are handled.
- **Japanese-only scope**: the prompt, schema and checks target Japanese supplier invoices in JPY with tax codes `T10`/`T08`, which is exactly what the client and the accounting API need. Descriptions and supplier names are kept in Japanese as printed, so they match the partner master and what the accounting staff read.
- Unit test suite (`npm test`) covering partner matching, tax floor calculation, discounts, missing due dates, and duplicate/typo detection.

**What you left out, and why**

- **Watched email/folder ingestion & async background worker queue**: A manual batch dropzone covers month-end batches within 8 hours without adding IMAP/OAuth/job-queue infrastructure.
- **Role-based authentication & audit log database for user edits**: Out of scope for a single-tenant local prototype; easy to add on top of the Express API later.
- **Supplier onboarding from this app**: The accounting API has no endpoint to add partners, and the spec cannot change. Unknown suppliers (`invoice_10.jpg`) go to review and must be registered in the accounting system first.
- **Per-invoice JSON/CSV downloads and TXT/CSV upload**: The client wants invoices entered into the accounting system, not exported to files, and invoices arrive as PDFs and scans only. I kept the raw-JSON view, so a reviewer can see exactly what the model returned, and the batch CSV summary as a month-end record of what was posted and what is still in review.

## 4. Design and technology choices

- **Flow**: Browser batch dropzone -> Express `/api/analyze-invoice` -> Gemini `interactions.create` (JSON Schema) -> Server-side `verifyAndPrepareInvoice` (fetching `/partners` & `/invoices`) -> Client triage queue (`Ready` vs `Needs Review`) -> Human preview/edit modal -> `POST /api/accounting/invoices` -> Python Accounting API (`:8080`).
- **Multimodal LLM (Gemini `gemini-4-hydrogen` with fallback to `gemini-3.8-flash` and `gemini-3.5-flash-lite`) instead of traditional OCR + regex**: Japanese supplier invoices vary widely in layout, stamps, era dates (`令和`), full-width digits, and handwritten edits. Sending the native PDF/image directly with a strict JSON schema avoids brittle template-specific rules while keeping latency low via `thinking_level: 'low'`.
- **Node/TypeScript + React instead of Python-only CLI**: Enables a side-by-side zoomable preview + inline line-item editor so staff can visually compare the scanned invoice against the extracted fields before posting.
- **LLM account: Google AI Studio free tier.** The 12 samples and all development runs fit inside the free quota, so this prototype cost \$0 and a reviewer can run it with their own free key in minutes. Gemini also takes PDFs and images natively in one call with JSON-schema output, so there is no separate OCR step.
  - **Production caveat**: on the free tier, Google may use prompts to improve its products and the rate limits are low. Supplier invoices contain bank details, so production must move to the paid tier (or Vertex AI), where data is not used for training. Section 7 is priced on paid rates.

**What I decided against, and why**

| Option                                                                             | Why not                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude / GPT-4-class vision APIs                                                   | Comparable accuracy on Japanese documents, but no free API tier: I would have needed paid credit for a prototype. The extraction call is behind one function, so swapping providers later is cheap.   |
| Dedicated OCR (Google Document AI, Azure Document Intelligence, Tesseract) + rules | Needs layout-specific rules per supplier, and Tesseract is weak on Japanese scans and handwriting. Cloud OCR adds a second service and cost, and an LLM step would still be needed for field mapping. |
| Local vision model (e.g. Qwen-VL via Ollama)                                       | Free and private, but needs a GPU-class machine to run in reasonable time, is noticeably weaker on handwritten Japanese, and makes "one command to start" much heavier for the reviewer.              |
| Fully automatic posting                                                            | One wrong posting costs more than one click. Posting stays human-triggered, with auto-post as an explicit opt-in for invoices that pass every check (see section 2).                                  |
| Python-only pipeline                                                               | Fine for extraction, but the review screen with a side-by-side preview was the more valuable part, and TypeScript let one codebase serve both server and UI.                                          |

## 5. How you used AI, and how you checked it

**What you delegated to AI**

I used **Gemini** for two different jobs, and treated its output differently in each.

- **At runtime, reading the invoices.** Gemini receives the PDF or image directly and returns JSON against a strict schema. Its tasks: read every field, keep Japanese text exactly as printed, convert era dates (`令和8年` → `2026`) and full-width digits, treat `△`/`▲` as minus, and give a confidence score with notes on handwriting or anything unclear. The prompt tells it to use `null` rather than guess, and to copy subtotal, tax and total _as printed_ even when they do not add up, so the code can detect the mismatch instead of the model hiding it.
- **During development, as a coding assistant.** I gave Gemini one task at a time with the API spec pasted in: the verification functions, the review screen, the batch runner, and the unit tests. I did not accept code I could not explain, and I re-read every rule that touches money against `accounting_api.py`.

What I deliberately did **not** give to AI: the arithmetic, the supplier match, the duplicate check, and the decision to post. All four are plain code, because a model that is right 98% of the time is still wrong on some invoice every month.

**How you verified the output**

- **Code re-checks every number.** `verifyAndPrepareInvoice` recomputes `sum(lines) == subtotal`, tax per tax code with `floor` (the same rule as the API), and `subtotal + tax == total`. It also checks dates (`YYYY-MM-DD`, `due_date >= issue_date`), required fields, and the API's own constraints (JPY, `T10`/`T08`, integer amounts and quantities). Any failure sends the invoice to review.
- **Supplier match is in code, not in the model.** The registration number (`T` + 13 digits) is matched against `GET /partners` first, then normalized Japanese names and aliases. The model never picks a `partner_code`.
- **Duplicates are checked before posting**: exact supplier + invoice number, plus near matches (separators, `O`/`0`, `I`/`1`, one-character typos with the same date or amount, same supplier + date + total).
- **I re-checked all 12 invoices by hand.** I compared every extracted field against the original document: supplier, invoice number, dates, each line's description, quantity, unit price and amount, and the totals. I recalculated subtotal, tax per rate and total myself for each invoice. The section 6 table records those results, including the two real problems in the data: the 1-yen total difference on `invoice_09.pdf` and the unregistered supplier on `invoice_10.jpg`.
- **I checked the code against the real API, not only against my own tests.** Unit tests cover the tax rounding, discounts, partner matching and duplicates, and I posted payloads to the running mock to confirm what it accepts and rejects.

**A case where the AI got it wrong**

- **Extraction.** On the first batch run, Gemini read the combined tax on `invoice_08.jpg` (mixed 8% and 10% lines, handwritten bank-account change) as `9,096` instead of `8,936` (`680 + 8,256`). Verification caught it (`Tax (9096) does not match recalculated tax (8936)`) and blocked auto-posting. After I changed the prompt to sum separately printed tax lines, it read `8,936`. The invoice still goes to review, correctly, because of the handwritten edit.
- **Code.** The first near-duplicate check (edit distance ≤ 1 on the invoice number) flagged `invoice_12.jpg` (`MIT-2026-014`, ¥594,000) as a typo of `invoice_05.jpg` (`MIT-2026-011`, ¥436,700), even though dates and totals differ. I tightened it to also require the same total or the same issue date, which removed the false positive without missing the real duplicate (`invoice_07.jpg`).

## 6. Integrating with the accounting system

- Strict date formatting (`YYYY-MM-DD`) and `due_date >= issue_date` enforced before submission; missing `due_date` is never silently defaulted to `issue_date` and instead routes the invoice to `Needs Review`.
- Line-level tax calculation mirrors the accounting API (`math.floor` per tax code subtotal).
- Pre-discount line totals with `discountAmount > 0` or negative `△` discount lines (such as `invoice_12.jpg`, `△30,000`) reconcile cleanly so `sum(lines) == subtotal`.
- The API accepts only integer `quantity` / `unit_price`. For a fractional quantity (e.g. `1.5` hours), both are sent as `null` and the printed line `amount` is kept. The API recalculates totals from `amount` only, so nothing is lost, and quantities are never rounded silently. Checked against the API: sending `1.5` returns `422 VALIDATION_ERROR`; the `null` form returns `201`.
- Validation runs the API's own rules before posting (JPY only, `T10`/`T08` only, integer amounts and quantities), so a rejection shows up in the review screen, not as an API error.
- The app calls only endpoints that exist in the spec (`GET /health`, `GET /partners`, `GET/POST/DELETE /invoices`). Suppliers that are not in the master stay in review; they cannot be created from the app.

| Invoice          | Result                                                               | How you handled it                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invoice_01.pdf` | Ready (¥334,400, `P-1001`, `YM-2026-0107`)                           | Extracted text PDF cleanly at 100% confidence; ready for posting (or flagged as duplicate if already posted).                                           |
| `invoice_02.pdf` | Ready (¥1,560,988, `P-1004`, `OSK-26-0112`)                          | Extracted multi-line manufacturing invoice (`T10`) cleanly at 100% confidence.                                                                          |
| `invoice_03.pdf` | Ready (¥125,357, `P-1003`, `TF-2026-0115`)                           | Extracted mixed 8% (`T08`) and 10% (`T10`) lines; floor-per-code tax matched ¥10,017 exactly.                                                           |
| `invoice_04.jpg` | Ready (¥240,900, `P-1002`, `SATO-260118`)                            | Scanned JPG extracted cleanly at 95% confidence and matched partner `P-1002`.                                                                           |
| `invoice_05.jpg` | Ready (¥436,700, `P-1005`, `MIT-2026-011`)                           | Scanned JPG extracted cleanly at 100% confidence and matched partner `P-1005`.                                                                          |
| `invoice_06.jpg` | Ready (¥102,300, `P-1001`, `YM-2026-0122`)                           | Matched supplier alias `ヤマダ製作所` to `P-1001` cleanly at 100% confidence.                                                                           |
| `invoice_07.jpg` | Needs Review — Exact Duplicate (`P-1001`, `YM-2026-0107`)            | Intra-batch and ledger duplicate detection caught that this scan is the same invoice as `invoice_01.pdf` and blocked double-posting.                    |
| `invoice_08.jpg` | Needs Review — Handwritten Edit (`P-1003`, `TF-2026-0125`, ¥118,936) | Extracted mixed 8%/10% tax (¥8,936) accurately, capped confidence at 84%, and flagged handwritten bank account change for human verification.           |
| `invoice_09.pdf` | Needs Review — Math Mismatch (`P-1004`, `OSK-26-0128`, ¥147,497)     | Scanned PDF had printed total ¥147,497 vs `134,088 + 13,408 = 147,496`; verification caught the 1-yen discrepancy before hitting `422 AMOUNT_MISMATCH`, and the UI offers **Acknowledge & Submit (¥147,496)** after reviewer confirmation. |
| `invoice_10.jpg` | Needs Review — Unregistered Supplier (`SSL-2026-0203`, ¥214,280)     | Vendor `新星ロジスティクス株式会社` (`T9090009000909`) is not in `/partners`; surfaced a clear supplier-onboarding message instead of raw `partner_code` validation text, with **Skip for now** to continue through the batch. |
| `invoice_11.jpg` | Ready (¥125,070, `P-1002`, `SATO-260205`)                            | Scanned JPG extracted cleanly at 100% confidence and matched `P-1002`.                                                                                  |
| `invoice_12.jpg` | Ready (¥594,000, `P-1005`, `MIT-2026-014`)                           | Handled `△30,000` negative discount line (`450,000 + 120,000 - 30,000 = 540,000` subtotal, plus `54,000` 10% tax = `¥594,000` total) cleanly at 100% confidence. |

## 7. Cost, limits, and risk in production

- **Cost per invoice** (and what makes it up): ~\$0.006–\$0.012 per 1–2 page invoice on the default `gemini-4-hydrogen` model (\$1.50/1M input tokens, \$7.50/1M output tokens including `low` thinking): ~1,500–3,000 input tokens for the PDF/image + prompt + schema (\$0.0023–\$0.0045) and ~500–1,000 output/thinking tokens for structured JSON (\$0.0038–\$0.0075). Switching to `gemini-3.5-flash-lite` (\$0.30/1M in, \$2.50/1M out) drops this to ~\$0.002–\$0.003 per invoice.
- **Monthly cost at 1,000 invoices per month**: ~\$6–\$12/month in LLM API usage on `gemini-4-hydrogen` (or ~\$2–\$3.50/month on `gemini-3.5-flash-lite`, and 50% less via the async Batch API), plus ~\$10–\$20/month for a small container host—still negligible compared to accounting staff month-end overtime.
- **Processing time per invoice**: ~2–6 seconds per invoice depending on scan resolution and model load; batch queue runs 2 concurrent workers (~15–35 seconds for 12 invoices). When Gemini is overloaded, backoff and requeue can delay an invoice by up to about a minute instead of failing it (see below).
- **Where this breaks first**:
  1. **Gemini capacity, and this already happened during development.** On the free tier, a batch run failed with `503 gemini-3.5-flash-lite is currently experiencing high demand`. The cause was Google's capacity, not the code, but the first design made it worse. Each request retried on its own, a model that failed was skipped for 60 seconds (so the whole batch piled onto the one model left), and the batch gave up after one pass. The current design has three layers:
     - **Model fallback per request.** Each model has its own capacity, so on a temporary error (`429`/`5xx`) the request switches to the next model at once. Permanent errors (bad key, bad request) stop immediately, without retrying.
     - **One shared gate for the whole server** (`server/src/modules/invoice/gemini.gate.ts`). If every model fails, the server drops to one Gemini call at a time and every caller waits for the same pause. The pause is exponential backoff with random jitter (about 1–2 s, then 2–4 s, then 4–8 s, capped at 20 s), or Google's own `retryDelay` when the error includes one. After 3 successes in a row it goes back to 2 parallel calls. This stops parallel requests from making the overload worse.
     - **Automatic requeue in the batch.** An invoice that still fails with `503`/`429` goes back to the end of the queue, marked "Gemini is busy, retrying automatically", and runs again after 15 s, up to 2 times. Only after that is it marked "Error", and it is retried on the next batch run. An invoice is never lost or posted half-read.

     For production: use the paid tier (much higher limits) and move extraction to a persistent job queue (e.g. Cloud Tasks or BullMQ with Redis). Then an overloaded model only delays invoices, retries survive a server restart, and the queue length can trigger an alert.
  2. Multi-page invoices (>10 pages) or huge high-DPI scans exceeding request timeouts (`25s`) or output token limits.
  3. Accounting API concurrency: its duplicate check is not safe when two posts of the same invoice run at the same time (see section 8, item 2).
  4. Unregistered suppliers or new tax treatments not represented in `GET /partners` / `GET /tax-codes`.
- **How you would find out if something was registered incorrectly**:
  1. Require monthly reconciliation comparing posted ledger totals (`GET /invoices`) against bank transfer totals and vendor statements.
  2. Store an immutable intake log linking each `accounting_id` to the original file hash, extracted JSON, confidence score, and reviewer edits.
  3. Alert on `needs_review` overrides, near-duplicate warnings that were manually bypassed, and `AMOUNT_MISMATCH` errors.

## 8. What you would do with another 8 hours

1. **Evaluation harness with labeled ground truth**: Hand-label the 12 samples (plus a few edge cases: credit notes, multi-page invoices, unregistered suppliers) and run the extractor and the checks against them on every prompt or model change. Report field-level accuracy, partner match rate and, most importantly, the false auto-ready rate. This comes first because every other change, including a model or prompt change, is unsafe without a way to measure it.
2. **Persistent intake log and a server-side posting guard**: Store each file hash, the extracted JSON, reviewer edits and the resulting `accounting_id`. Before posting, take a lock per supplier + invoice number. The accounting API keeps data in memory, and its duplicate check is not safe when two posts run at the same time. This closes the double-payment gap that started the request, and it is also the audit trail needed to answer "who changed this amount?".
3. **Automatic intake from email or a shared folder**: Poll an `invoices@` mailbox or a shared drive so invoices reach the review queue as they arrive, instead of in one batch at month-end. It comes last because it saves time but does not reduce risk.

Later, beyond these 8 hours: supplier onboarding once the accounting system offers an endpoint for it, invoices from foreign suppliers (other languages and currencies) if the client starts receiving them, and highlighting on the scan where each extracted number came from.

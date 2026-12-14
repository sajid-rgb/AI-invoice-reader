# Invoice Reader

A three-service application for batch-extracting Japanese supplier invoices (text PDFs, scanned PDFs, scanned images), running deterministic verification and duplicate checks, reviewing flagged items side-by-side with the source document, and posting verified entries to the accounting API.

## Project Structure

```text
.
├── client/             # React + TypeScript + Vite frontend (port 7000)
├── server/             # Express backend for Gemini extraction, verification & API proxy (port 3001)
├── additional-api/     # Python Accounting Ledger API (port 8080)
└── main.mjs            # Single-command launcher for all 3 services
```

## Quick Start (One Command)

Put your Gemini API key (free tier from https://aistudio.google.com/apikey) in `.env` as `GEMINI_API_KEY=...`, or let `main.mjs` create `.env` from `.env.example` first. `.env` is in `.gitignore` and the key is only read by the Express server, never sent to the browser. Then run:

```bash
node main.mjs
```

`main.mjs` automatically installs workspace dependencies if `node_modules` is missing, creates `.env` from `.env.example` if missing, starts all three services (`client`, `server`, `additional-api`), and opens `http://localhost:7000` in your browser.

## Key Capabilities

- **Batch Upload, Folder & Sample Loader**: Drop multiple invoices, click **Select Folder**, click **Load Samples (12)** in the UI, or run `npm run batch -- invoices/` (`--auto-post` optional) from the CLI.
- **Deterministic Verification**: Server-side and client-side verification checks arithmetic (`sum(lines) == subtotal`, floor tax per tax code, `subtotal + tax == total`), date ordering (`due_date >= issue_date`), required fields, discounts, and the accounting API's own constraints (JPY only, tax codes `T10`/`T08`, integer quantity/unit price; fractional quantities are sent as `null` with the printed line amount).
- **Duplicate & Typo Prevention**: Detects both exact `(partner_code, invoice_number)` matches (including intra-batch duplicates) and near-duplicates (stripped separators, `O`/`0` or `I`/`1` lookalikes, 1-character typos with matching date/amount, or same supplier + date + total).
- **Side-by-Side Human Review**: Zoomable/pannable document preview paired with queue filters (`All`, `Ready`, `Needs Review`, `Posted`), `Batch CSV` export, and an editable accounting review modal.

## Scope

- Japanese supplier invoices in JPY only. Descriptions and supplier names are kept in Japanese exactly as printed; only the reviewer summary is in English.
- The app uses only the endpoints the accounting API exposes: `GET /health`, `GET /partners`, `GET/POST/DELETE /invoices`. Suppliers missing from the partner master cannot be added from this app; they are routed to review.

## Manual Workspace Commands

- **Install & prepare `.env`**: `npm run setup`
- **Run all 3 via main file**: `npm run dev` (pass `--no-open` or `NO_OPEN=1` to skip opening browser)
- **Run batch CLI on a folder**: `npm run batch -- invoices/` (add `--auto-post` to post verified invoices automatically)
- **Run individually**:
  - Client: `npm run dev:client` (`http://localhost:7000`)
  - Server: `npm run dev:server` (`http://localhost:3001`)
  - Accounting Ledger API: `npm run dev:additional-api` (`http://localhost:8080`)
- **Run verification tests**: `npm test`
- **Build & typecheck**: `npm run build`
- **Production mode**: `npm start` (`node main.mjs --prod`)

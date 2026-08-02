# Leave Management

Static GitHub Pages frontend backed by a Google Apps Script web app bound to a Google Sheet. The Apps Script owns all data access, opaque sessions, PBKDF2 PIN verification, lockout, authorization, and email.

The backend is split into `Main.gs`, `Auth.gs`, `Sheets.gs`, `Leaves.gs`,
`Email.gs`, and `Logic.gs`. `Logic.gs` contains plain Apps Script-compatible
functions. The Node test harness evaluates that exact file with `node:vm`, so
accrual, balance, overlap, role filtering, validation, escaping, and lockout
tests execute the same source deployed to Apps Script.

## Local development

```sh
npm install
npm test
npm run lint
cp web/config.example.js web/config.js
# edit config.js with the deployed Apps Script URL
python3 -m http.server 8080 --directory web
```

See [SETUP.md](SETUP.md) for the complete standalone handover, exact Sheet
structure, Script Properties configuration, one-shot standalone provisioning,
user provisioning, GitHub setup, Apps Script deployment, and troubleshooting.
`DEPLOYMENT.md` remains available as a shorter deployment reference. Employees
authenticate with a six-digit PIN; admins and approvers use the same login.

`Auth.gs` uses PBKDF2-HMAC-SHA256 with 10,000 iterations. Run
`measurePinHashCost()` in the Apps Script editor after deployment and confirm
the logged duration stays below one second in the target project. The count is
intentionally conservative because Apps Script's interpreted HMAC loop is much
slower than Node's native PBKDF2 implementation.

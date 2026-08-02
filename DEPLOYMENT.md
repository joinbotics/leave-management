# Deploymentt

1. Create a Google Sheet and copy its ID from the URL. For
   `https://docs.google.com/spreadsheets/d/ID/edit`, the ID is the text between
   `/d/` and `/edit`.
2. Open **script.google.com → New project**. Create files matching
   `apps-script/` (or use `clasp`, then `clasp push`). Paste `Main.gs`,
   `Auth.gs`, `Sheets.gs`, `Leaves.gs`, `Email.gs`, `Logic.gs`, and
   `appsscript.json`.
3. In **Project Settings → Script properties**, add
   `PENDING_SPREADSHEET_ID` with the copied Sheet ID. Run `setSpreadsheetId()`;
   it stores `SPREADSHEET_ID` and deletes the temporary property. Then select
   `setupSheets` and click Run. Grant the requested spreadsheet and send-mail
   scopes. The spreadsheet ID is user-specific and must never be committed.
4. Select **Deploy → New deployment → Web app**. Choose **Execute as: Me**
   and **Who has access: Anyone**. Deploy and copy the HTTPS URL.
5. Run `addEmployee` from the Apps Script editor to provision people in this order:
   - Create the first person with role `admin` and no manager.
   - Create each `approver` with a `managerId` if they report to another approver or admin.
   - Create each `employee` with `managerId` set to the employee's approver.
   The role prompt defaults to `employee`; the manager prompt is optional but,
   when supplied, must match an existing active employee. The six-digit PIN is
   hashed with PBKDF2-HMAC-SHA256 (10,000 iterations) and never logged.
   `updateEmployee` changes an existing employee's role, manager, email, or
   active flag. `setPin` rotates a PIN.
   In standalone projects, enter one-shot values in Script Properties using
   the `PENDING_*` names documented in `SETUP.md`, then run `addEmployee`,
   `setPin`, or `updateEmployee`. `PENDING_PIN` is always deleted, including
   when provisioning fails; non-secret pending properties remain after a
   failure so the PIN can be re-entered for a retry, and all properties are
   deleted after success. Missing properties and malformed values produce
   different diagnostic messages. Run `showProvisioningStatus()` to inspect
   configured keys and spreadsheet readiness; it reports only the PIN's
   presence and length. Bound projects may use editor prompts. Spreadsheet
   cells are not used for PIN input because Google Sheets retains their
   version history.
6. Approval routing and the approver notification email both depend on
   `managerId`. `employee` users can apply and see their own data;
   `approver` users can approve their direct reports and see their own team;
   `admin` users can see and decide across the whole sheet. An approver cannot
   decide their own request, so an approver's own leave must be routed to an
   admin or to another approver by setting that approver's `managerId`.
   Run `measurePinHashCost()` and confirm the logged PBKDF2 timing is below one
   second. The configured count is 10,000 iterations.
7. Copy `web/config.example.js` to `web/config.js` and replace the placeholder with the deployment URL. This URL is configuration, not a secret; do not put spreadsheet IDs or tokens in the repository.
8. Push the repository to GitHub. In **Settings → Pages**, choose **GitHub Actions** as the source. Wait for CI and then **Deploy Pages**, then open the generated Pages URL.
9. To redeploy Apps Script after edits: create a new version via **Deploy → Manage deployments → Edit → New version → Deploy**. Update `web/config.js` only if the deployment URL changes.

The frontend uses `Content-Type: text/plain` because it is a CORS-simple request and avoids browser preflight; the Apps Script web app handles JSON bodies in `doPost`.

## Troubleshooting

- **CORS:** confirm requests use text/plain and the deployed URL ends in `/exec`, not `/dev`.
- **401 / Unauthorized:** sign in again; sessions expire after eight hours and roles are re-read from the sheet for every action.
- **Authorization required:** run the function once in the Apps Script editor and accept spreadsheet/send-mail scopes.
- **Pages 404:** confirm Pages source is GitHub Actions and that the Deploy Pages workflow completed; `web/index.html` is the artifact root.

## Required OAuth scopes

`spreadsheets` and `script.send_mail`, declared in `apps-script/appsscript.json`.

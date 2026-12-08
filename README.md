# Career Tracker

A single-user Vercel dashboard for daily email outreach, interview rounds,
feedback and next steps. Dates display in India time. The dashboard only
counts confirmed interviews when the status or historical evidence supports it.

## Deployment

Import this repository into Vercel as an Other project, or deploy its files
directly. Use Node.js 22. The static dashboard and the server-side endpoint live
in `public/` and `api/`.

Set `TRACKER_ACCESS_KEY` to a long random value for access to the private API.
Optionally supply the historical snapshot as `TRACKER_SEED` (JSON) or
`TRACKER_SEED_GZIP` (gzip-compressed JSON encoded as base64). Never commit
these settings or Gmail data to source control.

## Connect Google Sheets

1. In Google Cloud, enable the Sheets API for a service account, then share
   the contact workbook with that service account as an editor.
2. Add a sheet tab named `Tracker Updates`. Column A stores an append-only
   history of edits. The app reads other configured tabs as contact sources.
3. Set the production environment variables below in Vercel and redeploy.

| Variable | Value |
| --- | --- |
| `TRACKER_GOOGLE_SERVICE_ACCOUNT` | Service account key JSON, as a sensitive environment variable |
| `TRACKER_SHEET_ID` | ID of the existing contact workbook |
| `TRACKER_CONTACT_TABS` | Comma-separated contact tab names, excluding the journal |

Until Sheets writeback is connected, records edited through the dashboard
are saved in the current browser. Gmail history is a point-in-time import.

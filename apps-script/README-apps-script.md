# Visitor Gate Pass Management System
Google Sheets + Apps Script · no server · works on desktop and mobile

## What you get
| Area | Features |
|---|---|
| Check-in | Auto ID (VIS-00001…), mobile-number lookup (autofills returning visitors, flags **New / Existing**), blocks double check-in |
| Photo | Live camera (front/back switch) or phone camera upload. Photo is **stamped with date, time, latitude, longitude and accuracy**, then saved to a Drive folder |
| Location | GPS lat/long + accuracy at check-in, address via Google reverse geocoding, map link + embedded map. GPS also recorded at check-out |
| Gate pass | Printable pass with photo, details, QR code (visitor ID), signature lines |
| Currently Inside | Live running duration, overstay highlight, one-click check-out, check-out by typing/scanning Pass ID |
| Visitor log | Date / status / Person to Meet / visit type / category filters + instant search, pagination, detail view with visit history |
| Dashboard | 10 KPI cards + 5 charts, refreshes every 60 s |
| Reports | Employee-wise, New vs Existing, Status, Visit Type, Daily, Monthly with totals |
| Export | CSV or new Google Sheet with one click |
| Roles | **Admin** (everything) · **Guard** (all visitors, no admin) · **User** (only visitors who came to meet them, enforced on the server) |
| Other | Salted SHA-256 passwords, 6-hour sessions, lock-out after 5 failed logins, optional email to the Person to Meet on arrival, audit log sheet |

## v4.0 – sign out, MPL design, fixes
- Sign out from the profile sheet (tap your initials), the top bar or the sidebar. The server session ends and the device is cleared.
- MPL Tasks look; bottom tabs on phones, sidebar on desktop; in-app confirm boxes instead of browser pop-ups.
- Sessions are stored in the script cache plus script properties (12 h, sliding), so people are no longer signed out at random.
- Faster: cached users, cached badge counts (15 s, cleared on every change), batched row writes, per-request caching of sheet reads.
- Fixes: escaped text in emails; photos no longer publicly shared; employees' phone lookup limited to their own visitors; export dates; delete-forever locked; duplicate-visit check repeated inside the lock; the action page can't be framed by other sites.
- Upgrade: replace Code.gs, Index, Styles, JS, Action → Manage deployments → New version.

## Upgrading from v1 → v2 (if you already deployed v1)
1. In Apps Script, replace the full contents of **Code.gs, Index, Styles, JS** with the new files (Ctrl+A → Delete → paste each one).
2. Select **setup** → **Run** once and approve the new permission (it's for the daily backup). Your data, users and settings stay as they are. Setup adds the new **RecycleBin** sheet, the new settings, the edit warning on the sheets, and the daily backup.
3. **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.** The URL stays the same.
4. On phones, close the old tab and open the link again, so the new version loads.

## Mobile app support (v3.1)
- `Code.gs` has a new **`doPost` API**, used by the installable app (GitHub Pages) and the Android app. Only the app's own functions can be called through it, and every call still needs a login.
- The deployment must be set to **Who has access: Anyone** for the mobile app to reach it.
- Inside the Android app, printing uses Android's print system, CSV export saves to Downloads, and the Back button closes windows first.
- See the separate **gatepass-repo** package for the mobile app setup guide.

## Approval & release workflow (v3.0)
```
Security registers visitor ──► Pending Approval   (visitor WAITS at gate, no pass)
        Person to Meet approves ──► Approved  (or Rejected → security informs visitor)
Security taps "Admit & Print Pass" ──► Inside  (entry time recorded, pass printed)
 Person to Meet taps "Release" ──► Released
 Security does check-out (exit photo + GPS) ──► Checked Out
```
- **Approving and releasing.** The Person to Meet can do this two ways:
  1. **Email.** No login needed. The employee gets an email with the visitor's photo and **Approve / Reject** buttons, and after entry a **Release visitor** button. This needs the employee's email in **Admin → Employees**. The link always asks for a tap to confirm.
  2. **App.** Give the employee a **User** login linked to their Employee name. They see **Approvals** ("Visitors waiting for you") and a **Release visitor** button on the Inside page. An alert sounds when a new visitor waits for them.
- **Security (Guard)** uses **Approvals → Admit & Print Pass** and **Inside → Check-out**. Check-out is blocked until the visitor is released. **Remind host** re-sends the email. An alert sounds when a visitor is approved or released (the app checks every 20 seconds).
- **Admin** can approve or release on behalf of anyone, and can **Force check-out** an unreleased visitor (recorded as an admin override).
- **Cancel**: security can cancel a pending or approved visit if the visitor leaves.
- An employee who registers their own expected visitor gets it **pre-approved**. Security just admits them on arrival.
- **Settings (Admin → Settings → Approval workflow)**:
  - *Entry needs approval*: Yes/No
  - *Check-out only after release*: Yes/No
  - *Security may record phone approval*: No by default. If Yes, the guard types who approved on the phone, and that's saved.
- Every step is saved with time and user (new columns: Registered At, Decision, Decision At/By/Note, Released At/By). It's shown as a **Visit timeline** in visitor details.
- New file **Action.html** (the email-link page). Add it in Apps Script with **+ → HTML → name it `Action`**.
- Upgrade is automatic at first login. Visitors already inside at upgrade time must be released, or force-checked-out by an admin.

## "Person to Meet" wording (v2.3)
- "Lead Manager" is now **Person to Meet** throughout: the form, gate pass, filters, dashboard, reports, exports and email.
- The admin list is now **Admin → Employees**. A **User** account is linked to an Employee and sees only visitors who came to meet them.
- On the first login after the update, the sheet tab **LeadManagers** is renamed to **Employees** and the column headers are updated automatically. All data is kept.

## Check-out photo (v2.2)
- Tapping **Check-out** (on the Inside page, in the Visitor Log or visitor details, or by scanning/typing a Pass ID) opens a check-out screen. It shows the visitor's check-in photo and live time inside, plus a camera for the **exit photo**.
- The exit photo is stamped with **VISITOR CHECK-OUT · visitor ID · date · time · GPS**, saved to the same Drive folder, and its GPS is recorded.
- **Admin → Settings → Photo at check-out**: *Mandatory* (default) or *Optional*.
- New Visitors columns at the end: *Check-Out Photo File ID, Check-Out Photo URL, Check-Out Accuracy (m)*. Visitor details show both photos side by side.
- **Upgrade:** your existing sheets are updated automatically at the first login after you deploy the new version, including the Recycle Bin layout. Running `setup` once does the same thing.
- Also fixed: **Export to Google Sheet** failed on real Google Sheets because a new sheet has only 26 columns.

## Visitor ID format (v2.1)
`U2-VIS-00001/26-12` = prefix · 5-digit number · /yy-mm of the check-in month.
- Each new ID is the **highest number used so far this month + 1**. The app checks the Visitors sheet and the Recycle Bin, so a deleted ID is never given out again.
- On the 1st of every month the number starts again at 00001, e.g. `U2-VIS-00001/27-01`.
- Change the prefix in **Admin → Settings → Visitor ID prefix** (letters, numbers and "-" only).
- Old IDs (e.g. `VIS-00012`) stay as they are and still work for search and check-out.

## What changed in v2
- **No more accidental gate passes.** Enter / "Go" on the phone keyboard now moves to the next field. **Review & Check-In** shows a confirmation screen, and the pass is created only after you tap **Confirm & Generate Pass**. Missing fields are outlined in red. A double tap or a slow network can't create two passes.
- **Mandatory fields** are set by the admin: Admin → Settings → *Mandatory fields at check-in* (default: Purpose, ID proof type, ID proof no.).
- **Printing** opens the pass in its own window, centered on an A4 page, with a **Print / Save as PDF** button. This works on mobile and desktop.
- **Next visitor** clears the form and photo, and takes a fresh GPS reading.
- **Mobile.** A big **Take Photo** button opens the phone camera. Visitor Log shows cards. Messages appear at the top, so they don't cover the buttons. Windows open full-screen and the Check-In button stays at the bottom of the screen. iPhone no longer zooms into fields.
- **Recovery:**
  - **Delete** (admin only, with a reason) moves the record to **Admin → Recycle Bin**, where you can **Restore** it.
  - Anyone editing or deleting rows directly in the Visitors/Users sheets first gets a **warning popup**.
  - A **daily automatic backup** runs at about 1 AM into Drive folder *Visitor Gate Pass Backups*, kept for 30 days. Admins can also click **Backup now**.
  - **Admin → Backup & Recovery → Find missing records** compares a backup with the current sheet and restores rows that were deleted directly in the sheet.

## Recovering rows deleted before v2 was installed
The backups only exist from now on. For older deletions, open the Google Sheet → **File → Version history → See version history**, open a version from before the deletion, copy the missing rows, and paste them back into **Visitors**.

## Setup (about 10 minutes)
1. Create a new **Google Sheet**, then open **Extensions → Apps Script**.
2. In the editor create these files and paste the contents:
   - `Code.gs` (replace the default code)
   - **+ → HTML** named `Index` → paste `Index.html`
   - **+ → HTML** named `Styles` → paste `Styles.html`
   - **+ → HTML** named `JS` → paste `JS.html`
   - **+ → HTML** named `Action` → paste `Action.html` (page opened from approval emails)
   - Optional: **Project Settings → Show "appsscript.json"**, then paste `appsscript.json` (sets the time zone to Asia/Kolkata).
3. Select the `setup` function in the toolbar and click **Run**. Approve the permissions. This creates the sheets (Visitors, Users, Employees, Settings, AuditLog), a Drive folder for photos, sample Employees and the admin login.
4. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** (or **Anyone within your organisation** on Google Workspace)
   - Click Deploy and copy the `/exec` URL. That one link works on PC and mobile.
5. Open the link and sign in as **admin / admin123**. **Change this password right away** (user menu → Change password).
6. In **Admin**, add your Employees, add Guard/User accounts, and set your company name, visit types and ID-proof types.

> After you edit the code later: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.

## Camera & GPS notes
- The browser asks for camera and location permission the first time. Both need HTTPS, and Apps Script web apps are always HTTPS.
- On phones, use **Take Photo**. It opens the phone's own camera, and the photo still gets the date/time/GPS stamp. **Live Camera** often won't start because Google runs the app inside a frame that doesn't allow camera access.
- If GPS isn't available on a device (for example a desktop without location services), turn **GPS location mandatory** to *No* in Settings.
- Reverse geocoding uses Apps Script's built-in Maps service, which has a daily quota. If the quota runs out, lat/long are still saved and only the text address is left blank.

## Sheet columns (Visitors)
Visitor ID, Name, Phone, Email, Company, Address, Visit Type, Purpose, Person to Meet, No. of Persons, ID Proof Type, ID Proof No, Vehicle No, Visitor Category, Status, Check-In Time, Check-Out Time, Duration (min), Photo File ID, Photo URL, Latitude, Longitude, Accuracy (m), Location Address, Check-Out Latitude, Check-Out Longitude, Checked-In By, Checked-Out By, Remarks

Don't rename or reorder these headers. The script finds data by column position.

## Tips
- To use a handheld QR/barcode scanner: put the cursor in **Scan / type Pass ID** on the Inside page and scan the QR on the pass. The scanner types the ID, presses Enter, and the visitor is checked out.
- Photos are saved in the Drive folder **Visitor Gate Pass Photos**. The app loads them through the script, so it still works if your domain blocks link sharing.
- The system runs well up to tens of thousands of rows. Beyond that, move old years to an archive sheet.

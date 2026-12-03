# Gate Pass – company mobile app

## What's new in v4.0 (Dec 2026)
- **Sign out**: tap your initials (top-right) → **Sign out**. On a computer there's also a Sign out button in the top bar and the sidebar. Signing out ends the session on the server and clears all of that user's data from the phone.
- **New MPL design**, matching the MPL Tasks app: Barlow fonts, MPL blue, a bottom tab bar on phones, a sidebar on computers, and a redesigned sign-in screen, dashboard, cards and gate-pass email page.
- **Stays signed in** after the app is closed, until the user signs out. Sessions no longer end at random, and they extend automatically during a long shift.
- **Faster**: logins and badge counts are cached, sheet writes are batched, and the app stops polling while it's in the background.
- **Bug fixes**: the previous user's data stayed in memory after a logout; Reject/Cancel buttons stayed stuck after you closed the reason box; opening the app offline signed you out; approval emails didn't escape visitor text; employees could look up any visitor's details by phone; visitor photos were publicly shared; the Google Sheet export showed raw numbers for dates; delete-forever wasn't locked.

### How to update to v4.0
1. **Apps Script**: replace **Code.gs, Index, Styles, JS, Action** with the files in `apps-script/`. Then **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. The URL stays the same.
2. **GitHub**: upload the changed files (`apps-script/`, `web/sw.js`, `web/manifest.webmanifest`, `tools/build_site.py`, `android/…`) to the repo. The website rebuilds in about 1 minute, and phones get the new screens the next time the app opens.
3. **Android app (optional)**: only the status-bar colours changed, to white to match the new design. Run **Build Android app** if you want them. The current v9 APK works with the new screens.
4. Everyone signs in once more after the update.


This repository turns the Visitor Gate Pass system into:

- **An app website** (GitHub Pages, free). It's installable on any phone, and the **live camera works**.
- **An Android app** (APK / AAB), built automatically by GitHub. Your Google Workspace admin publishes it **privately** to staff through the company Play Store.

Your data stays where it is: the **Google Sheet + Apps Script** you already use. The app talks to it through a small API.

```
 Phones (Android app / browser)  ──►  App website (GitHub Pages)  ──►  Apps Script API  ──►  Google Sheet + Drive photos
```

| Folder | What it is |
|---|---|
| `apps-script/` | The Apps Script files (same files you paste into the Apps Script editor) |
| `web/` | App settings (`config.js`), icons, install/offline files |
| `android/` | Android app project (`app.properties` = app name and ID) |
| `.github/workflows/` | The two automatic jobs: publish the website, build the Android app |

---

## Part A – Update Apps Script (10 min)

1. Open your Gate Pass Google Sheet → **Extensions → Apps Script**.
2. Replace **Code.gs, Index, Styles, JS, Action** with the files from `apps-script/`. (`Code.gs` now has the API function `doPost`.)
3. **Deploy → Manage deployments → ✏️ Edit**:
   - Version: **New version**
   - Execute as: **Me**
   - Who has access: **Anyone**. This is required, because the app calls the API without a Google login; the app has its own login. If you only see *"Anyone within (your company)"*, your Workspace admin has restricted sharing outside the company. Ask them to allow external sharing for your account (it's under the Drive and Docs sharing settings in the Admin console).
   - Click **Deploy**, then **copy the Web app URL** (it ends in `/exec`).

## Part B – GitHub (20 min, one time)

1. Create a free account at **github.com**. Use a short username; the app address will be `https://USERNAME.github.io/gatepass/`.
2. Click **+ → New repository**:
   - Name: `gatepass`
   - Visibility: **Public**. This is required for free GitHub Pages. Only program code is in it. No passwords, visitor data or keys are stored here.
   - Click **Create repository**.
3. Click **"uploading an existing file"**. Unzip the zip on your computer, open the `gatepass-repo` folder, select **everything inside it** (including the `.github` folder), and drag it onto the page. Click **Commit changes**.
   - Check that the repo now shows the folders `.github`, `android`, `apps-script`, `tools`, `web`. If `.github` is missing (some computers hide it), click **Add file → Create new file**, type `.github/workflows/website.yml` as the name, paste that file's contents, and commit. Do the same for `.github/workflows/android.yml`.
4. **Set the API address:** open `web/config.js` → ✏️ (Edit) → paste your `/exec` URL between the quotes in `API_URL: '...'` → **Commit changes**.
5. **Set the app name:** open `android/app.properties` → ✏️ → change `APP_NAME=` (the name shown under the icon, e.g. `ABC Gate Pass`) → Commit. Leave `APP_ID=` empty: it's set automatically to `io.github.<your-username>.gatepass`, and the build summary shows it.
6. **Turn on the website:** **Settings → Pages → Build and deployment → Source: GitHub Actions**.
7. **Add the signing key:** **Settings → Secrets and variables → Actions → New repository secret**. Add the 4 secrets from `SIGNING-KEY-KEEP-SECRET.txt` (KEY_ALIAS, KEYSTORE_PASSWORD, KEY_PASSWORD, KEYSTORE_BASE64).
8. **Run the two jobs:** open the **Actions** tab (click *"I understand… enable them"* if asked).
   - Click **Publish app screens (GitHub Pages)** → **Run workflow**. When it finishes (green ✔), open `https://USERNAME.github.io/gatepass/` and log in. This is the app in a browser.
   - Click **Build Android app** → **Run workflow**. It takes about 5 minutes. Open the finished run, scroll to **Artifacts**, and download **GatePass-Android-vN**. Inside are:
     - `GatePass-vN.apk`: install directly or upload to the company Play Store
     - `GatePass-vN.aab`: the format the Play Store prefers

## Part C – Get the app onto staff phones

**Option 1: Company Play Store (recommended for Workspace).** Your Workspace admin does this:
1. **admin.google.com → Apps → Web and mobile apps → Add app → Add private Android app → Create**.
2. Enter a title (e.g. *ABC Gate Pass*), click **Upload app**, and choose the **.aab** (or .apk).
3. Under *who can find and download*, choose **Entire organization**, or only the Security and staff groups.
4. Staff open the **Play Store** on their phone (signed in with their company account) → **Work apps / company tab** → install **Gate Pass**.

The phone must have the company account added under Google endpoint management (work profile). Your admin can check this under **Devices → Mobile & endpoints**.

**Option 2: Company "web app" (no APK).** Your admin goes to **Add app → Add private Android web app**, enters the URL `https://USERNAME.github.io/gatepass/`, a title and the icon `web/icons/icon-512.png`. It opens in Chrome as a full-screen app. Availability depends on your Workspace edition.

**Option 3: Quick test on one phone.** Copy the `.apk` to the phone, tap it, and allow *"Install unknown apps"* when asked.

**iPhone:** open `https://USERNAME.github.io/gatepass/` in **Safari** → Share → **Add to Home Screen**.

On first use, the app asks for **Camera** and **Location** permission. Tap **Allow**.

## Part D – Making changes later

| Change | What to do |
|---|---|
| Screens, workflow, any app logic | Paste the changed files into Apps Script → **Deploy → Manage deployments → New version**. **Also** upload the same files into `apps-script/` on GitHub. The website rebuilds by itself in about 1 minute, and phones get the update the next time the app opens. **No new APK needed.** |
| App name, icon | Edit `android/app.properties` or the icons in `android/app/src/main/res/mipmap-*`. GitHub builds a new APK/AAB. Upload it in the Admin console (the private app → Edit → upload). |
| API URL changed (new deployment) | Edit `web/config.js`. |

Tip: when you redeploy Apps Script, use **Manage deployments → Edit → New version**, not *New deployment*. Then the `/exec` URL stays the same.

## Troubleshooting

| Problem | Fix |
|---|---|
| "App not configured" | `web/config.js` still has the placeholder. Paste your `/exec` URL. |
| "Unexpected reply from server…" | The Apps Script deployment isn't set to **Anyone**. Redo Part A step 3. |
| "Cannot reach the server" | Check the URL in `config.js` (it must end in `/exec`) and the internet connection. |
| Android build shows a warning about a TEST key | The 4 secrets are missing or misspelled (Part B step 7). Fix them and run **Build Android app** again. |
| Live camera blocked | Allow Camera for the app: Android Settings → Apps → Gate Pass → Permissions. |
| Email approve/release links | These still open the Apps Script page in the browser. That's expected, and it works without logging in. |

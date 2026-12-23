# Google Sheets Export Setup Guide

WA Drive Batcher exports photo metadata, local file paths, and real Google Drive URLs directly to any Google Sheet using a lightweight **Google Apps Script Web App** — no Google Cloud Console project, OAuth client secrets, or billing required.

---

## 4-Step Setup

1. **Open your Google Sheet** and go to **Extensions → Apps Script**.
2. In WA Drive Batcher, open **Settings → Google Sheets Export → View / Copy Script**, click **Copy Code.gs**, replace the contents of `Code.gs` in the Apps Script editor, and press **Save**.
3. Click **Deploy → New deployment**:
   - **Select type**: **Web app**
   - **Execute as**: **Me**
   - **Who has access**: **Anyone**
   - Click **Deploy**, authorize **Google Sheets** and **Google Drive** access, and copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
4. Paste the Web App URL into **Settings → Google Sheets Export** in WA Drive Batcher, optionally set your **Google Drive Parent Folder ID**, click **Test Connection**, and click **Save Settings**.

---

## Finding Your Google Drive Parent Folder ID (For Real Drive URLs)

If you sync your local output folder to Google Drive using **Google Drive for Desktop**:

1. Open [Google Drive](https://drive.google.com) in your browser and navigate to the synced output folder (for example, `output_batches`).
2. Look at the URL in your browser's address bar:
   ```text
   https://drive.google.com/drive/folders/1AbCdeFgHiJkLmNoPqRsTuVwXyZ
   ```
3. Copy the folder ID after `/folders/` (e.g. `1AbCdeFgHiJkLmNoPqRsTuVwXyZ`) and paste it into **Google Drive Parent Folder ID** in Settings.

The Apps Script searches inside that parent folder (including per-group subfolders and batch subfolders) to match each photo filename and return its real `https://drive.google.com/file/d/<FILE_ID>/view` URL.

---

## Link Modes

- **Both (Path + Drive URL)** *(default)*: Writes both the local file path and the Google Drive URL.
- **Drive URL only**: Writes the resolved Google Drive URL (leaves local path blank).
- **Local Path only**: Writes the local file path without querying Google Drive.

---

## Re-Syncing Missing Drive URLs

If you click **Export to Sheets** right after downloading photos while Google Drive for Desktop is still uploading them, those rows are still exported immediately and marked as **awaiting Drive sync**.

Once Google Drive for Desktop finishes uploading:
1. Click **Export to Sheets** in the dashboard.
2. Choose **Re-sync Missing Drive URLs**.
3. Existing rows are updated in place (matched by `Photo Key` — no duplicate rows are created) and the resolved Drive URLs are cached in SQLite (`data/wa_foto.db`).

---

## Exported Columns

The script automatically creates and freezes the following 11 header columns on your target sheet tab (default `WA Photos`):

1. `Exported At`
2. `Group`
3. `Batch Folder`
4. `Filename`
5. `Sender`
6. `Timestamp`
7. `Caption`
8. `Duplicate`
9. `Local Path`
10. `Google Drive URL`
11. `Photo Key` *(unique key `batchId/filename` used for duplicate-safe upserts)*

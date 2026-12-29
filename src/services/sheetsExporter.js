const fsp = require('fs/promises');
const path = require('path');

const DEFAULT_CHUNK_SIZE = 40;

/**
 * Extract a Google Drive folder ID from a Drive URL or return the trimmed ID directly.
 */
function extractDriveFolderId(urlOrId) {
    const raw = String(urlOrId || '').trim();
    if (!raw) return '';
    const folderMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
    if (folderMatch) return folderMatch[1];
    const idParamMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (idParamMatch) return idParamMatch[1];
    if (/^[a-zA-Z0-9_-]{15,}$/.test(raw)) return raw;
    return '';
}

/**
 * Ready-to-paste Google Apps Script (`Code.gs`) for zero-GCP-setup Google Sheets export
 * and automatic Google Drive URL resolution via DriveApp.
 */
function getAppsScriptTemplate() {
    return `/**
 * WA Drive Batcher — Google Sheets & Drive URL Exporter (Apps Script Web App)
 *
 * Setup (takes ~2 minutes, no Google Cloud Console needed):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Delete any placeholder code and paste this entire script into Code.gs, then Save.
 * 3. Click Deploy -> New deployment -> Type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Authorize Google Sheets & Google Drive access, then copy the Web App URL
 *    into WA Drive Batcher -> Settings -> Google Sheets Export.
 */

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var action = payload.action || 'export';

    if (action === 'ping') {
      return jsonResponse(handlePing(payload));
    }
    if (action === 'export') {
      return jsonResponse(handleExport(payload));
    }
    if (action === 'scan_drive_folder') {
      return jsonResponse(handleScanDriveFolder(payload));
    }
    if (action === 'fetch_drive_file') {
      return jsonResponse(handleFetchDriveFile(payload));
    }
    if (action === 'fetch_kdmp_master') {
      return jsonResponse(handleFetchKdmpMaster(payload));
    }
    if (action === 'upload_collage') {
      return jsonResponse(handleUploadCollage(payload));
    }
    if (action === 'export_kdmp') {
      return jsonResponse(handleExportKdmp(payload));
    }
    return jsonResponse({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function handlePing(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = (payload.sheetName || 'WA Photos').trim();
  var existingSheet = ss.getSheetByName(sheetName);
  var folderName = null;
  var driveWarning = null;

  if (payload.driveParentFolderId) {
    try {
      var folder = DriveApp.getFolderById(String(payload.driveParentFolderId).trim());
      folderName = folder.getName();
    } catch (err) {
      driveWarning = 'Could not access Drive Parent Folder ID: ' + (err.message || err);
    }
  }

  return {
    ok: true,
    spreadsheetName: ss.getName(),
    sheetName: sheetName,
    sheetExists: Boolean(existingSheet),
    driveParentFolderName: folderName,
    driveWarning: driveWarning
  };
}

function handleExport(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = (payload.sheetName || 'WA Photos').trim();
  var linkMode = payload.linkMode || 'both'; // 'both' | 'drive' | 'local'
  var driveParentFolderId = String(payload.driveParentFolderId || '').trim();
  var rows = Array.isArray(payload.rows) ? payload.rows : [];

  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  var desiredHeaders = buildHeaders(linkMode);
  var headerInfo = ensureHeaders(sheet, desiredHeaders, linkMode);
  var headers = headerInfo.headers;
  var colIdx = headerInfo.colIdx;

  // Read existing rows once for idempotent upsert & minimal diff writes
  var existingRowMap = {};
  var existingData = [];
  var lastRow = sheet.getLastRow();
  if (lastRow >= 2 && colIdx.photoKey >= 0) {
    existingData = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    for (var i = 0; i < existingData.length; i++) {
      var key = String(existingData[i][colIdx.photoKey] || '').trim();
      if (key) existingRowMap[key] = i; // 0-based index into existingData (sheet row = i + 2)
    }
  }

  var parentFolder = null;
  if (linkMode !== 'local' && driveParentFolderId) {
    try {
      parentFolder = DriveApp.getFolderById(driveParentFolderId);
    } catch (err) {
      parentFolder = null;
    }
  }
  var folderCache = {};
  var nowIso = new Date().toISOString();

  var toAppend = [];
  var results = [];
  var inserted = 0;
  var updated = 0;
  var resolvedDriveUrls = 0;
  var pendingDriveSync = 0;

  for (var r = 0; r < rows.length; r++) {
    var item = rows[r];
    var photoKey = String(item.photoKey || '').trim();
    var driveUrl = String(item.driveUrl || '').trim();
    var driveFileId = String(item.driveFileId || '').trim();

    if (linkMode !== 'local' && !driveUrl && parentFolder) {
      var found = findDriveFile(parentFolder, item.relativeFolderParts || [item.folderName], item.folderName, item.filename, folderCache);
      if (found) {
        driveUrl = found.url;
        driveFileId = found.id;
        resolvedDriveUrls++;
      } else {
        pendingDriveSync++;
      }
    }

    var hasExisting = photoKey && Object.prototype.hasOwnProperty.call(existingRowMap, photoKey);
    if (hasExisting) {
      var dataIdx = existingRowMap[photoKey];
      var rowArr = existingData[dataIdx];
      var didUpdate = false;
      didUpdate = updateIfChanged(rowArr, colIdx.driveUrl, driveUrl) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.localPath, item.filePath) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.district, item.district) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.village, item.village) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.coordinates, item.coordinates) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.validatedFolder, item.validatedFolder) || didUpdate;
      didUpdate = updateIfChanged(rowArr, colIdx.validatedPath, item.validatedFilePath) || didUpdate;
      if (didUpdate) {
        sheet.getRange(dataIdx + 2, 1, 1, headers.length).setValues([rowArr]);
        updated++;
      }
    } else {
      var rowValues = new Array(headers.length).fill('');
      setIfCol(rowValues, colIdx.photoKey, photoKey);
      setIfCol(rowValues, colIdx.exportedAt, nowIso);
      setIfCol(rowValues, colIdx.groupName, item.groupName || '');
      setIfCol(rowValues, colIdx.folderName, item.folderName || '');
      setIfCol(rowValues, colIdx.sender, item.sender || '');
      setIfCol(rowValues, colIdx.timestamp, item.timestamp || '');
      setIfCol(rowValues, colIdx.filename, item.filename || '');
      setIfCol(rowValues, colIdx.caption, item.caption || '');
      setIfCol(rowValues, colIdx.isDuplicate, item.isDuplicate ? 'Yes' : 'No');
      setIfCol(rowValues, colIdx.district, item.district || '');
      setIfCol(rowValues, colIdx.village, item.village || '');
      setIfCol(rowValues, colIdx.coordinates, item.coordinates || '');
      setIfCol(rowValues, colIdx.validatedFolder, item.validatedFolder || '');
      setIfCol(rowValues, colIdx.validatedPath, item.validatedFilePath || '');
      setIfCol(rowValues, colIdx.localPath, item.filePath || '');
      setIfCol(rowValues, colIdx.driveUrl, driveUrl || '');
      toAppend.push(rowValues);
      if (photoKey) {
        existingData.push(rowValues);
        existingRowMap[photoKey] = existingData.length - 1;
      }
      inserted++;
    }

    results.push({
      photoKey: photoKey,
      batchId: item.batchId,
      filename: item.filename,
      driveUrl: driveUrl,
      driveFileId: driveFileId
    });
  }

  if (toAppend.length > 0) {
    var startRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(startRow, 1, toAppend.length, headers.length).setValues(toAppend);
  }

  return {
    ok: true,
    inserted: inserted,
    updated: updated,
    resolvedDriveUrls: resolvedDriveUrls,
    pendingDriveSync: pendingDriveSync,
    results: results
  };
}

function updateIfChanged(rowArr, idx, nextVal) {
  if (idx < 0 || idx >= rowArr.length || !nextVal) return false;
  if (String(rowArr[idx] || '') === String(nextVal)) return false;
  rowArr[idx] = nextVal;
  return true;
}

function buildHeaders(linkMode) {
  var base = [
    'Photo Key',
    'Exported At',
    'Group',
    'Batch Folder',
    'Sender',
    'Photo Timestamp',
    'Filename',
    'Caption',
    'Duplicate',
    'District',
    'Village',
    'Coordinates',
    'Validated Folder',
    'Validated Path'
  ];
  if (linkMode === 'local') {
    base.push('Local Photo Path');
  } else if (linkMode === 'drive') {
    base.push('Google Drive URL');
  } else {
    base.push('Local Photo Path', 'Google Drive URL');
  }
  return base;
}

function ensureHeaders(sheet, desiredHeaders, linkMode) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, desiredHeaders.length).setValues([desiredHeaders]);
    sheet.setFrozenRows(1);
    return { headers: desiredHeaders, colIdx: mapColumns(desiredHeaders) };
  }

  var existing = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(function (v) {
    return String(v || '').trim();
  });

  var changed = false;
  var optionalCols = ['District', 'Village', 'Coordinates', 'Validated Folder', 'Validated Path'];
  for (var i = 0; i < optionalCols.length; i++) {
    if (existing.indexOf(optionalCols[i]) === -1) {
      existing.push(optionalCols[i]);
      changed = true;
    }
  }
  if ((linkMode === 'both' || linkMode === 'local') && existing.indexOf('Local Photo Path') === -1) {
    existing.push('Local Photo Path');
    changed = true;
  }
  if ((linkMode === 'both' || linkMode === 'drive') && existing.indexOf('Google Drive URL') === -1) {
    existing.push('Google Drive URL');
    changed = true;
  }
  if (changed) {
    sheet.getRange(1, 1, 1, existing.length).setValues([existing]);
  }

  return { headers: existing, colIdx: mapColumns(existing) };
}

function mapColumns(headers) {
  return {
    photoKey: headers.indexOf('Photo Key'),
    exportedAt: headers.indexOf('Exported At'),
    groupName: headers.indexOf('Group'),
    folderName: headers.indexOf('Batch Folder'),
    sender: headers.indexOf('Sender'),
    timestamp: headers.indexOf('Photo Timestamp'),
    filename: headers.indexOf('Filename'),
    caption: headers.indexOf('Caption'),
    isDuplicate: headers.indexOf('Duplicate'),
    district: headers.indexOf('District'),
    village: headers.indexOf('Village'),
    coordinates: headers.indexOf('Coordinates'),
    validatedFolder: headers.indexOf('Validated Folder'),
    validatedPath: headers.indexOf('Validated Path'),
    localPath: headers.indexOf('Local Photo Path'),
    driveUrl: headers.indexOf('Google Drive URL')
  };
}

function setIfCol(arr, idx, value) {
  if (idx >= 0 && idx < arr.length) {
    arr[idx] = value;
  }
}

function findDriveFile(parentFolder, relativeParts, folderName, filename, folderCache) {
  var targetFolder = resolveFolderPath(parentFolder, relativeParts, folderCache);
  if (!targetFolder && folderName && (relativeParts.length !== 1 || relativeParts[0] !== folderName)) {
    targetFolder = resolveFolderPath(parentFolder, [folderName], folderCache);
  }
  if (!targetFolder) return null;

  var files = targetFolder.getFilesByName(filename);
  if (files.hasNext()) {
    var file = files.next();
    return { id: file.getId(), url: file.getUrl() };
  }
  return null;
}

function resolveFolderPath(parentFolder, parts, folderCache) {
  if (!parts || parts.length === 0) return parentFolder;
  var key = parts.join('/');
  if (Object.prototype.hasOwnProperty.call(folderCache, key)) {
    return folderCache[key];
  }
  var current = parentFolder;
  for (var i = 0; i < parts.length; i++) {
    var name = String(parts[i] || '').trim();
    if (!name) continue;
    var iter = current.getFoldersByName(name);
    if (!iter.hasNext()) {
      folderCache[key] = null;
      return null;
    }
    current = iter.next();
  }
  folderCache[key] = current;
  return current;
}

function listImageFilesInFolder(folder) {
  var files = [];
  var iter = folder.getFiles();
  while (iter.hasNext()) {
    var f = iter.next();
    var mime = String(f.getMimeType() || '');
    if (mime.indexOf('image/') !== 0) continue;
    files.push({
      fileId: f.getId(),
      name: f.getName(),
      mimeType: mime,
      size: f.getSize(),
      url: f.getUrl()
    });
  }
  return files;
}

function handleScanDriveFolder(payload) {
  var folderId = String(payload.folderId || '').trim();
  if (!folderId) throw new Error('folderId is required');
  var root = DriveApp.getFolderById(folderId);
  var subfolders = [];
  var subIter = root.getFolders();
  while (subIter.hasNext()) {
    var sub = subIter.next();
    var photos = listImageFilesInFolder(sub);
    subfolders.push({
      folderId: sub.getId(),
      folderName: sub.getName(),
      folderUrl: sub.getUrl(),
      photos: photos
    });
  }
  var rootPhotos = listImageFilesInFolder(root);
  if (rootPhotos.length > 0) {
    subfolders.unshift({
      folderId: root.getId(),
      folderName: root.getName(),
      folderUrl: root.getUrl(),
      photos: rootPhotos
    });
  }
  return {
    ok: true,
    folderId: root.getId(),
    folderName: root.getName(),
    subfolders: subfolders
  };
}

function handleFetchDriveFile(payload) {
  var fileId = String(payload.fileId || '').trim();
  if (!fileId) throw new Error('fileId is required');
  var file = DriveApp.getFileById(fileId);
  var blob = file.getBlob();
  return {
    ok: true,
    fileId: file.getId(),
    name: file.getName(),
    mimeType: blob.getContentType() || 'image/jpeg',
    base64: Utilities.base64Encode(blob.getBytes())
  };
}

function handleFetchKdmpMaster(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = String(payload.sheetName || '').trim();
  var sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getSheets()[0];
  if (!sheet) throw new Error('Master sheet tab not found: ' + sheetName);
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return { ok: true, rows: [], sheetName: sheet.getName() };
  var headers = values[0].map(function (h) { return String(h || '').trim().toLowerCase(); });
  var findIdx = function (patterns) {
    for (var i = 0; i < headers.length; i++) {
      for (var p = 0; p < patterns.length; p++) {
        if (headers[i].indexOf(patterns[p]) !== -1) return i;
      }
    }
    return -1;
  };
  var nikIdx = findIdx(['nik']);
  var namaIdx = findIdx(['nama', 'name', 'kdmp', 'kdkmp']);
  var desaIdx = findIdx(['desa', 'kelurahan', 'village']);
  var kecIdx = findIdx(['kecamatan', 'district']);
  var kabIdx = findIdx(['kabupaten', 'kota', 'regency']);
  var provIdx = findIdx(['provinsi', 'province']);
  var driveIdx = findIdx(['drive', 'folder', 'link']);
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var nik = nikIdx >= 0 ? String(row[nikIdx] || '').trim() : '';
    if (!nik) continue;
    rows.push({
      nikKdmp: nik,
      namaKdmp: namaIdx >= 0 ? String(row[namaIdx] || '').trim() : '',
      desa: desaIdx >= 0 ? String(row[desaIdx] || '').trim() : '',
      kecamatan: kecIdx >= 0 ? String(row[kecIdx] || '').trim() : '',
      kabupaten: kabIdx >= 0 ? String(row[kabIdx] || '').trim() : '',
      provinsi: provIdx >= 0 ? String(row[provIdx] || '').trim() : '',
      driveFolderUrl: driveIdx >= 0 ? String(row[driveIdx] || '').trim() : ''
    });
  }
  return { ok: true, sheetName: sheet.getName(), rows: rows };
}

function getOrCreateCollageFolder(parentFolderId) {
  var parent = parentFolderId ? DriveApp.getFolderById(String(parentFolderId).trim()) : DriveApp.getRootFolder();
  var iter = parent.getFoldersByName('KDMP_Collages');
  if (iter.hasNext()) return iter.next();
  return parent.createFolder('KDMP_Collages');
}

function handleUploadCollage(payload) {
  var nik = String(payload.nikKdmp || 'KDMP').trim().replace(/[^A-Za-z0-9_-]/g, '_');
  var base64 = String(payload.base64 || '').trim();
  if (!base64) throw new Error('base64 image payload is required');
  var folder = getOrCreateCollageFolder(payload.driveParentFolderId || '');
  var fileName = nik + '.jpg';
  var bytes = Utilities.base64Decode(base64);
  var blob = Utilities.newBlob(bytes, 'image/jpeg', fileName);

  // Replace existing collage file with the same name so Drive stays tidy
  var existing = folder.getFilesByName(fileName);
  while (existing.hasNext()) {
    existing.next().setTrashed(true);
  }
  var created = folder.createFile(blob);
  try {
    created.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    // Ignore sharing restriction if domain blocks public link access
  }
  var fileId = created.getId();
  return {
    ok: true,
    fileId: fileId,
    viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
    thumbnailUrl: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1000'
  };
}

function handleExportKdmp(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var mainName = String(payload.sheetName || 'KDMP Verification').trim();
  var logName = String(payload.logSheetName || 'Validation Log').trim();
  var siteRows = Array.isArray(payload.sites) ? payload.sites : [];
  var logRows = Array.isArray(payload.logs) ? payload.logs : [];

  var headers = ['nik_kdmp', 'nama_kdmp', 'jumlah_photo', 'timestamp', 'status', 'reason', 'image', 'image_url'];

  // 1. Upsert main tab (1 row per KDMP)
  var mainSheet = ss.getSheetByName(mainName) || ss.insertSheet(mainName);
  if (mainSheet.getLastRow() === 0) {
    mainSheet.appendRow(headers);
    mainSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  var existingMap = {};
  var lastRow = mainSheet.getLastRow();
  if (lastRow >= 2) {
    var existingKeys = mainSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < existingKeys.length; i++) {
      var k = String(existingKeys[i][0] || '').trim();
      if (k) existingMap[k] = i + 2;
    }
  }
  var inserted = 0;
  var updated = 0;
  var toAppend = [];
  for (var r = 0; r < siteRows.length; r++) {
    var s = siteRows[r];
    var imgUrl = String(s.collageDriveUrl || '').trim();
    var imgFormula = s.collageDriveId
      ? '=IMAGE("https://drive.google.com/thumbnail?id=' + s.collageDriveId + '&sz=w1000")'
      : '';
    var rowVals = [
      String(s.nikKdmp || ''),
      String(s.namaKdmp || ''),
      Number(s.photoCount) || 0,
      String(s.timestamp || ''),
      String(s.status || 'Waiting'),
      String(s.reason || ''),
      imgFormula,
      imgUrl
    ];
    var targetRow = existingMap[String(s.nikKdmp || '').trim()];
    if (targetRow) {
      mainSheet.getRange(targetRow, 1, 1, headers.length).setValues([rowVals]);
      updated++;
    } else {
      toAppend.push(rowVals);
      inserted++;
    }
  }
  if (toAppend.length > 0) {
    mainSheet.getRange(mainSheet.getLastRow() + 1, 1, toAppend.length, headers.length).setValues(toAppend);
  }

  // 2. Append validation history events to Validation Log tab
  var logsAppended = 0;
  if (logRows.length > 0) {
    var logSheet = ss.getSheetByName(logName) || ss.insertSheet(logName);
    if (logSheet.getLastRow() === 0) {
      logSheet.appendRow(headers);
      logSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
    var logValues = [];
    for (var l = 0; l < logRows.length; l++) {
      var lg = logRows[l];
      var lUrl = String(lg.collageDriveUrl || '').trim();
      var lFormula = lg.collageDriveId
        ? '=IMAGE("https://drive.google.com/thumbnail?id=' + lg.collageDriveId + '&sz=w1000")'
        : '';
      logValues.push([
        String(lg.nikKdmp || ''),
        String(lg.namaKdmp || ''),
        Number(lg.photoCount) || 0,
        String(lg.validatedAt || ''),
        String(lg.status || ''),
        String(lg.reason || ''),
        lFormula,
        lUrl
      ]);
    }
    logSheet.getRange(logSheet.getLastRow() + 1, 1, logValues.length, headers.length).setValues(logValues);
    logsAppended = logValues.length;
  }

  return {
    ok: true,
    inserted: inserted,
    updated: updated,
    logsAppended: logsAppended
  };
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
`;
}

async function postToAppsScript(webAppUrl, payload, fetchImpl = globalThis.fetch) {
    const url = String(webAppUrl || '').trim();
    if (!url) {
        throw new Error('Google Sheets Web App URL is not configured. Open Settings -> Google Sheets Export to set it.');
    }
    if (!/^https?:\/\//i.test(url)) {
        throw new Error('Google Sheets Web App URL must start with https://');
    }

    const res = await fetchImpl(url, {
        method: 'POST',
        redirect: 'follow',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(25000) } : {}),
    });

    const text = await res.text();
    let data = null;
    try {
        data = JSON.parse(text);
    } catch {
        if (/<html/i.test(text) || /accounts\.google\.com/i.test(text)) {
            throw new Error(
                'Apps Script returned an HTML login/error page instead of JSON. ' +
                'Make sure your Web App deployment is set to "Execute as: Me" and "Who has access: Anyone".'
            );
        }
        throw new Error(`Apps Script returned an unexpected response (HTTP ${res.status}): ${text.slice(0, 180)}`);
    }

    if (!res.ok || !data || data.ok === false) {
        throw new Error((data && data.error) || `Apps Script request failed (HTTP ${res.status})`);
    }
    return data;
}

async function testSheetsConnection(sheetsSettings, { fetchImpl = globalThis.fetch } = {}) {
    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        {
            action: 'ping',
            sheetName: sheetsSettings.sheetName || 'WA Photos',
            driveParentFolderId: sheetsSettings.driveParentFolderId || '',
        },
        fetchImpl
    );
    return {
        ok: true,
        spreadsheetName: res.spreadsheetName || 'Google Sheet',
        sheetName: res.sheetName || sheetsSettings.sheetName || 'WA Photos',
        sheetExists: Boolean(res.sheetExists),
        driveParentFolderName: res.driveParentFolderName || null,
        driveWarning: res.driveWarning || null,
    };
}

async function exportPhotosToGoogleSheet({
    rows,
    sheetsSettings,
    linkMode = null,
    chunkSize = DEFAULT_CHUNK_SIZE,
    onChunkComplete = null,
    fetchImpl = globalThis.fetch,
}) {
    const effectiveLinkMode = ['both', 'drive', 'local'].includes(linkMode)
        ? linkMode
        : sheetsSettings.linkMode || 'both';

    if (!Array.isArray(rows) || rows.length === 0) {
        return {
            ok: true,
            inserted: 0,
            updated: 0,
            resolvedDriveUrls: 0,
            pendingDriveSync: 0,
            totalProcessed: 0,
            results: [],
        };
    }

    let inserted = 0;
    let updated = 0;
    let resolvedDriveUrls = 0;
    let pendingDriveSync = 0;
    const allResults = [];

    const size = Math.max(1, Number(chunkSize) || DEFAULT_CHUNK_SIZE);
    for (let i = 0; i < rows.length; i += size) {
        const chunk = rows.slice(i, i + size);
        const res = await postToAppsScript(
            sheetsSettings.webAppUrl,
            {
                action: 'export',
                sheetName: sheetsSettings.sheetName || 'WA Photos',
                driveParentFolderId: sheetsSettings.driveParentFolderId || '',
                linkMode: effectiveLinkMode,
                rows: chunk,
            },
            fetchImpl
        );

        inserted += Number(res.inserted) || 0;
        updated += Number(res.updated) || 0;
        resolvedDriveUrls += Number(res.resolvedDriveUrls) || 0;
        pendingDriveSync += Number(res.pendingDriveSync) || 0;

        const chunkResults = Array.isArray(res.results) ? res.results : [];
        allResults.push(...chunkResults);

        if (typeof onChunkComplete === 'function') {
            await onChunkComplete(chunkResults, chunk);
        }
    }

    return {
        ok: true,
        inserted,
        updated,
        resolvedDriveUrls,
        pendingDriveSync,
        totalProcessed: rows.length,
        results: allResults,
    };
}

async function scanDriveFolderViaScript(sheetsSettings, folderUrlOrId, { fetchImpl = globalThis.fetch } = {}) {
    const folderId = extractDriveFolderId(folderUrlOrId || sheetsSettings?.driveSourceUrl || sheetsSettings?.driveParentFolderId);
    if (!folderId) {
        throw new Error('Could not extract a valid Google Drive folder ID from the link provided.');
    }
    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        { action: 'scan_drive_folder', folderId },
        fetchImpl
    );
    return {
        ok: true,
        folderId: res.folderId || folderId,
        folderName: res.folderName || 'Google Drive Folder',
        subfolders: Array.isArray(res.subfolders) ? res.subfolders : [],
    };
}

async function fetchDriveFileBuffer(sheetsSettings, fileId, { cacheDir = null, fetchImpl = globalThis.fetch } = {}) {
    const cleanId = String(fileId || '').trim();
    if (!cleanId) throw new Error('Drive fileId is required.');
    const safeName = cleanId.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (cacheDir) {
        const cachedPath = path.join(cacheDir, `${safeName}.bin`);
        const metaPath = path.join(cacheDir, `${safeName}.mime`);
        try {
            const buf = await fsp.readFile(cachedPath);
            if (buf && buf.length > 0) {
                const mimeType = await fsp.readFile(metaPath, 'utf8').catch(() => 'image/jpeg');
                return { buffer: buf, mimeType: mimeType.trim() || 'image/jpeg', fromCache: true };
            }
        } catch {
            // Cache miss
        }
    }

    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        { action: 'fetch_drive_file', fileId: cleanId },
        fetchImpl
    );
    const buffer = Buffer.from(String(res.base64 || ''), 'base64');
    const mimeType = String(res.mimeType || 'image/jpeg').trim() || 'image/jpeg';

    if (cacheDir && buffer.length > 0) {
        await fsp.mkdir(cacheDir, { recursive: true });
        await fsp.writeFile(path.join(cacheDir, `${safeName}.bin`), buffer);
        await fsp.writeFile(path.join(cacheDir, `${safeName}.mime`), mimeType, 'utf8');
    }
    return { buffer, mimeType, fromCache: false };
}

async function fetchKdmpMasterFromSheet(sheetsSettings, sheetName = '', { fetchImpl = globalThis.fetch } = {}) {
    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        {
            action: 'fetch_kdmp_master',
            sheetName: String(sheetName || sheetsSettings?.kdmpMasterSheetName || '').trim(),
        },
        fetchImpl
    );
    return {
        ok: true,
        sheetName: res.sheetName || sheetName,
        rows: Array.isArray(res.rows) ? res.rows : [],
    };
}

async function uploadCollageToDrive(sheetsSettings, { nikKdmp, buffer }, { fetchImpl = globalThis.fetch } = {}) {
    const parentId =
        extractDriveFolderId(sheetsSettings?.driveParentFolderId) ||
        extractDriveFolderId(sheetsSettings?.driveSourceUrl) ||
        '';
    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        {
            action: 'upload_collage',
            nikKdmp,
            driveParentFolderId: parentId,
            base64: Buffer.from(buffer).toString('base64'),
        },
        fetchImpl
    );
    return {
        fileId: String(res.fileId || ''),
        viewUrl: String(res.viewUrl || ''),
        thumbnailUrl: String(res.thumbnailUrl || ''),
    };
}

async function exportKdmpToGoogleSheet({
    sheetsSettings,
    sites = [],
    logs = [],
    fetchImpl = globalThis.fetch,
}) {
    const res = await postToAppsScript(
        sheetsSettings.webAppUrl,
        {
            action: 'export_kdmp',
            sheetName: sheetsSettings?.kdmpSheetName || 'KDMP Verification',
            logSheetName: sheetsSettings?.kdmpLogSheetName || 'Validation Log',
            sites,
            logs,
        },
        fetchImpl
    );
    return {
        ok: true,
        inserted: Number(res.inserted) || 0,
        updated: Number(res.updated) || 0,
        logsAppended: Number(res.logsAppended) || 0,
    };
}

module.exports = {
    getAppsScriptTemplate,
    extractDriveFolderId,
    testSheetsConnection,
    exportPhotosToGoogleSheet,
    scanDriveFolderViaScript,
    fetchDriveFileBuffer,
    fetchKdmpMasterFromSheet,
    uploadCollageToDrive,
    exportKdmpToGoogleSheet,
};

/**
 * Gym Tracker — Google Drive Auto-Sync Web App (Google Apps Script)
 * License: AGPL-3.0-or-later
 *
 * Setup (5 minutes, $0):
 * 1. Go to https://script.google.com -> New Project -> paste this file into Code.gs.
 * 2. Project Settings -> Script Properties -> Add property:
 *      GYM_SYNC_TOKEN = <a long random secret you generate>
 * 3. Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone (requests are still protected by GYM_SYNC_TOKEN)
 * 4. Copy the Web App URL (https://script.google.com/macros/s/.../exec) and your token
 *    into Gym Tracker -> Backup & Catalog Data -> Automatic HTTPS Sync.
 *
 * Your backups are saved to Google Drive as: /GymTrackerSync/gym-tracker-state.json
 */

const FOLDER_NAME = 'GymTrackerSync';
const FILE_NAME = 'gym-tracker-state.json';

function getConfiguredToken_() {
  return (PropertiesService.getScriptProperties().getProperty('GYM_SYNC_TOKEN') || '').trim();
}

function getOrCreateFolder_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const expected = getConfiguredToken_();
  if (!expected) {
    return jsonResponse_({ error: 'GYM_SYNC_TOKEN script property not set' });
  }

  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonResponse_({ error: 'Invalid JSON body' });
  }

  if (!body || body.token !== expected) {
    return jsonResponse_({ error: 'Unauthorized' });
  }

  const backup = body.backup;
  if (!backup || backup.format !== 'gym-tracker-backup' || !backup.state || !Array.isArray(backup.state.logs)) {
    return jsonResponse_({ error: 'Invalid gym-tracker-backup payload' });
  }

  const folder = getOrCreateFolder_();
  const content = JSON.stringify(backup, null, 2);
  const files = folder.getFilesByName(FILE_NAME);
  if (files.hasNext()) {
    files.next().setContent(content);
  } else {
    folder.createFile(FILE_NAME, content, MimeType.PLAIN_TEXT);
  }

  return jsonResponse_({
    status: 'ok',
    syncedAt: new Date().toISOString(),
    logCount: backup.state.logs.length
  });
}

function doGet(e) {
  const expected = getConfiguredToken_();
  const provided = (e && e.parameter && e.parameter.token) || '';
  if (!expected || provided !== expected) {
    return jsonResponse_({ error: 'Unauthorized' });
  }

  const folder = getOrCreateFolder_();
  const files = folder.getFilesByName(FILE_NAME);
  if (!files.hasNext()) {
    return jsonResponse_({ error: 'No backup stored yet' });
  }

  return ContentService
    .createTextOutput(files.next().getBlob().getDataAsString())
    .setMimeType(ContentService.MimeType.JSON);
}

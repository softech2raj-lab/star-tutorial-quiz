/**
 * Star Tutorial Quiz — Upload Video Queue Client Module (upload-video.js)
 * Synced with Code.gs (32-col VideoQueue, AB-AF compress tracking, main-file trash)
 * - Verify & Post locked with STAFF (or OFFICE/MASTER) auth
 * - Platform checkboxes (YT, FB_PAGE, IG) & Manual/Automatic mode inside Videos & Queue
 * - confirmVerifyToQueue: Manual -> Queued, Automatic -> AutoScheduled
 * - Duplicate-click lock (uvPostingRows) in postVideoNow()
 * - Supports parent vs staff daily 1-video limit flag
 * - Supports Auto/Manual delete + post-publish Delete Folder File option
 */

const UV_STORAGE = {
  auth: 'sts_uv_auth_v1',
  nav: 'sts_uv_nav_state_v1',
  cfg: 'sts_uv_config_v2'
};

const UV_AUTH_TTL_MS = 6 * 60 * 60 * 1000;
const UV_DEFAULT_PLATFORMS = ['YT', 'FB_PAGE', 'IG'];

const UV_CONFIG = {
  folderId: '1h6Zi9GpPSa4wFe4W3F0xID4O8BXRqIKJ',
  ytChannelId: 'UCD4tHggih5GYMubZd1U6nKQ',
  ytHandle: '@mysmartodisha',
  workerSessionUrl: 'https://star-tutorial-drive-upload.softech2raj.workers.dev',
  uploadMode: 'Manual',
  deleteMode: 'Manual',
  intervalHours: 12,
  intervalMinutes: 0,
  intervalUnit: 'hours',
  slots: '07:30, 13:00, 18:30',
  whatsappGroupLink: '',
  headline: 'Star Tutorial Quiz | @mysmartodisha',
  defaultDescPrefix: 'Smart School Learning Showcase',
  tagline: "SSVM • St. Xavier's • Star Tutorial | 📞 9040004567, 9040022883",
  hashtags: '#mysmartodisha #StarTutorial #SaraswatiShishuVidyaMandir #OdishaEducation',
  ytPrivacyStatus: 'public',
  schools: {
    ssvm: { yt: '', fb: '', ig: '' },
    xavier: { yt: '', fb: '', ig: '' },
    star: { yt: '', fb: '', ig: '' }
  }
};

let uvSettingsUnlocked = false;
let uvQueueCache = [];
let uvExpandedVerifyIdx = null;
const uvVerifyDrafts = {};
const uvPostingRows = new Set();

function uvEscapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function uvEscapeAttr(s) {
  return uvEscapeHtml(s).replace(/"/g, '&quot;');
}

function parsePlatformsList(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return UV_DEFAULT_PLATFORMS.slice();
  return s.split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
}

function hasValidUvAuth() {
  if (uvSettingsUnlocked || (typeof unlockedRoles !== 'undefined' && unlockedRoles.has('MASTER'))) {
    return true;
  }
  try {
    const raw = JSON.parse(localStorage.getItem(UV_STORAGE.auth) || 'null');
    if (raw && raw.expiresAt && Date.now() < Number(raw.expiresAt)) {
      uvSettingsUnlocked = true;
      if (typeof unlockedRoles !== 'undefined') unlockedRoles.add('MASTER');
      return true;
    }
  } catch (e) {}
  return false;
}

function hasValidStaffAuth() {
  if (hasValidUvAuth()) return true;
  if (typeof unlockedRoles !== 'undefined') {
    return unlockedRoles.has('STAFF') || unlockedRoles.has('OFFICE');
  }
  return false;
}

function grantUvAuth6Hours() {
  uvSettingsUnlocked = true;
  if (typeof unlockedRoles !== 'undefined') unlockedRoles.add('MASTER');
  try {
    localStorage.setItem(UV_STORAGE.auth, JSON.stringify({ ok: true, expiresAt: Date.now() + UV_AUTH_TTL_MS }));
  } catch (e) {}
}

function saveUvNavState(topTab, subTab) {
  try {
    localStorage.setItem(UV_STORAGE.nav, JSON.stringify({
      topTab: topTab || 'uvIntake',
      subTab: subTab || 'uvSubVideos'
    }));
  } catch (e) {}
}

function getUvNavState() {
  try {
    return JSON.parse(localStorage.getItem(UV_STORAGE.nav) || 'null') || {};
  } catch (e) {
    return {};
  }
}

function setActiveTopNavButton(topTab) {
  const map = {
    uvIntake: 'uvNavUpload',
    uvVerifyWrap: 'uvNavVerify',
    uvSettings: 'uvNavSettings'
  };
  Object.values(map).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('uv-tab-active');
  });
  const active = document.getElementById(map[topTab]);
  if (active) active.classList.add('uv-tab-active');
}

function hydrateUvIntakeDefaults() {
  const vt = document.getElementById('uvVideoType');
  if (vt && !vt.value) vt.value = 'Daily Exam';
}

function switchUvTopTab(topTabId) {
  document.querySelectorAll('.uv-subpane').forEach(p => p.classList.add('hidden'));
  const target = document.getElementById(topTabId);
  if (target) target.classList.remove('hidden');
  setActiveTopNavButton(topTabId);
  const st = getUvNavState();
  saveUvNavState(topTabId, st.subTab || 'uvSubVideos');
}

function openVerifyAndPostTab(subTabId, skipPrompt) {
  const proceed = () => {
    switchUvTopTab('uvVerifyWrap');
    switchVerifySubTab(subTabId || getUvNavState().subTab || 'uvSubVideos');
  };
  if (skipPrompt || hasValidStaffAuth()) return proceed();
  if (typeof verifyRolePassword === 'function') {
    verifyRolePassword('STAFF', proceed);
  } else {
    proceed();
  }
}

function switchVerifySubTab(subId) {
  const tabs = ['uvSubVideos', 'uvSubQueue', 'uvSubPublished', 'uvSubDeleted'];
  tabs.forEach(id => {
    const pane = document.getElementById(id);
    if (pane) pane.classList.toggle('hidden', id !== subId);
    const btn = document.querySelector(`[data-uv-sub="${id}"]`);
    if (btn) btn.classList.toggle('active', id === subId);
  });
  saveUvNavState('uvVerifyWrap', subId);
  loadVideoQueue();
}

function applyUvSettingsObj(s) {
  if (!s || typeof s !== 'object') return;
  const copy = Object.assign({}, s);
  delete copy.ytPrivacyStatus;
  Object.assign(UV_CONFIG, copy);
  UV_CONFIG.ytPrivacyStatus = 'public';
  UV_CONFIG.schools = Object.assign(
    { ssvm: { yt: '', fb: '', ig: '' }, xavier: { yt: '', fb: '', ig: '' }, star: { yt: '', fb: '', ig: '' } },
    s.schools || {}
  );
}

function restoreUvConfig() {
  try {
    const raw = localStorage.getItem(UV_STORAGE.cfg);
    if (raw) applyUvSettingsObj(JSON.parse(raw));
  } catch (e) {}
  if (typeof callBackend === 'function') {
    callBackend('getVideoSettings', {}, remote => {
      if (remote && Object.keys(remote).length) {
        applyUvSettingsObj(remote);
        try { localStorage.setItem(UV_STORAGE.cfg, JSON.stringify(UV_CONFIG)); } catch (e) {}
      }
    }, () => {});
  }
}

function openUvSettingsLocked(btn, skipPrompt) {
  const proceed = () => {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('uvCfgUploadMode', UV_CONFIG.uploadMode || 'Manual');
    setVal('uvCfgDeleteMode', UV_CONFIG.deleteMode || 'Manual');
    setVal('uvCfgInterval', UV_CONFIG.intervalHours ?? 12);
    setVal('uvCfgIntervalMinutes', UV_CONFIG.intervalMinutes ?? 0);
    setVal('uvCfgIntervalUnit', UV_CONFIG.intervalUnit || 'hours');
    setVal('uvCfgSlots', UV_CONFIG.slots || '07:30, 13:00, 18:30');
    setVal('uvCfgFolderId', UV_CONFIG.folderId || '1h6Zi9GpPSa4wFe4W3F0xID4O8BXRqIKJ');
    setVal('uvCfgYtChannel', UV_CONFIG.ytChannelId || 'UCD4tHggih5GYMubZd1U6nKQ');
    setVal('uvCfgWorkerUrl', UV_CONFIG.workerSessionUrl || '');
    setVal('uvSsvmYt', UV_CONFIG.schools.ssvm.yt || '');
    setVal('uvSsvmFb', UV_CONFIG.schools.ssvm.fb || '');
    setVal('uvSsvmIg', UV_CONFIG.schools.ssvm.ig || '');
    setVal('uvXavierYt', UV_CONFIG.schools.xavier.yt || '');
    setVal('uvXavierFb', UV_CONFIG.schools.xavier.fb || '');
    setVal('uvXavierIg', UV_CONFIG.schools.xavier.ig || '');
    setVal('uvStarYt', UV_CONFIG.schools.star.yt || '');
    setVal('uvStarFb', UV_CONFIG.schools.star.fb || '');
    setVal('uvStarIg', UV_CONFIG.schools.star.ig || '');
    setVal('uvCfgWaGroup', UV_CONFIG.whatsappGroupLink || '');
    setVal('uvCfgHeadline', UV_CONFIG.headline || '');
    setVal('uvCfgDefaultDesc', UV_CONFIG.defaultDescPrefix || '');
    setVal('uvCfgTagline', UV_CONFIG.tagline || '');
    setVal('uvCfgHashtags', UV_CONFIG.hashtags || '');
    switchUvTopTab('uvSettings');
  };
  if (skipPrompt || hasValidUvAuth()) return proceed();
  if (typeof verifyRolePassword === 'function') {
    verifyRolePassword('MASTER', proceed);
  } else {
    proceed();
  }
}

function saveUvSettings() {
  const getVal = (id, fb = '') => { const el = document.getElementById(id); return el ? el.value : fb; };
  applyUvSettingsObj({
    uploadMode: getVal('uvCfgUploadMode', 'Manual'),
    deleteMode: getVal('uvCfgDeleteMode', 'Manual'),
    intervalHours: Math.max(0, Number(getVal('uvCfgInterval', 12) || 0)),
    intervalMinutes: Math.max(0, Number(getVal('uvCfgIntervalMinutes', 0) || 0)),
    intervalUnit: getVal('uvCfgIntervalUnit', 'hours') || 'hours',
    slots: getVal('uvCfgSlots', '07:30, 13:00, 18:30').trim() || '07:30, 13:00, 18:30',
    folderId: getVal('uvCfgFolderId', UV_CONFIG.folderId).trim() || UV_CONFIG.folderId,
    ytChannelId: getVal('uvCfgYtChannel', UV_CONFIG.ytChannelId).trim() || UV_CONFIG.ytChannelId,
    workerSessionUrl: getVal('uvCfgWorkerUrl', '').trim(),
    whatsappGroupLink: getVal('uvCfgWaGroup', '').trim(),
    headline: getVal('uvCfgHeadline', UV_CONFIG.headline).trim() || UV_CONFIG.headline,
    defaultDescPrefix: getVal('uvCfgDefaultDesc', '').trim(),
    tagline: getVal('uvCfgTagline', UV_CONFIG.tagline).trim() || UV_CONFIG.tagline,
    hashtags: getVal('uvCfgHashtags', UV_CONFIG.hashtags).trim() || UV_CONFIG.hashtags,
    schools: {
      ssvm: { yt: getVal('uvSsvmYt').trim(), fb: getVal('uvSsvmFb').trim(), ig: getVal('uvSsvmIg').trim() },
      xavier: { yt: getVal('uvXavierYt').trim(), fb: getVal('uvXavierFb').trim(), ig: getVal('uvXavierIg').trim() },
      star: { yt: getVal('uvStarYt').trim(), fb: getVal('uvStarFb').trim(), ig: getVal('uvStarIg').trim() }
    }
  });
  try { localStorage.setItem(UV_STORAGE.cfg, JSON.stringify(UV_CONFIG)); } catch (e) {}
  if (typeof callBackend === 'function') {
    callBackend('saveVideoSettings', UV_CONFIG, () => alert('Settings saved to Sheet!'), () => alert('Settings saved locally.'));
  }
}

function buildAutoTags(school, cls, sub, topic) {
  const tags = [];
  const sNorm = String(school || '').toLowerCase();
  if (sNorm.includes('saraswati') || sNorm.includes('ssvm') || sNorm.includes('ଶିଶୁ')) {
    tags.push('#ShishuMandirEducation', '#SaraswatiShishuVidyaMandir');
  } else if (sNorm.includes('xavier')) {
    tags.push('#StXavierInternational', '#XavierEducation');
  } else if (sNorm.includes('star')) {
    tags.push('#StarTutorial');
  }
  const cleanCls = String(cls || '').replace(/class/i, '').trim().replace(/\s+/g, '');
  const cleanSub = String(sub || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  const cleanTopic = String(topic || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  if (cleanCls && cleanSub) tags.push(`#${cleanCls}thClass${cleanSub}`);
  else if (cleanCls) tags.push(`#Class${cleanCls}`);
  if (cleanSub) tags.push(`#${cleanSub}`);
  if (cleanTopic) tags.push(`#${cleanTopic}`);
  (UV_CONFIG.hashtags || '').split(/\s+/).filter(Boolean).forEach(t => {
    if (!tags.includes(t)) tags.push(t);
  });
  return tags.join(' ');
}

function buildSmartTitle(item, seqNum) {
  const videoType = String(item.videoType || 'Daily Exam').trim();
  const student = String(item.studentName || '').trim();
  const cls = String(item.className || '').trim();
  const sub = String(item.subject || '').trim();
  const topic = String(item.topic || '').trim();
  const hasStudentOrClass = Boolean((student && student.toLowerCase() !== 'student') || cls);
  if (videoType === 'Daily Exam') return ['Smart School Daily Exam', student, cls && `Class ${cls}`, sub, topic].filter(Boolean).join(' | ');
  if (videoType === 'Quiz') return ['Smart School Quiz', student, cls && `Class ${cls}`, sub, topic].filter(Boolean).join(' | ');
  if (hasStudentOrClass) return `Smart School Short Video Presented by ${student || 'Student'}${cls ? ` (Class ${cls})` : ''}`;
  return `Smart School Short Video ${seqNum || item.slNo || 1}`;
}

function ensureVerifyDraft(v, idx) {
  const key = String(v.rowIndex || idx);
  if (!uvVerifyDrafts[key]) {
    const autoTags = buildAutoTags(v.school, v.className, v.subject, v.topic);
    const descLines = [
      UV_CONFIG.headline,
      UV_CONFIG.defaultDescPrefix || '',
      `School: ${v.school || '-'} | Student: ${v.studentName || '-'} | Class: ${v.className || '-'} | Subject: ${v.subject || '-'} | Topic: ${v.topic || '-'}`,
      autoTags
    ].filter(Boolean);
    uvVerifyDrafts[key] = {
      title: v.title && !String(v.title).startsWith('- ') ? v.title : buildSmartTitle(v, idx + 1),
      description: v.description || descLines.join('\n'),
      tagline: UV_CONFIG.tagline || '',
      ratio: '9:16',
      uploadMode: v.uploadMode || UV_CONFIG.uploadMode || 'Manual',
      deleteMode: v.deleteMode || UV_CONFIG.deleteMode || 'Manual',
      platforms: parsePlatformsList(v.platforms)
    };
  }
  return uvVerifyDrafts[key];
}

function getIntervalMs() {
  if (UV_CONFIG.intervalUnit === 'minutes' && Number(UV_CONFIG.intervalMinutes) > 0) {
    return Number(UV_CONFIG.intervalMinutes) * 60 * 1000;
  }
  return Math.max(1, Number(UV_CONFIG.intervalHours || 12)) * 60 * 60 * 1000;
}

function formatSlotTime(d) {
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

async function startResumableDriveUpload(options = {}) {
  const fileEl = document.getElementById('uvFile');
  const file = fileEl && fileEl.files && fileEl.files[0];
  if (!file) return alert('ପ୍ରଥମେ Video file select କରନ୍ତୁ।');

  const isParent = Boolean(options.isParentUpload);
  const workerUrl = (UV_CONFIG.workerSessionUrl || 'https://star-tutorial-drive-upload.softech2raj.workers.dev').replace(/\/+$/, '');
  const folderId = UV_CONFIG.folderId || '1h6Zi9GpPSa4wFe4W3F0xID4O8BXRqIKJ';
  const videoType = (document.getElementById('uvVideoType')?.value || 'Daily Exam').trim();
  const school = (document.getElementById('uvSchool')?.value || 'Saraswati Sishu Vidya Mandir').trim();
  const student = (document.getElementById('uvStudent')?.value || '').trim();
  const cls = (document.getElementById('uvClass')?.value || '').trim();
  const sub = (document.getElementById('uvSubject')?.value || '').trim();
  const topic = (document.getElementById('uvTopic')?.value || '').trim();
  const defaultPlatformsStr = UV_DEFAULT_PLATFORMS.join(',');
  const title = buildSmartTitle({ videoType, studentName: student, className: cls, subject: sub, topic }, 'New');
  const desc = [
    UV_CONFIG.headline,
    UV_CONFIG.defaultDescPrefix || '',
    `School: ${school} | Student: ${student || '-'} | Class: ${cls || '-'} | Subject: ${sub || '-'} | Topic: ${topic || '-'}`,
    buildAutoTags(school, cls, sub, topic)
  ].filter(Boolean).join('\n');

  const progWrap = document.getElementById('uvProgressWrap');
  const progTxt = document.getElementById('uvProgressTxt');
  const btn = document.getElementById('uvUploadBtn');
  if (progWrap) progWrap.classList.remove('hidden');
  if (progTxt) progTxt.textContent = 'Checking duplicate & upload limit...';
  if (btn) btn.disabled = true;

  const registerQueue = (fileId, driveLink) => new Promise((resolve, reject) => {
    callBackend(isParent ? 'parent_registerVideoQueue' : 'registerVideoQueue', {
      contentType: videoType,
      videoType,
      school,
      studentName: student,
      className: cls,
      subject: sub,
      topic,
      platforms: defaultPlatformsStr,
      title,
      description: desc,
      fileName: file.name,
      fileSizeBytes: file.size,
      driveFileId: fileId || '',
      driveLink: driveLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : ''),
      uploadMode: UV_CONFIG.uploadMode,
      deleteMode: UV_CONFIG.deleteMode,
      intervalHours: UV_CONFIG.intervalHours,
      timeSlots: UV_CONFIG.slots,
      source: isParent ? 'parents' : 'staff',
      bypassDailyLimit: !isParent
    }, r => resolve(r || {}), err => reject(new Error(String(err || 'Queue registration failed'))));
  });

  const checkDriveFile = async () => {
    const res = await fetch(`${workerUrl}/check?name=${encodeURIComponent(file.name)}&size=${file.size}&folderId=${encodeURIComponent(folderId)}`);
    return res.json().catch(() => ({}));
  };

  try {
    const dup = await checkDriveFile();
    if (dup && dup.exists && dup.file) {
      await registerQueue(dup.file.id, dup.file.webViewLink);
      if (progTxt) progTxt.textContent = 'Already uploaded (100%)';
      if (btn) btn.disabled = false;
      alert(`Already this file uploaded: ${file.name}`);
      fileEl.value = '';
      return;
    }

    if (progTxt) progTxt.textContent = 'Upload: 1%';
    const sessRes = await fetch(`${workerUrl}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderId, fileName: file.name, mimeType: file.type || 'video/mp4', fileSize: file.size })
    });
    const sessJson = await sessRes.json().catch(() => ({}));
    if (sessRes.status === 409 || sessJson.duplicate) {
      const ex = sessJson.file || {};
      await registerQueue(ex.id, ex.webViewLink);
      if (progTxt) progTxt.textContent = 'Already uploaded (100%)';
      if (btn) btn.disabled = false;
      alert(`Already this file uploaded: ${file.name}`);
      fileEl.value = '';
      return;
    }
    if (!sessRes.ok || !sessJson.uploadUrl) throw new Error(sessJson.error || 'Upload session failed');

    const chunkSize = 5 * 1024 * 1024;
    let offset = 0;
    let driveFile = null;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const chunk = file.slice(offset, end);
      try {
        const putRes = await fetch(sessJson.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'video/mp4', 'Content-Range': `bytes ${offset}-${end - 1}/${file.size}` },
          body: chunk
        });
        if (putRes.status === 200 || putRes.status === 201) {
          driveFile = await putRes.json().catch(() => null);
          offset = file.size;
        } else if (putRes.status === 308) {
          offset = end;
        } else {
          throw new Error('Chunk upload failed: ' + putRes.status);
        }
      } catch (chunkErr) {
        await new Promise(r => setTimeout(r, 1500));
        const check = await checkDriveFile();
        if (check && check.exists && check.file) {
          driveFile = check.file;
          offset = file.size;
        } else {
          throw chunkErr;
        }
      }
      if (progTxt) progTxt.textContent = `Upload: ${Math.round((offset / file.size) * 100)}%`;
    }

    const fileId = (driveFile && driveFile.id) || sessJson.fileId || '';
    const driveLink = (driveFile && driveFile.webViewLink) || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : '');
    const r = await registerQueue(fileId, driveLink);
    if (progTxt) progTxt.textContent = 'Upload: 100% (Verified)';
    if (btn) btn.disabled = false;
    alert(r.duplicate ? `Already this file uploaded: ${file.name}` : `Uploaded & Queued! SlNo: ${r.slNo || 'Next'}`);
    fileEl.value = '';
  } catch (err) {
    if (btn) btn.disabled = false;
    if (progTxt) progTxt.textContent = 'Upload stopped';
    alert('Upload failed: ' + (err && err.message ? err.message : err));
  }
}

function loadVideoQueue() {
  const listEl = document.getElementById('uvVideosList');
  if (listEl) listEl.innerHTML = '<div class="card">Loading videos...</div>';
  callBackend('getVideoQueue', {}, rows => {
    uvQueueCache = Array.isArray(rows) ? rows : [];
    renderVideoQueueBuckets();
  });
}

function renderQueuePlatformChecks(idx, draft) {
  const sel = new Set(draft.platforms || UV_DEFAULT_PLATFORMS);
  const defs = [
    { key: 'YT', label: 'YouTube' },
    { key: 'FB_PAGE', label: 'Facebook' },
    { key: 'IG', label: 'Instagram' }
  ];
  return `<div class="platform-checks">${defs.map(d =>
    `<label class="plat-chip"><input type="checkbox" ${sel.has(d.key) ? 'checked' : ''} onchange="onQueuePlatformToggle(${idx}, '${d.key}', this.checked)" /><span>${d.label}</span></label>`
  ).join('')}</div>`;
}

function onQueuePlatformToggle(idx, platKey, isChecked) {
  const v = uvQueueCache[idx];
  if (!v) return;
  const d = ensureVerifyDraft(v, idx);
  const set = new Set(d.platforms || UV_DEFAULT_PLATFORMS);
  if (isChecked) set.add(platKey);
  else set.delete(platKey);
  d.platforms = Array.from(set);
  v.platforms = d.platforms.join(',');
  callBackend('updateVideoQueueStatus', { rowIndex: v.rowIndex, platforms: v.platforms }, () => {}, () => {});
}

function renderVideoQueueBuckets() {
  const unverified = [], queued = [], published = [], deleted = [];
  uvQueueCache.forEach((v, idx) => {
    const status = String(v.overallStatus || '').toLowerCase();
    const vStatus = String(v.verifyStatus || '').toLowerCase();
    const hasLinks = Boolean(v.ytLink || v.fbLink || v.igLink);
    if (status === 'deleted' || status === 'trashed') deleted.push({ v, idx });
    else if (hasLinks || status.includes('posted') || status.includes('published')) published.push({ v, idx });
    else if (vStatus === 'approved' || vStatus === 'verified') queued.push({ v, idx });
    else unverified.push({ v, idx });
  });

  const qCountEl = document.getElementById('uvQueueCount');
  if (qCountEl) qCountEl.textContent = String(queued.length);

  const uvVideosList = document.getElementById('uvVideosList');
  if (uvVideosList) {
    uvVideosList.innerHTML = unverified.length ? '' : '<div class="card">ନୂଆ unverified video ନାହିଁ।</div>';
    unverified.forEach(({ v, idx }) => {
      const d = ensureVerifyDraft(v, idx);
      const isExp = uvExpandedVerifyIdx === idx;
      const card = document.createElement('div');
      card.className = `item-card ${isExp ? 'uv-card-expanded' : ''}`;
      card.innerHTML = `
        <div class="meta-badge">#${v.slNo} • ${v.videoType || 'Daily Exam'} • ${v.school || '-'} • ${v.compressStatus || 'PendingCompress'}</div>
        <div style="font-weight:800;">${uvEscapeHtml(d.title)}</div>
        <div style="font-size:0.8rem; color:#cbd5e1; margin-top:4px;">Student: ${uvEscapeHtml(v.studentName || '-')} | Class: ${uvEscapeHtml(v.className || '-')} | Subject: ${uvEscapeHtml(v.subject || '-')}</div>
        ${renderQueuePlatformChecks(idx, d)}
        <div class="act-row" style="gap:8px; flex-wrap:wrap;">
          <label style="font-size:0.8rem;">Post: <select onchange="setUvDraftMode(${idx},'uploadMode',this.value)"><option value="Manual" ${d.uploadMode==='Manual'?'selected':''}>Manual</option><option value="Automatic" ${d.uploadMode==='Automatic'?'selected':''}>Automatic</option></select></label>
          <label style="font-size:0.8rem;">Delete: <select onchange="setUvDraftMode(${idx},'deleteMode',this.value)"><option value="Manual" ${d.deleteMode==='Manual'?'selected':''}>Manual</option><option value="Automatic" ${d.deleteMode==='Automatic'?'selected':''}>Automatic</option></select></label>
          <button type="button" class="btn btn-sm btn-ok" onclick="toggleUvVerifyPanel(${idx})">✅ Verify / Expand</button>
          <button type="button" class="btn btn-sm btn-bad" onclick="deleteVideoRow(${idx})">🗑️ Delete</button>
        </div>
        <div class="${isExp ? '' : 'hidden'}" style="margin-top:12px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.15);">
          <div style="margin-bottom:8px;">${(v.compressedDriveLink || v.driveLink) ? `<a href="${v.compressedDriveLink || v.driveLink}" target="_blank" style="color:var(--gold); font-weight:700;">▶ Drive ରେ Video ଦେଖନ୍ତୁ</a>` : 'Preview unavailable'}</div>
          <label>Title</label><input type="text" value="${uvEscapeAttr(d.title)}" oninput="setUvDraftMode(${idx},'title',this.value)">
          <label>Description &amp; Auto Tags</label><textarea rows="4" oninput="setUvDraftMode(${idx},'description',this.value)">${uvEscapeHtml(d.description)}</textarea>
          <label>Tagline</label><input type="text" value="${uvEscapeAttr(d.tagline)}" oninput="setUvDraftMode(${idx},'tagline',this.value)">
          <div class="act-row" style="gap:8px; flex-wrap:wrap; align-items:center;">
            <label style="font-size:0.84rem; display:flex; align-items:center; gap:6px;"><input type="checkbox" id="uvChkVerify_${idx}"> Checklist OK — Verify &amp; Move to Queue</label>
            <button type="button" class="btn btn-sm btn-ok" onclick="confirmVerifyToQueue(${idx})">✔ Approve to Queue</button>
            <button type="button" class="btn btn-sm" onclick="toggleUvVerifyPanel(${idx})">Close</button>
          </div>
        </div>
      `;
      uvVideosList.appendChild(card);
    });
  }

  const uvQueueList = document.getElementById('uvQueueList');
  if (uvQueueList) {
    uvQueueList.innerHTML = queued.length ? '' : '<div class="card">Queue ରେ କୌଣସି video ନାହିଁ।</div>';
    const intervalMs = getIntervalMs(), baseTime = Date.now();
    queued.slice().reverse().forEach(({ v, idx }, pos) => {
      const slotDate = new Date(baseTime + (pos + 1) * intervalMs);
      const d = ensureVerifyDraft(v, idx);
      const isPosting = uvPostingRows.has(v.rowIndex) || String(v.overallStatus || '').toLowerCase() === 'publishing';
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="meta-badge">#${v.slNo} • ${d.ratio} • ${d.uploadMode}/${d.deleteMode} • ${v.overallStatus || 'Queued'} • ${v.compressStatus || 'PendingCompress'} • Slot: ${formatSlotTime(slotDate)}</div>
        <div style="font-weight:800;">${uvEscapeHtml(d.title)}</div>
        ${renderQueuePlatformChecks(idx, d)}
        <div class="act-row">
          <button type="button" class="btn btn-sm btn-gold" ${isPosting ? 'disabled' : ''} onclick="postVideoNow(${idx}, false, this)">${isPosting ? '⏳ Posting...' : '📤 Post Now'}</button>
          <button type="button" class="btn btn-sm btn-bad" onclick="deleteVideoRow(${idx})">🗑️ Delete</button>
        </div>`;
      uvQueueList.appendChild(card);
    });
  }

  const uvPublishedList = document.getElementById('uvPublishedList');
  if (uvPublishedList) {
    uvPublishedList.innerHTML = published.length ? '' : '<div class="card">Published video ନାହିଁ।</div>';
    published.slice().reverse().forEach(({ v, idx }) => {
      const ytHtml = v.ytLink ? `<a href="${v.ytLink}" target="_blank" style="color:#f87171; font-weight:700;">YouTube</a>` : 'YouTube: —';
      const fbHtml = v.fbLink ? `<a href="${v.fbLink}" target="_blank" style="color:#60a5fa; font-weight:700;">Facebook</a>` : 'Facebook: —';
      const igHtml = v.igLink ? `<a href="${v.igLink}" target="_blank" style="color:#f472b6; font-weight:700;">Instagram</a>` : 'Instagram: —';
      const hasFolderFile = String(v.folderFileExists || '').toLowerCase() !== 'no' && Boolean(v.compressedFileId || v.driveFileId);
      const deleteBtnHtml = hasFolderFile
        ? `<button type="button" class="btn btn-sm btn-bad" onclick="deletePublishedFolderFile(${idx})">🗑️ Delete Folder File</button>`
        : `<span class="sum-pill">Folder File Deleted</span>`;
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="meta-badge">#${v.slNo} • ${v.overallStatus || 'Published'}</div>
        <div style="font-weight:800;">${uvEscapeHtml(v.title)}</div>
        <div style="display:flex; gap:14px; flex-wrap:wrap; margin-top:8px; font-size:0.9rem;">${ytHtml} | ${fbHtml} | ${igHtml}</div>
        <div class="act-row">${deleteBtnHtml}</div>`;
      uvPublishedList.appendChild(card);
    });
  }

  const uvDeletedList = document.getElementById('uvDeletedList');
  if (uvDeletedList) {
    uvDeletedList.innerHTML = deleted.length ? '' : '<div class="card">Deleted video list ଖାଲି ଅଛି।</div>';
    deleted.slice().reverse().forEach(({ v }) => {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `<div class="meta-badge">#${v.slNo} • ${v.overallStatus || 'Deleted'}</div><div style="font-weight:800;">${uvEscapeHtml(v.title)}</div>`;
      uvDeletedList.appendChild(card);
    });
  }
}

function setUvDraftMode(idx, field, val) {
  const v = uvQueueCache[idx];
  if (!v) return;
  ensureVerifyDraft(v, idx)[field] = val;
}

function toggleUvVerifyPanel(idx) {
  uvExpandedVerifyIdx = (uvExpandedVerifyIdx === idx) ? null : idx;
  renderVideoQueueBuckets();
}

function confirmVerifyToQueue(idx) {
  const v = uvQueueCache[idx];
  if (!v) return;
  const chk = document.getElementById(`uvChkVerify_${idx}`);
  if (chk && !chk.checked) return alert('ପ୍ରଥମେ Checklist OK box ରେ tick କରନ୍ତୁ।');
  const d = ensureVerifyDraft(v, idx);
  const fullDesc = d.tagline ? `${d.description}\n\n${d.tagline}` : d.description;
  const platStr = (d.platforms && d.platforms.length ? d.platforms : UV_DEFAULT_PLATFORMS).join(',');
  const isAuto = String(d.uploadMode || '').toLowerCase() === 'automatic';
  const nextOverall = isAuto ? 'AutoScheduled' : 'Queued';
  callBackend('updateVideoQueueStatus', {
    rowIndex: v.rowIndex,
    verifyStatus: 'Approved',
    uploadMode: d.uploadMode,
    deleteMode: d.deleteMode,
    platforms: platStr,
    title: d.title,
    description: fullDesc,
    overallStatus: nextOverall
  }, () => {
    v.verifyStatus = 'Approved';
    v.uploadMode = d.uploadMode;
    v.deleteMode = d.deleteMode;
    v.platforms = platStr;
    v.title = d.title;
    v.description = fullDesc;
    v.overallStatus = nextOverall;
    uvExpandedVerifyIdx = null;
    if (isAuto) postVideoNow(idx, true);
    else switchVerifySubTab('uvSubQueue');
  });
}

function postVideoNow(idx, skipConfirm, btnEl) {
  const v = uvQueueCache[idx];
  if (!v) return;
  if (uvPostingRows.has(v.rowIndex)) return alert('ଏହି video ବର୍ତ୍ତମାନ post ହେଉଛି...');
  const d = ensureVerifyDraft(v, idx);
  const selectedPlatforms = (d.platforms && d.platforms.length) ? d.platforms : parsePlatformsList(v.platforms);
  if (!selectedPlatforms.length) return alert('ଅତିକମରେ ଗୋଟିଏ platform (YouTube / Facebook / Instagram) select କରନ୍ତୁ।');
  const cStat = String(v.compressStatus || '').toLowerCase();
  if (!v.compressedFileId && cStat !== 'compressed' && cStat !== 'direct') {
    if (!confirm('Compressed file ଏପର୍ଯ୍ୟନ୍ତ ready ହୋଇନି। Original file ରୁ post କରିବେ କି?')) return;
  }
  if (!skipConfirm && !confirm(`"${d.title}" କୁ (${selectedPlatforms.join(', ')}) ରେ post କରିବେ କି?`)) return;

  uvPostingRows.add(v.rowIndex);
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ Posting...'; }

  const fullDesc = d.tagline ? `${d.description}\n\n${d.tagline}` : d.description;
  const activeFileId = v.compressedFileId || v.driveFileId;
  callBackend('dispatchVideoPost', {
    rowIndex: v.rowIndex,
    driveFileId: activeFileId,
    platforms: selectedPlatforms,
    title: d.title,
    description: fullDesc,
    privacyStatus: 'public'
  }, res => {
    uvPostingRows.delete(v.rowIndex);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = '📤 Post Now'; }
    if (res && res.ytLink) alert(`YouTube Upload ସଫଳ!\n${res.ytLink}`);
    switchVerifySubTab('uvSubPublished');
  }, err => {
    uvPostingRows.delete(v.rowIndex);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = '📤 Post Now'; }
    alert('Dispatch failed: ' + err);
  });
}

function deletePublishedFolderFile(idx) {
  const v = uvQueueCache[idx];
  if (!v) return;
  if (!confirm('Compressed folder ରୁ ଏହି video file କୁ delete କରିବେ କି?')) return;
  const targetId = v.compressedFileId || v.driveFileId;
  callBackend('deleteVideoQueueRow', { rowIndex: v.rowIndex, driveFileId: targetId, folderOnly: true }, () => {
    v.folderFileExists = 'No';
    v.overallStatus = 'Published (Folder Deleted)';
    renderVideoQueueBuckets();
  });
}

function deleteVideoRow(idx) {
  const v = uvQueueCache[idx];
  if (!v) return;
  if (confirm('Drive file କୁ Trash କୁ move କରି Deleted tab ରେ ରଖିବେ କି?')) {
    const targetId = v.compressedFileId || v.driveFileId;
    callBackend('deleteVideoQueueRow', { rowIndex: v.rowIndex, driveFileId: targetId }, () => {
      v.overallStatus = 'Deleted';
      v.folderFileExists = 'No';
      renderVideoQueueBuckets();
    });
  }
}

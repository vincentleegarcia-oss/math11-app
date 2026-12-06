const GAS_API_URL = 'https://script.google.com/macros/s/AKfycbxcaFS97P7qOvP8pAOlIV9_Q-E4tfY1bx_Kl5dosohbb3JyLiXVLD5L9HghDr0i-H26Hg/exec';

// Register Service Worker for Offline Installability
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js');
}

// --- IndexedDB Setup for Offline Queue & Large Files ---
let db;
const dbReq = indexedDB.open('Math10OfflineDB', 1);
dbReq.onupgradeneeded = e => {
  db = e.target.result;
  db.createObjectStore('syncQueue', { keyPath: 'id', autoIncrement: true });
};
dbReq.onsuccess = e => {
  db = e.target.result;
  updateSyncBadge();
  syncOfflineData();
};

// Default fallback content (used if opened offline for the very first time)
let appData = JSON.parse(localStorage.getItem('math10_content')) || {
  version: '1.0',
  lessons: [{
    CompetencyID: 'M10AL-Ia-1',
    Title: 'Arithmetic Sequences (Offline Starter)',
    TutorialHTML: '<p>An arithmetic sequence increases or decreases by a constant value called the common difference (d).</p>',
    RemedialHTML: '<p><strong>Personalized Guide:</strong> Subtract the 1st term from the 2nd term: $d = a_2 - a_1$.</p>'
  }],
  quizzes: [{
    QuestionID: 'Q1',
    CompetencyID: 'M10AL-Ia-1',
    Question: 'What is the common difference in 5, 9, 13, 17?',
    OptionsJSON: '["2", "3", "4", "5"]',
    CorrectAnswer: '4',
    Explanation: '9 - 5 = 4.'
  }]
};

// --- Network & Auto-Update Logic ---
window.addEventListener('online', handleConnectionChange);
window.addEventListener('offline', handleConnectionChange);

async function handleConnectionChange() {
  const badge = document.getElementById('network-status');
  if (navigator.onLine) {
    badge.textContent = 'Online';
    badge.className = 'badge online';
    await checkTeacherUpdates();
    await syncOfflineData();
  } else {
    badge.textContent = 'Offline';
    badge.className = 'badge offline';
  }
}

async function checkTeacherUpdates() {
  try {
    const res = await fetch(GAS_API_URL);
    const serverData = await res.json();
    if (serverData.version !== appData.version) {
      appData = serverData;
      localStorage.setItem('math10_content', JSON.stringify(appData));
      alert(`New lesson updates (v${serverData.version}) downloaded from your teacher!`);
      initUI();
    }
  } catch (e) {
    console.log('Offline or API unreachable; using cached lessons.');
  }
}

// --- UI & Adaptive Learning Logic ---
function initUI() {
  document.getElementById('version-label').textContent = `Content v${appData.version}`;
  const select = document.getElementById('competency-select');
  select.innerHTML = appData.lessons.map(l => 
    `<option value="${l.CompetencyID}">${l.CompetencyID}: ${l.Title}</option>`
  ).join('');
  
  const savedName = localStorage.getItem('math10_student');
  if (savedName) document.getElementById('student-name').value = savedName;
  
  loadCompetency();
}

function loadCompetency() {
  const compId = document.getElementById('competency-select').value;
  const lesson = appData.lessons.find(l => l.CompetencyID === compId);
  document.getElementById('tutorial-content').innerHTML = lesson ? lesson.TutorialHTML : '';

  // Check past performance for Personalized Remediation
  const perf = JSON.parse(localStorage.getItem('math10_perf') || '{}');
  const remedialDiv = document.getElementById('personalized-remedial');
  if (perf[compId] !== undefined && perf[compId] < 75) {
    remedialDiv.innerHTML = `<div class="remedial-box">
      <strong>🎯 Personalized Boost Unlocked (Previous Score: ${perf[compId]}%):</strong>
      ${lesson.RemedialHTML}
    </div>`;
  } else {
    remedialDiv.innerHTML = '';
  }

  // Render Practice Quiz
  const questions = appData.quizzes.filter(q => q.CompetencyID === compId);
  const quizContainer = document.getElementById('quiz-container');
  quizContainer.innerHTML = questions.map((q, idx) => {
    const opts = JSON.parse(q.OptionsJSON);
    return `<div style="margin-bottom:14px;">
      <p><strong>${idx + 1}. ${q.Question}</strong></p>
      ${opts.map(opt => `
        <label style="display:block; margin:4px 0;">
          <input type="radio" name="q_${q.QuestionID}" value="${opt}"> ${opt}
        </label>
      `).join('')}
      <div id="fb_${q.QuestionID}" class="feedback"></div>
    </div>`;
  }).join('');
}

function submitQuiz() {
  const studentName = document.getElementById('student-name').value.trim();
  if (!studentName) return alert('Please enter your Student Name first.');
  localStorage.setItem('math10_student', studentName);

  const compId = document.getElementById('competency-select').value;
  const questions = appData.quizzes.filter(q => q.CompetencyID === compId);
  let correct = 0;

  questions.forEach(q => {
    const selected = document.querySelector(`input[name="q_${q.QuestionID}"]:checked`);
    const fb = document.getElementById(`fb_${q.QuestionID}`);
    if (selected && selected.value === String(q.CorrectAnswer)) {
      correct++;
      fb.innerHTML = `<span style="color:green;">✔ Correct! ${q.Explanation}</span>`;
    } else {
      fb.innerHTML = `<span style="color:red;">✘ Incorrect. Answer: ${q.CorrectAnswer}. Guide: ${q.Explanation}</span>`;
    }
  });

  const scorePct = Math.round((correct / questions.length) * 100);
  document.getElementById('quiz-result').textContent = `Score: ${scorePct}% (${correct}/${questions.length})`;

  // Save performance locally for personalization
  const perf = JSON.parse(localStorage.getItem('math10_perf') || '{}');
  perf[compId] = scorePct;
  localStorage.setItem('math10_perf', JSON.stringify(perf));
  loadCompetency(); // Refresh remedial box immediately if score < 75%

  // Queue result for Google Sheets sync
  addToSyncQueue({
    studentName,
    competencyId: compId,
    type: 'QUIZ',
    scoreOrNotes: `${scorePct}% (${correct}/${questions.length})`
  });
}

// --- Offline Multimedia File Queueing ---
function queueFileOutput() {
  const studentName = document.getElementById('student-name').value.trim();
  const fileInput = document.getElementById('output-file');
  const notes = document.getElementById('output-notes').value.trim();
  const compId = document.getElementById('competency-select').value;

  if (!studentName) return alert('Please enter your Student Name first.');
  if (!fileInput.files.length) return alert('Please select a file to submit.');

  const file = fileInput.files[0];
  if (file.size > 30 * 1024 * 1024) {
    return alert('File exceeds 30MB. Please compress your 1-minute video/PPT before uploading.');
  }

  const reader = new FileReader();
  reader.onload = function(e) {
    addToSyncQueue({
      studentName,
      competencyId: compId,
      type: 'OUTPUT',
      scoreOrNotes: notes || 'Student File Submission',
      fileName: file.name,
      mimeType: file.type,
      fileBase64: e.target.result
    });
    document.getElementById('upload-status').innerHTML = 
      `<span style="color:#2563eb;">Saved "${file.name}" offline! Will auto-upload when online.</span>`;
    fileInput.value = '';
  };
  reader.readAsDataURL(file);
}

// --- IndexedDB Sync Engine ---
function addToSyncQueue(payload) {
  const tx = db.transaction('syncQueue', 'readwrite');
  tx.objectStore('syncQueue').add(payload);
  tx.oncomplete = () => {
    updateSyncBadge();
    if (navigator.onLine) syncOfflineData();
  };
}

function updateSyncBadge() {
  const tx = db.transaction('syncQueue', 'readonly');
  const req = tx.objectStore('syncQueue').count();
  req.onsuccess = () => {
    document.getElementById('sync-queue-count').textContent = `Pending Sync: ${req.result}`;
  };
}

async function syncOfflineData() {
  if (!navigator.onLine || !db) return;
  const tx = db.transaction('syncQueue', 'readonly');
  const items = await new Promise(res => {
    tx.objectStore('syncQueue').getAll().onsuccess = e => res(e.target.result);
  });

  for (const item of items) {
    try {
      const response = await fetch(GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify(item)
      });
      const result = await response.json();
      if (result.status === 'success') {
        const delTx = db.transaction('syncQueue', 'readwrite');
        delTx.objectStore('syncQueue').delete(item.id);
        delTx.oncomplete = updateSyncBadge;
      }
    } catch (err) {
      console.error('Sync paused, will retry when connection stabilizes:', err);
      break;
    }
  }
}

// Initialize App
initUI();
handleConnectionChange();

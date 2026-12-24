// Immediately restore user preferred font scale before paint
(function() {
  try {
    let s = localStorage.getItem('jt_font_scale');
    // If not set or previously set to older defaults, update to new default 1.75 (175%)
    if (!s || s === '1' || s === '1.0' || s === '1.00' || s === '1.1' || s === '1.10' || s === '1.35' || s === '2' || s === '2.0' || s === '2.00') {
      s = '1.75';
      localStorage.setItem('jt_font_scale', '1.75');
    }
    let v = parseFloat(s);
    if (!isNaN(v)) {
      if (v > 2.5) {
        v = 2.5;
        localStorage.setItem('jt_font_scale', '2.50');
      }
      if (v >= 0.75 && v <= 2.5) {
        document.documentElement.style.setProperty('--font-scale', v);
      }
    }
  } catch (e) {}
})();

// Ensure mobile browser never restores an arbitrary middle-page scroll on refresh
if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
  try {
    history.scrollRestoration = 'manual';
  } catch (e) {}
}

/**
 * JeyCub Terms Reviewer - Application Engine
 * Fast, reliable, local-first & cloud-synced review app for Engineering Board Exams.
 * Hides the bottom toggle button completely when the hints drawer is shown.
 */

// Global State
let state = {
  currentSubject: 'control_engineering', // 'control_engineering', 'basic_electronics', 'fluid_mechanics', 'deformable_bodies', 'heat_transfer', 'ac_dc_machinery'
  currentMode: 'practice', // 'practice', 'all'
  practiceFilter: 'all', // 'all', 'weak'
  currentIndex: 0,
  randomMode: true,
  randomSequence: [], // Array of question indices in randomized alignment order
  randomSequencePos: 0, // Current position in the randomSequence alignment
  answerHistory: {}, // { subjectKey: [qId1, qId2, ...] } chronological order answered
  sessionPoolAnswerHistory: [], // Transient chronological order answered in Weak pool
  returnToUnansweredIndex: null, // Remembered unanswered question when stepping back with Previous/Left Arrow
  identificationMode: false,
  identificationInputs: {},
  sessionPoolIdentificationInputs: {},
  shuffledOptionsMap: {}, // Cache jumbled options per question key
  userAnswers: {}, // Master answers for All Questions mode
  sessionPoolAnswers: {}, // Transient answers for Weak practice sessions
  weakSessionResolved: new Set(), // Questions answered correctly in Weak mode (kept during session for arrow nav, removed on refresh)
  liveNotes: {}, // { "subject_qId": [{ id, name, text, date, firebaseKey }] }
  groupMistakes: {}, // { "subject_qId": mistakeCount } shared class weak memory (synced globally)
  notesOpen: false,
  narrationActive: false, // Auto-narrate on next/previous
  isSpeaking: false,      // Currently synthesizing speech
  
  // Firebase Database Handle for notes & group mistakes
  firebaseDb: null,
  activeLiveListenerRef: null,

  // Formulas Mode State
  formulaState: {
    currentTab: 'quiz', // 'quiz' or 'sheet'
    currentCategory: 'all',
    currentIndex: 0,
    currentInput: '',
    revealedHint: false,
    checkedResult: null,
    schematicOpen: false,
    searchQuery: '',
    mastered: {}
  }
};

// Free Public Firebase Config for shared notes & group mistakes compilation
const DEFAULT_FIREBASE_CONFIG = {
  databaseURL: "https://fluid-mechanics-reviewer-default-rtdb.firebaseio.com"
};

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
  loadStoredData();
  updateSubjectUI();
  updateRandomButtonUI();
  updateIdentificationButtonUI();

  const questions = getFilteredPracticeQuestions();
  if (questions && questions.length > 0) {
    if (state.currentIndex >= questions.length) {
      state.currentIndex = 0;
    }
    if (state.randomMode) {
      if (!state.randomSequence || state.randomSequence.length !== questions.length) {
        generateRandomSequence(questions);
      }
      if (state.randomSequence && state.randomSequence.length > 0) {
        const foundPos = state.randomSequence.indexOf(state.currentIndex);
        if (foundPos !== -1 && !isQuestionAnsweredInPool(questions[state.currentIndex])) {
          state.randomSequencePos = foundPos;
        } else {
          state.randomSequencePos = 0;
          state.currentIndex = state.randomSequence[0];
        }
      }
    }
  }

  saveCurrentIndex();
  renderCurrentPracticeQuestion();
  updateStats();
  updateNarrationUI();
  filterAllQuestions();
  initFirebase();
  initKeyboardShortcuts();
  initNotesInputSubmit();
  initPinchToFontResize();
  initScrollSnapInstant();
  initCrossAppNav();
  initBrandNavPopup();
  initRibbonAutoHide();
  updateScrollLock();

  // Anchor at the very top of the question card
  scrollToTopInstant();
  requestAnimationFrame(scrollToTopInstant);
  setTimeout(scrollToTopInstant, 50);
  setTimeout(scrollToTopInstant, 150);
});

window.addEventListener('pageshow', () => {
  scrollToTopInstant();
});

window.addEventListener('beforeunload', () => {
  scrollToTopInstant();
});

function scrollToBottomInstant() {
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
}

function scrollToTopInstant() {
  suppressRibbonOnScroll = true;
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
  setTimeout(() => {
    suppressRibbonOnScroll = false;
  }, 180);
}

/* Instant Wheel / Scroll Handler: 1 wheel notch up = Page Up, 1 wheel notch down = Page Down */
function initScrollSnapInstant() {
  let isSnapping = false;

  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return; // Ignore pinch-to-zoom gestures on trackpads
    if (state.currentMode !== 'practice') return;
    if (window.innerHeight <= 550) return; // Allow natural scrolling on short landscape phone screens
    // When in practice mode and hints are not activated, lock scrolling
    if (!state.notesOpen) {
      if (e.cancelable) e.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) return;

    if (Math.abs(e.deltaY) < 2) return;

    if (e.deltaY > 0 && !isSnapping) {
      isSnapping = true;
      scrollToBottomInstant();
      setTimeout(() => { isSnapping = false; }, 180);
    } else if (e.deltaY < 0 && !isSnapping) {
      isSnapping = true;
      scrollToTopInstant();
      setTimeout(() => { isSnapping = false; }, 180);
    }
  }, { passive: false });
}

/* ==========================================================================
   Pinch-to-Resize & Accessible Text Sizing Engine
   Persists across Next/Previous questions, refreshes, and app sessions
   ========================================================================== */

const DEFAULT_FONT_SCALE = 1.75;
let currentFontScale = DEFAULT_FONT_SCALE;
let fontToastTimeout = null;

function setFontScale(scale, showToast = true) {
  // Snap strictly to 5% increments (e.g. 85%, 90%, 95%, 100%, 105%, 110%, etc.)
  currentFontScale = Math.round(scale * 20) / 20;
  
  // Apply globally across documentElement, body, and practice view
  document.documentElement.style.setProperty('--font-scale', currentFontScale);
  if (document.body) {
    document.body.style.setProperty('--font-scale', currentFontScale);
  }
  const practiceView = document.getElementById('practice-view');
  if (practiceView) {
    practiceView.style.setProperty('--font-scale', currentFontScale);
  }
  const optionsGrid = document.getElementById('q-options-container');
  if (optionsGrid) {
    optionsGrid.style.setProperty('--font-scale', currentFontScale);
  }

  // ALWAYS save immediately so reload, next, prev never resets font size
  try {
    localStorage.setItem('jt_font_scale', currentFontScale.toFixed(2));
  } catch (e) {}

  // Update header AA button badge
  const headerBadge = document.getElementById('header-font-badge');
  if (headerBadge) {
    headerBadge.textContent = `${Math.round(currentFontScale * 100)}%`;
  }

  // Update toast indicator
  if (showToast) {
    const toast = document.getElementById('font-scale-toast');
    const label = document.getElementById('font-scale-val');
    if (toast && label) {
      label.textContent = `${Math.round(currentFontScale * 100)}%`;
      toast.classList.add('show');
      if (fontToastTimeout) clearTimeout(fontToastTimeout);
      fontToastTimeout = setTimeout(() => {
        toast.classList.remove('show');
      }, 1800);
    }
    // When zooming, execute zen mode immediately
    if (typeof executeZenMode === 'function') {
      executeZenMode();
    }
  }
}

function adjustFontSize(delta = 0.05) {
  const newScale = Math.min(2.5, Math.max(0.75, currentFontScale + delta));
  setFontScale(newScale, true);
}

function cycleFontSize() {
  const steps = [1.75, 2.00, 2.25, 2.50, 1.00, 1.25, 1.50];
  let nextIdx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (Math.abs(currentFontScale - steps[i]) < 0.05) {
      nextIdx = (i + 1) % steps.length;
      break;
    }
  }
  setFontScale(steps[nextIdx], true);
}

function saveFontScale() {
  try {
    localStorage.setItem('jt_font_scale', currentFontScale.toFixed(2));
  } catch (e) {}
}

function resetFontScale() {
  setFontScale(DEFAULT_FONT_SCALE, true);
  saveFontScale();
}

function initPinchToFontResize() {
  // 1. Restore saved scale on boot
  try {
    let saved = localStorage.getItem('jt_font_scale');
    if (!saved || saved === '1' || saved === '1.0' || saved === '1.00' || saved === '1.1' || saved === '1.10' || saved === '1.35' || saved === '2' || saved === '2.0' || saved === '2.00') {
      saved = '1.75';
      localStorage.setItem('jt_font_scale', '1.75');
    }
    let parsed = parseFloat(saved);
    if (!isNaN(parsed)) {
      if (parsed > 2.5) {
        parsed = 2.5;
        localStorage.setItem('jt_font_scale', '2.50');
      }
      if (parsed >= 0.75 && parsed <= 2.5) {
        currentFontScale = parsed;
        setFontScale(parsed, false);
      }
    }
  } catch (e) {}

  // Update header badge initially
  const headerBadge = document.getElementById('header-font-badge');
  if (headerBadge) {
    headerBadge.textContent = `${Math.round(currentFontScale * 100)}%`;
  }

  // 2. iOS Safari Gesture Events
  let gestureBaseScale = 1.0;
  document.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    gestureBaseScale = currentFontScale;
    if (typeof executeZenMode === 'function') executeZenMode();
  }, { passive: false });

  document.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (!e.scale) return;
    if (typeof executeZenMode === 'function') executeZenMode();
    const newScale = Math.min(2.5, Math.max(0.75, gestureBaseScale * e.scale));
    setFontScale(newScale, true);
  }, { passive: false });

  document.addEventListener('gestureend', (e) => {
    e.preventDefault();
    if (typeof executeZenMode === 'function') executeZenMode();
    saveFontScale();
  }, { passive: false });

  // 3. Multi-Touch Events for Android & all Touchscreens
  let initialTouchDistance = 0;
  let touchBaseScale = 1.0;

  document.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length === 2) {
      if (typeof executeZenMode === 'function') executeZenMode();
      initialTouchDistance = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      touchBaseScale = currentFontScale;
    }
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length === 2) {
      if (typeof executeZenMode === 'function') executeZenMode();
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      if (!initialTouchDistance) {
        initialTouchDistance = currentDist;
        touchBaseScale = currentFontScale;
        return;
      }
      if (initialTouchDistance > 10) {
        e.preventDefault();
        const ratio = currentDist / initialTouchDistance;
        const newScale = Math.min(2.5, Math.max(0.75, touchBaseScale * ratio));
        setFontScale(newScale, true);
      }
    }
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (initialTouchDistance > 0 && (!e.touches || e.touches.length < 2)) {
      initialTouchDistance = 0;
      if (typeof executeZenMode === 'function') executeZenMode();
      saveFontScale();
    }
  }, { passive: true });

  // 4. Trackpad Pinch-to-Zoom (Ctrl + Wheel) with smooth accumulator
  let trackpadAccumulator = 0;
  let trackpadResetTimer = null;

  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      if (typeof executeZenMode === 'function') executeZenMode();
      trackpadAccumulator += e.deltaY;

      if (trackpadResetTimer) clearTimeout(trackpadResetTimer);
      trackpadResetTimer = setTimeout(() => { trackpadAccumulator = 0; }, 180);

      // Balanced pinch sensitivity (Middle ground between 0 and 75)
      const THRESHOLD = 35;
      if (Math.abs(trackpadAccumulator) >= THRESHOLD) {
        const step = trackpadAccumulator < 0 ? 0.05 : -0.05;
        trackpadAccumulator = 0;
        const newScale = Math.min(2.5, Math.max(0.75, currentFontScale + step));
        setFontScale(newScale, true);
      }
    }
  }, { passive: false });

  // 4b. Keyboard Ctrl/Cmd + (+/- /0) -> Built-in Font Scale Zoom (prevent Chrome page zoom)
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const isPlus = e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd';
    const isMinus = e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract';
    const isReset = e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0';
    if (!isPlus && !isMinus && !isReset) return;

    e.preventDefault();
    if (typeof executeZenMode === 'function') executeZenMode();
    if (isPlus) {
      adjustFontSize(0.05);
      saveFontScale();
    } else if (isMinus) {
      adjustFontSize(-0.05);
      saveFontScale();
    } else if (isReset) {
      resetFontScale();
    }
  }, { passive: false });

  // 5. Double-tap Zoom Prevention on non-interactive areas
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    const target = e.target;
    // Never cancel taps on buttons, links, controls, or interactive elements (allows rapid spam tapping)
    if (target && target.closest('button, a, input, textarea, select, [onclick], [role="button"], .quiz-nav-btn, .option-btn, .notes-toggle-btn')) {
      lastTouchEnd = now;
      return;
    }
    if (now - lastTouchEnd <= 300) {
      if (target && !target.closest('.font-scale-toast')) {
        e.preventDefault();
      }
    }
    lastTouchEnd = now;
  }, { passive: false });
}

/* Initialize Enter key submission for notes */
function initNotesInputSubmit() {
  const textInput = document.getElementById('live-text-input');
  const nameInput = document.getElementById('live-name-input');

  if (nameInput) {
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (textInput) textInput.focus();
      }
    });
  }

  if (textInput) {
    textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        postLiveSharedNote();
      }
    });
  }
}

/* Helper to get global subject dataset safely */
function getSubjectData() {
  if (typeof SUBJECT_DATA !== 'undefined') return SUBJECT_DATA;
  if (typeof window !== 'undefined' && window.SUBJECT_DATA) return window.SUBJECT_DATA;
  return {};
}

function getActiveQuestions() {
  const data = getSubjectData();
  if (data[state.currentSubject] && Array.isArray(data[state.currentSubject].questions)) {
    data[state.currentSubject].questions.forEach(q => {
      if (q.answer === undefined && q.correct !== undefined) q.answer = q.correct;
    });
  }
  if (!data[state.currentSubject]) {
    state.currentSubject = 'basic_electronics';
  }
  return (data[state.currentSubject] && Array.isArray(data[state.currentSubject].questions)) 
    ? data[state.currentSubject].questions 
    : [];
}

function getActiveSubjectInfo() {
  const data = getSubjectData();
  if (!data[state.currentSubject]) {
    state.currentSubject = 'basic_electronics';
  }
  return data[state.currentSubject] || { title: 'Basic Electronics', chapter: '' };
}

/* Returns practice questions filtered by shared class pools (All, Weak) */
function getFilteredPracticeQuestions() {
  const allQs = getActiveQuestions();
  if (state.practiceFilter === 'weak') {
    const pool = allQs.filter(q => {
      const key = `${state.currentSubject}_q${q.id}`;
      return (state.groupMistakes[key] || 0) > 0 || (state.weakSessionResolved && state.weakSessionResolved.has(key));
    });
    // Stably sort by question ID so questions never jump or bump around when a mistake is made!
    return pool.sort((a, b) => a.id - b.id);
  } else if (state.practiceFilter === 'semiconductors_diodes') {
    return allQs.filter(q => q.id >= 1 && q.id <= 116);
  } else if (state.practiceFilter === 'prelim_exam') {
    return allQs.filter(q => q.id >= 117 && q.id <= 136);
  } else if (state.practiceFilter === 'midterm_exam') {
    return allQs.filter(q => q.id >= 137 && q.id <= 186);
  } else if (state.practiceFilter === 'finals_quiz1') {
    return allQs.filter(q => q.id >= 187 && q.id <= 201);

  } else if (state.practiceFilter === 'test8_vessels') {
    return allQs.filter(q => q.id >= 151 && q.id <= 195);
  } else if (state.practiceFilter === 'test5_shaftings') {
    return allQs.filter(q => q.id >= 196 && q.id <= 245);
  } else if (state.practiceFilter === 'fluid_machinery') {
    return allQs.filter(q => q.id >= 128 && q.id <= 215);
  } else if (state.practiceFilter === 'ht_original') {
    return allQs.filter(q => q.id >= 1 && q.id <= 146);
  } else if (state.practiceFilter === 'ht_canvas_all') {
    return allQs.filter(q => q.id >= 147 && q.id <= 310);
  } else if (state.practiceFilter === 'ht_mod1_1') {
    return allQs.filter(q => q.id >= 147 && q.id <= 161);
  } else if (state.practiceFilter === 'ht_mod1_2') {
    return allQs.filter(q => q.id >= 162 && q.id <= 176);
  } else if (state.practiceFilter === 'ht_mod1_3') {
    return allQs.filter(q => q.id >= 177 && q.id <= 188);
  } else if (state.practiceFilter === 'ht_mod4_1') {
    return allQs.filter(q => q.id >= 189 && q.id <= 200);
  } else if (state.practiceFilter === 'ht_mod5_1') {
    return allQs.filter(q => q.id >= 201 && q.id <= 210);
  } else if (state.practiceFilter === 'ht_mod7_1') {
    return allQs.filter(q => q.id >= 211 && q.id <= 225);
  } else if (state.practiceFilter === 'ht_mod7_2') {
    return allQs.filter(q => q.id >= 226 && q.id <= 248);
  } else if (state.practiceFilter === 'ht_assignment_conv') {
    return allQs.filter(q => q.id >= 249 && q.id <= 258);
  } else if (state.practiceFilter === 'ht_mod4_rad') {
    return allQs.filter(q => q.id >= 259 && q.id <= 276);
  } else if (state.practiceFilter === 'ht_mod_hx') {
    return allQs.filter(q => q.id >= 277 && q.id <= 310);
  } else if (state.practiceFilter === 'ac_all_mcqs') {
    return allQs.filter(q => q.id >= 1 && q.id <= 61);
  } else if (state.practiceFilter === 'ac_solving_all') {
    return allQs.filter(q => q.id >= 62 && q.id <= 93);
  } else if (state.practiceFilter === 'control_hydraulic_pneumatic') {
    return allQs.filter(q => q.id >= 1 && q.id <= 36);
  } else if (state.practiceFilter === 'control_terms') {
    return allQs.filter(q => q.id >= 37 && q.id <= 49);
  } else if (state.practiceFilter === 'it_jacobs_part') {
    return allQs.filter(q => (q.id >= 15 && q.id <= 29) || q.id === 55 || (q.id >= 62 && q.id <= 64) || (q.id >= 74 && q.id <= 77));
  } else if (state.practiceFilter === 'it_1_2_computing') {
    return allQs.filter(q => (q.id >= 1 && q.id <= 29) || q.id === 55 || q.id === 56 || (q.id >= 62 && q.id <= 77));
  } else if (state.practiceFilter === 'it_1_3_networking') {
    return allQs.filter(q => (q.id >= 30 && q.id <= 41) || (q.id >= 57 && q.id <= 59) || (q.id >= 78 && q.id <= 86));
  } else if (state.practiceFilter === 'it_1_4_retrieval') {
    return allQs.filter(q => (q.id >= 42 && q.id <= 54) || q.id === 60 || q.id === 61 || (q.id >= 87 && q.id <= 93));
  } else if (state.practiceFilter === 'it_persons_only') {
    const personIds = new Set([3, 6, 9, 13, 14, 31, 32, 34, 35, 36, 38, 39, 43, 45, 51, 65, 67, 68]);
    return allQs.filter(q => personIds.has(q.id));
  } else if (state.practiceFilter === 'matsci_sand_casting') {
    return allQs.filter(q => q.id >= 1 && q.id <= 11);
  }
  return allQs;
}

function updatePoolButtonTitle() {
  const select = document.getElementById('practice-filter-select');
  const wrapper = document.getElementById('pool-single-wrapper');
  if (select && wrapper) {
    const selectedText = select.options[select.selectedIndex]?.textContent || 'All Questions';
    wrapper.title = `Question Pool: ${selectedText} [P]`;
    if (select.value !== 'all') {
      wrapper.classList.add('has-filter');
    } else {
      wrapper.classList.remove('has-filter');
    }
  }
}

function changePracticeFilter(filterVal) {
  state.practiceFilter = filterVal;
  state.currentIndex = 0;
  state.randomSequence = [];
  state.randomSequencePos = 0;
  state.returnToUnansweredIndex = null;
  hideNotesSection();

  // Blur select dropdown immediately so arrow keys navigate questions
  const select = document.getElementById('practice-filter-select');
  if (select) select.blur();

  updatePoolButtonTitle();

  // Reset transient pool session answers so Weak pool presents questions fresh & unanswered
  if (filterVal === 'weak') {
    state.sessionPoolAnswers = {};
    state.sessionPoolIdentificationInputs = {};
    state.sessionPoolAnswerHistory = [];
    if (state.weakSessionResolved) state.weakSessionResolved.clear();
  }

  if (state.randomMode) {
    const questions = getFilteredPracticeQuestions();
    if (questions && questions.length > 0) {
      generateRandomSequence(questions);
      state.currentIndex = state.randomSequence[0];
    }
  }

  renderCurrentPracticeQuestion();
  scrollToTopInstant();
  if (state.narrationActive) {
    narrateCurrentPracticeQuestion();
  }
}

function applyJumpToProblem(numVal, questions) {
  let foundIndex = questions.findIndex(q => q.id === numVal);
  if (foundIndex === -1 && numVal >= 1 && numVal <= questions.length) {
    foundIndex = numVal - 1;
  }

  if (foundIndex !== -1) {
    state.currentIndex = foundIndex;
    if (state.randomMode) {
      if (!state.randomSequence || state.randomSequence.length !== questions.length) {
        generateRandomSequence(questions);
      }
      const seqPos = state.randomSequence.indexOf(foundIndex);
      if (seqPos !== -1) {
        state.randomSequencePos = seqPos;
      }
    }
    saveCurrentIndex();
    hideNotesSection();
    renderCurrentPracticeQuestion();
    scrollToTopInstant();
    if (state.narrationActive) {
      narrateCurrentPracticeQuestion();
    }
  } else {
    showCustomAlert({
      title: 'Problem Not Found',
      subtitle: 'Jump Target Unavailable',
      iconBg: 'rgba(245, 158, 11, 0.15)',
      iconColor: 'var(--color-warning)',
      htmlContent: `<p style="margin:0; font-size:0.85rem; color:var(--text-secondary); line-height:1.45;">Problem <strong style="color:var(--text-primary);">#${numVal}</strong> was not found in the current pool filter (Total: ${questions.length} questions).</p>`,
      okText: 'Understood'
    });
  }
}

window.setJumpModalVal = function(val) {
  const input = document.getElementById('jump-modal-input');
  if (input) {
    input.value = val;
    input.focus();
    input.select();
  }
};

window.adjustJumpModalVal = function(delta, max) {
  const input = document.getElementById('jump-modal-input');
  if (input) {
    let cur = parseInt(input.value, 10) || 1;
    cur = Math.max(1, Math.min(max, cur + delta));
    input.value = cur;
    input.focus();
    input.select();
  }
};

function promptJumpToQuestion() {
  const questions = getFilteredPracticeQuestions();
  if (!questions || questions.length === 0) return;
  const currentNum = state.currentIndex + 1;
  const totalNum = questions.length;
  const info = getActiveSubjectInfo();
  const select = document.getElementById('practice-filter-select');
  const poolName = select ? select.options[select.selectedIndex]?.textContent : 'All Questions';

  const modal = document.getElementById('app-confirm-modal');
  if (!modal) {
    const res = window.prompt(`Jump to problem number (1 - ${totalNum}):`, currentNum);
    if (!res) return;
    const num = parseInt(res.trim(), 10);
    if (!isNaN(num)) applyJumpToProblem(num, questions);
    return;
  }

  const iconEl = document.getElementById('app-confirm-modal-icon');
  const titleEl = document.getElementById('app-confirm-modal-title');
  const subtitleEl = document.getElementById('app-confirm-modal-subtitle');
  const contentEl = document.getElementById('app-confirm-modal-content');
  const confirmBtn = document.getElementById('app-confirm-modal-confirm');
  const cancelBtn = document.getElementById('app-confirm-modal-cancel');
  const closeBtn = document.getElementById('app-confirm-modal-close');

  if (iconEl) {
    iconEl.style.background = 'rgba(249, 115, 22, 0.15)';
    iconEl.style.color = 'var(--accent-primary)';
    iconEl.innerHTML = '<i class="fa-solid fa-hashtag" style="font-size: 1.15rem;"></i>';
  }

  if (titleEl) titleEl.textContent = 'Jump to Problem';
  if (subtitleEl) {
    subtitleEl.textContent = '';
    subtitleEl.style.display = 'none';
  }

  if (contentEl) {
    contentEl.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 0.5rem;">
        <div>
          <label for="jump-modal-input" style="display: block; font-size: 0.82rem; font-weight: 700; color: var(--text-secondary); margin-bottom: 0.45rem;">
            1 – ${totalNum}
          </label>
          <input type="text" id="jump-modal-input" min="1" max="${totalNum}" value="${currentNum}" inputmode="numeric" pattern="[0-9]*"
            autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" autofocus
            aria-label="Problem number range 1 to ${totalNum}"
            style="width: 100%; box-sizing: border-box; background: var(--bg-input); border: 2px solid var(--border-color); border-radius: var(--radius-md); padding: 0.65rem 1rem; font-family: 'JetBrains Mono', monospace; font-size: 1.5rem; font-weight: 800; color: var(--accent-primary); text-align: center; outline: none; transition: border-color 0.2s ease;"
            onfocus="this.style.borderColor='var(--accent-primary)';"
            onblur="this.style.borderColor='var(--border-color)';"
            oninput="this.value = this.value.replace(/[^0-9]/g, '');"
            onclick="this.focus(); try{ this.setSelectionRange(0, this.value.length); }catch(e){ this.select(); }"
          />
          <div id="jump-modal-error" style="display: none; color: var(--color-error); font-size: 0.75rem; font-weight: 700; margin-top: 0.35rem; text-align: center;">
            Please enter a number between 1 and ${totalNum}
          </div>
        </div>
      </div>
    `;
  }

  if (confirmBtn) {
    confirmBtn.innerHTML = '<i class="fa-solid fa-arrow-right"></i> Jump';
    confirmBtn.className = 'btn-modal btn-modal-primary';
    confirmBtn.style.display = 'inline-flex';
  }

  if (cancelBtn) {
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.display = 'inline-flex';
  }

  let isDone = false;
  function updateModalPositionForViewport() {
    if (!modal || modal.style.display !== 'flex') return;
    const dialog = modal.querySelector('.profile-modal-dialog');
    if (!dialog) return;

    if (window.visualViewport) {
      const vv = window.visualViewport;
      const availableHeight = vv.height;
      const dialogHeight = dialog.offsetHeight || 210;

      // When software keyboard takes up significant screen height (typical on mobile/tablet)
      if (availableHeight < window.innerHeight * 0.85) {
        modal.style.alignItems = 'flex-start';
        const idealTop = Math.max(10, Math.floor((availableHeight - dialogHeight) / 2) + Math.round(vv.offsetTop));
        modal.style.paddingTop = `${idealTop}px`;
      } else {
        modal.style.alignItems = '';
        modal.style.paddingTop = '';
      }
    }
  }

  function finish() {
    if (isDone) return;
    isDone = true;
    modal.classList.remove('open');
    modal.classList.remove('has-input');
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', updateModalPositionForViewport);
      window.visualViewport.removeEventListener('scroll', updateModalPositionForViewport);
    }
    setTimeout(() => {
      modal.style.display = 'none';
      modal.style.alignItems = '';
      modal.style.paddingTop = '';
      if (typeof showRibbon === 'function') {
        showRibbon(3500);
      }
    }, 220);
    cleanup();
  }

  function submitJump() {
    const input = document.getElementById('jump-modal-input');
    const errEl = document.getElementById('jump-modal-error');
    if (!input) return;
    const num = parseInt(input.value.trim(), 10);
    if (isNaN(num) || num < 1 || num > totalNum) {
      if (errEl) {
        errEl.style.display = 'block';
        input.style.borderColor = 'var(--color-error)';
      }
      input.focus();
      try {
        input.setSelectionRange(0, input.value.length);
      } catch (e) {
        try { input.select(); } catch (err) {}
      }
      return;
    }
    finish();
    applyJumpToProblem(num, questions);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      submitJump();
    }
  }

  function onOverlayClick(e) {
    if (e.target === modal) finish();
  }

  function cleanup() {
    if (confirmBtn) confirmBtn.removeEventListener('click', submitJump);
    if (cancelBtn) cancelBtn.removeEventListener('click', finish);
    if (closeBtn) closeBtn.removeEventListener('click', finish);
    if (modal) modal.removeEventListener('click', onOverlayClick);
    document.removeEventListener('keydown', onKeyDown);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', updateModalPositionForViewport);
      window.visualViewport.removeEventListener('scroll', updateModalPositionForViewport);
    }
  }

  if (confirmBtn) confirmBtn.addEventListener('click', submitJump);
  if (cancelBtn) cancelBtn.addEventListener('click', finish);
  if (closeBtn) closeBtn.addEventListener('click', finish);
  if (modal) modal.addEventListener('click', onOverlayClick);
  document.addEventListener('keydown', onKeyDown);

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateModalPositionForViewport);
    window.visualViewport.addEventListener('scroll', updateModalPositionForViewport);
  }

  modal.classList.add('has-input');
  modal.style.display = 'flex';
  modal.classList.add('open');
  updateModalPositionForViewport();

  const input = document.getElementById('jump-modal-input');
  if (input) {
    // 1. Synchronous focus directly inside user gesture to force the iOS/Android numpad to open
    input.focus({ preventScroll: true });
    try {
      input.setSelectionRange(0, input.value.length);
    } catch (e) {
      try { input.select(); } catch (err) {}
    }
  }

  // 2. Secondary focus on animation frame to reinforce focus after layout
  requestAnimationFrame(() => {
    updateModalPositionForViewport();
    if (input) {
      input.focus({ preventScroll: true });
      try {
        input.setSelectionRange(0, input.value.length);
      } catch (e) {
        try { input.select(); } catch (err) {}
      }
    }
  });

  // 3. Fallback for mobile WebKit timing
  setTimeout(() => {
    updateModalPositionForViewport();
    if (input && document.activeElement !== input) {
      input.focus({ preventScroll: true });
      try {
        input.setSelectionRange(0, input.value.length);
      } catch (e) {
        try { input.select(); } catch (err) {}
      }
    }
  }, 60);
}

function executeJumpFromInput() {
  promptJumpToQuestion();
}

function handleJumpInputKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    promptJumpToQuestion();
  }
}

/* Helper to count questions matching a specific pool filter */
function countQuestionsForFilter(filterVal, allQs) {
  if (!allQs) allQs = getActiveQuestions();
  if (!allQs || !allQs.length) return 0;
  if (filterVal === 'all') return allQs.length;
  if (filterVal === 'weak') {
    return allQs.filter(q => {
      const key = `${state.currentSubject}_q${q.id}`;
      return (state.groupMistakes[key] || 0) > 0 || (state.weakSessionResolved && state.weakSessionResolved.has(key));
    }).length;
  }
  switch (filterVal) {
    case 'semiconductors_diodes': return allQs.filter(q => q.id >= 1 && q.id <= 116).length;
    case 'prelim_exam': return allQs.filter(q => q.id >= 117 && q.id <= 136).length;
    case 'midterm_exam': return allQs.filter(q => q.id >= 137 && q.id <= 186).length;
    case 'finals_quiz1': return allQs.filter(q => q.id >= 187 && q.id <= 201).length;
    case 'test8_vessels': return allQs.filter(q => q.id >= 151 && q.id <= 195).length;
    case 'test5_shaftings': return allQs.filter(q => q.id >= 196 && q.id <= 245).length;
    case 'fluid_machinery': return allQs.filter(q => q.id >= 128 && q.id <= 215).length;
    case 'ht_original': return allQs.filter(q => q.id >= 1 && q.id <= 146).length;
    case 'ht_canvas_all': return allQs.filter(q => q.id >= 147 && q.id <= 310).length;
    case 'ht_mod1_1': return allQs.filter(q => q.id >= 147 && q.id <= 161).length;
    case 'ht_mod1_2': return allQs.filter(q => q.id >= 162 && q.id <= 176).length;
    case 'ht_mod1_3': return allQs.filter(q => q.id >= 177 && q.id <= 188).length;
    case 'ht_mod4_1': return allQs.filter(q => q.id >= 189 && q.id <= 200).length;
    case 'ht_mod5_1': return allQs.filter(q => q.id >= 201 && q.id <= 210).length;
    case 'ht_mod7_1': return allQs.filter(q => q.id >= 211 && q.id <= 225).length;
    case 'ht_mod7_2': return allQs.filter(q => q.id >= 226 && q.id <= 248).length;
    case 'ht_assignment_conv': return allQs.filter(q => q.id >= 249 && q.id <= 258).length;
    case 'ht_mod4_rad': return allQs.filter(q => q.id >= 259 && q.id <= 276).length;
    case 'ht_mod_hx': return allQs.filter(q => q.id >= 277 && q.id <= 310).length;
    case 'ac_all_mcqs': return allQs.filter(q => q.id >= 1 && q.id <= 61).length;
    case 'ac_solving_all': return allQs.filter(q => q.id >= 62 && q.id <= 93).length;
    case 'control_hydraulic_pneumatic': return allQs.filter(q => q.id >= 1 && q.id <= 36).length;
    case 'control_terms': return allQs.filter(q => q.id >= 37 && q.id <= 49).length;
    case 'it_jacobs_part': return allQs.filter(q => (q.id >= 15 && q.id <= 29) || q.id === 55 || (q.id >= 62 && q.id <= 64) || (q.id >= 74 && q.id <= 77)).length;
    case 'it_1_2_computing': return allQs.filter(q => (q.id >= 1 && q.id <= 29) || q.id === 55 || q.id === 56 || (q.id >= 62 && q.id <= 77)).length;
    case 'it_1_3_networking': return allQs.filter(q => (q.id >= 30 && q.id <= 41) || (q.id >= 57 && q.id <= 59) || (q.id >= 78 && q.id <= 86)).length;
    case 'it_1_4_retrieval': return allQs.filter(q => (q.id >= 42 && q.id <= 54) || q.id === 60 || q.id === 61 || (q.id >= 87 && q.id <= 93)).length;
    case 'it_persons_only': return allQs.filter(q => [3, 6, 9, 13, 14, 31, 32, 34, 35, 36, 38, 39, 43, 45, 51, 65, 67, 68].includes(q.id)).length;
    case 'matsci_sand_casting': return allQs.filter(q => q.id >= 1 && q.id <= 11).length;
    default: return allQs.length;
  }
}

/* Glassmorphic Question Pool Selector Modal */
function promptPoolFilterSelection() {
  const modal = document.getElementById('app-confirm-modal');
  if (!modal) return;

  const info = getActiveSubjectInfo();
  const allQs = getActiveQuestions();
  const currentFilter = state.practiceFilter;

  const iconEl = document.getElementById('app-confirm-modal-icon');
  const titleEl = document.getElementById('app-confirm-modal-title');
  const subtitleEl = document.getElementById('app-confirm-modal-subtitle');
  const contentEl = document.getElementById('app-confirm-modal-content');
  const confirmBtn = document.getElementById('app-confirm-modal-confirm');
  const cancelBtn = document.getElementById('app-confirm-modal-cancel');
  const closeBtn = document.getElementById('app-confirm-modal-close');

  if (iconEl) {
    iconEl.style.background = 'rgba(249, 115, 22, 0.15)';
    iconEl.style.color = 'var(--accent-primary)';
    iconEl.innerHTML = '<i class="fa-solid fa-layer-group" style="font-size: 1.15rem;"></i>';
  }

  if (titleEl) titleEl.textContent = 'Question Pool';
  if (subtitleEl) {
    subtitleEl.textContent = '';
    subtitleEl.style.display = 'none';
  }

  const subjectOpts = SUBJECT_FILTERS[state.currentSubject] || [];
  const options = [
    { value: 'all', label: '📚 All Questions' },
    ...subjectOpts,
    { value: 'weak', label: '⚠️ Weak Questions' }
  ];

  let isDone = false;
  function finish() {
    if (isDone) return;
    isDone = true;
    modal.classList.remove('open');
    setTimeout(() => {
      modal.style.display = 'none';
      if (typeof showRibbon === 'function') {
        showRibbon(3500);
      }
    }, 220);
    cleanup();
  }

  function selectPool(val) {
    finish();
    const select = document.getElementById('practice-filter-select');
    if (select) select.value = val;
    changePracticeFilter(val);
    if (state.currentMode === 'all') {
      const allSelect = document.getElementById('filter-status-select');
      if (allSelect) {
        allSelect.value = val === 'weak' ? 'weak' : 'all';
      }
      if (typeof filterAllQuestions === 'function') {
        filterAllQuestions();
      }
    }
  }

  window._onSelectPoolOption = function(val) {
    selectPool(val);
  };

  let listHtml = '<div class="pool-modal-list">';
  options.forEach(opt => {
    const isActive = opt.value === currentFilter;
    const parts = opt.label.split(' ');
    const icon = parts.length > 1 ? parts[0] : '📌';
    const title = parts.length > 1 ? parts.slice(1).join(' ') : opt.label;
    const count = countQuestionsForFilter(opt.value, allQs);

    listHtml += `
      <button type="button" class="pool-modal-option ${isActive ? 'active' : ''}" onclick="window._onSelectPoolOption('${opt.value}')">
        <div class="pool-modal-option-left">
          <span class="pool-modal-option-emoji">${icon}</span>
          <span class="pool-modal-option-title">${title}</span>
        </div>
        <div class="pool-modal-option-right">
          <span class="pool-modal-count-pill">${count} Qs</span>
          ${isActive ? '<i class="fa-solid fa-check pool-modal-check"></i>' : ''}
        </div>
      </button>
    `;
  });
  listHtml += '</div>';

  if (contentEl) {
    contentEl.innerHTML = listHtml;
  }

  if (confirmBtn) {
    confirmBtn.style.display = 'none';
  }
  if (cancelBtn) {
    cancelBtn.textContent = 'Close';
    cancelBtn.style.display = 'inline-flex';
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish();
    }
  }

  function onOverlayClick(e) {
    if (e.target === modal) finish();
  }

  function cleanup() {
    if (cancelBtn) cancelBtn.removeEventListener('click', finish);
    if (closeBtn) closeBtn.removeEventListener('click', finish);
    if (modal) modal.removeEventListener('click', onOverlayClick);
    document.removeEventListener('keydown', onKeyDown);
    delete window._onSelectPoolOption;
  }

  if (cancelBtn) cancelBtn.addEventListener('click', finish);
  if (closeBtn) closeBtn.addEventListener('click', finish);
  if (modal) modal.addEventListener('click', onOverlayClick);
  document.addEventListener('keydown', onKeyDown);

  modal.style.display = 'flex';
  requestAnimationFrame(() => {
    modal.classList.add('open');
    const activeItem = contentEl.querySelector('.pool-modal-option.active');
    if (activeItem) {
      activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
}

/* Subject Visibility Persistence Helpers */
const DEFAULT_HIDDEN_SUBJECTS = [
  'basic_electronics',
  'deformable_bodies',
  'fluid_mechanics',
  'heat_transfer',
  'ac_dc_machinery'
];

function getHiddenSubjects() {
  try {
    const raw = localStorage.getItem('jt_hidden_subjects');
    if (raw === null) {
      return new Set(DEFAULT_HIDDEN_SUBJECTS);
    }
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : DEFAULT_HIDDEN_SUBJECTS);
  } catch (e) {
    return new Set(DEFAULT_HIDDEN_SUBJECTS);
  }
}

function saveHiddenSubjects(hiddenSet) {
  try {
    localStorage.setItem('jt_hidden_subjects', JSON.stringify(Array.from(hiddenSet)));
  } catch (e) {}
}

/* Glassmorphic Subject Selector Modal */
function promptSubjectSelection() {
  const modal = document.getElementById('app-confirm-modal');
  if (!modal) return;

  const iconEl = document.getElementById('app-confirm-modal-icon');
  const titleEl = document.getElementById('app-confirm-modal-title');
  const subtitleEl = document.getElementById('app-confirm-modal-subtitle');
  const contentEl = document.getElementById('app-confirm-modal-content');
  const confirmBtn = document.getElementById('app-confirm-modal-confirm');
  const cancelBtn = document.getElementById('app-confirm-modal-cancel');
  const closeBtn = document.getElementById('app-confirm-modal-close');

  if (iconEl) {
    iconEl.style.background = 'rgba(249, 115, 22, 0.15)';
    iconEl.style.color = 'var(--accent-primary)';
    iconEl.innerHTML = '<i class="fa-solid fa-graduation-cap" style="font-size: 1.15rem;"></i>';
    iconEl.classList.add('subject-visibility-icon-hold');
  }

  if (subtitleEl) {
    subtitleEl.textContent = '';
    subtitleEl.style.display = 'none';
  }

  const subjects = [
    { key: 'control_engineering', title: 'Control Engineering', icon: '🎛️', count: 49 },
    { key: 'living_in_it_era', title: 'Living in the IT Era', icon: '💻', count: 92 },
    { key: 'material_science', title: 'Material Science', icon: '🧱', count: 11 },
    { key: 'basic_electronics', title: 'Basic Electronics', icon: '⚡', count: 201 },
    { key: 'deformable_bodies', title: 'Mechanics of Deformable Bodies', icon: '⚓', count: 245 },
    { key: 'fluid_mechanics', title: 'Fluid Mechanics', icon: '⚙️', count: 215 },
    { key: 'heat_transfer', title: 'Heat Transfer', icon: '🔥', count: 310 },
    { key: 'ac_dc_machinery', title: 'AC / DC Machinery', icon: '🔌', count: 93 }
  ];

  let isDone = false;
  let isVisibilityMode = false;
  let holdTimer = null;
  const hiddenSubjects = getHiddenSubjects();

  function syncActiveToVisible() {
    if (!hiddenSubjects.has(state.currentSubject)) return;
    const firstVisible = subjects.find(s => !hiddenSubjects.has(s.key));
    if (!firstVisible) return;
    const select = document.getElementById('subject-selector');
    if (select) select.value = firstVisible.key;
    const cardSelect = document.getElementById('card-subject-selector');
    if (cardSelect) cardSelect.value = firstVisible.key;
    switchSubject(firstVisible.key);
  }

  function finish() {
    if (isDone) return;
    isDone = true;
    syncActiveToVisible();
    modal.classList.remove('open');
    setTimeout(() => {
      modal.style.display = 'none';
      if (typeof showRibbon === 'function') {
        showRibbon(3500);
      }
    }, 220);
    cleanup();
  }

  function pickSubject(key) {
    finish();
    const select = document.getElementById('subject-selector');
    if (select) select.value = key;
    const cardSelect = document.getElementById('card-subject-selector');
    if (cardSelect) cardSelect.value = key;
    switchSubject(key);
  }

  function renderSubjectList() {
    if (titleEl) {
      titleEl.textContent = isVisibilityMode ? 'Visible Subjects' : 'Select Subject';
    }
    if (cancelBtn) {
      cancelBtn.textContent = isVisibilityMode ? 'Done' : 'Close';
      cancelBtn.style.display = 'inline-flex';
    }
    if (iconEl) {
      iconEl.classList.toggle('editing', isVisibilityMode);
    }

    let listHtml = '<div class="pool-modal-list">';
    if (isVisibilityMode) {
      subjects.forEach(sub => {
        const isVisible = !hiddenSubjects.has(sub.key);
        listHtml += `
          <button type="button" class="pool-modal-option ${isVisible ? '' : 'subject-hidden'}" onclick="window._onSelectSubjectOption('${sub.key}')">
            <div class="pool-modal-option-left">
              <span class="pool-modal-option-emoji">${sub.icon}</span>
              <span class="pool-modal-option-title">${sub.title}</span>
            </div>
            <div class="pool-modal-option-right">
              <span class="subject-vis-check ${isVisible ? 'checked' : ''}"><i class="fa-solid fa-check"></i></span>
            </div>
          </button>
        `;
      });
    } else {
      const visibleSubjects = subjects.filter(sub => !hiddenSubjects.has(sub.key));
      if (visibleSubjects.length === 0) {
        listHtml += `<div style="text-align: center; padding: 1.5rem 0.75rem; color: var(--text-secondary, #a8a29e); font-size: 0.85rem;">No visible subjects</div>`;
      } else {
        visibleSubjects.forEach(sub => {
          const isActive = sub.key === state.currentSubject;
          listHtml += `
            <button type="button" class="pool-modal-option ${isActive ? 'active' : ''}" onclick="window._onSelectSubjectOption('${sub.key}')">
              <div class="pool-modal-option-left">
                <span class="pool-modal-option-emoji">${sub.icon}</span>
                <span class="pool-modal-option-title">${sub.title}</span>
              </div>
              <div class="pool-modal-option-right">
                <span class="pool-modal-count-pill">${sub.count} Qs</span>
                ${isActive ? '<i class="fa-solid fa-check pool-modal-check"></i>' : ''}
              </div>
            </button>
          `;
        });
      }
    }
    listHtml += '</div>';

    if (contentEl) {
      contentEl.innerHTML = listHtml;
    }
  }

  window._onSelectSubjectOption = function(key) {
    if (isVisibilityMode) {
      if (hiddenSubjects.has(key)) {
        hiddenSubjects.delete(key);
      } else {
        hiddenSubjects.add(key);
      }
      saveHiddenSubjects(hiddenSubjects);
      renderSubjectList();
      return;
    }
    pickSubject(key);
  };

  renderSubjectList();

  if (confirmBtn) {
    confirmBtn.style.display = 'none';
  }

  function onCancelClick() {
    if (isVisibilityMode) {
      isVisibilityMode = false;
      syncActiveToVisible();
      renderSubjectList();
      return;
    }
    finish();
  }

  function clearHoldTimer() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (iconEl) iconEl.classList.remove('holding');
  }

  function onIconPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearHoldTimer();
    if (iconEl) iconEl.classList.add('holding');
    holdTimer = setTimeout(() => {
      holdTimer = null;
      if (iconEl) iconEl.classList.remove('holding');
      isVisibilityMode = !isVisibilityMode;
      if (!isVisibilityMode) syncActiveToVisible();
      renderSubjectList();
    }, 450);
  }

  function onIconContextMenu(e) {
    e.preventDefault();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish();
    }
  }

  function onOverlayClick(e) {
    if (e.target === modal) finish();
  }

  function cleanup() {
    clearHoldTimer();
    if (iconEl) {
      iconEl.classList.remove('subject-visibility-icon-hold', 'editing', 'holding');
      iconEl.removeEventListener('pointerdown', onIconPointerDown);
      iconEl.removeEventListener('pointerup', clearHoldTimer);
      iconEl.removeEventListener('pointerleave', clearHoldTimer);
      iconEl.removeEventListener('pointercancel', clearHoldTimer);
      iconEl.removeEventListener('contextmenu', onIconContextMenu);
    }
    if (cancelBtn) cancelBtn.removeEventListener('click', onCancelClick);
    if (closeBtn) closeBtn.removeEventListener('click', finish);
    if (modal) modal.removeEventListener('click', onOverlayClick);
    document.removeEventListener('keydown', onKeyDown);
    delete window._onSelectSubjectOption;
  }

  if (iconEl) {
    iconEl.addEventListener('pointerdown', onIconPointerDown);
    iconEl.addEventListener('pointerup', clearHoldTimer);
    iconEl.addEventListener('pointerleave', clearHoldTimer);
    iconEl.addEventListener('pointercancel', clearHoldTimer);
    iconEl.addEventListener('contextmenu', onIconContextMenu);
  }
  if (cancelBtn) cancelBtn.addEventListener('click', onCancelClick);
  if (closeBtn) closeBtn.addEventListener('click', finish);
  if (modal) modal.addEventListener('click', onOverlayClick);
  document.addEventListener('keydown', onKeyDown);

  modal.style.display = 'flex';
  requestAnimationFrame(() => {
    modal.classList.add('open');
    const activeItem = contentEl.querySelector('.pool-modal-option.active');
    if (activeItem) {
      activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
}

/* ==========================================================================
   Custom App Confirmation & Alert Modal System (Glassmorphic System)
   ========================================================================== */
function showCustomConfirm({
  title = 'Confirm Action',
  subtitle = '',
  iconSvg = '',
  iconBg = 'rgba(249, 115, 22, 0.15)',
  iconColor = 'var(--accent-primary)',
  htmlContent = '',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  confirmClass = 'btn-modal-primary',
  showCancel = true
} = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('app-confirm-modal');
    if (!modal) {
      resolve(confirm(title + (subtitle ? '\n\n' + subtitle : '')));
      return;
    }

    const iconEl = document.getElementById('app-confirm-modal-icon');
    const titleEl = document.getElementById('app-confirm-modal-title');
    const subtitleEl = document.getElementById('app-confirm-modal-subtitle');
    const contentEl = document.getElementById('app-confirm-modal-content');
    const confirmBtn = document.getElementById('app-confirm-modal-confirm');
    const cancelBtn = document.getElementById('app-confirm-modal-cancel');
    const closeBtn = document.getElementById('app-confirm-modal-close');

    if (iconEl) {
      iconEl.style.background = iconBg;
      iconEl.style.color = iconColor;
      iconEl.innerHTML = iconSvg || `
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <line x1="12" y1="8" x2="12" y2="12"/>
          <line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
      `;
    }

    if (titleEl) titleEl.textContent = title;
    if (subtitleEl) {
      subtitleEl.textContent = subtitle;
      subtitleEl.style.display = subtitle ? 'block' : 'none';
    }
    if (contentEl) {
      contentEl.innerHTML = htmlContent;
    }

    if (confirmBtn) {
      confirmBtn.textContent = confirmText;
      confirmBtn.className = `btn-modal ${confirmClass}`;
      confirmBtn.style.display = 'inline-flex';
    }

    if (cancelBtn) {
      cancelBtn.textContent = cancelText;
      cancelBtn.style.display = showCancel ? 'inline-flex' : 'none';
    }

    let isDone = false;
    function finish(result) {
      if (isDone) return;
      isDone = true;
      modal.classList.remove('open');
      setTimeout(() => {
        modal.style.display = 'none';
      }, 220);
      cleanup();
      resolve(result);
    }

    function onConfirm() { finish(true); }
    function onCancel() { finish(false); }
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      }
      if (e.key === 'Enter') {
        e.stopPropagation();
        finish(true);
      }
    }
    function onOverlayClick(e) {
      if (e.target === modal) finish(false);
    }

    function cleanup() {
      if (confirmBtn) confirmBtn.removeEventListener('click', onConfirm);
      if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
      if (closeBtn) closeBtn.removeEventListener('click', onCancel);
      if (modal) modal.removeEventListener('click', onOverlayClick);
      document.removeEventListener('keydown', onKeyDown);
    }

    if (confirmBtn) confirmBtn.addEventListener('click', onConfirm);
    if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
    if (closeBtn) closeBtn.addEventListener('click', onCancel);
    if (modal) modal.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKeyDown);

    modal.style.display = 'flex';
    requestAnimationFrame(() => {
      modal.classList.add('open');
      if (confirmBtn) confirmBtn.focus();
    });
  });
}

function showCustomAlert({ title, subtitle, iconSvg, iconBg = 'rgba(249, 115, 22, 0.15)', iconColor = 'var(--accent-primary)', htmlContent, okText = 'OK' } = {}) {
  return showCustomConfirm({
    title,
    subtitle,
    iconSvg,
    iconBg,
    iconColor,
    htmlContent,
    confirmText: okText,
    showCancel: false
  });
}

window.toggleResetWeakCheckbox = function(e) {
  const cb = document.getElementById('modal-reset-weak-cb');
  const card = document.getElementById('modal-reset-weak-card');
  if (!cb || !card) return;
  cb.checked = !cb.checked;
  card.setAttribute('aria-checked', cb.checked ? 'true' : 'false');
  if (cb.checked) {
    card.classList.add('checked');
  } else {
    card.classList.remove('checked');
  }
};

async function resetAllSubjectAnswers() {
  const info = getActiveSubjectInfo();
  const questions = getActiveQuestions();

  // Calculate current progress for the active subject
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  questions.forEach(q => {
    const key = `${state.currentSubject}_q${q.id}`;
    const ans = state.userAnswers[key];
    if (ans !== undefined) {
      answeredCount++;
      if (ans === q.answer) correctCount++;
      else wrongCount++;
    }
  });

  const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

  const htmlContent = `
    <div style="background: var(--bg-input); border: 1.5px solid var(--border-color); border-radius: var(--radius-md); padding: 0.75rem 0.9rem; display: flex; flex-direction: column; gap: 0.45rem;">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 0.8rem; color: var(--text-secondary); font-weight: 600;">Answered Progress:</span>
        <span style="font-family: 'JetBrains Mono', monospace; font-size: 0.95rem; font-weight: 700; color: var(--accent-primary);">${answeredCount} / ${questions.length} Questions</span>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.78rem; color: var(--text-muted);">
        <span>Current Accuracy:</span>
        <span style="font-family: 'JetBrains Mono', monospace; font-weight: 700; color: ${accuracy >= 75 ? 'var(--color-success)' : 'var(--text-secondary)'};">${accuracy}% (${correctCount} correct, ${wrongCount} wrong)</span>
      </div>
    </div>
    <div class="reset-weak-card" id="modal-reset-weak-card" onclick="toggleResetWeakCheckbox(event)" role="checkbox" aria-checked="false" tabindex="0" onkeydown="if(event.key===' '||event.key==='Enter'){event.preventDefault(); toggleResetWeakCheckbox(event);}">
      <div class="custom-checkbox-indicator" id="modal-weak-checkbox-indicator">
        <i class="fa-solid fa-check"></i>
      </div>
      <div style="display: flex; align-items: center; min-width: 0;">
        <span style="font-size: 0.85rem; font-weight: 700; color: #f87171; display: flex; align-items: center; gap: 0.35rem;">
          <i class="fa-solid fa-trash-can" style="font-size: 0.8rem;"></i> Also delete Weak Questions memory
        </span>
      </div>
      <input type="checkbox" id="modal-reset-weak-cb" style="display: none;" />
    </div>
  `;

  const confirmed = await showCustomConfirm({
    title: 'Reset Practice Answers?',
    subtitle: '',
    iconBg: 'rgba(239, 68, 68, 0.15)',
    iconColor: 'var(--color-error)',
    iconSvg: `
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 6h18m-2 0v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6m3 0V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
        <line x1="10" y1="11" x2="10" y2="17"></line>
        <line x1="14" y1="11" x2="14" y2="17"></line>
      </svg>
    `,
    htmlContent: htmlContent,
    confirmText: 'Reset Answers',
    cancelText: 'Cancel',
    confirmClass: 'btn-modal-danger'
  });

  if (!confirmed) return;

  const weakCb = document.getElementById('modal-reset-weak-cb');
  const alsoDeleteWeak = !!(weakCb && weakCb.checked);
  questions.forEach(q => {
    const key = `${state.currentSubject}_q${q.id}`;
    delete state.userAnswers[key];
    delete state.sessionPoolAnswers[key];
    delete state.identificationInputs[key];
    delete state.sessionPoolIdentificationInputs[key];
    if (alsoDeleteWeak) {
      delete state.groupMistakes[key];
      if (state.weakSessionResolved) {
        state.weakSessionResolved.delete(key);
      }
      if (state.firebaseDb) {
        try {
          state.firebaseDb.ref(`group_mistakes/${key}`).remove();
        } catch (e) {
          console.warn("Firebase remove error:", e);
        }
      }
    }
  });

  saveData('jt_user_answers', state.userAnswers);
  saveData('jt_identification_inputs', state.identificationInputs);
  if (state.answerHistory) {
    state.answerHistory[state.currentSubject] = [];
    saveData('jt_answer_history', state.answerHistory);
  }
  state.sessionPoolAnswerHistory = [];
  state.returnToUnansweredIndex = null;
  if (alsoDeleteWeak) {
    saveData('jt_group_mistakes_local', state.groupMistakes);
    if (state.practiceFilter === 'weak') {
      state.practiceFilter = 'all';
      const filterSelect = document.getElementById('practice-filter-select');
      if (filterSelect) filterSelect.value = 'all';
    }
  }

  // Return to Question 1 upon resetting
  state.currentIndex = 0;
  state.randomSequencePos = 0;
  if (state.randomMode) {
    const pool = getFilteredPracticeQuestions();
    if (pool && pool.length > 0) {
      generateRandomSequence(pool);
      state.currentIndex = state.randomSequence[0];
    }
  }

  saveCurrentIndex(); // Persist Question 1 index to storage
  hideNotesSection();
  renderCurrentPracticeQuestion();
  updateStats();
  if (state.currentMode === 'all') {
    filterAllQuestions();
  }
  scrollToTopInstant();
}

/* ==========================================================================
   Keyboard Shortcuts for PC Navigation, Answers & Hints
   ========================================================================== */

let activePressedKeys = new Set();
let lastKeyTimeMap = {};
let lastResetChordTime = 0;
let lastRandomChordTime = 0;

function initKeyboardShortcuts() {
  window.addEventListener('blur', () => {
    activePressedKeys.clear();
  });

  document.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;

    // Ctrl + Space toggles Hint (works even while typing in the Identification input box)
    const isSpaceKey = e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space';
    if (e.ctrlKey && !e.altKey && !e.metaKey && isSpaceKey) {
      const modal = document.getElementById('app-confirm-modal');
      if (modal && modal.classList.contains('open')) return;
      if (state.currentMode === 'practice') {
        e.preventDefault();
        if (e.repeat) return;
        toggleNotesSection(e);
        return;
      } else if (state.currentMode === 'formulas') {
        e.preventDefault();
        if (e.repeat) return;
        toggleFormulaHint();
        return;
      }
    }

    // In Formulas Mode: if typing in the formula input or math-field, Enter checks the formula!
    if (activeEl && (activeEl.id === 'fq-formula-input' || activeEl.id === 'fq-math-field' || activeEl.tagName === 'MATH-FIELD')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        checkFormulaAnswer();
      }
      return;
    }

    // Ignore generic shortcuts if user is actively typing in editable text fields or math-field
    if (activeEl && !activeEl.disabled && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'MATH-FIELD')) {
      return;
    }

    // Ignore single-key shortcuts if ANY modifier key (Ctrl, Alt, Meta/Cmd) is pressed!
    if (e.ctrlKey || e.altKey || e.metaKey) {
      return;
    }

    // Auto-blur select dropdowns if they currently hold focus when pressing shortcuts
    if (activeEl && activeEl.tagName === 'SELECT') {
      activeEl.blur();
    }

    // Handle Reset Prompt keyboard confirmation & dismissal (Only DELETE confirms, Enter does not)
    if (state.isResetPromptActive) {
      if (e.key === 'Delete' || e.code === 'Delete') {
        e.preventDefault();
        confirmPoolReset();
        return;
      }
      if (e.key === 'Escape' || e.key.toLowerCase() === 'n') {
        e.preventDefault();
        dismissPoolResetPrompt();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        return;
      }
    }

    // FORMULAS MODE KEYBOARD SHORTCUTS
    if (state.currentMode === 'formulas') {
      const fKey = e.key ? e.key.toLowerCase() : '';
      const fCode = e.code ? e.code.toLowerCase() : '';

      if (e.key === 'ArrowRight' || fCode === 'arrowright') {
        e.preventDefault();
        nextFormula();
      } else if (e.key === 'ArrowLeft' || fCode === 'arrowleft') {
        e.preventDefault();
        prevFormula();
      } else if (fKey === 'h') {
        e.preventDefault();
        toggleFormulaHint();
      } else if (fKey === 'c') {
        e.preventDefault();
        clearFormulaInput();
      } else if (['1', '2', '3', '4', '5', '6', '7'].includes(e.key)) {
        e.preventDefault();
        const map = {
          '1': 'superscript',
          '2': 'frac',
          '3': 'subscript',
          '4': 'parens',
          '5': 'equals',
          '6': 'times',
          '7': 'sqrt'
        };
        insertFormulaTemplate(map[e.key]);
      }
      return;
    }

    if (state.currentMode !== 'practice') return;

    // If modal dialog is already open, ignore new trigger shortcuts
    const modal = document.getElementById('app-confirm-modal');
    if (modal && modal.classList.contains('open')) {
      return;
    }

    // In Identification Mode: typing any printable character (or Backspace) auto-focuses the input box
    // so you can type immediately even when the input isn't selected
    if (state.identificationMode && !state.isResetPromptActive) {
      const idInput = document.getElementById('identification-answer-input');
      if (idInput && !idInput.disabled) {
        const isPrintableChar = e.key && e.key.length === 1 && e.key !== ' ';
        const isBackspaceWithText = e.key === 'Backspace' && idInput.value.length > 0;
        if (isPrintableChar || isBackspaceWithText) {
          idInput.focus();
          try {
            const len = idInput.value.length;
            idInput.setSelectionRange(len, len);
          } catch (err) {}
          return;
        }
      }
    }

    // Track active key presses for simultaneous chord detection
    const now = Date.now();
    const key = e.key ? e.key.toLowerCase() : '';
    const code = e.code ? e.code.toLowerCase() : '';
    activePressedKeys.add(key);
    activePressedKeys.add(code);
    lastKeyTimeMap[key] = now;
    lastKeyTimeMap[code] = now;

    function isKeyDownOrRecent(k, threshold = 280) {
      if (activePressedKeys.has(k)) return true;
      return (now - (lastKeyTimeMap[k] || 0)) < threshold;
    }

    const isRDown = isKeyDownOrRecent('r') || isKeyDownOrRecent('keyr');
    const isEDown = isKeyDownOrRecent('e') || isKeyDownOrRecent('keye');
    const isADown = isKeyDownOrRecent('a') || isKeyDownOrRecent('keya');

    // 1. Pressing R and E at the same time: prompts reset
    if ((key === 'r' || key === 'e' || code === 'keyr' || code === 'keye') && isRDown && isEDown) {
      if (now - lastResetChordTime > 500) {
        lastResetChordTime = now;
        e.preventDefault();
        resetAllSubjectAnswers();
      }
      return;
    }

    // 2. Pressing R and A at the same time: prompts random
    if ((key === 'r' || key === 'a' || code === 'keyr' || code === 'keya') && isRDown && isADown) {
      if (now - lastRandomChordTime > 500) {
        lastRandomChordTime = now;
        e.preventDefault();
        toggleRandomMode();
      }
      return;
    }

    // 3. P prompts pools
    if (key === 'p' || code === 'keyp') {
      e.preventDefault();
      promptPoolFilterSelection();
      return;
    }

    // 4. M still prompts mic (speech narration)
    if (key === 'm' || key === 'n' || code === 'keym' || code === 'keyn') {
      e.preventDefault();
      toggleNarration();
      return;
    }

    if (e.key === 'Enter' || code === 'enter' || code === 'numpadenter') {
      e.preventDefault();
      if (e.repeat) return;
      if (state.identificationMode) {
        const questions = getFilteredPracticeQuestions();
        const q = questions && questions[state.currentIndex];
        if (q && isQuestionAnsweredInPool(q)) {
          if (Date.now() - lastAnswerSelectTime >= 50) {
            nextQuestion();
          }
          return;
        }
      }
      if (activeEl && activeEl.id === 'btn-next-inline') {
        handleInlineNextClick();
        return;
      }
      if (activeEl && activeEl.id === 'btn-prev-inline') {
        prevQuestion();
        return;
      }
      if (activeEl && (activeEl.tagName === 'BUTTON' || activeEl.tagName === 'A')) {
        activeEl.blur();
      }
      return;
    } else if (e.key === 'Delete' || code === 'delete' || e.key === 'Del') {
      e.preventDefault();
      resetAllSubjectAnswers();
      return;
    } else if (e.key === 'ArrowRight' || code === 'arrowright') {
      e.preventDefault();
      nextQuestion();
      return;
    } else if (e.key === 'ArrowLeft' || code === 'arrowleft') {
      e.preventDefault();
      prevQuestion();
      return;
    } else if (key === 'a' || e.key === '1' || code === 'keya' || code === 'digit1') {
      e.preventDefault();
      if (e.repeat) return;
      triggerOptionSelection(0);
      return;
    } else if (key === 'b' || e.key === '2' || code === 'keyb' || code === 'digit2') {
      e.preventDefault();
      if (e.repeat) return;
      triggerOptionSelection(1);
      return;
    } else if (key === 'c' || e.key === '3' || code === 'keyc' || code === 'digit3') {
      e.preventDefault();
      if (e.repeat) return;
      triggerOptionSelection(2);
      return;
    } else if (key === 'd' || e.key === '4' || code === 'keyd' || code === 'digit4') {
      e.preventDefault();
      if (e.repeat) return;
      triggerOptionSelection(3);
      return;
    } else if (e.key === 'PageDown' || code === 'pagedown' || e.key === 'End' || code === 'end') {
      e.preventDefault();
      scrollToBottomInstant();
      return;
    } else if (e.key === 'PageUp' || code === 'pageup' || e.key === 'Home' || code === 'home') {
      e.preventDefault();
      scrollToTopInstant();
      return;
    }
  });

  // Track keyup to remove from active pressed keys
  document.addEventListener('keyup', (e) => {
    const key = e.key ? e.key.toLowerCase() : '';
    const code = e.code ? e.code.toLowerCase() : '';
    activePressedKeys.delete(key);
    activePressedKeys.delete(code);

    if (e.key === ' ' || e.key === 'Spacebar' || key === 'space' || code === 'space') {
      const ae = document.activeElement;
      const isTypingField = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'MATH-FIELD' || ae.isContentEditable);
      if (!isTypingField) {
        e.preventDefault();
        if (ae && typeof ae.blur === 'function') {
          ae.blur();
        }
      }
    }
  });
}

function triggerOptionSelection(displayedIdx) {
  if (state.identificationMode) return;
  const questions = getFilteredPracticeQuestions();
  const q = questions[state.currentIndex];
  if (!q || !q.options) return;
  const key = `${state.currentSubject}_q${q.id}`;
  const shuffled = getShuffledOptionsForQuestion(key, q);
  if (!shuffled || !shuffled[displayedIdx]) return;

  const originalIdx = shuffled[displayedIdx].originalIndex;
  selectPracticeAnswer(key, originalIdx);
}

/* ==========================================================================
   Subject Switcher Logic
   ========================================================================== */

const SUBJECT_FILTERS = {
  basic_electronics: [
    { value: 'semiconductors_diodes', id: 'opt-filter-semi-diodes', label: '🔬 Semiconductors & Diodes' },
    { value: 'prelim_exam', id: 'opt-filter-prelim', label: '📝 TIP Prelim Exam' },
    { value: 'midterm_exam', id: 'opt-filter-midterm', label: '📋 TIP Midterm Exam' },
    { value: 'finals_quiz1', id: 'opt-filter-finals1', label: '🎯 TIP Finals Quiz 1: FETs' }
  ],
  deformable_bodies: [
    { value: 'test8_vessels', id: 'opt-filter-test8', label: '⚓ Test 8: Vessels & Wire Ropes' },
    { value: 'test5_shaftings', id: 'opt-filter-test5', label: '🔩 Test 5: Shaftings' }
  ],
  fluid_mechanics: [
    { value: 'fluid_machinery', id: 'opt-filter-machinery', label: '⚙️ Fluid Machinery' }
  ],
  heat_transfer: [
    { value: 'ht_original', id: 'opt-filter-ht-original', label: '📖 Original Questions' },
    { value: 'ht_canvas_all', id: 'opt-filter-ht-canvas-all', label: '🎓 All Canvas Modules' },
    { value: 'ht_mod1_1', id: 'opt-filter-ht-mod1', label: '🔥 Module 1.1: Intro to Heat Transfer' },
    { value: 'ht_mod1_2', id: 'opt-filter-ht-mod2', label: '🧱 Module 1.2: Conduction in Plane Wall' },
    { value: 'ht_mod1_3', id: 'opt-filter-ht-mod3', label: '🏢 Module 1.3: Conduction in Composite Wall' },
    { value: 'ht_mod4_1', id: 'opt-filter-ht-mod4', label: '🔘 Module 4.1: Conduction in Pipes' },
    { value: 'ht_mod5_1', id: 'opt-filter-ht-mod5', label: '🛡️ Module 5.1: Composite Pipes' },
    { value: 'ht_mod7_1', id: 'opt-filter-ht-mod7', label: '🌬️ Module 7.1: Convection' },
    { value: 'ht_mod7_2', id: 'opt-filter-ht-mod7-2', label: '🌊 Module 7.1–7.2: Surface Convection & Principles' },
    { value: 'ht_assignment_conv', id: 'opt-filter-ht-assign-conv', label: '📝 Assignment: Convection & Lagging' },
    { value: 'ht_mod4_rad', id: 'opt-filter-ht-mod4-rad', label: '☀️ Module 4.1: Radiation & Sample Problems' },
    { value: 'ht_mod_hx', id: 'opt-filter-ht-mod-hx', label: '🔄 Module 13: Heat Exchangers, Flow Types, U-Value & LMTD' }
  ],
  ac_dc_machinery: [
    { value: 'ac_all_mcqs', id: 'opt-filter-ac-all-mcqs', label: '⚡ All Official MCQs' },
    { value: 'ac_solving_all', id: 'opt-filter-ac-solving-all', label: '🧮 All Solving Problems' }
  ],
  control_engineering: [
    { value: 'control_hydraulic_pneumatic', id: 'opt-filter-control-hyd-pneu', label: '🔧 Hydraulic & Pneumatic System' },
    { value: 'control_terms', id: 'opt-filter-control-terms', label: '📚 Definition of Terms' }
  ],
  living_in_it_era: [
    { value: 'it_jacobs_part', id: 'opt-filter-it-jacobs-part', label: "⭐ Jacob's Part" },
    { value: 'it_persons_only', id: 'opt-filter-it-persons-only', label: '👤 Persons Only' },
    { value: 'it_1_2_computing', id: 'opt-filter-it-1-2', label: '💻 1.2 Milestones in Computing' },
    { value: 'it_1_3_networking', id: 'opt-filter-it-1-3', label: '🌐 1.3 Milestones in Networking' },
    { value: 'it_1_4_retrieval', id: 'opt-filter-it-1-4', label: '🔍 1.4 Information Storage & Retrieval' }
  ],
  material_science: [
    { value: 'matsci_sand_casting', id: 'opt-filter-matsci-sand-casting', label: '🧱 Sand Casting Mold' }
  ]
};

function updateSubjectUI() {
  const info = getActiveSubjectInfo();
  const select = document.getElementById('subject-selector');
  if (select) select.value = state.currentSubject;

  const cardSelect = document.getElementById('card-subject-selector');
  if (cardSelect) cardSelect.value = state.currentSubject;

  const badge = document.getElementById('subject-badge-name');
  if (badge) badge.textContent = info.title;

  const resetBtnLabel = document.getElementById('reset-subject-name');
  if (resetBtnLabel) resetBtnLabel.textContent = info.title;

  // Rebuild the filter dropdown so only the current subject's pools exist in DOM
  // (Prevents iOS Safari native picker from showing other subjects' modules like BJT in Heat Transfer!)
  const filterSelect = document.getElementById('practice-filter-select');
  if (filterSelect) {
    const subjectOpts = SUBJECT_FILTERS[state.currentSubject] || [];
    const validValues = ['all', 'weak', ...subjectOpts.map(o => o.value)];

    // Reset filter to 'all' if active filter does not belong to the newly selected subject
    if (!validValues.includes(state.practiceFilter)) {
      state.practiceFilter = 'all';
    }

    // Reconstruct options cleanly
    filterSelect.innerHTML = '';

    // 1. All Questions
    const optAll = document.createElement('option');
    optAll.value = 'all';
    optAll.textContent = '📚 All Questions';
    filterSelect.appendChild(optAll);

    // 2. Specific Modules for CURRENT subject ONLY
    subjectOpts.forEach(item => {
      const opt = document.createElement('option');
      opt.value = item.value;
      if (item.id) opt.id = item.id;
      opt.textContent = item.label;
      filterSelect.appendChild(opt);
    });

    // 3. Shared Weak pool
    const optWeak = document.createElement('option');
    optWeak.value = 'weak';
    optWeak.textContent = '⚠️ Weak Questions';
    filterSelect.appendChild(optWeak);

    filterSelect.value = state.practiceFilter;
    updatePoolButtonTitle();
  }

  const resetBtn = document.getElementById('btn-quiz-reset');
  if (resetBtn) {
    resetBtn.title = `Reset All Answers for ${info.title} [R + E]`;
  }

  updateFormulasUI();
}

function switchSubject(subjectKey) {
  stopNarration(true);
  const data = getSubjectData();
  if (!data[subjectKey]) return;
  state.currentSubject = subjectKey;
  
  const savedIndex = localStorage.getItem(`jt_index_${subjectKey}`);
  if (savedIndex !== null) {
    const parsedIdx = parseInt(savedIndex, 10);
    state.currentIndex = (!isNaN(parsedIdx) && parsedIdx >= 0) ? parsedIdx : 0;
  } else {
    state.currentIndex = 0;
  }

  state.randomSequence = [];
  state.randomSequencePos = 0;
  state.sessionPoolAnswers = {};
  state.sessionPoolIdentificationInputs = {};
  state.sessionPoolAnswerHistory = [];
  state.returnToUnansweredIndex = null;
  saveCurrentIndex();
  hideNotesSection();

  if (state.randomMode) {
    const questions = getFilteredPracticeQuestions();
    if (questions && questions.length > 0) {
      generateRandomSequence(questions);
      state.currentIndex = state.randomSequence[0];
      saveCurrentIndex();
    }
  }

  const select = document.getElementById('subject-selector');
  if (select) select.blur();
  const cardSelect = document.getElementById('card-subject-selector');
  if (cardSelect) cardSelect.blur();

  updateSubjectUI();
  renderCurrentPracticeQuestion();
  updateStats();
  if (state.currentMode === 'all') {
    filterAllQuestions();
  }
}

/* ==========================================================================
   Firebase Realtime Notes & Group Mistakes Compilation
   ========================================================================== */

function initFirebase() {
  try {
    if (typeof firebase !== 'undefined') {
      if (!firebase.apps.length) {
        firebase.initializeApp(DEFAULT_FIREBASE_CONFIG);
      }
      state.firebaseDb = firebase.database();
      subscribeLiveNotesCurrent();
      subscribeGroupMistakes();
    }
  } catch (e) {
    console.warn('Firebase sync not available, using local storage fallback:', e);
  }
}

/* Group mistakes synced in Realtime for all users */
function subscribeGroupMistakes() {
  if (!state.firebaseDb) return;
  try {
    const ref = state.firebaseDb.ref('group_mistakes');
    ref.on('value', snapshot => {
      const data = snapshot.val();
      state.groupMistakes = (data && typeof data === 'object') ? data : {};
      saveData('jt_group_mistakes_local', state.groupMistakes);
      // Do NOT re-render the active practice question in the background while studying/reading!
      updateStats();
      if (state.currentMode === 'all') {
        filterAllQuestions();
      }
    });
  } catch (e) {
    console.warn('Group mistakes sync exception:', e);
  }
}

/* Record a mistake globally to build the shared class weak pool */
function recordGroupMistake(key) {
  if (!state.groupMistakes[key]) state.groupMistakes[key] = 0;
  state.groupMistakes[key]++;
  saveData('jt_group_mistakes_local', state.groupMistakes);

  if (state.firebaseDb) {
    try {
      state.firebaseDb.ref(`group_mistakes/${key}`).transaction(current => (current || 0) + 1);
    } catch (e) {
      console.warn("Error recording group mistake in Firebase:", e);
    }
  }
}

/* ==========================================================================
   LocalStorage & Data Persistence
   ========================================================================== */

function saveCurrentIndex() {
  try {
    localStorage.setItem('jt_subject', state.currentSubject);
    localStorage.setItem(`jt_index_${state.currentSubject}`, state.currentIndex);
  } catch (e) {
    console.error('Error saving current index', e);
  }
}

function loadStoredData() {
  try {
    const s = localStorage.getItem('jt_font_scale');
    if (s) {
      let v = parseFloat(s);
      if (!isNaN(v)) {
        if (v > 2.5) v = 2.5;
        if (v >= 0.75 && v <= 2.5) {
          currentFontScale = v;
          document.documentElement.style.setProperty('--font-scale', v);
        }
      }
    }
  } catch (e) {}

  try {
    const data = getSubjectData();
    const hiddenSubjects = getHiddenSubjects();
    const savedSubject = localStorage.getItem('jt_subject');
    if (savedSubject && data[savedSubject] && !hiddenSubjects.has(savedSubject)) {
      state.currentSubject = savedSubject;
    } else {
      const subjectOrder = ['control_engineering', 'living_in_it_era', 'material_science', 'basic_electronics', 'deformable_bodies', 'fluid_mechanics', 'heat_transfer', 'ac_dc_machinery'];
      const firstVisible = subjectOrder.find(k => data[k] && !hiddenSubjects.has(k));
      state.currentSubject = firstVisible || 'control_engineering';
    }

    const savedIndex = localStorage.getItem(`jt_index_${state.currentSubject}`);
    if (savedIndex !== null) {
      const parsedIdx = parseInt(savedIndex, 10);
      if (!isNaN(parsedIdx) && parsedIdx >= 0) {
        state.currentIndex = parsedIdx;
      }
    }

    const savedAnswers = localStorage.getItem('jt_user_answers');
    if (savedAnswers) {
      const parsed = JSON.parse(savedAnswers);
      if (parsed && typeof parsed === 'object') state.userAnswers = parsed;
    }

    const savedAnswerHistory = localStorage.getItem('jt_answer_history');
    if (savedAnswerHistory) {
      const parsed = JSON.parse(savedAnswerHistory);
      if (parsed && typeof parsed === 'object') state.answerHistory = parsed;
    }

    const savedLive = localStorage.getItem('jt_live_notes_local');
    if (savedLive) {
      const parsed = JSON.parse(savedLive);
      if (parsed && typeof parsed === 'object') state.liveNotes = parsed;
    }

    const savedMistakes = localStorage.getItem('jt_group_mistakes_local');
    if (savedMistakes) {
      const parsed = JSON.parse(savedMistakes);
      if (parsed && typeof parsed === 'object') state.groupMistakes = parsed;
    }

    const savedRandom = localStorage.getItem('jt_random_mode');
    if (savedRandom !== null) {
      state.randomMode = savedRandom === 'true';
    }

    const savedIdMode = localStorage.getItem('jt_identification_mode');
    if (savedIdMode !== null) {
      state.identificationMode = savedIdMode === 'true';
    }
    const savedIdInputs = localStorage.getItem('jt_identification_inputs');
    if (savedIdInputs) {
      const parsed = JSON.parse(savedIdInputs);
      if (parsed && typeof parsed === 'object') state.identificationInputs = parsed;
    }

    const savedMastered = localStorage.getItem('jt_formulas_mastered');
    if (savedMastered) {
      const parsed = JSON.parse(savedMastered);
      if (parsed && typeof parsed === 'object') state.formulaState.mastered = parsed;
    }

    const isExplicit = localStorage.getItem('fm_theme_explicit') === 'true';
    const savedTheme = localStorage.getItem('fm_theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const activeTheme = (isExplicit && savedTheme) ? savedTheme : (prefersDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', activeTheme);
    updateThemeIcon(activeTheme);
  } catch (e) {
    console.error('Error loading stored data', e);
  }
}

function saveData(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.error('Error saving data', e);
  }
}

/* ==========================================================================
   Navigation & UI Mode Switcher
   ========================================================================== */

function toggleMode() {
  const nextMode = state.currentMode === 'all' ? 'practice' : 'all';
  switchMode(nextMode);
}

var _hcSavedAllModeScrollY = 0;

function switchMode(mode) {
  if (state.currentMode === 'all' && mode !== 'all') {
    _hcSavedAllModeScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  }
  if (mode !== 'practice') {
    stopNarration(true);
  }
  state.currentMode = mode;
  document.body.setAttribute('data-mode', mode);
  if (typeof updateScrollLock === 'function') {
    updateScrollLock();
  }

  // Update single toggle button if present
  const toggleBtn = document.getElementById('btn-mode-toggle');
  const toggleIcon = document.getElementById('mode-toggle-icon');
  const toggleLabel = document.getElementById('mode-toggle-label');

  if (toggleBtn) {
    toggleBtn.classList.add('active');
    if (mode === 'all') {
      if (toggleIcon) {
        toggleIcon.className = 'fa-solid fa-list-check';
        hcCrossfadeIcon(toggleIcon);
      }
      if (toggleLabel) toggleLabel.textContent = 'All Questions';
      toggleBtn.setAttribute('title', 'Current Mode: All Questions (Click to Switch to Practice)');
      toggleBtn.setAttribute('aria-label', 'Switch to Practice Mode');
    } else {
      if (toggleIcon) {
        toggleIcon.className = 'fa-solid fa-graduation-cap';
        hcCrossfadeIcon(toggleIcon);
      }
      if (toggleLabel) toggleLabel.textContent = 'Practice';
      toggleBtn.setAttribute('title', 'Current Mode: Practice (Click to Switch to All Questions)');
      toggleBtn.setAttribute('aria-label', 'Switch to All Questions Mode');
    }
    hcTriggerSquash(toggleBtn);
  }

  document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
  const btn = document.getElementById(`btn-${mode}-mode`) || toggleBtn;
  if (btn) btn.classList.add('active');

  document.querySelectorAll('.view-section').forEach(view => view.classList.remove('active'));
  const view = document.getElementById(`${mode}-view`);
  if (view) view.classList.add('active');

  if (mode === 'all') {
    filterAllQuestions();
    requestAnimationFrame(() => {
      window.scrollTo({ top: _hcSavedAllModeScrollY || 0, behavior: 'instant' });
    });
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  if (false && mode === 'formulas') {
    updateFormulasUI();
  }

  if (typeof showRibbon === 'function') {
    showRibbon(3500);
  }
}

/* ==========================================================================
   FORMULAS MODE ENGINE - INTERACTIVE RECALL & REFERENCE
   ========================================================================== */

function getFormulaDataset() {
  if (typeof FORMULA_DATA !== 'undefined' && FORMULA_DATA[state.currentSubject]) {
    return FORMULA_DATA[state.currentSubject];
  }
  if (typeof window !== 'undefined' && window.FORMULA_DATA && window.FORMULA_DATA[state.currentSubject]) {
    return window.FORMULA_DATA[state.currentSubject];
  }
  return [];
}

function getFilteredFormulas() {
  const allFormulas = getFormulaDataset();
  let list = allFormulas;

  if (state.formulaState.currentCategory && state.formulaState.currentCategory !== 'all') {
    list = list.filter(f => f.category === state.formulaState.currentCategory);
  }

  if (state.formulaState.searchQuery && state.formulaState.searchQuery.trim()) {
    const q = state.formulaState.searchQuery.trim().toLowerCase();
    list = list.filter(f => 
      (f.name && f.name.toLowerCase().includes(q)) ||
      (f.targetVariable && f.targetVariable.toLowerCase().includes(q)) ||
      (f.targetPrompt && f.targetPrompt.toLowerCase().includes(q)) ||
      (f.category && f.category.toLowerCase().includes(q)) ||
      (f.canonicalFormula && f.canonicalFormula.toLowerCase().includes(q))
    );
  }

  return list;
}

function updateFormulasUI() {
  const info = getActiveSubjectInfo();
  const countBadge = document.getElementById('formulas-count-badge');
  const allFormulas = getFormulaDataset();

  if (countBadge) {
    countBadge.textContent = `${info.title} (${allFormulas.length})`;
  }

  // Populate category filter pills
  renderFormulaCategoryPills();

  // If in sheet tab, render sheet, else render current formula problem
  if (state.formulaState.currentTab === 'sheet') {
    renderFormulaReferenceSheet();
  } else {
    renderFormulaProblem();
  }
}

function switchFormulaTab(tab) {
  state.formulaState.currentTab = tab;
  
  const quizTabBtn = document.getElementById('btn-tab-formula-quiz');
  const sheetTabBtn = document.getElementById('btn-tab-formula-sheet');
  const quizContainer = document.getElementById('formula-quiz-container');
  const sheetContainer = document.getElementById('formula-sheet-container');

  if (tab === 'quiz') {
    if (quizTabBtn) quizTabBtn.classList.add('active');
    if (sheetTabBtn) sheetTabBtn.classList.remove('active');
    if (quizContainer) quizContainer.style.display = '';
    if (sheetContainer) sheetContainer.style.display = 'none';
    renderFormulaProblem();
  } else {
    if (sheetTabBtn) sheetTabBtn.classList.add('active');
    if (quizTabBtn) quizTabBtn.classList.remove('active');
    if (quizContainer) quizContainer.style.display = 'none';
    if (sheetContainer) sheetContainer.style.display = '';
    renderFormulaReferenceSheet();
  }
}

function renderFormulaCategoryPills() {
  const pillsContainer = document.getElementById('formula-category-pills');
  if (!pillsContainer) return;

  const allFormulas = getFormulaDataset();
  const categories = ['all'];
  const catCounts = { all: allFormulas.length };

  allFormulas.forEach(f => {
    if (f.category) {
      if (!catCounts[f.category]) {
        categories.push(f.category);
        catCounts[f.category] = 0;
      }
      catCounts[f.category]++;
    }
  });

  pillsContainer.innerHTML = categories.map(cat => {
    const isActive = (state.formulaState.currentCategory === cat);
    const label = cat === 'all' ? `All (${catCounts.all})` : `${cat} (${catCounts[cat]})`;
    return `<button type="button" class="formula-cat-pill ${isActive ? 'active' : ''}" onclick="filterFormulasByCategory('${cat}')">${label}</button>`;
  }).join('');
}

function filterFormulasByCategory(category) {
  state.formulaState.currentCategory = category;
  state.formulaState.currentIndex = 0;
  state.formulaState.currentInput = '';
  state.formulaState.revealedHint = false;
  state.formulaState.checkedResult = null;
  renderFormulaCategoryPills();
  renderFormulaProblem();
}

function setMathFieldValue(latex) {
  const mf = document.getElementById('fq-math-field');
  if (!mf) return;
  if (typeof mf.setValue === 'function') {
    mf.setValue(latex || '');
  } else {
    mf.value = latex || '';
  }
}

function getMathFieldValue() {
  const mf = document.getElementById('fq-math-field');
  if (!mf) return '';
  if (typeof mf.getValue === 'function') {
    return mf.getValue();
  }
  return mf.value || '';
}

function loadSkeletonTemplate() {
  const formulas = getFilteredFormulas();
  const currentF = formulas[state.formulaState.currentIndex];
  if (!currentF) return;

  const btnSkeleton = document.getElementById('btn-mode-skeleton');
  const btnBlank = document.getElementById('btn-mode-blank');
  if (btnSkeleton) btnSkeleton.classList.add('active');
  if (btnBlank) btnBlank.classList.remove('active');

  const skeleton = currentF.templateLatex || '';
  state.formulaState.currentInput = skeleton;
  setMathFieldValue(skeleton);

  const mf = document.getElementById('fq-math-field');
  if (mf) mf.focus();
}

function loadBlankCanvas() {
  const btnSkeleton = document.getElementById('btn-mode-skeleton');
  const btnBlank = document.getElementById('btn-mode-blank');
  if (btnBlank) btnBlank.classList.add('active');
  if (btnSkeleton) btnSkeleton.classList.remove('active');

  state.formulaState.currentInput = '';
  setMathFieldValue('');

  const mf = document.getElementById('fq-math-field');
  if (mf) mf.focus();
}

function renderFormulaProblem() {
  const formulas = getFilteredFormulas();
  const quizContainer = document.getElementById('formula-quiz-container');
  if (!quizContainer) return;

  if (!formulas || formulas.length === 0) {
    quizContainer.innerHTML = `
      <div class="quiz-card" style="text-align: center; padding: 2.5rem 1rem;">
        <i class="fa-solid fa-square-root-variable" style="font-size: 2rem; color: var(--accent-primary); margin-bottom: 0.75rem;"></i>
        <h3 style="color: var(--text-primary); margin-bottom: 0.5rem;">No formulas found</h3>
        <p style="color: var(--text-secondary); font-size: 0.88rem;">Try selecting 'All' categories or switching subjects.</p>
        <button type="button" class="fq-btn fq-btn-check" style="margin-top: 1rem;" onclick="filterFormulasByCategory('all')">Show All Formulas</button>
      </div>
    `;
    return;
  }

  // Ensure index is within range
  if (state.formulaState.currentIndex >= formulas.length) {
    state.formulaState.currentIndex = 0;
  } else if (state.formulaState.currentIndex < 0) {
    state.formulaState.currentIndex = formulas.length - 1;
  }

  const f = formulas[state.formulaState.currentIndex];
  if (!f) return;

  // Configuration Badge
  const configBadge = document.getElementById('fq-config-badge');
  if (configBadge) configBadge.textContent = f.configName || f.category || 'Formula';

  // Status Badge
  const statusBadge = document.getElementById('fq-status-badge');
  const isMastered = !!(state.formulaState.mastered && state.formulaState.mastered[f.id]);
  if (statusBadge) {
    statusBadge.textContent = isMastered ? '✓ Mastered' : 'Unattempted';
    statusBadge.className = `formula-status-badge ${isMastered ? 'mastered' : ''}`;
  }

  // Target Prompt & Looked-For Variable
  const targetName = document.getElementById('fq-target-name');
  if (targetName) targetName.textContent = f.name;

  const targetSymbol = document.getElementById('fq-target-symbol');
  if (targetSymbol) {
    renderMathText(f.targetVariable, targetSymbol);
  }

  // Explicit Expected Parameters Pill
  const expectedParamsRow = document.getElementById('fq-expected-params-row');
  const expectedParamsText = document.getElementById('fq-expected-params-text');
  if (expectedParamsText && expectedParamsRow) {
    if (f.expectedParamsText) {
      expectedParamsText.textContent = f.expectedParamsText;
      expectedParamsRow.style.display = 'flex';
    } else {
      expectedParamsRow.style.display = 'none';
    }
  }

  const targetDesc = document.getElementById('fq-target-desc');
  if (targetDesc) targetDesc.textContent = f.targetPrompt || f.name;

  // Prefix
  const inputPrefix = document.getElementById('fq-input-prefix');
  if (inputPrefix) {
    renderMathText(`${f.targetVariable} = `, inputPrefix);
  }

  // MathLive WYSIWYG Math Field
  const mf = document.getElementById('fq-math-field');
  const btnSkeleton = document.getElementById('btn-mode-skeleton');
  const btnBlank = document.getElementById('btn-mode-blank');

  if (state.formulaState.currentInput !== undefined && state.formulaState.currentInput !== '') {
    setMathFieldValue(state.formulaState.currentInput);
  } else {
    // Default to Dotted Skeleton
    const skeleton = f.templateLatex || '';
    state.formulaState.currentInput = skeleton;
    setMathFieldValue(skeleton);
    if (btnSkeleton) btnSkeleton.classList.add('active');
    if (btnBlank) btnBlank.classList.remove('active');
  }

  if (mf && !mf.dataset.listenerAttached) {
    mf.dataset.listenerAttached = 'true';
    mf.addEventListener('input', () => {
      state.formulaState.currentInput = getMathFieldValue();
    });
    mf.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        checkFormulaAnswer();
      }
    });
  }

  // Render Palette Chips
  renderVariablePalette(f);

  // Counter
  const counterText = document.getElementById('fq-counter-text');
  if (counterText) {
    counterText.textContent = `Formula ${state.formulaState.currentIndex + 1} of ${formulas.length}`;
  }

  // Dropdown Jump
  const jumpSelect = document.getElementById('fq-jump-select');
  if (jumpSelect) {
    jumpSelect.innerHTML = formulas.map((item, idx) => {
      const selected = (idx === state.formulaState.currentIndex) ? 'selected' : '';
      const masteredMark = (state.formulaState.mastered && state.formulaState.mastered[item.id]) ? '✓ ' : '';
      return `<option value="${idx}" ${selected}>${masteredMark}${idx + 1}. ${item.name} (${item.targetVariable})</option>`;
    }).join('');
  }

  // Hint Box
  const hintBox = document.getElementById('fq-hint-box');
  const hintText = document.getElementById('fq-hint-text');
  if (hintBox && hintText) {
    if (state.formulaState.revealedHint && f.hint) {
      hintText.textContent = f.hint;
      hintBox.style.display = 'block';
    } else {
      hintBox.style.display = 'none';
    }
  }

  // Feedback Card
  renderFeedbackCard(f);

  // Schematic Drawer
  const schematicDrawer = document.getElementById('fq-schematic-drawer');
  if (schematicDrawer) {
    schematicDrawer.style.display = state.formulaState.schematicOpen ? 'block' : 'none';
  }
}

function renderVariablePalette(currentFormula) {
  const container = document.getElementById('fq-palette-chips');
  if (!container) return;

  let chips = [];
  if (state.currentSubject === 'basic_electronics' || state.currentSubject === 'ece_midterm') {
    chips = [
      // Full variables
      'V_CC', 'V_EE', 'V_BE', 'V_CE', 'V_BC', 'V_CB', 'V_TH', 'V_B', 'V_C', 'V_E',
      'I_B', 'I_C', 'I_E', 'I_1', 'I_2',
      'R_B', 'R_C', 'R_E', 'R_F', 'R_1', 'R_2', 'R_TH', 'r_e', '26 mV',
      'A_v', 'Z_i', 'Z_o', 'Z_b',
      'β', 'β + 1', 'α',
      // Base letters & subscripts
      'V', 'I', 'R', 'CC', 'EE', 'BE', 'CE', 'B', 'C', 'E', '1', '2', '0',
      // Operators
      '+', '−', '×', '/', '(', ')', '=', '∥'
    ];
  } else if (state.currentSubject === 'deformable_bodies') {
    chips = [
      'σ_h', 'σ_L', 'σ', 'τ', 'p', 'P', 'T', 'M',
      'd', 'D', 't', 'r', 'L', 'A', 'y', 'I', 'J',
      'E', 'G', 'δ', 'θ', 'π', '2', '4', '16', '32',
      'h', 'max', 'min',
      '+', '−', '×', '/', '(', ')', '=', '^'
    ];
  } else if (state.currentSubject === 'fluid_mechanics') {
    chips = [
      'p', 'ρ', 'γ', 'μ', 'ν', 'g', 'h', 'v', 'Q',
      'd', 'D', 'A', 'L', 'Re', 'f', 'h_f',
      '2', '64', 'π',
      '+', '−', '×', '/', '(', ')', '=', '√'
    ];
  } else {
    chips = ['q', 'Q', 'k', 'A', 'h', 'T_1', 'T_2', 'ΔT', 'L', '+', '−', '×', '/', '(', ')', '='];
  }

  container.innerHTML = chips.map(chip => {
    const isOp = ['+', '−', '×', '/', '(', ')', '=', '∥', '^', '√'].includes(chip);
    const escaped = chip.replace(/'/g, "\\'");
    return `<button type="button" class="fq-chip ${isOp ? 'chip-op' : ''}" onclick="insertPaletteSymbol('${escaped}')">${chip}</button>`;
  }).join('');
}

function symbolToLatex(sym) {
  if (!sym) return '';
  let s = sym;
  if (s === 'β') return '\\beta';
  if (s === 'β + 1') return '(\\beta + 1)';
  if (s === 'α') return '\\alpha';
  if (s === 'π') return '\\pi';
  if (s === 'σ') return '\\sigma';
  if (s === 'σ_h') return '\\sigma_h';
  if (s === 'σ_L') return '\\sigma_L';
  if (s === 'τ') return '\\tau';
  if (s === 'ρ') return '\\rho';
  if (s === 'γ') return '\\gamma';
  if (s === 'μ') return '\\mu';
  if (s === 'ν') return '\\nu';
  if (s === 'δ') return '\\delta';
  if (s === 'θ') return '\\theta';
  if (s === 'ΔT') return '\\Delta T';
  if (s === '∥') return ' \\parallel ';
  if (s === '×') return ' \\cdot ';
  if (s === '−') return '-';
  if (s === '√') return '\\sqrt{}';
  if (s.includes('_')) {
    const parts = s.split('_');
    return `${parts[0]}_{${parts.slice(1).join('_')}}`;
  }
  return s;
}

function insertPaletteSymbol(sym) {
  const mf = document.getElementById('fq-math-field');
  if (!mf) return;

  const latexSym = symbolToLatex(sym);

  // If currently in a skeleton template with dotted boxes, clicking a compound symbol (e.g. V_CC, R_B)
  // replaces the first empty compound placeholder cleanly!
  let curVal = getMathFieldValue();
  if (sym.includes('_') && curVal.includes('\\placeholder{}_{\\placeholder{}}')) {
    const replaced = curVal.replace('\\placeholder{}_{\\placeholder{}}', latexSym);
    setMathFieldValue(replaced);
    state.formulaState.currentInput = replaced;
    mf.focus();
    return;
  } else if (curVal.includes('\\placeholder{}')) {
    const replaced = curVal.replace('\\placeholder{}', latexSym);
    setMathFieldValue(replaced);
    state.formulaState.currentInput = replaced;
    mf.focus();
    return;
  }

  // Standard MathLive insert
  if (typeof mf.insert === 'function') {
    mf.insert(latexSym, { focus: true, mode: 'math' });
  } else if (typeof mf.executeCommand === 'function') {
    mf.executeCommand(['insert', latexSym]);
  }
  mf.focus();
  state.formulaState.currentInput = getMathFieldValue();
}

function insertFormulaTemplate(type) {
  const mf = document.getElementById('fq-math-field');
  if (!mf) return;

  switch (type) {
    case 'superscript': // [1]
      if (typeof mf.executeCommand === 'function') {
        mf.executeCommand(['insert', '#@^{#?}']);
      } else {
        mf.insert('^{#?}');
      }
      break;
    case 'frac': // [2]
      if (typeof mf.executeCommand === 'function') {
        mf.executeCommand(['insert', '\\frac{#@}{#?}']);
      } else {
        mf.insert('\\frac{#?}{#?}');
      }
      break;
    case 'subscript': // [3]
      if (typeof mf.executeCommand === 'function') {
        mf.executeCommand(['insert', '#@_{#?}']);
      } else {
        mf.insert('_{#?}');
      }
      break;
    case 'parens': // [4]
      if (typeof mf.executeCommand === 'function') {
        mf.executeCommand(['insert', '\\left(#@\\right)']);
      } else {
        mf.insert('\\left(#?\\right)');
      }
      break;
    case 'equals': // [5]
      mf.insert(' = ');
      break;
    case 'times': // [6]
      mf.insert(' \\cdot ');
      break;
    case 'sqrt': // [7]
      if (typeof mf.executeCommand === 'function') {
        mf.executeCommand(['insert', '\\sqrt{#@}']);
      } else {
        mf.insert('\\sqrt{#?}');
      }
      break;
    default:
      return;
  }
  mf.focus();
  state.formulaState.currentInput = getMathFieldValue();
}

function handleFormulaInput(val) {
  state.formulaState.currentInput = val;
}

function clearFormulaInput() {
  state.formulaState.currentInput = '';
  state.formulaState.checkedResult = null;
  setMathFieldValue('');
  const mf = document.getElementById('fq-math-field');
  if (mf) mf.focus();
  const feedbackCard = document.getElementById('fq-feedback-card');
  if (feedbackCard) feedbackCard.style.display = 'none';
}

function latexToAlgebraic(latex) {
  if (!latex) return '';
  let str = latex.trim();

  // Strip LaTeX wrappers
  str = str.replace(/\\left\(/g, '(').replace(/\\right\)/g, ')');
  str = str.replace(/\\left\[/g, '[').replace(/\\right\]/g, ']');
  str = str.replace(/\\left\{/g, '{').replace(/\\right\}/g, '}');
  str = str.replace(/\\left\./g, '').replace(/\\right\./g, '');
  str = str.replace(/\\mathrm\{([^}]+)\}/g, '$1');
  str = str.replace(/\\text\{([^}]+)\}/g, '$1');

  // Fractions: recursively convert \frac{num}{den} to ((num)/(den))
  while (str.includes('\\frac')) {
    const fracIdx = str.indexOf('\\frac');
    const numOpen = str.indexOf('{', fracIdx);
    if (numOpen === -1) break;
    let depth = 1;
    let numClose = -1;
    for (let i = numOpen + 1; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) { numClose = i; break; }
      }
    }
    if (numClose === -1) break;
    const num = str.substring(numOpen + 1, numClose);

    const denOpen = str.indexOf('{', numClose);
    if (denOpen === -1) break;
    depth = 1;
    let denClose = -1;
    for (let i = denOpen + 1; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) { denClose = i; break; }
      }
    }
    if (denClose === -1) break;
    const den = str.substring(denOpen + 1, denClose);

    str = str.substring(0, fracIdx) + `((${num})/(${den}))` + str.substring(denClose + 1);
  }

  // Radicals: \sqrt{arg}
  while (str.includes('\\sqrt')) {
    const sqrtIdx = str.indexOf('\\sqrt');
    const openBrace = str.indexOf('{', sqrtIdx);
    if (openBrace === -1) break;
    let depth = 1;
    let closeBrace = -1;
    for (let i = openBrace + 1; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) { closeBrace = i; break; }
      }
    }
    if (closeBrace === -1) break;
    const arg = str.substring(openBrace + 1, closeBrace);
    str = str.substring(0, sqrtIdx) + `sqrt(${arg})` + str.substring(closeBrace + 1);
  }

  // Operators
  str = str.replace(/\\cdot/g, '*').replace(/\\times/g, '*').replace(/×/g, '*').replace(/·/g, '*');
  str = str.replace(/\\pm/g, '±').replace(/−/g, '-');
  str = str.replace(/\\parallel/g, '||').replace(/∥/g, '||');

  // Greek letters
  str = str.replace(/\\beta/g, 'beta').replace(/β/g, 'beta');
  str = str.replace(/\\alpha/g, 'alpha').replace(/α/g, 'alpha');
  str = str.replace(/\\sigma/g, 'sigma').replace(/σ/g, 'sigma');
  str = str.replace(/\\tau/g, 'tau').replace(/τ/g, 'tau');
  str = str.replace(/\\rho/g, 'rho').replace(/ρ/g, 'rho');
  str = str.replace(/\\mu/g, 'mu').replace(/μ/g, 'mu');
  str = str.replace(/\\nu/g, 'nu').replace(/ν/g, 'nu');
  str = str.replace(/\\gamma/g, 'gamma').replace(/γ/g, 'gamma');
  str = str.replace(/\\pi/g, 'pi').replace(/π/g, 'pi');
  str = str.replace(/\\Delta/g, 'Delta').replace(/Δ/g, 'Delta');

  // Subscripts & exponents
  str = str.replace(/_\{([^}]+)\}/g, '_$1');
  str = str.replace(/\^\{([^}]+)\}/g, '^($1)');

  // Implicit multiplication: e.g. "I_B R_B" -> "I_B * R_B"
  str = str.replace(/([A-Za-z0-9_\)]+)\s+([A-Za-z0-9_\(]+)/g, '$1 * $2');

  return str;
}

function renderMathText(latexStr, element) {
  if (!element) return;
  if (typeof katex !== 'undefined' && katex.render) {
    try {
      katex.render(latexStr, element, { throwOnError: false, displayMode: false });
      return;
    } catch (e) {
      console.warn('KaTeX render error:', e);
    }
  }
  element.textContent = latexStr;
}

function normalizeFormulaStr(s) {
  if (!s) return '';
  let str = s.trim();

  // Normalize Greek & operators
  str = str.replace(/β/g, 'beta').replace(/\\beta/g, 'beta');
  str = str.replace(/α/g, 'alpha').replace(/\\alpha/g, 'alpha');
  str = str.replace(/π/g, 'pi').replace(/\\pi/g, 'pi');
  str = str.replace(/σ/g, 'sigma').replace(/\\sigma/g, 'sigma');
  str = str.replace(/τ/g, 'tau').replace(/\\tau/g, 'tau');
  str = str.replace(/ρ/g, 'rho').replace(/\\rho/g, 'rho');
  str = str.replace(/γ/g, 'gamma').replace(/\\gamma/g, 'gamma');
  str = str.replace(/μ/g, 'mu').replace(/\\mu/g, 'mu');
  str = str.replace(/ν/g, 'nu').replace(/\\nu/g, 'nu');
  str = str.replace(/Δ/g, 'delta').replace(/\\delta/g, 'delta');
  str = str.replace(/∥/g, '||').replace(/\\parallel/g, '||');

  // Operators
  str = str.replace(/×/g, '*').replace(/·/g, '*').replace(/−/g, '-');
  str = str.replace(/_\{([^}]+)\}/g, '_$1');
  str = str.replace(/\^\{([^}]+)\}/g, '^$1');

  // Remove whitespace
  str = str.replace(/\s+/g, '');

  // Strip redundant nested parens: ((...)) -> (...)
  while (str.includes('((') && str.includes('))')) {
    const prev = str;
    str = str.replace(/\(\(([^()]+)\)\)/g, '($1)');
    if (str === prev) break;
  }
  // Strip parens around single denominator terms: /(r_b) -> /r_b
  str = str.replace(/\/([a-z0-9_]+)\)/g, '/$1');
  str = str.replace(/\/\(([a-z0-9_]+)\)/g, '/$1');

  // Strip outer parens: (A) -> A
  if (str.startsWith('(') && str.endsWith(')')) {
    let depth = 0;
    let canStrip = true;
    for (let i = 0; i < str.length - 1; i++) {
      if (str[i] === '(') depth++;
      else if (str[i] === ')') {
        depth--;
        if (depth === 0) { canStrip = false; break; }
      }
    }
    if (canStrip) {
      str = str.substring(1, str.length - 1);
    }
  }

  return str.toLowerCase();
}

function checkDiagnosticAlternative(latex, currentF) {
  if (!currentF || !currentF.diagnostics) return null;

  const norm = normalizeFormulaStr(latexToAlgebraic(latex));

  if (currentF.diagnostics.ic_beta) {
    if (norm === 'i_c/beta' || norm === '(i_c)/beta' || norm === 'i_c/(beta)' || norm.includes('i_c/beta')) {
      return currentF.diagnostics.ic_beta;
    }
  }

  if (currentF.diagnostics.beta_ic) {
    if (norm === 'beta/i_c' || norm === '(beta)/i_c' || norm === 'beta/(i_c)' || norm.includes('beta/i_c')) {
      return currentF.diagnostics.beta_ic;
    }
  }

  if (currentF.diagnostics.ie_ic) {
    if (norm === 'i_e-i_c' || norm.includes('i_e-i_c')) {
      return currentF.diagnostics.ie_ic;
    }
  }

  if (currentF.diagnostics.vth_formula) {
    if (norm.includes('v_th') || norm.includes('r_th')) {
      return currentF.diagnostics.vth_formula;
    }
  }

  if (currentF.diagnostics.ic_rc) {
    if (norm.includes('i_c*r_c') || norm.includes('i_c*rc') || norm.includes('ic*rc') || norm.includes('i_crc')) {
      return currentF.diagnostics.ic_rc;
    }
  }

  return null;
}

function isFormulaEquivalent(userLatex, currentF) {
  if (!userLatex || !currentF) return false;

  // 1. Direct LaTeX normalization check against canonicalLatex
  if (currentF.canonicalLatex) {
    const cleanUserLatex = userLatex.replace(/\\left/g, '').replace(/\\right/g, '').replace(/\s+/g, '').toLowerCase();
    const cleanCanonLatex = currentF.canonicalLatex.replace(/\\left/g, '').replace(/\\right/g, '').replace(/\s+/g, '').toLowerCase();
    if (cleanUserLatex === cleanCanonLatex) return true;
  }

  // 2. Convert user LaTeX to algebraic string
  const userAlg = latexToAlgebraic(userLatex);
  const normUser = normalizeFormulaStr(userAlg);
  const normCanon = normalizeFormulaStr(currentF.canonicalFormula);

  if (normUser === normCanon) return true;

  // Check acceptableVariants
  const variants = currentF.acceptableVariants || [];
  for (const v of variants) {
    if (normUser === normalizeFormulaStr(v)) return true;
  }

  // Also test with stripped outer parens
  let strippedNormUser = normUser;
  if (strippedNormUser.startsWith('(') && strippedNormUser.endsWith(')')) {
    strippedNormUser = strippedNormUser.substring(1, strippedNormUser.length - 1);
    if (strippedNormUser === normCanon) return true;
    for (const v of variants) {
      if (strippedNormUser === normalizeFormulaStr(v)) return true;
    }
  }

  // Check commutative subtraction loop equations:
  // e.g. V_CC - I_B*R_B - V_BE = 0 vs V_CC - V_BE - I_B*R_B = 0
  if (normCanon.endsWith('=0')) {
    const leftUser = normUser.replace('=0', '');
    const leftCanon = normCanon.replace('=0', '');
    const userTerms = leftUser.replace(/-/g, '+-').split('+').filter(Boolean).sort().join('+');
    const canonTerms = leftCanon.replace(/-/g, '+-').split('+').filter(Boolean).sort().join('+');
    if (userTerms === canonTerms) return true;
  }

  return false;
}

function checkFormulaAnswer() {
  const formulas = getFilteredFormulas();
  const currentF = formulas[state.formulaState.currentIndex];
  if (!currentF) return;

  const rawLatex = getMathFieldValue().trim();

  // 1. Check if empty
  if (!rawLatex) {
    showToast('⚠️ Please enter a formula in the math field first!');
    return;
  }

  // 2. Check if unfilled placeholders remain
  if (rawLatex.includes('\\placeholder') || rawLatex.includes('\\square')) {
    showToast('⚠️ Please fill in all dotted placeholder boxes (□) before checking!');
    return;
  }

  // 3. Check for Alternative / Diagnostic matches
  const diagMessage = checkDiagnosticAlternative(rawLatex, currentF);

  // 4. Verify Equivalence
  const isCorrect = isFormulaEquivalent(rawLatex, currentF);

  state.formulaState.checkedResult = {
    isCorrect,
    userFormula: rawLatex,
    formula: currentF,
    diagnosticMessage: (!isCorrect && diagMessage) ? diagMessage : null
  };

  if (isCorrect) {
    if (!state.formulaState.mastered) state.formulaState.mastered = {};
    state.formulaState.mastered[currentF.id] = true;
    try {
      localStorage.setItem('jt_formulas_mastered', JSON.stringify(state.formulaState.mastered));
    } catch(e) {}
  }

  renderFeedbackCard(currentF);

  // Update status badge
  const statusBadge = document.getElementById('fq-status-badge');
  if (statusBadge && isCorrect) {
    statusBadge.textContent = '✓ Mastered';
    statusBadge.className = 'formula-status-badge mastered';
  }
}

function renderFeedbackCard(currentF) {
  const card = document.getElementById('fq-feedback-card');
  const header = document.getElementById('fq-feedback-header');
  const body = document.getElementById('fq-feedback-body');
  if (!card || !header || !body) return;

  const res = state.formulaState.checkedResult;
  if (!res) {
    card.style.display = 'none';
    return;
  }

  card.style.display = 'block';

  if (res.isCorrect) {
    card.className = 'fq-feedback-card correct';
    header.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>✓ Outstanding! Mastered Formula</span>';
    body.innerHTML = `
      <p style="margin-bottom: 0.5rem;">Your formula is algebraically equivalent and correctly recalls the governing relationship.</p>
      <div class="fq-solution-latex-box" id="fq-sol-math"></div>
      <p style="margin-top: 0.5rem; line-height: 1.5; color: var(--text-secondary);">${currentF.explanation || ''}</p>
    `;
    const mathBox = document.getElementById('fq-sol-math');
    if (mathBox) {
      renderMathText(currentF.displayFormula || `${currentF.targetVariable} = ${currentF.canonicalFormula}`, mathBox);
    }
  } else {
    card.className = 'fq-feedback-card incorrect';
    header.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> <span>Formula Needs Adjustment</span>';

    let diagHtml = '';
    if (res.diagnosticMessage) {
      diagHtml = `
        <div class="fq-feedback-diagnostic">
          <div class="fq-diag-header"><i class="fa-solid fa-compass"></i> Valid Physics Relationship, but Different Formulation Expected:</div>
          <div class="fq-diag-body">${escapeHTML(res.diagnosticMessage)}</div>
        </div>
      `;
    }

    body.innerHTML = `
      <p style="margin-bottom: 0.5rem;">The terms or operations entered do not match the expected governing formula.</p>
      ${diagHtml}
      ${currentF.hint ? `<p style="font-size: 0.84rem; color: var(--text-secondary); margin: 0.75rem 0;"><strong>💡 Clue:</strong> ${currentF.hint}</p>` : ''}
      <button type="button" class="fq-btn fq-btn-hint" style="padding: 0.4rem 0.8rem; font-size: 0.82rem;" onclick="revealFormulaSolution('${currentF.id}')">
        <i class="fa-solid fa-eye"></i> Reveal Canonical Formula
      </button>
      <div id="fq-revealed-sol-${currentF.id}" style="display: none; margin-top: 0.75rem;">
        <div class="fq-solution-latex-box" id="fq-sol-math-rev"></div>
        <p style="margin-top: 0.5rem; line-height: 1.5; font-size: 0.84rem; color: var(--text-secondary);">${currentF.explanation || ''}</p>
      </div>
    `;
  }
}

function revealFormulaSolution(id) {
  const container = document.getElementById(`fq-revealed-sol-${id}`);
  if (!container) return;
  container.style.display = 'block';

  const formulas = getFilteredFormulas();
  const currentF = formulas.find(f => f.id === id);
  if (!currentF) return;

  const mathBox = document.getElementById('fq-sol-math-rev');
  if (mathBox) {
    renderMathText(currentF.displayFormula || `${currentF.targetVariable} = ${currentF.canonicalFormula}`, mathBox);
  }
}

function toggleFormulaHint(force) {
  state.formulaState.revealedHint = (force !== undefined) ? force : !state.formulaState.revealedHint;
  const formulas = getFilteredFormulas();
  const currentF = formulas[state.formulaState.currentIndex];
  const hintBox = document.getElementById('fq-hint-box');
  const hintText = document.getElementById('fq-hint-text');

  if (hintBox && hintText && currentF) {
    if (state.formulaState.revealedHint && currentF.hint) {
      hintText.textContent = currentF.hint;
      hintBox.style.display = 'block';
    } else {
      hintBox.style.display = 'none';
    }
  }
}

function toggleCircuitSchematic(force) {
  state.formulaState.schematicOpen = (force !== undefined) ? force : !state.formulaState.schematicOpen;
  const drawer = document.getElementById('fq-schematic-drawer');
  if (drawer) {
    drawer.style.display = state.formulaState.schematicOpen ? 'block' : 'none';
  }
}

function prevFormula() {
  const formulas = getFilteredFormulas();
  if (!formulas || formulas.length === 0) return;
  state.formulaState.currentIndex = (state.formulaState.currentIndex - 1 + formulas.length) % formulas.length;
  state.formulaState.currentInput = '';
  state.formulaState.revealedHint = false;
  state.formulaState.checkedResult = null;
  renderFormulaProblem();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function nextFormula() {
  const formulas = getFilteredFormulas();
  if (!formulas || formulas.length === 0) return;
  state.formulaState.currentIndex = (state.formulaState.currentIndex + 1) % formulas.length;
  state.formulaState.currentInput = '';
  state.formulaState.revealedHint = false;
  state.formulaState.checkedResult = null;
  renderFormulaProblem();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function jumpToFormula(idx) {
  if (isNaN(idx)) return;
  state.formulaState.currentIndex = idx;
  state.formulaState.currentInput = '';
  state.formulaState.revealedHint = false;
  state.formulaState.checkedResult = null;
  renderFormulaProblem();
}

function renderFormulaReferenceSheet() {
  const listContainer = document.getElementById('formula-sheet-cards-list');
  if (!listContainer) return;

  const formulas = getFormulaDataset();
  if (!formulas || formulas.length === 0) {
    listContainer.innerHTML = '<div class="quiz-card" style="text-align: center; padding: 2rem;">No formulas found for this subject.</div>';
    return;
  }

  let html = '';

  // For Basic Electronics & ECE Midterm, show the full BJT schematics image banner at the top of the cheat sheet!
  if (state.currentSubject === 'basic_electronics' || state.currentSubject === 'ece_midterm') {
    html += `
      <div class="ref-formula-card" style="padding: 1.5rem; text-align: center;">
        <h3 style="font-size: 1.2rem; font-weight: 700; color: var(--accent-primary); margin-bottom: 0.5rem;">
          <i class="fa-solid fa-microchip"></i> BJT DC Biasing Configurations & Formula Reference
        </h3>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 1rem;">
          Full reference sheet covering Fixed-Bias, Emitter-Stabilized, Voltage-Divider, and Collector-Feedback configurations.
        </p>
        <div style="background: #ffffff; border-radius: 8px; padding: 0.5rem; overflow: auto; max-height: 480px;">
          <img src="images/bjt_bias_formulas.jpg" alt="BJT DC Biasing Reference Sheet" style="width: 100%; height: auto; display: block; border-radius: 4px;">
        </div>
      </div>
    `;
  }

  // Render individual formula cards
  html += formulas.map(f => {
    const isMastered = !!(state.formulaState.mastered && state.formulaState.mastered[f.id]);
    const varItems = (f.variables || []).map(v => `<li><strong>${v.sym}</strong>: ${v.label}</li>`).join('');

    return `
      <div class="ref-formula-card" id="ref-card-${f.id}">
        <div class="ref-card-header">
          <span class="formula-badge">${f.category || 'Formula'}</span>
          <span class="formula-status-badge ${isMastered ? 'mastered' : ''}">${isMastered ? '✓ Mastered' : 'Unattempted'}</span>
        </div>
        <h4 class="ref-card-title">${f.name}</h4>
        <div class="ref-card-math-box" id="ref-math-${f.id}"></div>
        <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0.5rem 0; line-height: 1.5;">${f.explanation || ''}</p>
        ${varItems ? `<ul class="ref-card-vars-list">${varItems}</ul>` : ''}
      </div>
    `;
  }).join('');

  listContainer.innerHTML = html;

  // Render KaTeX for each reference formula
  formulas.forEach(f => {
    const el = document.getElementById(`ref-math-${f.id}`);
    if (el) {
      renderMathText(f.displayFormula || `${f.targetVariable} = ${f.canonicalFormula}`, el);
    }
  });
}

function filterReferenceSheet(query) {
  const q = (query || '').trim().toLowerCase();
  const formulas = getFormulaDataset();

  formulas.forEach(f => {
    const card = document.getElementById(`ref-card-${f.id}`);
    if (!card) return;

    if (!q) {
      card.style.display = '';
      return;
    }

    const match = (f.name && f.name.toLowerCase().includes(q)) ||
                  (f.targetVariable && f.targetVariable.toLowerCase().includes(q)) ||
                  (f.category && f.category.toLowerCase().includes(q)) ||
                  (f.canonicalFormula && f.canonicalFormula.toLowerCase().includes(q));

    card.style.display = match ? '' : 'none';
  });
}

function filterFormulasList() {
  const searchInput = document.getElementById('search-formulas-input');
  if (searchInput) {
    state.formulaState.searchQuery = searchInput.value;
    state.formulaState.currentIndex = 0;
    renderFormulaProblem();
  }
}

function toggleTheme() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const currentTheme = document.documentElement.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  const themeBtn = document.querySelector('.theme-toggle');
  hcRunDarkModeWipe(themeBtn, () => {
    document.documentElement.setAttribute('data-theme', newTheme);
    try {
      localStorage.setItem('fm_theme', newTheme);
      localStorage.setItem('fm_theme_explicit', 'true');
    } catch (e) {}
    updateThemeIcon(newTheme);
    hcCrossfadeIcon(document.getElementById('theme-icon'));
  });
}

function updateThemeIcon(theme) {
  const icon = document.getElementById('theme-icon');
  if (!icon) return;
  if (theme === 'light') {
    icon.className = 'fa-solid fa-sun';
  } else {
    icon.className = 'fa-solid fa-moon';
  }
}

// Real-time listener: automatically adjust if system dark/light mode toggles (unless user explicitly locked it)
if (window.matchMedia) {
  const colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const handleSystemThemeChange = (e) => {
    if (localStorage.getItem('fm_theme_explicit') !== 'true') {
      const detected = e.matches ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', detected);
      updateThemeIcon(detected);
    }
  };
  if (colorSchemeMedia.addEventListener) {
    colorSchemeMedia.addEventListener('change', handleSystemThemeChange);
  } else if (colorSchemeMedia.addListener) {
    colorSchemeMedia.addListener(handleSystemThemeChange);
  }
}

/* ==========================================================================
   Practice Mode Logic & Option Jumbling
   ========================================================================== */

/* Helper to get cached jumbled options for a question */
function cleanOptionText(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/^(\(?[A-Da-d]\)?[\.\)]\s*)/, '').trim();
}

function getShuffledOptionsForQuestion(key, q) {
  if (!state.shuffledOptionsMap[key]) {
    if (!q || !q.options || !Array.isArray(q.options)) return [];
    let opts = [];
    if (q.extraDistractors && Array.isArray(q.extraDistractors) && q.extraDistractors.length > 0) {
      // Correct answer is always originalIndex = 0
      const correctOpt = { text: q.options[0], originalIndex: 0 };

      // Build full distractor pool from existing distractors and extraDistractors
      const distractorPool = [];
      for (let i = 1; i < q.options.length; i++) {
        distractorPool.push({ text: q.options[i], originalIndex: i });
      }
      for (let j = 0; j < q.extraDistractors.length; j++) {
        distractorPool.push({ text: q.extraDistractors[j], originalIndex: q.options.length + j });
      }

      // Shuffle distractor pool and select 3 random distractors
      for (let i = distractorPool.length - 1; i > 0; i--) {
        const r = Math.floor(Math.random() * (i + 1));
        [distractorPool[i], distractorPool[r]] = [distractorPool[r], distractorPool[i]];
      }
      const selectedDistractors = distractorPool.slice(0, 3);

      // Exactly 4 options: correct answer + 3 randomly sampled distractors
      opts = [correctOpt, ...selectedDistractors];
    } else {
      opts = q.options.map((optText, origIdx) => ({
        text: optText,
        originalIndex: origIdx
      }));
    }

    // Check if the final option is a positional reference like "None of the above", "All of the above", "Any of the above"
    const lastIdx = opts.length - 1;
    const lastOptText = (opts[lastIdx].text || '').trim();
    const isLastPositional = /^(none|all|any)(\s+of)?\s+the\s+above/i.test(lastOptText);

    // Check if options contain cross-letter references like "Both (a) and (b)" or "Neither (c) nor (d)"
    const hasLetterReference = q.options.some(opt =>
      /\b(both|neither)\s+(\(?[a-d]\)?|[a-d])\s+(and|nor|&)\s+(\(?[a-d]\)?|[a-d])\b/i.test(opt)
    );

    if (!hasLetterReference) {
      if (isLastPositional) {
        // Pin the positional choice ("None/All of the above") at the bottom (slot D),
        // and randomly shuffle all other choices (0 to lastIdx - 1)
        for (let i = lastIdx - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [opts[i], opts[j]] = [opts[j], opts[i]];
        }
        // Guarantee non-identical order for the shuffled options
        if (lastIdx > 1 && opts.slice(0, lastIdx).every((o, idx) => o.originalIndex === idx)) {
          [opts[0], opts[1]] = [opts[1], opts[0]];
        }
      } else {
        // Full Fisher-Yates shuffle across all options (0 to lastIdx)
        for (let i = lastIdx; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [opts[i], opts[j]] = [opts[j], opts[i]];
        }
        // Guarantee non-identical order so options never remain statically in textbook sequence
        if (opts.length > 1 && opts.every((o, idx) => o.originalIndex === idx)) {
          [opts[0], opts[1]] = [opts[1], opts[0]];
        }
      }
    }

    state.shuffledOptionsMap[key] = opts;
  }
  return state.shuffledOptionsMap[key];
}

/* Helper to reset pool answers & reshuffle option positions */
function resetPoolAnswersAndReshuffle(questions) {
  if (!questions) return;
  const resetIds = new Set();
  questions.forEach(q => {
    resetIds.add(q.id);
    const key = `${state.currentSubject}_q${q.id}`;
    delete state.userAnswers[key];
    delete state.sessionPoolAnswers[key];
    delete state.identificationInputs[key];
    delete state.sessionPoolIdentificationInputs[key];
    delete state.shuffledOptionsMap[key];
  });
  if (state.answerHistory && Array.isArray(state.answerHistory[state.currentSubject])) {
    state.answerHistory[state.currentSubject] = state.answerHistory[state.currentSubject].filter(id => !resetIds.has(id));
    saveData('jt_answer_history', state.answerHistory);
  }
  if (Array.isArray(state.sessionPoolAnswerHistory)) {
    state.sessionPoolAnswerHistory = state.sessionPoolAnswerHistory.filter(id => !resetIds.has(id));
  }
  state.returnToUnansweredIndex = null;
  saveData('jt_user_answers', state.userAnswers);
  saveData('jt_identification_inputs', state.identificationInputs);
}

function showPoolResetPrompt(message) {
  let promptEl = document.getElementById('pool-reset-prompt');
  if (!promptEl) {
    promptEl = document.createElement('div');
    promptEl.id = 'pool-reset-prompt';
    promptEl.className = 'pool-reset-prompt';
    document.body.appendChild(promptEl);
  }

  const promptText = message || 'All questions completed! Reset pool?';

  promptEl.innerHTML = `
    <div class="prompt-text">
      <i class="fa-solid fa-rotate-right prompt-icon"></i>
      <span>${escapeHTML(promptText)}</span>
    </div>
    <div class="prompt-actions">
      <button type="button" class="prompt-btn confirm-btn" id="btn-prompt-reset" onclick="confirmPoolReset()" title="Reset answers & start fresh cycle [Enter / Delete]">
        <i class="fa-solid fa-check"></i> Reset
      </button>
      <button type="button" class="prompt-btn cancel-btn" id="btn-prompt-cancel" onclick="dismissPoolResetPrompt()" title="Keep answers & stay here [Esc]">
        Cancel
      </button>
    </div>
  `;

  promptEl.classList.remove('show');
  void promptEl.offsetWidth;
  promptEl.classList.add('show');
  state.isResetPromptActive = true;
}

function confirmPoolReset() {
  dismissPoolResetPrompt();
  const questions = getFilteredPracticeQuestions();
  if (!questions || questions.length === 0) return;

  resetPoolAnswersAndReshuffle(questions);

  if (state.randomMode) {
    generateRandomSequence(questions);
    state.currentIndex = state.randomSequence[0];
  } else {
    state.currentIndex = 0;
  }

  saveCurrentIndex();
  renderCurrentPracticeQuestion();
  updateStats();
  scrollToTopInstant();

  if (state.narrationActive) {
    narrateCurrentPracticeQuestion();
  }

  let toast = document.getElementById('random-mode-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'random-mode-toast';
    toast.className = 'random-mode-toast';
    document.body.appendChild(toast);
  }
  if (_randomToastTimeoutId) clearTimeout(_randomToastTimeoutId);
  toast.innerHTML = `<i class="fa-solid fa-rotate-right" style="color: var(--accent-primary);"></i> Pool reset! Starting fresh cycle.`;
  toast.classList.remove('show');
  void toast.offsetWidth;
  toast.classList.add('show');
  _randomToastTimeoutId = setTimeout(() => {
    toast.classList.remove('show');
  }, 2000);
}

function dismissPoolResetPrompt() {
  const promptEl = document.getElementById('pool-reset-prompt');
  if (promptEl) {
    promptEl.classList.remove('show');
  }
  state.isResetPromptActive = false;
}

/* Helper to check if a question is already answered in the active pool */
function isQuestionAnsweredInPool(q) {
  if (!q) return false;
  const key = `${state.currentSubject}_q${q.id}`;
  if (state.practiceFilter === 'weak') {
    return state.sessionPoolAnswers && state.sessionPoolAnswers[key] !== undefined;
  }
  return state.userAnswers && state.userAnswers[key] !== undefined;
}

/* Helper to generate a randomized sequence with all unanswered questions first */
function generateRandomSequence(questions) {
  if (!questions || questions.length === 0) {
    state.randomSequence = [];
    state.randomSequencePos = 0;
    return;
  }
  const unanswered = [];
  const answered = [];
  questions.forEach((q, i) => {
    if (isQuestionAnsweredInPool(q)) {
      answered.push(i);
    } else {
      unanswered.push(i);
    }
  });
  // Fisher-Yates shuffle both partitions independently so unanswered questions always come first
  for (let i = unanswered.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [unanswered[i], unanswered[j]] = [unanswered[j], unanswered[i]];
  }
  for (let i = answered.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [answered[i], answered[j]] = [answered[j], answered[i]];
  }
  state.randomSequence = [...unanswered, ...answered];
  state.randomSequencePos = 0;
}

function updateIdentificationButtonUI() {
  const btn = document.getElementById('btn-toggle-identification');
  if (!btn) return;
  btn.classList.toggle('active', !!state.identificationMode);
  btn.setAttribute('aria-pressed', state.identificationMode ? 'true' : 'false');
  btn.title = state.identificationMode
    ? 'Identification Mode: ON (Click for Multiple Choice)'
    : 'Identification Mode: OFF (Click to type answers)';
}

function toggleIdentificationMode() {
  state.identificationMode = !state.identificationMode;
  try {
    localStorage.setItem('jt_identification_mode', state.identificationMode ? 'true' : 'false');
  } catch (e) {}
  if (state.identificationMode && state.isSpeaking) {
    stopNarration(false);
  }
  updateIdentificationButtonUI();
  updateNarrationUI();
  renderCurrentPracticeQuestion();
  showIdentificationModeToast(state.identificationMode);
}

let _randomToastTimeoutId = null;
function showIdentificationModeToast(isEnabled) {
  if (isEnabled) {
    hcShowToast('<i class="fa-solid fa-keyboard" style="color: var(--accent-primary, #ff8c00);"></i> Identification Mode: Enabled');
  } else {
    hcShowToast('<i class="fa-solid fa-list-ul" style="color: var(--text-muted, #94a3b8);"></i> Identification Mode: Disabled');
  }
}

const IDENTIFICATION_STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for',
  'of', 'in', 'on', 'at', 'to', 'by', 'with', 'from', 'as', 'into',
  'onto', 'up', 'out', 'off', 'over', 'under', 'about', 'after', 'before',
  'between', 'through', 'during', 'within', 'without', 'above', 'below',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am',
  'has', 'have', 'had', 'do', 'does', 'did',
  'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must',
  'it', 'its', 'they', 'them', 'their', 'this', 'that', 'these', 'those',
  'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her',
  'not', 'no', 'if', 'then', 'than', 'when', 'where', 'while', 'whereas',
  'which', 'who', 'whom', 'whose', 'what', 'how', 'why', 'because', 'since',
  'only', 'also', 'very', 'more', 'most', 'less', 'least', 'just', 'still',
  'both', 'all', 'any', 'each', 'every', 'some', 'such', 'other', 'another',
  'there', 'here', 'per', 'via', 'vs', 'etc'
]);

function normalizeIdentificationAnswer(text) {
  // Case-sensitive, whitespace-normalized, and dash-sensitive
  // (standardizes Unicode dashes to '-', '×' to 'x', curly apostrophes to "'", and standalone ' & ' to ' and ')
  return String(text || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u00d7/g, 'x')
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s+&\s+/g, ' and ');
}

function stripIdentificationTokenPunct(token) {
  // Strip outer quotes and sentence punctuation while strictly preserving dashes '-'
  return String(token || '').replace(/^["'“”‘’()\[\]{},.;:!?]+|["'“”‘’()\[\]{},.;:!?]+$/g, '');
}

function isIdentificationNameAnswer(correctText, q) {
  const qText = (q && q.question) ? String(q.question).trim() : '';
  // 1. Question explicitly asks for a person, organization, or name
  if (/^\s*who\b|\bwho\s+(invented|discovered|built|created|developed|wrote|designed|coined|patented|proposed|formulated|founded|pioneered|published|demonstrated|completed|devised|led|introduced|is\s+known|was)\b|\bwhat\s+did\b.*\bname\b|\bnamed\s+after\b|\bwhich\s+(organization|company|institution|laboratory|person|scientist|inventor|engineer|mathematician|physicist|pioneer|founder|author)\b/i.test(qText)) {
    return true;
  }

  // 2. Proper-name heuristic: every non-connector word starts with an uppercase letter
  //    (catches person lists like "John Bardeen, Walter Brattain, and William Shockley"
  //     and entity/component proper names like "Remington & Sons Company", "Small-Scale Experimental Machine (SSEM)")
  const nameConnectors = new Set(['and', 'or', 'of', 'the', 'in', 'de', 'da', 'di', 'del', 'la', 'le', 'van', 'von', 'jr', 'sr', 'ii', 'iii', 'iv']);
  const rawTokens = String(correctText || '').trim().split(/\s+/).filter(Boolean);
  let alphaWordCount = 0;
  let allCapitalized = true;
  for (const tok of rawTokens) {
    const cleaned = stripIdentificationTokenPunct(tok);
    if (!cleaned || /^[/&\-—–;:+0-9.]+$/.test(cleaned)) continue;
    // Strip leading parenthetical/quote if any
    const letterStart = cleaned.match(/[A-Za-z]/);
    if (!letterStart) continue;
    const lower = cleaned.toLowerCase();
    if (nameConnectors.has(lower)) continue;
    alphaWordCount++;
    if (!/^[A-Z]/.test(cleaned)) {
      allCapitalized = false;
      break;
    }
  }
  if (alphaWordCount >= 2 && allCapitalized) {
    return true;
  }
  return false;
}

function isIdentificationSentenceAnswer(correctText, q) {
  if (isIdentificationNameAnswer(correctText, q)) return false;
  const wordTokens = String(correctText || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim()
    .split(/\s+/)
    .map(stripIdentificationTokenPunct)
    .filter(t => t && /[A-Za-z0-9]/.test(t));
  // Sentence / long descriptive phrase: 4 or more real words and not a proper name
  return wordTokens.length >= 4;
}

function matchesCaseSensitiveOrTitleCase(input, target) {
  if (input === target) return true;
  if (input.length !== target.length) return false;
  if (input.toLowerCase() !== target.toLowerCase()) return false;

  for (let i = 0; i < target.length; i++) {
    const tc = target[i];
    const ic = input[i];
    if (ic === tc) continue;

    // Allow capitalizing the first letter of lowercase words/hyphen-parts (Title Case),
    // e.g. "Crawler-Based Search Engine" for "Crawler-based search engine",
    // while strictly enforcing every required uppercase letter and mid-word casing.
    const isTargetLower = tc >= 'a' && tc <= 'z';
    const isInputUpper = ic >= 'A' && ic <= 'Z';
    const prev = i === 0 ? '' : target[i - 1];
    const isWordStart = i === 0 || /[\s\-(\/"“']/.test(prev);

    if (isTargetLower && isInputUpper && isWordStart) {
      const next = i + 1 < target.length ? target[i + 1] : '';
      if (next >= 'A' && next <= 'Z') return false; // Preserve stylized words like "oNLine"
      continue;
    }

    return false;
  }
  return true;
}

function expandIdentificationAcceptableForms(normText) {
  // Expand slash-separated alternatives ("A / B") and parenthetical acronyms/aliases ("Full Name (ACRONYM)")
  // without splitting compact tokens like "IBM System/360" or "TCP/IP".
  const forms = [];
  const add = (s) => {
    const t = String(s || '').trim();
    if (t && !forms.includes(t)) forms.push(t);
  };
  add(normText);

  const slashParts = normText.includes(' / ')
    ? normText.split(/\s+\/\s+/).map(p => p.trim()).filter(Boolean)
    : [normText];

  for (const part of slashParts) {
    add(part);
    const parenMatch = part.match(/^(.+?)\s*\(([^()]+)\)$/);
    if (parenMatch) {
      const base = parenMatch[1].trim();
      const inside = parenMatch[2].trim();
      if (base) add(base);
      // Accept inside-parentheses acronym/alias only when it contains at least 2 letters
      // (allows SSEM, GUI, DCV, oNLine System, Hydraulic Jack; blocks single letters like "M" or years like "1897")
      if (inside && /[A-Za-z]{2,}/.test(inside)) {
        add(inside);
      }
    }
  }
  return forms;
}

function evaluateIdentificationAnswer(rawInput, correctText, q) {
  const normInput = normalizeIdentificationAnswer(rawInput);
  const normCorrect = normalizeIdentificationAnswer(correctText);
  if (!normInput || !normCorrect) {
    return { isCorrect: false, matchedByKeyword: false };
  }

  const stripQuotes = (s) => s.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
  const normInputNoQuotes = stripQuotes(normInput);

  // 1. Exact full-answer match (plus slash alternatives & parenthetical base/acronym, case-sensitive + Title Case tolerant, dash-sensitive)
  for (const targetForm of expandIdentificationAcceptableForms(normCorrect)) {
    if (matchesCaseSensitiveOrTitleCase(normInput, targetForm) || matchesCaseSensitiveOrTitleCase(normInputNoQuotes, stripQuotes(targetForm))) {
      return { isCorrect: true, matchedByKeyword: false };
    }
  }

  // 1b. Explicit accepted alternate answers on the question (case-sensitive + Title Case tolerant, dash-sensitive)
  if (q && Array.isArray(q.acceptedAnswers)) {
    for (const alt of q.acceptedAnswers) {
      const normAlt = normalizeIdentificationAnswer(alt);
      if (!normAlt) continue;
      for (const altForm of expandIdentificationAcceptableForms(normAlt)) {
        if (matchesCaseSensitiveOrTitleCase(normInput, altForm) || matchesCaseSensitiveOrTitleCase(normInputNoQuotes, stripQuotes(altForm))) {
          return { isCorrect: true, matchedByKeyword: false };
        }
      }
    }
  }

  // 2. For non-name sentence answers: accept a single meaningful word from the sentence (case-sensitive + Title Case tolerant, dash-sensitive)
  if (isIdentificationSentenceAnswer(correctText, q)) {
    const inputParts = normInput.split(/\s+/).filter(Boolean);
    if (inputParts.length === 1) {
      const candidate = stripIdentificationTokenPunct(inputParts[0]);
      if (candidate && !IDENTIFICATION_STOP_WORDS.has(candidate.toLowerCase()) && (candidate.length >= 3 || /\d/.test(candidate))) {
        const answerWords = normCorrect
          .split(/\s+/)
          .map(stripIdentificationTokenPunct)
          .filter(Boolean);
        if (answerWords.some(w => matchesCaseSensitiveOrTitleCase(candidate, w))) {
          return { isCorrect: true, matchedByKeyword: true };
        }
      }
    }
  }

  return { isCorrect: false, matchedByKeyword: false };
}

function submitIdentificationAnswer(key, rawInput) {
  const questions = getFilteredPracticeQuestions();
  const q = questions[state.currentIndex];
  if (!q) return;

  const isAlreadyAnswered = state.practiceFilter === 'weak'
    ? (state.sessionPoolAnswers[key] !== undefined)
    : (state.userAnswers[key] !== undefined);
  if (isAlreadyAnswered) {
    nextQuestion();
    return;
  }

  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    const inputEl = document.getElementById('identification-answer-input');
    if (inputEl) inputEl.focus();
    return;
  }

  const correctText = cleanOptionText((q.options && q.options[q.answer]) || '');
  const { isCorrect } = evaluateIdentificationAnswer(trimmed, correctText, q);

  if (state.practiceFilter === 'weak') {
    state.sessionPoolIdentificationInputs[key] = trimmed;
  } else {
    state.identificationInputs[key] = trimmed;
    try {
      localStorage.setItem('jt_identification_inputs', JSON.stringify(state.identificationInputs));
    } catch (e) {}
  }

  // Record in standard answer state (-1 when incorrect, q.answer when correct)
  selectPracticeAnswer(key, isCorrect ? q.answer : -1, { skipChangeGuard: true });
}

function toggleRandomMode() {
  state.randomMode = !state.randomMode;
  localStorage.setItem('jt_random_mode', state.randomMode);
  updateRandomButtonUI();
  state.shuffledOptionsMap = {}; // Freshly jumble all question choices on toggle

  if (state.randomMode) {
    const questions = getFilteredPracticeQuestions();
    if (questions && questions.length > 0) {
      generateRandomSequence(questions);
      state.currentIndex = state.randomSequence[0];
      hideNotesSection();
      renderCurrentPracticeQuestion();
    }
  } else {
    renderCurrentPracticeQuestion();
  }

  showRandomModeToast(state.randomMode);
}

function showRandomModeToast(isEnabled) {
  if (isEnabled) {
    hcShowToast('<i class="fa-solid fa-shuffle" style="color: var(--accent-primary, #ff8c00);"></i> Random Mode: Enabled');
  } else {
    hcShowToast('<i class="fa-solid fa-arrow-down-1-9" style="color: var(--text-muted, #94a3b8);"></i> Random Mode: Disabled');
  }
}

function updateRandomButtonUI() {
  const btn = document.getElementById('btn-toggle-random');
  if (btn) {
    btn.innerHTML = '<i class="fa-solid fa-shuffle"></i>';
    btn.classList.toggle('active', !!state.randomMode);
    btn.title = state.randomMode
      ? 'Random Order: ON (Click to turn OFF) [R + A]'
      : 'Random Order: OFF (Click to turn ON) [R + A]';
  }
}

function renderCurrentPracticeQuestion() {
  // Maintain user preferred font scale across newly rendered question & choices
  if (currentFontScale && currentFontScale !== 1.0) {
    document.documentElement.style.setProperty('--font-scale', currentFontScale);
  }

  const questions = getFilteredPracticeQuestions();
  const qText = document.getElementById('q-text');
  const optionsContainer = document.getElementById('q-options-container');

  if (!questions || questions.length === 0) {
    const curNum = document.getElementById('q-current-num');
    if (curNum) curNum.textContent = 0;
    const totNum = document.getElementById('q-total-num');
    if (totNum) totNum.textContent = 0;

    if (qText) {
      if (state.practiceFilter === 'weak') {
        qText.textContent = "No class weak questions recorded yet! As you and your classmates practice, missed questions will automatically be compiled here.";
      } else {
        qText.textContent = "No questions found.";
      }
    }
    if (optionsContainer) {
      if (state.practiceFilter === 'weak') {
        optionsContainer.innerHTML = `
          <div class="hc-empty-state-card" style="grid-column: 1 / -1;">
            <i class="fa-solid fa-shield-heart"></i>
            <h3>No Weak Questions Recorded Yet</h3>
            <p>Missed questions across the class automatically appear here so you can drill them. Switch back to All Questions to keep practicing.</p>
            <button type="button" class="hc-empty-state-btn" onclick="changePracticeFilter('all')">Switch to All Questions</button>
          </div>
        `;
      } else {
        optionsContainer.innerHTML = '';
      }
    }
    hcUpdateProgressAndNavHints(0, 0);
    return;
  }

  if (state.currentIndex >= questions.length) state.currentIndex = 0;
  const q = questions[state.currentIndex];
  if (!q) return;

  const key = `${state.currentSubject}_q${q.id}`;

  const curNum = document.getElementById('q-current-num');
  if (curNum) {
    const targetNum = state.randomMode
      ? questions.filter(item => isQuestionAnsweredInPool(item)).length
      : (state.currentIndex + 1);
    hcSetOdometer(curNum, targetNum);
  }

  const totNum = document.getElementById('q-total-num');
  if (totNum) totNum.textContent = questions.length;
  const answeredInPool = questions.filter(item => isQuestionAnsweredInPool(item)).length;
  hcUpdateProgressAndNavHints(answeredInPool, questions.length);



  // Question Text
  if (qText) {
    const qStr = (q.question || '').trim();
    if (qStr) {
      qText.innerHTML = formatMathTypography(escapeHTML(`${q.id}.) ${qStr}`));
      qText.style.display = '';
    } else {
      qText.innerHTML = '';
      qText.style.display = 'none';
    }
  }

  // Question Image (Diagram)
  const imgContainer = document.getElementById('q-image-container');
  const bodyLayout = document.getElementById('q-body-layout');
  if (imgContainer) {
    if (q.image) {
      imgContainer.innerHTML = `<img src="${escapeHTML(q.image)}" alt="Quiz Diagram" class="quiz-question-img">`;
      imgContainer.style.display = 'flex';
      if (bodyLayout) bodyLayout.classList.add('has-image');
    } else {
      imgContainer.innerHTML = '';
      imgContainer.style.display = 'none';
      if (bodyLayout) bodyLayout.classList.remove('has-image');
    }
  }

  // Options Grid with Jumbled Lettering (or Identification Input Box)
  if (optionsContainer) {
    optionsContainer.innerHTML = '';

    // Determine chosen index based on active pool filter
    let chosenIndex;
    if (state.practiceFilter === 'weak') {
      chosenIndex = state.sessionPoolAnswers[key];
    } else {
      chosenIndex = state.userAnswers[key];
    }

    const isAnswered = chosenIndex !== undefined;

    optionsContainer.classList.toggle('identification-mode-container', !!state.identificationMode);

    if (state.identificationMode) {
      const correctText = cleanOptionText((q.options && q.options[q.answer]) || '');
      let savedTyped = '';
      if (isAnswered) {
        savedTyped = state.practiceFilter === 'weak'
          ? (state.sessionPoolIdentificationInputs[key] || '')
          : (state.identificationInputs[key] || '');
        if (!savedTyped && chosenIndex >= 0 && q.options && q.options[chosenIndex] !== undefined) {
          savedTyped = cleanOptionText(q.options[chosenIndex]);
        }
      }
      const isCorrect = isAnswered && chosenIndex === q.answer;
      const evalRes = isCorrect && savedTyped ? evaluateIdentificationAnswer(savedTyped, correctText, q) : { matchedByKeyword: false };
      const correctFeedbackHtml = evalRes.matchedByKeyword
        ? `<i class="fa-solid fa-circle-check"></i> Correct! Full answer: <strong>${formatMathTypography(escapeHTML(correctText))}</strong>`
        : '<i class="fa-solid fa-circle-check"></i> Correct!';

      const wrap = document.createElement('div');
      wrap.className = 'identification-input-wrap';
      wrap.innerHTML = `
        <div class="identification-input-row">
          <input type="text" id="identification-answer-input" class="identification-input ${isAnswered ? (isCorrect ? 'correct' : 'incorrect') : ''}" placeholder="Type your answer..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${isAnswered ? 'disabled' : ''} />
        </div>
        ${isAnswered ? `<div class="identification-feedback ${isCorrect ? 'correct' : 'incorrect'}">${isCorrect ? correctFeedbackHtml : `<i class="fa-solid fa-circle-xmark"></i> Correct answer: <strong>${formatMathTypography(escapeHTML(correctText))}</strong>`}</div>` : ''}
      `;
      optionsContainer.appendChild(wrap);

      const inputEl = wrap.querySelector('#identification-answer-input');
      if (inputEl) {
        inputEl.value = savedTyped;
        inputEl.addEventListener('input', updateInlineNextButtonLabel);
        inputEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.code === 'NumpadEnter') {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (isAnswered) {
              nextQuestion();
            } else {
              submitIdentificationAnswer(key, inputEl.value);
            }
          } else if (e.key === 'ArrowRight' && (isAnswered || inputEl.value.length === 0)) {
            e.preventDefault();
            e.stopPropagation();
            nextQuestion();
          } else if (e.key === 'ArrowLeft' && (isAnswered || inputEl.value.length === 0)) {
            e.preventDefault();
            e.stopPropagation();
            prevQuestion();
          } else if (e.key === 'Escape') {
            inputEl.blur();
          }
        });
        if (!isAnswered && window.innerWidth > 768) {
          requestAnimationFrame(() => inputEl.focus());
        }
      }
    } else {
      const shuffledOpts = getShuffledOptionsForQuestion(key, q);

    if (shuffledOpts && Array.isArray(shuffledOpts)) {
      const rowCount = Math.max(1, Math.ceil(shuffledOpts.length / 2));
      optionsContainer.style.setProperty('--grid-rows', rowCount);
      shuffledOpts.forEach((optObj, displayedIdx) => {
        const letter = String.fromCharCode(65 + displayedIdx);
        const numKey = displayedIdx + 1;
        const keyHintText = `Press [${letter}] or [${numKey}]`;
        const btn = document.createElement('button');
        btn.className = 'option-btn';
        btn.setAttribute('data-key-hint', keyHintText);
        
        const origIdx = optObj.originalIndex;
        const optText = cleanOptionText(optObj.text);

        if (isAnswered) {
          btn.classList.add('disabled');
          btn.setAttribute('data-key-hint', 'Press again for Next →');
          btn.setAttribute('title', 'Press again to advance to Next Question');
          if (origIdx === q.answer) {
            btn.classList.add('selected-correct');
            const isJustAnswered = (window._hcJustAnsweredKey === key);
            const checkIconHtml = isJustAnswered
              ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline class="hc-check-path" points="20 6 9 17 4 12"/></svg>`
              : `<i class="fa-solid fa-check"></i>`;
            btn.innerHTML = `
              <span class="option-letter">${checkIconHtml}</span>
              <span class="option-text">${formatMathTypography(escapeHTML(optText))}</span>
              <span class="opt-badge-tag correct-tag"><i class="fa-solid fa-circle-check"></i> Correct</span>
            `;
            if (isJustAnswered && chosenIndex === q.answer) {
              btn.classList.add('hc-just-correct');
              requestAnimationFrame(() => hcSparkleBurst(btn));
            }
          } else if (origIdx === chosenIndex) {
            btn.classList.add('selected-incorrect');
            if (window._hcJustAnsweredKey === key) {
              btn.classList.add('hc-just-wrong');
            }
            btn.innerHTML = `
              <span class="option-letter"><i class="fa-solid fa-xmark"></i></span>
              <span class="option-text">${formatMathTypography(escapeHTML(optText))}</span>
              <span class="opt-badge-tag incorrect-tag"><i class="fa-solid fa-circle-xmark"></i> Your Choice</span>
            `;
          } else {
            btn.classList.add('other-incorrect');
            btn.innerHTML = `
              <span class="option-letter">${letter}</span>
              <span class="option-text">${formatMathTypography(escapeHTML(optText))}</span>
              <span class="opt-badge-tag dimmed-tag">Incorrect</span>
            `;
          }
        } else {
          btn.innerHTML = `
            <span class="option-letter">${letter}</span>
            <span class="option-text">${formatMathTypography(escapeHTML(optText))}</span>
            <span class="option-key-hint">${keyHintText}</span>
          `;
        }

        btn.onclick = () => selectPracticeAnswer(key, origIdx);
        optionsContainer.appendChild(btn);
      });
    }
    }

    // Solution & Explanation text inside Notes drawer
    const expHeader = document.getElementById('q-explanation-header');
    const expText = document.getElementById('q-explanation-text');
    const isRevealed = Boolean(state.revealedSolutions && state.revealedSolutions[key]);
    const showFullSolution = (chosenIndex !== undefined) || isRevealed;

    if (expHeader) {
      if (showFullSolution) {
        expHeader.innerHTML = `<i class="fa-solid fa-circle-check" style="color: var(--color-success);"></i> Solution & Full Explanation:`;
      } else {
        expHeader.innerHTML = `<i class="fa-solid fa-lightbulb"></i> Guiding Clue & Conceptual Hint:`;
      }
    }

    if (expText) {
      expText.innerHTML = formatMathTypography(getAmbiguousHint(q, showFullSolution));
    }
  }

  // Notes question number badge
  const notesQNum = document.getElementById('notes-q-num');
  if (notesQNum) notesQNum.textContent = q.id;
  
  updateInlineNextButtonLabel();
  subscribeLiveNotesCurrent();
}

function updateInlineNextButtonLabel() {
  const nextBtn = document.getElementById('btn-next-inline');
  if (!nextBtn) return;
  if (state.identificationMode) {
    const questions = getFilteredPracticeQuestions();
    const q = questions && questions[state.currentIndex];
    const inputEl = document.getElementById('identification-answer-input');
    if (q && !isQuestionAnsweredInPool(q) && inputEl && inputEl.value.trim().length > 0) {
      nextBtn.innerHTML = 'Check <i class="fa-solid fa-check"></i>';
      return;
    }
  }
  nextBtn.innerHTML = 'Next <i class="fa-solid fa-arrow-right"></i>';
}

function handleInlineNextClick() {
  if (state.identificationMode) {
    const questions = getFilteredPracticeQuestions();
    const q = questions && questions[state.currentIndex];
    if (q && !isQuestionAnsweredInPool(q)) {
      const inputEl = document.getElementById('identification-answer-input');
      if (inputEl && inputEl.value.trim().length > 0) {
        const key = `${state.currentSubject}_q${q.id}`;
        submitIdentificationAnswer(key, inputEl.value);
        return;
      }
    }
  }
  nextQuestion();
}

/* ==========================================================================
   Ambiguous & Non-Spoiling Practice Hint Generator
   ========================================================================== */

function getAmbiguousHint(q, isAnswered) {
  if (!q) return "Standard engineering principle.";

  if (isAnswered) {
    // When answered or revealed, display the complete solution breakdown
    let raw = q.explanation || "Standard engineering principle.";
    if (q.formula && !raw.includes(q.formula)) {
      raw += `\n\n$$${q.formula}$$`;
    }
    return escapeHTML(raw)
      .replace(/\n/g, '<br>')
      .replace(/•/g, '<span style="color: var(--accent-primary); font-weight: 700;">•</span>');
  }

  // When UNANSWERED: provide an ambiguous conceptual clue without directly giving the answer
  const raw = q.explanation || '';
  const options = q.options || [];
  const ansIdx = (q.answer !== undefined && q.answer >= 0 && q.answer < options.length) ? q.answer : 0;
  const correctOpt = options[ansIdx] || '';

  // 1. Remove "Why Other Choices" section completely to prevent elimination spoilers
  let text = raw.split(/•?\s*Why Other Choices/i)[0].trim();

  // 2. Strip direct answer labels and official key headers
  text = text.replace(/•?\s*Why\s+(?:Choice|Option|Statement)?\s*['"`]?[^'"`:\n]+['"`]?\s*is\s*Correct\s*:\s*/gi, '');
  text = text.replace(/•?\s*Official\s+Exam\s+(?:Valid\s+)?(?:Answer|Key)\s*:[^\n]+(?:\n|$)/gi, '');
  text = text.replace(/\bOption\s+[A-D]\b/gi, 'this choice');
  text = text.replace(/\b[A-D]\.\s*/g, '');
  text = text.replace(/^•\s*/, '');

  // 3. Detect if the remaining text is too short or just a tautological repeat of the correct option
  const cleanedLower = text.replace(/[.,\s]/g, '').toLowerCase();
  const optLower = correctOpt.replace(/[.,\s]/g, '').toLowerCase();
  const isTautology = !text || text.length < 15 || cleanedLower === optLower;

  if (isTautology) {
    const qText = (q.question || '').toLowerCase();
    if (/viscos|fluid|flow|liquid|water|stream|pipe|channel|nozzle|pressure/.test(qText)) {
      text = "Reflect on fluid transport properties, internal shear behavior, and how velocity and pressure gradients govern this condition.";
    } else if (/stress|strain|cylinder|vessel|beam|load|tensil|yield|rupture/.test(qText)) {
      text = "Consider force equilibrium, internal stress distributions across the geometry, or material failure thresholds under load.";
    } else if (/wire|rope|sheave|drum|hoist|cable|strand/.test(qText)) {
      text = "Think about the balance between strand flexibility, bearing wear limits around sheaves, and overall tensile breaking capacity.";
    } else if (/heat|temperat|conduction|convection|radiation|thermal|insulat/.test(qText)) {
      text = "Analyze the thermal gradient, governing transport mechanism (conduction, convection, or radiation), and thermodynamic energy balance.";
    } else if (/transistor|diode|semiconduct|voltage|current|circuit|gate|electron|atom/.test(qText)) {
      text = "Review charge carrier dynamics, p-n junction conduction behavior, or fundamental circuit analysis laws.";
    } else {
      text = "Analyze the problem statement's key physical conditions to determine which fundamental scientific definition or governing theorem directly applies.";
    }
  } else {
    // 4. Mask direct verbatim occurrences of the correct choice text so it doesn't give away the answer
    if (correctOpt && correctOpt.length > 3 && !/all of the above|none of the above|both a and b/i.test(correctOpt)) {
      try {
        const escaped = correctOpt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('\\b' + escaped + '\\b', 'gi');
        text = text.replace(re, '[the governing concept / parameter]');
      } catch (e) {}
    }
  }

  return `<div class="ambiguous-hint-content">` +
    `<div style="line-height: 1.6; color: var(--text-secondary);">` +
    `${escapeHTML(text).replace(/\n/g, '<br>')}` +
    `</div>` +
    `</div>`;
}

function revealCurrentSolution() {
  state.revealedSolutions = state.revealedSolutions || {};
  const questions = getFilteredPracticeQuestions();
  const q = questions[state.currentIndex];
  if (!q) return;
  const key = `${state.currentSubject}_q${q.id}`;
  state.revealedSolutions[key] = true;

  const expHeader = document.getElementById('q-explanation-header');
  if (expHeader) {
    expHeader.innerHTML = `<i class="fa-solid fa-circle-check" style="color: var(--color-success);"></i> Solution & Full Explanation:`;
  }
  const expText = document.getElementById('q-explanation-text');
  if (expText) {
    expText.innerHTML = formatMathTypography(getAmbiguousHint(q, true));
  }
}

let lastAnswerSelectTime = 0;
let lastQuestionChangeTime = 0;

function selectPracticeAnswer(key, optionIdx, opts = {}) {
  stopNarration(false);

  // If already answered, pressing an option button again advances to the Next Question!
  let isAlreadyAnswered = false;
  if (state.practiceFilter === 'weak') {
    isAlreadyAnswered = (state.sessionPoolAnswers[key] !== undefined);
  } else {
    isAlreadyAnswered = (state.userAnswers[key] !== undefined);
  }

  if (isAlreadyAnswered) {
    // Ultra-low 50ms guard against ghost touches while allowing fast spamming
    if (Date.now() - lastAnswerSelectTime < 50) {
      return;
    }
    nextQuestion();
    return;
  }

  // 1-second buffer after changing questions to prevent accidental instant answers
  if (!opts.skipChangeGuard && Date.now() - lastQuestionChangeTime < 1000) {
    return;
  }

  lastAnswerSelectTime = Date.now();

  if (state.practiceFilter === 'weak') {
    state.sessionPoolAnswers[key] = optionIdx;
  } else {
    state.userAnswers[key] = optionIdx;
  }

  const questions = getFilteredPracticeQuestions();
  const q = questions[state.currentIndex];
  const currentQId = q ? q.id : null;

  // Record chronological answer history so Previous / Left Arrow steps back through answered questions
  if (currentQId !== null) {
    if (state.practiceFilter === 'weak') {
      state.sessionPoolAnswerHistory = (state.sessionPoolAnswerHistory || []).filter(id => id !== currentQId);
      state.sessionPoolAnswerHistory.push(currentQId);
    } else {
      if (!state.answerHistory || typeof state.answerHistory !== 'object') state.answerHistory = {};
      const subjHist = Array.isArray(state.answerHistory[state.currentSubject])
        ? state.answerHistory[state.currentSubject].filter(id => id !== currentQId)
        : [];
      subjHist.push(currentQId);
      state.answerHistory[state.currentSubject] = subjHist;
      saveData('jt_answer_history', state.answerHistory);
    }
    if (state.returnToUnansweredIndex === state.currentIndex) {
      state.returnToUnansweredIndex = null;
    }
  }

  saveData('jt_user_answers', state.userAnswers);

  if (q && optionIdx !== q.answer) {
    if (state.weakSessionResolved) {
      state.weakSessionResolved.delete(key);
    }
    recordGroupMistake(key);
  } else if (q && optionIdx === q.answer && state.practiceFilter === 'weak') {
    if (!state.weakSessionResolved) state.weakSessionResolved = new Set();
    state.weakSessionResolved.add(key);
    delete state.groupMistakes[key];
    saveData('jt_group_mistakes_local', state.groupMistakes);
    if (state.firebaseDb) {
      try {
        state.firebaseDb.ref(`group_mistakes/${key}`).remove();
      } catch (e) {
        console.warn("Firebase remove error:", e);
      }
    }
  }

  // Ensure currentIndex stays securely locked on the current question so you can read the explanation
  if (currentQId !== null) {
    const poolNow = getFilteredPracticeQuestions();
    const keepIdx = poolNow.findIndex(item => item.id === currentQId);
    if (keepIdx !== -1) {
      state.currentIndex = keepIdx;
    }
  }

  window._hcJustAnsweredKey = key;
  renderCurrentPracticeQuestion();
  window._hcJustAnsweredKey = null;
  updateStats();
}

function resetCurrentQuestionState() {
  const questions = getFilteredPracticeQuestions();
  const q = questions[state.currentIndex];
  if (!q) return;
  const key = `${state.currentSubject}_q${q.id}`;

  delete state.userAnswers[key];
  delete state.sessionPoolAnswers[key];
  delete state.identificationInputs[key];
  delete state.sessionPoolIdentificationInputs[key];
  delete state.shuffledOptionsMap[key]; // Clear cached jumbled options to reshuffle on reset
  if (state.answerHistory && Array.isArray(state.answerHistory[state.currentSubject])) {
    state.answerHistory[state.currentSubject] = state.answerHistory[state.currentSubject].filter(id => id !== q.id);
    saveData('jt_answer_history', state.answerHistory);
  }
  if (Array.isArray(state.sessionPoolAnswerHistory)) {
    state.sessionPoolAnswerHistory = state.sessionPoolAnswerHistory.filter(id => id !== q.id);
  }
  saveData('jt_user_answers', state.userAnswers);
  saveData('jt_identification_inputs', state.identificationInputs);
  renderCurrentPracticeQuestion();
  updateStats();
}

function getOrderedAnsweredIndices(questions) {
  if (!questions || questions.length === 0) return [];
  const idToIdx = new Map();
  questions.forEach((q, idx) => idToIdx.set(q.id, idx));

  const rawHist = state.practiceFilter === 'weak'
    ? (state.sessionPoolAnswerHistory || [])
    : ((state.answerHistory && state.answerHistory[state.currentSubject]) || []);

  const inHistory = [];
  const seen = new Set();
  for (const id of rawHist) {
    const idx = idToIdx.get(id);
    if (idx !== undefined && !seen.has(idx) && isQuestionAnsweredInPool(questions[idx])) {
      inHistory.push(idx);
      seen.add(idx);
    }
  }

  // Include any previously answered questions (recorded before history tracking) ahead of newer history
  const preHistory = [];
  questions.forEach((q, idx) => {
    if (!seen.has(idx) && isQuestionAnsweredInPool(q)) {
      preHistory.push(idx);
    }
  });

  return [...preHistory, ...inHistory];
}

function nextQuestion() {
  const questions = getFilteredPracticeQuestions();
  if (!questions || questions.length === 0) return;
  if (state.notesOpen) {
    hideNotesSection();
  }

  if (state.randomMode) {
    if (!state.randomSequence || state.randomSequence.length !== questions.length) {
      generateRandomSequence(questions);
    }

    // If user stepped back to review answered questions, jump right back to their unanswered question
    if (
      state.returnToUnansweredIndex !== null &&
      state.returnToUnansweredIndex >= 0 &&
      state.returnToUnansweredIndex < questions.length &&
      state.returnToUnansweredIndex !== state.currentIndex &&
      !isQuestionAnsweredInPool(questions[state.returnToUnansweredIndex])
    ) {
      const targetIdx = state.returnToUnansweredIndex;
      state.returnToUnansweredIndex = null;
      const targetSeqPos = state.randomSequence.indexOf(targetIdx);
      if (targetSeqPos !== -1) state.randomSequencePos = targetSeqPos;
      state.currentIndex = targetIdx;
    } else {
      state.returnToUnansweredIndex = null;

      const curSeqPos = state.randomSequence.indexOf(state.currentIndex);
      if (curSeqPos !== -1) {
        state.randomSequencePos = curSeqPos;
      }

      // 1. Search ahead for the next unanswered question
      let nextPos = -1;
      for (let i = state.randomSequencePos + 1; i < state.randomSequence.length; i++) {
        if (!isQuestionAnsweredInPool(questions[state.randomSequence[i]])) {
          nextPos = i;
          break;
        }
      }

      // 2. If none remain ahead, wrap around to find any unanswered question earlier in the sequence
      if (nextPos === -1) {
        for (let i = 0; i < state.randomSequencePos; i++) {
          if (!isQuestionAnsweredInPool(questions[state.randomSequence[i]])) {
            nextPos = i;
            break;
          }
        }
      }

      if (nextPos !== -1) {
        state.randomSequencePos = nextPos;
        state.currentIndex = state.randomSequence[state.randomSequencePos];
      } else {
        // All questions in the pool are answered: step forward cleanly through answered order
        const answeredIndices = getOrderedAnsweredIndices(questions);
        const posInAnswered = answeredIndices.indexOf(state.currentIndex);
        if (posInAnswered !== -1 && posInAnswered < answeredIndices.length - 1) {
          state.currentIndex = answeredIndices[posInAnswered + 1];
          const sp = state.randomSequence.indexOf(state.currentIndex);
          if (sp !== -1) state.randomSequencePos = sp;
        } else if (state.randomSequencePos < state.randomSequence.length - 1) {
          state.randomSequencePos++;
          state.currentIndex = state.randomSequence[state.randomSequencePos];
        } else {
          hcTriggerCardRubberBand('left');
          return;
        }
      }
    }
  } else if (state.currentIndex < questions.length - 1) {
    state.currentIndex++;
  } else {
    // Reached the end of sequential questions — rubber band past edge
    hcTriggerCardRubberBand('left');
    return;
  }
  lastQuestionChangeTime = Date.now();
  saveCurrentIndex();
  renderCurrentPracticeQuestion();
  hcAnimateQuizCardEnter('next');
  scrollToTopInstant();
  if (state.narrationActive) {
    narrateCurrentPracticeQuestion();
  }
}

function prevQuestion() {
  dismissPoolResetPrompt();
  const questions = getFilteredPracticeQuestions();
  if (!questions || questions.length === 0) return;
  if (state.notesOpen) {
    hideNotesSection();
  }

  if (state.randomMode) {
    if (!state.randomSequence || state.randomSequence.length !== questions.length) {
      generateRandomSequence(questions);
    }

    const answeredIndices = getOrderedAnsweredIndices(questions);
    const curIsAnswered = isQuestionAnsweredInPool(questions[state.currentIndex]);

    if (answeredIndices.length > 0) {
      if (!curIsAnswered) {
        // Remember this unanswered question so Next brings you right back to it
        state.returnToUnansweredIndex = state.currentIndex;
        state.currentIndex = answeredIndices[answeredIndices.length - 1];
      } else {
        const posInAnswered = answeredIndices.indexOf(state.currentIndex);
        if (posInAnswered > 0) {
          state.currentIndex = answeredIndices[posInAnswered - 1];
        } else {
          // Already at the oldest previously answered question
          hcTriggerCardRubberBand('right');
          return;
        }
      }
      const sp = state.randomSequence.indexOf(state.currentIndex);
      if (sp !== -1) state.randomSequencePos = sp;
    } else if (state.randomSequencePos > 0) {
      state.randomSequencePos--;
      state.currentIndex = state.randomSequence[state.randomSequencePos];
    } else {
      hcTriggerCardRubberBand('right');
      return;
    }
  } else if (state.currentIndex > 0) {
    state.currentIndex--;
  } else {
    hcTriggerCardRubberBand('right');
    return;
  }
  lastQuestionChangeTime = Date.now();
  stopNarration(false);
  saveCurrentIndex();
  renderCurrentPracticeQuestion();
  hcAnimateQuizCardEnter('prev');
  scrollToTopInstant();
}

/* ==========================================================================
   Togglable Per-Question Hints & Solution Section (Manual Scroll)
   ========================================================================== */

function hideNotesSection(e) {
  if (e && e.stopPropagation) {
    e.stopPropagation();
  }
  if (e && e.preventDefault) {
    e.preventDefault();
  }
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  // Prevent accidental dismissal if text was deliberately selected
  if (window.getSelection && window.getSelection().toString().trim().length > 0) {
    return;
  }

  state.notesOpen = false;
  document.body.classList.remove('hints-open');
  const container = document.getElementById('notes-section-container');
  const btn = document.getElementById('toggle-notes-btn');
  const wrapper = btn ? btn.closest('.notes-toggle-wrapper') : null;

  if (container) container.classList.add('hidden');
  if (wrapper) wrapper.classList.remove('hidden-toggle');
  if (btn) {
    btn.classList.remove('active');
    btn.innerHTML = `<i class="fa-solid fa-lightbulb"></i> Show Hint <span id="notes-count-badge" style="display:none;"></span><i class="fa-solid fa-chevron-down" id="toggle-notes-chevron"></i>`;
  }

  // Preserve Zen Mode: ensure ribbon and top bar stay strictly hidden
  if (typeof executeZenMode === 'function') {
    executeZenMode();
  }

  // Suppress scroll-triggered ribbon reveal while returning to top
  suppressRibbonOnScroll = true;
  window.scrollTo({ top: 0, behavior: 'instant' });
  setTimeout(() => {
    suppressRibbonOnScroll = false;
  }, 250);

  if (typeof updateScrollLock === 'function') updateScrollLock();
}

function toggleNotesSection(e) {
  if (e && e.stopPropagation) {
    e.stopPropagation();
  }
  state.notesOpen = !state.notesOpen;
  const container = document.getElementById('notes-section-container');
  const btn = document.getElementById('toggle-notes-btn');
  const wrapper = btn ? btn.closest('.notes-toggle-wrapper') : null;

  if (!container || !btn) return;

  if (state.notesOpen) {
    document.body.classList.add('hints-open');
    container.classList.remove('hidden', 'hc-mask-open');
    void container.offsetWidth;
    container.classList.add('hc-mask-open');
    if (wrapper) wrapper.classList.add('hidden-toggle');
    subscribeLiveNotesCurrent();
    if (typeof updateScrollLock === 'function') updateScrollLock();

    // Immediately and unconditionally hide bottom ribbon into Zen Mode
    if (typeof executeZenMode === 'function') {
      executeZenMode();
    }

    // Auto roll down smoothly to reveal hint and solution in full view
    requestAnimationFrame(() => {
      setTimeout(() => {
        container.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 50);
    });
  } else {
    hideNotesSection();
  }
}

function getLiveNotesCount() {
  const questions = getFilteredPracticeQuestions();
  if (!questions || !questions[state.currentIndex]) return 0;
  const qId = questions[state.currentIndex].id;
  const key = `${state.currentSubject}_q${qId}`;
  return (state.liveNotes[key] || []).length;
}

function subscribeLiveNotesCurrent() {
  const questions = getFilteredPracticeQuestions();
  if (!questions || !questions[state.currentIndex]) return;
  const qId = questions[state.currentIndex].id;
  const key = `${state.currentSubject}_q${qId}`;

  const localList = state.liveNotes[key] || [];
  renderLiveNotesUI(localList);

  if (state.firebaseDb) {
    try {
      if (state.activeLiveListenerRef) {
        state.activeLiveListenerRef.off();
      }

      const ref = state.firebaseDb.ref(`live_notes/${key}`);
      state.activeLiveListenerRef = ref;

      ref.on('value', snapshot => {
        const data = snapshot.val();
        let notesList = [];
        if (data && typeof data === 'object') {
          Object.keys(data).forEach(fbKey => {
            notesList.push({
              ...data[fbKey],
              firebaseKey: fbKey
            });
          });
          notesList.reverse();
        }
        state.liveNotes[key] = notesList;
        saveData('jt_live_notes_local', state.liveNotes);
        renderLiveNotesUI(notesList);
      }, err => {
        console.warn('Firebase notes sync error:', err);
      });
    } catch (e) {
      console.warn('Notes sync exception:', e);
    }
  }
}

function renderLiveNotesUI(notesList) {
  const badge = document.getElementById('notes-count-badge');
  if (badge) badge.textContent = notesList ? notesList.length : 0;

  const container = document.getElementById('live-notes-container');
  if (!container) return;
  container.innerHTML = '';

  const questions = getFilteredPracticeQuestions();
  if (!questions || !questions[state.currentIndex]) return;
  const qId = questions[state.currentIndex].id;

  if (!notesList || notesList.length === 0) {
    container.innerHTML = '';
    return;
  }

  notesList.forEach((item, index) => {
    const div = document.createElement('div');
    div.className = 'comment-item';
    div.innerHTML = `
      <div class="comment-meta">
        <span class="comment-author"><i class="fa-solid fa-user-graduate"></i> ${escapeHTML(item.name || 'Anonymous')}</span>
        <div class="comment-right-meta">
          <span class="comment-date">${escapeHTML(item.date || '')}</span>
          <button class="delete-note-btn" onclick="deleteNote(${index}, '${item.firebaseKey || ''}')" title="Delete note">
            <i class="fa-solid fa-trash-can"></i> Delete
          </button>
        </div>
      </div>
      <div class="comment-body">${escapeHTML(item.text || '')}</div>
    `;
    container.appendChild(div);
  });
}

function postLiveSharedNote() {
  const questions = getFilteredPracticeQuestions();
  if (!questions[state.currentIndex]) return;
  const qId = questions[state.currentIndex].id;
  const key = `${state.currentSubject}_q${qId}`;

  const nameInput = document.getElementById('live-name-input');
  const textInput = document.getElementById('live-text-input');

  const name = (nameInput && nameInput.value.trim()) ? nameInput.value.trim() : 'Anonymous';
  const text = textInput ? textInput.value.trim() : '';

  if (!text) {
    showCustomAlert({
      title: 'Empty Note',
      subtitle: 'Content required',
      iconBg: 'rgba(245, 158, 11, 0.15)',
      iconColor: 'var(--color-warning)',
      htmlContent: `<p style="margin:0; font-size:0.85rem; color:var(--text-secondary); line-height:1.45;">Please write a study note, formula tip, or explanation before submitting.</p>`,
      okText: 'Got it'
    });
    return;
  }

  const newNote = {
    id: Date.now(),
    name: name,
    text: text,
    date: new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };

  if (!state.liveNotes[key]) state.liveNotes[key] = [];
  state.liveNotes[key].unshift(newNote);
  saveData('jt_live_notes_local', state.liveNotes);

  if (state.firebaseDb) {
    try {
      const pushRef = state.firebaseDb.ref(`live_notes/${key}`).push();
      pushRef.set({
        ...newNote,
        firebaseKey: pushRef.key
      });
    } catch (e) {
      console.error('Firebase push error:', e);
    }
  }

  if (textInput) textInput.value = '';
  renderLiveNotesUI(state.liveNotes[key]);
}

async function deleteNote(noteIndex, firebaseKey) {
  const questions = getFilteredPracticeQuestions();
  if (!questions[state.currentIndex]) return;
  const qId = questions[state.currentIndex].id;
  const key = `${state.currentSubject}_q${qId}`;

  const confirmed = await showCustomConfirm({
    title: 'Delete Note?',
    subtitle: 'This cannot be undone',
    iconBg: 'rgba(239, 68, 68, 0.15)',
    iconColor: 'var(--color-error)',
    iconSvg: `
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 6h18m-2 0v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6m3 0V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
      </svg>
    `,
    htmlContent: '<p style="margin:0; font-size:0.85rem; color:var(--text-secondary);">Are you sure you want to permanently delete this note?</p>',
    confirmText: 'Delete',
    cancelText: 'Cancel',
    confirmClass: 'btn-modal-danger'
  });
  if (!confirmed) return;

  if (state.liveNotes[key] && state.liveNotes[key][noteIndex]) {
    const deletedItem = state.liveNotes[key].splice(noteIndex, 1)[0];

    const fbKey = firebaseKey || (deletedItem ? deletedItem.firebaseKey : null);
    if (fbKey && state.firebaseDb) {
      try {
        state.firebaseDb.ref(`live_notes/${key}/${fbKey}`).remove();
      } catch (e) {
        console.error("Firebase note deletion error:", e);
      }
    }

    saveData('jt_live_notes_local', state.liveNotes);
    renderLiveNotesUI(state.liveNotes[key]);
  }
}

/* ==========================================================================
   All Questions / Flashcard View
   ========================================================================== */

function filterAllQuestions() {
  const searchInput = document.getElementById('search-all-input');
  const searchVal = searchInput ? searchInput.value.toLowerCase() : '';

  const filterSelect = document.getElementById('filter-status-select');
  const filterStatus = filterSelect ? filterSelect.value : 'all';

  const container = document.getElementById('all-questions-list');
  if (!container) return;
  container.innerHTML = '';

  let questions = [...getActiveQuestions()];

  if (filterStatus === 'weak') {
    questions.sort((a, b) => {
      const keyA = `${state.currentSubject}_q${a.id}`;
      const keyB = `${state.currentSubject}_q${b.id}`;
      return (state.groupMistakes[keyB] || 0) - (state.groupMistakes[keyA] || 0);
    });
  } else {
    // Explicitly sort from Problem #1 going up!
    questions.sort((a, b) => a.id - b.id);
  }

  let count = 0;

  questions.forEach(q => {
    const key = `${state.currentSubject}_q${q.id}`;
    const userAnswer = state.userAnswers[key];
    const isAnswered = userAnswer !== undefined;
    const isCorrect = isAnswered && userAnswer === q.answer;
    const isIncorrect = isAnswered && userAnswer !== q.answer;
    const mistakeCount = state.groupMistakes[key] || 0;

        if (filterStatus === 'correct' && !isCorrect) return;
    if (filterStatus === 'incorrect' && !isIncorrect) return;
    if (filterStatus === 'weak' && mistakeCount === 0) return;

    if (searchVal) {
      const hay = `${q.id} ${q.question || ''} ${(q.options || []).join(' ')} ${q.explanation || ''}`;
      if (!hcForgivingMatch(hay, searchVal)) return;
    }

    count++;

    const item = document.createElement('div');
    item.className = 'question-list-item';
    
    let optionsHtml = '';
    if (q.options && Array.isArray(q.options)) {
      q.options.forEach((opt, idx) => {
        const isCorrectOpt = idx === q.answer;
        optionsHtml += `<div class="item-opt ${isCorrectOpt ? 'correct-opt' : ''}">${String.fromCharCode(65 + idx)}. ${formatMathTypography(escapeHTML(cleanOptionText(opt)))}</div>`;
      });
    }

    item.innerHTML = `
      <div class="item-q-text"><span class="item-num">${q.id}.)</span> ${formatMathTypography(escapeHTML(q.question || ''))}</div>
      ${q.image ? `<div class="question-image-container"><img src="${escapeHTML(q.image)}" alt="Quiz Diagram" class="quiz-question-img"></div>` : ''}
      <div class="item-options" style="display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 0.5rem 0.75rem !important;">${optionsHtml}</div>
      <div class="explanation-box" style="margin: 0; padding: 0.85rem;">
        <div class="explanation-header"><i class="fa-solid fa-lightbulb"></i> Hint & Concept:</div>
        <div class="explanation-text">${formatMathTypography(escapeHTML(q.explanation || 'Standard engineering principle.').replace(/\n/g, '<br>'))}</div>
      </div>
    `;

    container.appendChild(item);
  });

  if (count === 0) {
    const hasSearch = Boolean(searchVal && searchVal.trim());
    const hasFilter = filterStatus && filterStatus !== 'all';
    container.innerHTML = `
      <div class="hc-empty-state-card">
        <i class="fa-solid fa-magnifying-glass"></i>
        <h3>No matching questions found</h3>
        <p>${hasSearch ? `Nothing matched "${escapeHTML(searchVal.trim())}"${hasFilter ? ' under the current status filter' : ''}. Try fewer words or clear filters below.` : 'No questions match the selected status filter yet.'}</p>
        ${(hasSearch || hasFilter) ? `<button type="button" class="hc-empty-state-btn" onclick="hcClearAllQuestionsFilters()">Reset Search &amp; Filter</button>` : ''}
      </div>
    `;
  }

  const badge = document.getElementById('search-count-badge');
  if (badge) badge.textContent = `Showing ${count} of ${questions.length} problems`;
}

/* ==========================================================================
   Analytics & Global Stats
   ========================================================================== */

function updateStats() {
  const questions = getActiveQuestions();
  const total = questions.length;
  let correct = 0;
  let incorrect = 0;

  questions.forEach(q => {
    const key = `${state.currentSubject}_q${q.id}`;

    const ans = state.userAnswers[key];
    if (ans !== undefined) {
      if (ans === q.answer) correct++;
      else incorrect++;
    }
  });

  const answeredTotal = correct + incorrect;
  const accuracy = answeredTotal > 0 ? Math.round((correct / answeredTotal) * 100) : 0;

  const statTotal = document.getElementById('stat-total');
  if (statTotal) statTotal.textContent = total;

  const statCorrect = document.getElementById('stat-correct');
  if (statCorrect) hcSetOdometer(statCorrect, correct);

  const statIncorrect = document.getElementById('stat-incorrect');
  if (statIncorrect) hcSetOdometer(statIncorrect, incorrect);

  const statAccuracy = document.getElementById('stat-accuracy');
  if (statAccuracy) statAccuracy.textContent = `${accuracy}%`;
}

function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>'"]/g, 
    tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
  );
}

function formatMathTypography(str) {
  if (str === null || str === undefined) return '';
  let s = String(str);

  const mathTokens = [];

  // Decode all HTML entities in text before any math processing.
  // This is critical: escapeHTML() is called before formatMathTypography(),
  // which converts ' -> &#39;, < -> &lt;, > -> &gt;, etc.
  // We must decode them BEFORE the $...$ regex runs, so KaTeX receives clean LaTeX.
  function decodeHTMLEntities(t) {
    if (typeof document !== 'undefined') {
      const el = document.createElement('textarea');
      el.innerHTML = t;
      return el.value;
    }
    return t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
  }

  // Decode entities on the whole string FIRST, before any regex matching
  s = decodeHTMLEntities(s);

  // Auto-heal accidental unescaped LaTeX collapse (e.g. muextA -> \mu\text{A})
  s = s.replace(/([0-9]+(?:\.[0-9]+)?)\s*muext\{?A\}?/g, '$$$1\\ \\mu\\text{A}$$');

  // Auto-promote standalone slash fractions to KaTeX stacked fraction bars:
  // e.g. "1/V" -> "$\frac{1}{V}$", "50/3 Hz" -> "$\frac{50}{3}\text{ Hz}$"
  s = s.replace(/^([0-9]+|[a-zA-Z])\/([0-9]+|[a-zA-Z])$/, '$\\frac{$1}{$2}$');
  s = s.replace(/^([0-9]+)\/([0-9]+)\s+([A-Za-zΩ]+)$/, '$\\frac{$1}{$2}\\text{ $3}$');

  // Auto-convert common raw ASCII/Unicode physics and engineering formulas into KaTeX:
  s = s.replace(/\(\s*α\s*=\s*k\s*\/\s*\(\s*ρ\s*c_?p\s*\)\s*\)/gi, '$\\left(\\alpha = \\frac{k}{\\rho c_p}\\right)$');
  s = s.replace(/α\s*=\s*k\s*\/\s*\(\s*ρ\s*c_?p\s*\)/gi, '$\\alpha = \\frac{k}{\\rho c_p}$');
  s = s.replace(/\(\s*Pr\s*=\s*ν\s*\/\s*α\s*=\s*μ\s*c_?p\s*\/\s*k\s*\)/gi, '$\\left(\\text{Pr} = \\frac{\\nu}{\\alpha} = \\frac{\\mu c_p}{k}\\right)$');

  // Helper to safely render KaTeX
  function renderKaTeX(tex, isDisplay) {
    if (typeof katex !== 'undefined' && typeof katex.renderToString === 'function') {
      try {
        let cleanTex = tex.trim().replace(/<br\s*\/?>/gi, ' ');
        // Heal accidental form-feed whitespace or missing backslash on \frac:
        cleanTex = cleanTex.replace(/[\x0c\f]rac/g, '\\frac');
        cleanTex = cleanTex.replace(/\\+rac\b/g, '\\frac');
        cleanTex = cleanTex.replace(/\\{2,}frac\b/g, '\\frac');
        cleanTex = cleanTex.replace(/(?<![a-zA-Z\\])rac\{/g, '\\frac{');
        cleanTex = cleanTex.replace(/(?<![a-zA-Z\\])rac\s*([0-9a-zA-Z])\s*([0-9a-zA-Z])/g, '\\frac{$1}{$2}');
        // Prioritize stacked fraction bar over plain slash:
        cleanTex = cleanTex.replace(/^([0-9a-zA-Z\_{}]+)\s*\/\s*([0-9a-zA-Z\_{}]+)$/, '\\frac{$1}{$2}');
        cleanTex = cleanTex.replace(/=\s*([0-9a-zA-Z\_{}]+)\s*\/\s*([0-9a-zA-Z\_{}]+)$/, '= \\frac{$1}{$2}');
        return katex.renderToString(cleanTex, {
          displayMode: isDisplay,
          throwOnError: false
        });
      } catch (err) {
        console.warn('KaTeX render error:', err);
      }
    }
    return isDisplay ? `<div class="katex-fallback">${tex}</div>` : `<span class="katex-fallback">${tex}</span>`;
  }

  // 1. Extract and protect Display Math: $$...$$
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (match, tex) => {
    const token = `@@KATEX_DISP_${mathTokens.length}@@`;
    mathTokens.push({ token, html: renderKaTeX(tex, true) });
    return token;
  });

  // 2. Extract and protect Inline Math: $...$
  s = s.replace(/\$([^$\n]+?)\$/g, (match, tex) => {
    const token = `@@KATEX_INL_${mathTokens.length}@@`;
    mathTokens.push({ token, html: renderKaTeX(tex, false) });
    return token;
  });

  // 3. Fallback typography for text outside of KaTeX:
  // Scientific notation and carets: 10^-3 -> 10<sup>-3</sup>, 10^6 -> 10<sup>6</sup>
  s = s.replace(/(\b10)\^(-?\d+)/g, '$1<sup>$2</sup>');

  // Inverse trigonometric functions: tan^-1, sin^-1, cos^-1
  s = s.replace(/\b(sin|cos|tan|cot|sec|csc)\^(-1|-1)\b/g, '$1<sup>-1</sup>');

  // Units and variables with exponents: m^2 -> m<sup>2</sup>, cm^3 -> cm<sup>3</sup>, ft^2, (Ri)^2
  s = s.replace(/([a-zA-Z\)])\^([+-]?\d+)/g, '$1<sup>$2</sup>');

  // Electrical and mechanical theta angles: θ_e -> θ<sub>e</sub>, θ_m -> θ<sub>m</sub>
  s = s.replace(/θ_e\b/g, 'θ<sub>e</sub>');
  s = s.replace(/θ_m\b/g, 'θ<sub>m</sub>');
  s = s.replace(/θ_([a-zA-Z0-9]+)\b/g, 'θ<sub>$1</sub>');

  // Greek variables with subscripts: e.g. δ_max, η_max, etc.
  s = s.replace(/([θδγηλωΩ])_([A-Za-z0-9]+)\b/g, '$1<sub>$2</sub>');

  // Latin variables with subscripts: e.g. V_CE, I_B, I_C, R_1, T_2, E_ph, X_s, R_a, V_t, I_a, etc.
  s = s.replace(/\b([A-Za-z]{1,4})_([A-Za-z0-9]{1,4})\b/g, '$1<sub>$2</sub>');

  // Multiplication asterisk between spaces -> middle dot: " * " -> " · "
  s = s.replace(/(\s)\*(\s)/g, '$1·$2');

  // 4. Restore rendered KaTeX math tokens
  mathTokens.forEach(item => {
    s = s.replace(item.token, item.html);
  });

  return s;
}

/* ==========================================================================
   Printable PDF Export - 2 Columns, 0.05" Margins, Simple Heading, Multiple Choice, Randomized
   ========================================================================== */
function downloadSubjectPdf() {
  const info = getActiveSubjectInfo();
  if (!info || !info.questions || info.questions.length === 0) {
    showToast('No questions found for the current subject.');
    return;
  }

  // Clone array and randomize questions on every PDF save
  const shuffledQuestions = [...info.questions];
  for (let i = shuffledQuestions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledQuestions[i], shuffledQuestions[j]] = [shuffledQuestions[j], shuffledQuestions[i]];
  }

  const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

  let questionsHtml = '';
  shuffledQuestions.forEach((q, idx) => {
    let optionsHtml = '';
    if (q.options && q.options.length > 0) {
      optionsHtml = q.options.map((opt, oIdx) => {
        const letter = optionLetters[oIdx] || String.fromCharCode(65 + oIdx);
        return `<div class="pdf-opt"><span class="pdf-opt-label">${letter}.</span> <span class="pdf-opt-text">${formatMathTypography(escapeHTML(cleanOptionText(opt)))}</span></div>`;
      }).join('');
    }

    questionsHtml += `
      <div class="pdf-q-item">
        <div class="pdf-q-text"><strong>${idx + 1}.</strong> ${formatMathTypography(escapeHTML(q.question))}</div>
        <div class="pdf-q-options">${optionsHtml}</div>
      </div>
    `;
  });

  const printDocumentHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHTML(info.title)} - Reviewer Exam</title>
  <style>
    @page {
      size: letter portrait;
      margin: 0.05in;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      margin: 0;
      padding: 0.05in;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 8.5pt;
      line-height: 1.18;
      color: #000;
      background: #fff;
    }
    .pdf-header {
      border-bottom: 1.5px solid #000;
      padding-bottom: 2px;
      margin-bottom: 4px;
    }
    .pdf-header-top {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    .pdf-title {
      font-size: 11pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.2px;
      margin: 0;
    }
    .pdf-meta {
      font-size: 7.5pt;
      color: #333;
    }
    .pdf-student-info {
      display: flex;
      justify-content: space-between;
      font-size: 7.5pt;
      margin-top: 3px;
      padding-top: 2px;
      border-top: 0.5px dashed #666;
    }
    .pdf-info-line {
      display: inline-block;
      min-width: 130px;
      border-bottom: 0.5px solid #000;
    }
    .pdf-columns {
      column-count: 2;
      column-gap: 0.15in;
      column-rule: 0.5px solid #ccc;
    }
    .pdf-q-item {
      break-inside: avoid;
      page-break-inside: avoid;
      margin-bottom: 4.5px;
      padding-bottom: 2px;
    }
    .pdf-q-text {
      font-size: 8.2pt;
      font-weight: 500;
      margin-bottom: 1.5px;
      text-align: left;
    }
    .pdf-q-text strong {
      font-weight: 700;
    }
    .pdf-q-options {
      margin-left: 0.35rem;
      display: grid;
      grid-template-columns: 1fr;
      gap: 1px;
    }
    .pdf-opt {
      font-size: 7.8pt;
      display: flex;
      align-items: baseline;
      gap: 0.25rem;
    }
    .pdf-opt-label {
      font-weight: 700;
      min-width: 14px;
    }
    .pdf-opt-text {
      flex: 1;
    }
    @media screen {
      body {
        max-width: 8.5in;
        margin: 20px auto;
        box-shadow: 0 0 10px rgba(0,0,0,0.2);
        padding: 0.3in;
      }
    }
  </style>
</head>
<body>
  <header class="pdf-header">
    <div class="pdf-header-top">
      <h1 class="pdf-title">${escapeHTML(info.title)}</h1>
      <span class="pdf-meta">${shuffledQuestions.length} Questions • Multiple Choice • ${dateStr}</span>
    </div>
    <div class="pdf-student-info">
      <span>Name: <span class="pdf-info-line"></span></span>
      <span>Date: <span class="pdf-info-line"></span></span>
      <span>Score: <span class="pdf-info-line" style="min-width: 60px;"></span> / ${shuffledQuestions.length}</span>
    </div>
  </header>
  <main class="pdf-columns">
    ${questionsHtml}
  </main>
  <script>
    window.addEventListener('load', () => {
      setTimeout(() => {
        window.print();
      }, 250);
    });
  <\/script>
</body>
</html>`;

  // Open in an isolated print window and trigger native print / save as PDF
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showToast('Please allow popups to open the printable PDF window.');
    return;
  }
  printWindow.document.open();
  printWindow.document.write(printDocumentHtml);
  printWindow.document.close();
}



/* ==========================================================================
   Voice Narration & Text-To-Speech (TTS) Engine
   Provides seamless narration of questions and sequential choices.
   Supports auto-narration when navigating Next/Prev and instant manual trigger.
   ========================================================================== */

let narrationUtterance = null;
let speechDebounceTimer = null;
let cachedVoice = null;

function getBestVoice() {
  if (cachedVoice) return cachedVoice;
  if (!('speechSynthesis' in window)) return null;

  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const preferred = [
    'Samantha',
    'Karen',
    'Daniel',
    'Google US English',
    'Google UK English Female',
    'Microsoft Zira',
    'Microsoft Jenny',
    'Microsoft David'
  ];

  for (const name of preferred) {
    const v = voices.find(voice => voice.name && voice.name.includes(name));
    if (v) {
      cachedVoice = v;
      return v;
    }
  }

  cachedVoice = voices.find(v => v.lang === 'en-US') ||
                voices.find(v => v.lang && v.lang.startsWith('en')) ||
                voices[0];
  return cachedVoice;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoice = null;
    getBestVoice();
  };
}

function prepareTextForSpeech(text) {
  if (!text) return '';
  let s = cleanOptionText(String(text));

  // Replace blanks (e.g. ______ or ___ or __________) with "blank"
  s = s.replace(/_{2,}/g, ' blank ');

  // Strip HTML tags if any
  s = s.replace(/<[^>]*>/g, ' ');

  // Clean LaTeX expressions for natural speech synthesis
  s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 over $2');
  s = s.replace(/\\sqrt\{([^}]+)\}/g, 'square root of $1');
  s = s.replace(/\\left|\\right/g, '');
  s = s.replace(/\\sin\b/g, ' sine ');
  s = s.replace(/\\cos\b/g, ' cosine ');
  s = s.replace(/\\tan\b/g, ' tangent ');
  s = s.replace(/\\cdot|\\times/g, ' times ');
  s = s.replace(/\\pi\b/g, ' pi ');
  s = s.replace(/\\beta\b/g, ' beta ');
  s = s.replace(/\\alpha\b/g, ' alpha ');
  s = s.replace(/\\text\{([^}]+)\}/g, '$1');
  s = s.replace(/\$+/g, ' ');

  // Symbols and Greek letters
    s = s.replace(/θ[ₑe]|θ_e\b/g, 'theta electrical');
  s = s.replace(/θ[ₘm]|θ_m\b/g, 'theta mechanical');
  s = s.replace(/σ_h\b/g, 'sigma h');
  s = s.replace(/σ_L\b/g, 'sigma L');
  s = s.replace(/σ\b/g, 'sigma');
  s = s.replace(/τ\b/g, 'tau');
  s = s.replace(/π\b/g, 'pi');
  s = s.replace(/ΔT\b/g, 'delta T');
  s = s.replace(/Δ\b/g, 'delta');
  s = s.replace(/μ\b/g, 'micro');
  s = s.replace(/Ω\b/g, 'ohms');
  s = s.replace(/kΩ\b/g, 'kilo ohms');
  s = s.replace(/MΩ\b/g, 'mega ohms');
  s = s.replace(/μF\b/g, 'micro farads');
  s = s.replace(/pF\b/g, 'pico farads');
  s = s.replace(/°C\b/g, 'degrees Celsius');
  s = s.replace(/°F\b/g, 'degrees Fahrenheit');
  s = s.replace(/°\b/g, ' degrees ');
  s = s.replace(/kg\/cm²|kg\/cm\^2/gi, 'kilograms per square centimeter');
  s = s.replace(/kg\/m³|kg\/m\^3/gi, 'kilograms per cubic meter');
  s = s.replace(/N\/m²|N\/m\^2/gi, 'Newtons per square meter');
  s = s.replace(/lb\/in²|lb\/in\^2/gi, 'pounds per square inch');
  s = s.replace(/in\.\/ft|in\/ft/gi, 'inches per foot');
  s = s.replace(/\b([a-zA-Z]+)\/([a-zA-Z]+)\b/g, '$1 per $2');
  s = s.replace(/\bpsi\b/gi, 'P S I');
  s = s.replace(/\brpm\b/gi, 'R P M');
  s = s.replace(/\bRe\b/g, 'Reynolds number');
  s = s.replace(/\bBJT\b/g, 'B J T');
  s = s.replace(/\bFET\b/g, 'FET');
  s = s.replace(/\bLED\b/g, 'L E D');
  s = s.replace(/V_CC\b/g, 'V C C');
  s = s.replace(/V_BE\b/g, 'V B E');
  s = s.replace(/V_CE\b/g, 'V C E');
  s = s.replace(/I_B\b/g, 'I B');
  s = s.replace(/I_C\b/g, 'I C');
  s = s.replace(/I_E\b/g, 'I E');
  s = s.replace(/R_B\b/g, 'R B');
  s = s.replace(/R_C\b/g, 'R C');
  s = s.replace(/R_E\b/g, 'R E');

  // Math operators
  s = s.replace(/×/g, ' times ');
  s = s.replace(/÷/g, ' divided by ');
  s = s.replace(/\^2\b/g, ' squared');
  s = s.replace(/\^3\b/g, ' cubed');

  // Collapse whitespace
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function unlockIosAudio() {
  if (typeof window === 'undefined') return;
  try {
    if ('speechSynthesis' in window && window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!window._appAudioContext) {
        window._appAudioContext = new AudioCtx();
      }
      if (window._appAudioContext.state === 'suspended') {
        window._appAudioContext.resume();
      }
    }
  } catch (e) {
    // Ignore unlock errors
  }
}

if (typeof window !== 'undefined') {
  document.addEventListener('touchstart', unlockIosAudio, { passive: true, once: true });
  document.addEventListener('click', unlockIosAudio, { passive: true, once: true });
}

function stopNarration(disableAuto = false) {
  if (disableAuto) {
    state.narrationActive = false;
  }
  if (speechDebounceTimer) {
    clearTimeout(speechDebounceTimer);
    speechDebounceTimer = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  state.isSpeaking = false;
  clearOptionSpeechHighlights();
  updateNarrationUI();
}

let hasShownIosSilentHint = false;

function toggleNarration() {
  if (!('speechSynthesis' in window)) {
    alert("Speech Synthesis (text-to-speech) is not supported in this browser.");
    return;
  }

  unlockIosAudio();

  if (state.isSpeaking) {
    // If speaking, clicking stops speech and turns OFF auto-narration
    stopNarration(true);
  } else if (state.narrationActive) {
    // If auto-narration was on and idle, turn it OFF
    stopNarration(true);
  } else {
    // Turn ON auto-narration and immediately narrate current question + choices
    state.narrationActive = true;

    // Show friendly one-time tip for iPhone users whose physical silent switch might be on
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    if (isIos && !hasShownIosSilentHint) {
      hasShownIosSilentHint = true;
      console.log("iOS detected: ensure side silent switch is off and volume is up.");
    }

    narrateCurrentPracticeQuestion(true);
  }
}

function narrateCurrentPracticeQuestion() {
  if (!('speechSynthesis' in window)) return;

  if (speechDebounceTimer) {
    clearTimeout(speechDebounceTimer);
    speechDebounceTimer = null;
  }
  window.speechSynthesis.cancel();
  state.isSpeaking = false;
  clearOptionSpeechHighlights();
  updateNarrationUI();

  const questions = getFilteredPracticeQuestions();
  if (!questions || questions.length === 0) return;
  const q = questions[state.currentIndex];
  if (!q) return;

  const key = `${state.currentSubject}_q${q.id}`;
  const shuffledOpts = getShuffledOptionsForQuestion(key, q);

  const cleanQ = prepareTextForSpeech(q.question || '');
  // Directly read the question (no 'Problem #' prefix)
  const qSpoken = cleanQ;

  // Track start positions of each option for boundary tracking
  const optPositions = [];
  // Solid pause after reading question before starting choices
  let script = cleanQ + '. ... ... ';

  // In Identification Mode, only narrate the question so choices are not spoiled
  if (!state.identificationMode) {
    if (shuffledOpts && Array.isArray(shuffledOpts) && shuffledOpts.length > 0) {
      shuffledOpts.forEach((optObj, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const cleanOpt = prepareTextForSpeech(optObj.text || '');
        const startPos = script.length;
        optPositions.push({ letter, startPos });
        // Distinct pause between letter and text, plus a solid half-second pause after each choice
        script += `${letter}. ... ${cleanOpt}. ... ... `;
      });
    } else if (Array.isArray(q.options)) {
      q.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const cleanOpt = prepareTextForSpeech(opt || '');
        const startPos = script.length;
        optPositions.push({ letter, startPos });
        script += `${letter}. ... ${cleanOpt}. ... ... `;
      });
    }
  }

  const fullScript = script;

  const doSpeak = () => {
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }

      narrationUtterance = new SpeechSynthesisUtterance(fullScript);
      narrationUtterance.lang = 'en-US';
      narrationUtterance.rate = 1.1; // Crisp, brisk reading speed (1.1x)
      narrationUtterance.pitch = 1.0;

      const voice = getBestVoice();
      if (voice) {
        narrationUtterance.voice = voice;
      }

      narrationUtterance.onstart = () => {
        state.isSpeaking = true;
        updateNarrationUI();
      };

      narrationUtterance.onend = () => {
        state.isSpeaking = false;
        clearOptionSpeechHighlights();
        updateNarrationUI();
      };

      narrationUtterance.onerror = (e) => {
        state.isSpeaking = false;
        clearOptionSpeechHighlights();
        updateNarrationUI();
      };

      narrationUtterance.onboundary = (e) => {
        if (e.name === 'word' && e.charIndex !== undefined) {
          // Check if speech position has reached one of the options
          let foundLetter = null;
          for (let i = optPositions.length - 1; i >= 0; i--) {
            if (e.charIndex >= optPositions[i].startPos - 4) {
              foundLetter = optPositions[i].letter;
              break;
            }
          }
          if (foundLetter) {
            highlightSpokenOption(foundLetter);
          } else {
            clearOptionSpeechHighlights();
          }
        }
      };

      window.speechSynthesis.speak(narrationUtterance);
    } catch (err) {
      console.warn("Speech synthesis error:", err);
      state.isSpeaking = false;
      updateNarrationUI();
    }
  };

  // On iOS / WebKit, calling speak() synchronously within the user gesture event is mandatory!
  // setTimeout destroys the trusted user interaction context on Safari.
  doSpeak();
}

function highlightSpokenOption(letter) {
  const container = document.getElementById('q-options-container');
  if (!container) return;
  const buttons = container.querySelectorAll('.option-btn');
  buttons.forEach((btn) => {
    const letterSpan = btn.querySelector('.option-letter');
    if (letterSpan && letterSpan.textContent.trim() === letter) {
      btn.classList.add('narrating-focus');
    } else {
      btn.classList.remove('narrating-focus');
    }
  });
}

function clearOptionSpeechHighlights() {
  const container = document.getElementById('q-options-container');
  if (!container) return;
  const buttons = container.querySelectorAll('.option-btn');
  buttons.forEach(btn => btn.classList.remove('narrating-focus'));
}

function updateNarrationUI() {
  const btnNarrate = document.getElementById('btn-narrate');
  const narrateIcon = document.getElementById('narrate-icon');
  const narrateLabel = document.getElementById('narrate-btn-label');

  const qListenBtn = document.getElementById('q-audio-btn');
  const qListenIcon = document.getElementById('q-audio-icon');
  const qListenLabel = document.getElementById('q-audio-label');

  if (state.isSpeaking) {
    if (btnNarrate) {
      btnNarrate.className = 'quiz-nav-btn narrate-nav-btn is-speaking';
      btnNarrate.setAttribute('title', 'Stop narration');
    }
    if (narrateIcon) narrateIcon.className = 'fa-solid fa-stop';
    if (narrateLabel) narrateLabel.textContent = 'Stop';

    if (qListenBtn) {
      qListenBtn.className = 'control-single-btn audio-single-btn is-speaking';
      qListenBtn.setAttribute('title', 'Stop narration [M]');
    }
    if (qListenIcon) qListenIcon.className = 'fa-solid fa-stop';
    if (qListenLabel) qListenLabel.textContent = 'Stop';

  } else if (state.narrationActive) {
    if (btnNarrate) {
      btnNarrate.className = 'quiz-nav-btn narrate-nav-btn is-active';
      btnNarrate.setAttribute('title', 'Auto-Narration is ON (speaks on Next/Prev). Click to turn OFF');
    }
    if (narrateIcon) narrateIcon.className = 'fa-solid fa-volume-high';
    if (narrateLabel) narrateLabel.textContent = 'Auto: ON';

    if (qListenBtn) {
      qListenBtn.className = 'control-single-btn audio-single-btn is-active';
      qListenBtn.setAttribute('title', 'Auto-Narration is ON (speaks on Next/Prev). Click to turn OFF [M]');
    }
    if (qListenIcon) qListenIcon.className = 'fa-solid fa-volume-high';
    if (qListenLabel) qListenLabel.textContent = 'Auto: ON';

  } else {
    if (btnNarrate) {
      btnNarrate.className = 'quiz-nav-btn narrate-nav-btn';
      btnNarrate.setAttribute('title', 'Narrate question & choices (Auto-narrates on Next/Prev)');
    }
    if (narrateIcon) narrateIcon.className = 'fa-solid fa-volume-high';
    if (narrateLabel) narrateLabel.textContent = 'Narrate';

    if (qListenBtn) {
      qListenBtn.className = 'control-single-btn audio-single-btn';
      qListenBtn.setAttribute('title', 'Narrate question & choices [M]');
    }
    if (qListenIcon) qListenIcon.className = 'fa-solid fa-volume-high';
    if (qListenLabel) qListenLabel.textContent = 'Listen';
  }
}

// Cross-App Navigation for Calculator and Scheduler
function initCrossAppNav() {
  const calcBtn = document.getElementById('btn-header-calc');
  if (calcBtn) {
    calcBtn.addEventListener('click', (e) => {
      try {
        localStorage.setItem('tip_gc_active_view', 'calc');
      } catch (err) {}
      if (!e.ctrlKey && !e.metaKey && e.button !== 1) {
        e.preventDefault();
        window.location.href = 'https://jeycubb.github.io/TIP-Grade-Calculator/#calc';
      }
    });
  }

  const schedBtn = document.getElementById('btn-header-sched');
  if (schedBtn) {
    schedBtn.addEventListener('click', (e) => {
      if (!e.ctrlKey && !e.metaKey && e.button !== 1) {
        e.preventDefault();
        window.location.href = 'https://jeycubb.github.io/scheduler/?switch=1';
      }
    });
  }
}

// Pop-Up Brand Navigation Controller
function initBrandNavPopup() {
  const trigger = document.getElementById('brand-nav-trigger');
  const popup = document.getElementById('brand-nav-popup');
  const revItem = document.getElementById('btn-header-reviewer');

  if (!trigger || !popup) return;

  let backdrop = document.getElementById('brand-nav-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'brand-nav-backdrop';
    backdrop.className = 'brand-nav-backdrop';
    document.body.appendChild(backdrop);
  }
  if (popup.parentElement !== document.body) {
    document.body.appendChild(popup);
  }

  const HOLD_DELAY_MS = 450;
  let holdTimer = null;
  let holdTriggered = false;
  let isPressed = false;
  let suppressNextClick = false;
  let startX = 0;
  let startY = 0;

  function togglePopup(open, showScheduler = false) {
    const willOpen = open !== undefined ? open : !popup.classList.contains('is-open');
    if (willOpen) {
      popup.classList.toggle('show-scheduler', !!showScheduler);
    } else {
      popup.classList.remove('show-scheduler');
    }
    popup.classList.toggle('is-open', willOpen);
    backdrop.classList.toggle('is-open', willOpen);
    popup.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
    trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  }

  backdrop.addEventListener('click', () => togglePopup(false));

  function clearHoldTimer() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  }

  function resetPressState() {
    clearHoldTimer();
    isPressed = false;
  }

  // Prevent native long-press text selection, magnifier, and callout on touch/mouse
  trigger.addEventListener('touchstart', (e) => {
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  trigger.addEventListener('selectstart', (e) => {
    e.preventDefault();
  });

  trigger.addEventListener('dragstart', (e) => {
    e.preventDefault();
  });

  trigger.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  trigger.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'mouse') {
      e.preventDefault();
    }
    clearHoldTimer();
    isPressed = true;
    holdTriggered = false;
    startX = e.clientX;
    startY = e.clientY;
    holdTimer = setTimeout(() => {
      holdTimer = null;
      isPressed = false;
      holdTriggered = true;
      togglePopup(true, true);
    }, HOLD_DELAY_MS);
  });

  trigger.addEventListener('pointermove', (e) => {
    if (!isPressed || !holdTimer) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
      resetPressState();
    }
  });

  trigger.addEventListener('pointerup', (e) => {
    if (!isPressed) return;
    const wasHold = holdTriggered;
    resetPressState();
    if (!wasHold && e.pointerType !== 'mouse') {
      suppressNextClick = true;
      setTimeout(() => { suppressNextClick = false; }, 400);
      togglePopup(undefined, false);
    }
  });

  trigger.addEventListener('pointercancel', resetPressState);
  trigger.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') {
      resetPressState();
    }
  });

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (holdTriggered || suppressNextClick) {
      holdTriggered = false;
      suppressNextClick = false;
      return;
    }
    togglePopup(undefined, false);
  });

  if (revItem) {
    revItem.addEventListener('click', (e) => {
      e.preventDefault();
      togglePopup(false);
    });
  }

  document.addEventListener('click', (e) => {
    if (popup.classList.contains('is-open')) {
      if (!popup.contains(e.target) && !trigger.contains(e.target)) {
        togglePopup(false);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popup.classList.contains('is-open')) {
      togglePopup(false);
      trigger.focus();
    }
  });
}

/* ==========================================================================
   Auto-Hide Ribbon Controller (Swiping Up/Down Reveals Ribbon)
   ========================================================================== */

let ribbonAutoHideTimer = null;
let ribbonTouchStartY = 0;
let ribbonTouchStartX = 0;
let ribbonIsInteracting = false;
let suppressRibbonOnScroll = false;

function updateScrollLock() {
  const isPractice = state.currentMode === 'practice';
  const isHintsOpen = !!state.notesOpen;
  const isShortScreen = window.innerHeight <= 550;

  if (isPractice && !isHintsOpen && !isShortScreen) {
    document.documentElement.classList.add('practice-no-scroll');
    document.body.classList.add('practice-no-scroll');
  } else {
    document.documentElement.classList.remove('practice-no-scroll');
    document.body.classList.remove('practice-no-scroll');
  }
}
window.updateScrollLock = updateScrollLock;
window.addEventListener('resize', updateScrollLock);
window.addEventListener('orientationchange', () => {
  setTimeout(updateScrollLock, 100);
});

/* Move .quiz-score-badge into .question-header-bar on mobile (<= 640px) so the bottom ribbon never crowds */
(function initResponsiveScoreBadge() {
  let homeParent = null;
  let homeNextSibling = null;

  function syncScoreBadgePosition() {
    const badge = document.querySelector('.quiz-score-badge');
    const qHeader = document.querySelector('.question-header-bar');
    const problemBadge = document.getElementById('card-problem-badge');
    if (!badge || !qHeader || !problemBadge) return;

    if (!homeParent) {
      homeParent = badge.parentNode;
      homeNextSibling = badge.nextSibling;
    }

    if (window.innerWidth <= 640) {
      if (badge.parentNode !== qHeader) {
        qHeader.insertBefore(badge, problemBadge);
      }
    } else {
      if (homeParent && badge.parentNode !== homeParent) {
        homeParent.insertBefore(badge, homeNextSibling);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncScoreBadgePosition);
  } else {
    syncScoreBadgePosition();
  }
  window.addEventListener('resize', syncScoreBadgePosition);
  window.addEventListener('orientationchange', () => setTimeout(syncScoreBadgePosition, 100));
})();

function executeZenMode() {
  if (ribbonAutoHideTimer) {
    clearTimeout(ribbonAutoHideTimer);
    ribbonAutoHideTimer = null;
  }
  ribbonIsInteracting = false;
  suppressRibbonOnScroll = true;
  if (window._suppressRibbonTimer) clearTimeout(window._suppressRibbonTimer);
  window._suppressRibbonTimer = setTimeout(() => {
    suppressRibbonOnScroll = false;
  }, 1200);

  const panel = document.querySelector('.bottom-panel');
  const headerBar = document.querySelector('.question-header-bar');
  if (panel) panel.classList.add('ribbon-hidden');
  if (headerBar) headerBar.classList.add('ribbon-hidden');
  document.body.classList.add('ribbon-hidden');
  if (typeof updateScrollLock === 'function') updateScrollLock();
}
window.executeZenMode = executeZenMode;

function showRibbon(duration = 3500) {
  // If hints/solution are open in practice mode, preserve Zen Mode and never show ribbon
  if (state.currentMode === 'practice' && state.notesOpen) {
    return;
  }
  // While suppressing ribbon on scroll or during/after zooming, preserve Zen Mode
  if (suppressRibbonOnScroll) {
    return;
  }

  const panel = document.querySelector('.bottom-panel');
  const headerBar = document.querySelector('.question-header-bar');
  if (panel) panel.classList.remove('ribbon-hidden');
  if (headerBar) headerBar.classList.remove('ribbon-hidden');
  document.body.classList.remove('ribbon-hidden');
  updateScrollLock();

  if (ribbonAutoHideTimer) {
    clearTimeout(ribbonAutoHideTimer);
    ribbonAutoHideTimer = null;
  }

  // Auto-hide after duration if user is not actively interacting with the ribbon or header
  if (duration > 0 && !ribbonIsInteracting) {
    ribbonAutoHideTimer = setTimeout(() => {
      hideRibbon();
    }, duration);
  }
}

function hideRibbon() {
  const panel = document.querySelector('.bottom-panel');
  const headerBar = document.querySelector('.question-header-bar');

  // Don't hide if user is interacting or if a modal dialog is open
  if (ribbonIsInteracting) return;
  const modal = document.getElementById('app-confirm-modal');
  if (modal && modal.classList.contains('open')) return;

  if (panel) panel.classList.add('ribbon-hidden');
  if (headerBar) headerBar.classList.add('ribbon-hidden');
  document.body.classList.add('ribbon-hidden');
  updateScrollLock();

  if (ribbonAutoHideTimer) {
    clearTimeout(ribbonAutoHideTimer);
    ribbonAutoHideTimer = null;
  }
}

window.showRibbon = showRibbon;
window.hideRibbon = hideRibbon;

function initRibbonAutoHide() {
  const panel = document.querySelector('.bottom-panel');
  const headerBar = document.querySelector('.question-header-bar');
  if (!panel && !headerBar) return;

  // 1. Initial State: Show ribbon and top bar for 4 seconds upon loading, then auto-hide
  showRibbon(4000);

  // 2. Touch Events on window for swipe up / down detection
  window.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length === 1) {
      ribbonTouchStartY = e.touches[0].clientY;
      ribbonTouchStartX = e.touches[0].clientX;
    } else if (e.touches && e.touches.length > 1) {
      if (typeof executeZenMode === 'function') executeZenMode();
    }
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) {
      if (typeof executeZenMode === 'function') executeZenMode();
      return;
    }
    if (e.touches && e.touches.length === 1) {
      if (suppressRibbonOnScroll) return;
      const currentY = e.touches[0].clientY;
      const currentX = e.touches[0].clientX;
      const deltaY = currentY - ribbonTouchStartY;
      const deltaX = currentX - ribbonTouchStartX;

      // Vertical swipe: if vertical movement > 10px and vertical movement dominates
      if (Math.abs(deltaY) > 10 && Math.abs(deltaY) > Math.abs(deltaX)) {
        if (!state.notesOpen) showRibbon(3500);
      }
    }
    // Prevent dragging/scrolling page in practice mode when hints are closed (Only on tall screens)
    if (state.currentMode === 'practice' && !state.notesOpen && window.innerHeight > 550) {
      const active = document.activeElement;
      if (!active || (active.tagName !== 'TEXTAREA' && active.tagName !== 'INPUT')) {
        if (e.cancelable) e.preventDefault();
      }
    }
  }, { passive: false });

  // 2b. Desktop Wheel & Trackpad Scroll Detection: scrolling on desktop reveals ribbon
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return; // Skip pinch-to-zoom gestures (Ctrl + wheel)
    if (!state.notesOpen && (Math.abs(e.deltaY) > 1 || Math.abs(e.deltaX) > 1)) {
      showRibbon(3500);
    }
    // Prevent page scrolling on desktop in practice mode when hints are closed (Only on tall screens)
    if (state.currentMode === 'practice' && !state.notesOpen && window.innerHeight > 550) {
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  // 2c. Window Scroll Detection (scrollbar dragging, keyboard PageUp/Down / space)
  window.addEventListener('scroll', () => {
    if (state.notesOpen || suppressRibbonOnScroll) return;
    showRibbon(3500);
  }, { passive: true });

  // 3. Ribbon Interaction Listeners: Keep visible while hovering or touching bottom panel
  if (panel) {
    panel.addEventListener('mouseenter', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = true;
      showRibbon(0); // keep visible
    });

    panel.addEventListener('mouseleave', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = false;
      showRibbon(2500);
    });

    panel.addEventListener('touchstart', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = true;
      showRibbon(0);
    }, { passive: true });

    panel.addEventListener('touchend', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = false;
      showRibbon(3500);
    }, { passive: true });

    panel.addEventListener('click', () => {
      if (state.notesOpen) return;
      showRibbon(3500);
    });
  }

  // 5. Header Bar Interaction Listeners: Keep visible while hovering or touching top header bar
  if (headerBar) {
    headerBar.addEventListener('mouseenter', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = true;
      showRibbon(0);
    });

    headerBar.addEventListener('mouseleave', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = false;
      showRibbon(2500);
    });

    headerBar.addEventListener('touchstart', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = true;
      showRibbon(0);
    }, { passive: true });

    headerBar.addEventListener('touchend', () => {
      if (state.notesOpen) return;
      ribbonIsInteracting = false;
      showRibbon(3500);
    }, { passive: true });

    headerBar.addEventListener('click', () => {
      if (state.notesOpen) return;
      showRibbon(3500);
    });
  }

  // 6. Desktop Mouse Hover Zone Detection (hovering tightly at very bottom edge near task bar)
  let wasInBottomZone = false;
  window.addEventListener('mousemove', (e) => {
    if (state.notesOpen || suppressRibbonOnScroll) return;
    if (e.target && e.target.closest && (e.target.closest('.notes-toggle-wrapper') || e.target.closest('#toggle-notes-btn') || e.target.closest('#notes-section-container') || e.target.closest('.hide-hints-top-btn') || e.target.closest('.font-scale-toast') || e.target.closest('#font-scale-toast'))) {
      return;
    }
    const triggerThreshold = 32; // Tight zone: within bottom 32px right near taskbar
    const isAtBottom = e.clientY >= (window.innerHeight - triggerThreshold);

    if (isAtBottom) {
      if (!wasInBottomZone) {
        wasInBottomZone = true;
      }
      showRibbon(3500);
    } else {
      wasInBottomZone = false;
    }
  }, { passive: true });

  // 7. Tap near bottom edge: if tapped within bottom 45px when hidden, reveal ribbon
  window.addEventListener('click', (e) => {
    if (state.notesOpen || suppressRibbonOnScroll) return;
    if (e.target && e.target.closest && (e.target.closest('.notes-toggle-wrapper') || e.target.closest('#toggle-notes-btn') || e.target.closest('#notes-section-container') || e.target.closest('.hide-hints-top-btn') || e.target.closest('.font-scale-toast') || e.target.closest('#font-scale-toast'))) {
      return;
    }
    const isNearBottom = e.clientY > (window.innerHeight - 45);
    const isHidden = (panel && panel.classList.contains('ribbon-hidden')) || (headerBar && headerBar.classList.contains('ribbon-hidden'));
    if (isNearBottom && isHidden) {
      showRibbon(3500);
    }
  });

  // 8. Outside Double-Click / Double-Tap listener removed per user request
}

/* Format copied question + options cleanly as "A.) ..." with blank lines */
document.addEventListener('copy', (e) => {
  if (!e.clipboardData) return;
  const activeEl = document.activeElement;
  if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
    return;
  }

  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

  const optionsContainer = document.getElementById('q-options-container');
  if (!optionsContainer) return;

  const optionBtns = Array.from(optionsContainer.querySelectorAll('.option-btn'));
  if (!optionBtns.some(btn => selection.containsNode(btn, true))) return;

  const parts = [];
  const qText = document.getElementById('q-text');
  if (qText && selection.containsNode(qText, true)) {
    const range = selection.getRangeAt(0);
    const qSelRange = document.createRange();
    qSelRange.selectNodeContents(qText);
    if (range.compareBoundaryPoints(Range.START_TO_START, qSelRange) > 0) {
      qSelRange.setStart(range.startContainer, range.startOffset);
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, qSelRange) < 0) {
      qSelRange.setEnd(range.endContainer, range.endOffset);
    }
    const qPart = qSelRange.toString().trim();
    if (qPart) parts.push(qPart);
  }

  optionBtns.forEach((btn, idx) => {
    if (!selection.containsNode(btn, true)) return;
    const letter = String.fromCharCode(65 + idx);
    const optTextEl = btn.querySelector('.option-text');
    const optText = optTextEl ? optTextEl.innerText.trim() : '';
    if (optText) parts.push(`${letter}.) ${optText}`);
  });

  if (parts.length > 0) {
    e.preventDefault();
    e.clipboardData.setData('text/plain', parts.join('\n\n'));
  }
});

/* ==========================================================================
   HIGH-CRAFT MICRO-INTERACTIONS & FORGIVING SEARCH ENGINE
   ========================================================================== */
function hcUpdateProgressAndNavHints(answeredCount, totalCount) {
  const fill = document.getElementById('quiz-progress-fill');
  const track = document.getElementById('quiz-progress-track');
  if (fill && track) {
    const pct = totalCount > 0 ? Math.min(100, Math.round((answeredCount / totalCount) * 100)) : 0;
    fill.style.width = `${pct}%`;
    track.title = totalCount > 0 ? `Progress: ${answeredCount} of ${totalCount} answered (${pct}%)` : '';
  }
  const prevBtn = document.getElementById('btn-prev-inline');
  const nextBtn = document.getElementById('btn-next-inline');
  const qs = typeof getFilteredPracticeQuestions === 'function' ? getFilteredPracticeQuestions() : [];
  if (prevBtn) {
    const atStart = !state.randomMode
      ? state.currentIndex <= 0
      : (answeredCount === 0 && (state.randomSequencePos || 0) <= 0);
    prevBtn.classList.toggle('is-edge-boundary', atStart);
    prevBtn.title = atStart ? 'Already at the first question' : 'Previous Question [←]';
  }
  if (nextBtn) {
    const atEnd = !state.randomMode && qs.length > 0 && state.currentIndex >= qs.length - 1;
    nextBtn.classList.toggle('is-edge-boundary', atEnd);
    nextBtn.title = atEnd ? 'Reached the last question — reset or switch pool to keep practicing' : 'Next Question [→]';
  }
}

function hcClearAllQuestionsFilters() {
  const inp = document.getElementById('search-all-input');
  const sel = document.getElementById('filter-status-select');
  if (inp) {
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (sel) sel.value = 'all';
  filterAllQuestions();
}

function hcReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function hcRunDarkModeWipe(originEl, applyChange) {
  if (hcReducedMotion() || typeof document.startViewTransition !== 'function') {
    applyChange();
    return;
  }
  const rect = originEl ? originEl.getBoundingClientRect() : null;
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 28;
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight - 28;
  const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  try {
    const transition = document.startViewTransition(() => applyChange());
    transition.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxR}px at ${x}px ${y}px)`] },
        { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
  } catch (_) {
    applyChange();
  }
}

function hcCrossfadeIcon(iconEl) {
  if (!iconEl || hcReducedMotion()) return;
  iconEl.classList.remove('hc-icon-crossfade');
  void iconEl.offsetWidth;
  iconEl.classList.add('hc-icon-crossfade');
}

function hcTriggerSquash(el) {
  if (!el || hcReducedMotion()) return;
  el.classList.remove('hc-squash');
  void el.offsetWidth;
  el.classList.add('hc-squash');
  setTimeout(() => el.classList.remove('hc-squash'), 330);
}

function hcSetOdometer(el, nextVal) {
  if (!el) return;
  const str = String(nextVal);
  if (el.dataset.odoVal === str) return;
  const hadPrior = el.dataset.odoVal !== undefined;
  el.dataset.odoVal = str;
  el.setAttribute('aria-label', str);

  if (hcReducedMotion() || !hadPrior || !/\d/.test(str)) {
    el.textContent = str;
    return;
  }

  const chars = [...str];
  const existingWrap = el.querySelector(':scope > .hc-odo');
  const existingNodes = existingWrap ? [...existingWrap.children] : [];
  const canReuse = existingWrap && existingNodes.length === chars.length &&
    chars.every((ch, i) => (/\d/.test(ch)) === existingNodes[i].classList.contains('hc-odo-col'));

  if (canReuse) {
    chars.forEach((ch, i) => {
      if (/\d/.test(ch)) {
        const strip = existingNodes[i].firstElementChild;
        if (strip) strip.style.transform = `translate3d(0, -${Number(ch) * 10}%, 0)`;
      } else {
        existingNodes[i].textContent = ch;
      }
    });
    return;
  }

  const wrap = document.createElement('span');
  wrap.className = 'hc-odo';
  wrap.setAttribute('aria-hidden', 'true');
  const strips = [];
  chars.forEach((ch) => {
    if (/\d/.test(ch)) {
      const col = document.createElement('span');
      col.className = 'hc-odo-col';
      const strip = document.createElement('span');
      strip.className = 'hc-odo-strip';
      strip.innerHTML = '<span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span>';
      const d = Number(ch);
      strip.style.transform = `translate3d(0, -${((d + 9) % 10) * 10}%, 0)`;
      col.appendChild(strip);
      wrap.appendChild(col);
      strips.push({ strip, d });
    } else {
      const st = document.createElement('span');
      st.className = 'hc-odo-static';
      st.textContent = ch;
      wrap.appendChild(st);
    }
  });
  el.innerHTML = '';
  el.appendChild(wrap);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      strips.forEach(({ strip, d }) => {
        strip.style.transform = `translate3d(0, -${d * 10}%, 0)`;
      });
    });
  });
}

function hcSparkleBurst(anchorEl) {
  if (!anchorEl || hcReducedMotion()) return;
  const r = anchorEl.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const cx = r.left + Math.min(28, r.width * 0.12);
  const cy = r.top + r.height / 2;
  const colors = ['#10b981', '#34d399', '#f97316', '#fbbf24', '#38bdf8'];
  for (let i = 0; i < 8; i++) {
    const p = document.createElement('span');
    p.className = 'hc-burst-particle';
    const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.35;
    const dist = 22 + Math.random() * 18;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.background = colors[i % colors.length];
    p.style.setProperty('--bx', `${Math.cos(angle) * dist}px`);
    p.style.setProperty('--by', `${Math.sin(angle) * dist}px`);
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 550);
  }
}

function hcAnimateQuizCardEnter(dir) {
  if (hcReducedMotion()) return;
  const card = document.querySelector('#practice-view .quiz-card');
  if (!card) return;
  const cls = dir === 'prev' ? 'hc-card-enter-prev' : 'hc-card-enter-next';
  card.classList.remove('hc-card-enter-next', 'hc-card-enter-prev', 'hc-rubber-left', 'hc-rubber-right');
  void card.offsetWidth;
  card.classList.add(cls);
  setTimeout(() => card.classList.remove(cls), 280);
}

function hcTriggerCardRubberBand(dir) {
  if (hcReducedMotion()) return;
  const card = document.querySelector('#practice-view .quiz-card');
  if (!card) return;
  const cls = dir === 'left' ? 'hc-rubber-left' : 'hc-rubber-right';
  card.classList.remove('hc-rubber-left', 'hc-rubber-right', 'hc-card-enter-next', 'hc-card-enter-prev');
  void card.offsetWidth;
  card.classList.add(cls);
  setTimeout(() => card.classList.remove(cls), 400);
}

/* Forgiving Search: accent/punctuation-insensitive, multi-word, 1-edit typo tolerant */
function hcNormalizeSearch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hcEditDistAtMost1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; }
    else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

function hcForgivingMatch(haystackRaw, queryRaw) {
  const normQuery = hcNormalizeSearch(queryRaw);
  if (!normQuery) return true;
  const normHay = hcNormalizeSearch(haystackRaw);
  if (normHay.includes(normQuery)) return true;
  const tokens = normQuery.split(' ').filter(Boolean);
  const hayWords = normHay.split(' ');
  return tokens.every((tok) => {
    if (normHay.includes(tok)) return true;
    if (tok.length < 4) return false;
    return hayWords.some((w) =>
      w.startsWith(tok.slice(0, -1)) ||
      (w.length >= 4 && hcEditDistAtMost1(tok, w.slice(0, tok.length + 1))) ||
      hcEditDistAtMost1(tok, w)
    );
  });
}

/* Depth-Scaled Toast Stack */
var _hcToastStack = null;
function hcLayoutToastStack(stack) {
  const items = [...stack.querySelectorAll('.hc-toast-item:not(.is-leaving)')];
  const total = items.length;
  items.forEach((el, idx) => {
    const depth = total - 1 - idx;
    el.style.setProperty('--toast-scale', Math.max(0.84, 1 - depth * 0.055));
    el.style.setProperty('--toast-y', `${-(depth * 10)}px`);
    el.style.setProperty('--toast-hover-y', `${-(depth * 50)}px`);
    el.style.setProperty('--toast-opacity', depth > 2 ? 0 : Math.max(0.45, 1 - depth * 0.22));
    el.style.zIndex = String(100 + idx);
  });
}

function hcShowToast(htmlMessage) {
  if (!_hcToastStack) {
    _hcToastStack = document.createElement('div');
    _hcToastStack.className = 'hc-toast-stack';
    _hcToastStack.setAttribute('aria-live', 'polite');
    document.body.appendChild(_hcToastStack);
  }
  const item = document.createElement('div');
  item.className = 'hc-toast-item';
  item.innerHTML = htmlMessage;
  _hcToastStack.appendChild(item);

  const dismiss = () => {
    if (item.classList.contains('is-leaving')) return;
    item.classList.add('is-leaving');
    item.classList.remove('is-visible');
    hcLayoutToastStack(_hcToastStack);
    setTimeout(() => item.remove(), 260);
  };
  item.addEventListener('click', dismiss);

  const active = [..._hcToastStack.querySelectorAll('.hc-toast-item:not(.is-leaving)')];
  if (active.length > 3) active[0].click();
  hcLayoutToastStack(_hcToastStack);
  requestAnimationFrame(() => item.classList.add('is-visible'));
  setTimeout(dismiss, 2200);
}

/* Init Search Clear Button, Magnetic Desktop Buttons, and Toggle Squash */
(function initReviewerHighCraft() {
  const setup = () => {
    // Clear button inside search bar
    const searchInput = document.getElementById('search-all-input');
    const searchWrap = searchInput ? searchInput.closest('.search-input-wrapper') : null;
    if (searchInput && searchWrap && !searchWrap.querySelector('.hc-search-clear-btn')) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'hc-search-clear-btn';
      clearBtn.title = 'Clear search';
      clearBtn.setAttribute('aria-label', 'Clear search');
      clearBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
      searchWrap.appendChild(clearBtn);

      const syncClear = () => clearBtn.classList.toggle('is-visible', searchInput.value.trim().length > 0);
      searchInput.addEventListener('input', syncClear);
      clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        syncClear();
        filterAllQuestions();
        searchInput.focus();
      });
    }

    // Magnetic hover on desktop fine-pointer dock/nav buttons
    const finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (finePointer && !hcReducedMotion()) {
      document.querySelectorAll('#btn-mode-toggle, #brand-nav-trigger, .control-single-btn').forEach((btn) => {
        btn.addEventListener('pointermove', (e) => {
          if (e.pointerType !== 'mouse') return;
          const r = btn.getBoundingClientRect();
          const dx = Math.max(-3.5, Math.min(3.5, ((e.clientX - (r.left + r.width / 2)) / (r.width / 2)) * 3));
          const dy = Math.max(-3, Math.min(3, ((e.clientY - (r.top + r.height / 2)) / (r.height / 2)) * 2.5));
          btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        });
        btn.addEventListener('pointerleave', () => {
          btn.style.transform = '';
        });
      });
    }

    // Toggle squash on interactive toggle pills/buttons
    document.addEventListener('click', (e) => {
      const t = e.target.closest('#btn-toggle-random, #btn-toggle-identification, #q-audio-btn');
      if (t) hcTriggerSquash(t);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();

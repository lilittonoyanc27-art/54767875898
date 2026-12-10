import {
  GAME_PARTS,
  GRAMMAR_REFERENCE,
  SPANISH_ALPHABET,
  WHEEL_SECTORS,
} from './data.js';

const STORAGE_KEY = 'pole_chudes_es_hy_v1';

// Normalize accented Spanish vowels so E opens É (e.g. CÉSPED) without giving away accent hints
function normalizeChar(ch) {
  if (!ch) return '';
  const upper = ch.toUpperCase();
  if (upper === 'Ñ') return 'Ñ';
  return upper.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeWord(word) {
  return Array.from(word.trim()).map(normalizeChar).join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Synthesized Web Audio sound effects (gentle, game-show tactile audio)
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTick() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.032);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  playTone(freq, startOffset, duration, type = 'sine', volume = 0.1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playCorrect() {
    this.playTone(523.25, 0, 0.16, 'sine', 0.11);
    this.playTone(659.25, 0.09, 0.18, 'sine', 0.11);
    this.playTone(783.99, 0.18, 0.28, 'triangle', 0.12);
  }

  playWrong() {
    this.playTone(260, 0, 0.18, 'sawtooth', 0.055);
    this.playTone(215, 0.14, 0.25, 'sawtooth', 0.05);
  }

  playLetterHit(count) {
    for (let i = 0; i < Math.min(count, 4); i++) {
      this.playTone(587.33 + i * 110, i * 0.09, 0.22, 'triangle', 0.12);
    }
  }

  playLetterMiss() {
    this.playTone(293.66, 0, 0.14, 'sine', 0.07);
    this.playTone(233.08, 0.1, 0.2, 'sine', 0.07);
  }

  playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, idx * 0.11, 0.35, 'triangle', 0.13);
    });
  }
}

const sound = new SoundEngine();

function createInitialPartState() {
  return {
    phase: 'SPIN', // 'SPIN' | 'SPINNING' | 'QUIZ' | 'PICK_LETTER' | 'WRONG_FEEDBACK' | 'ROUND_WON'
    questionIndex: 0,
    cycle: 1,
    score: 0,
    correctCount: 0,
    answeredCount: 0,
    currentSector: null,
    selectedOption: null,
    lastAnswerCorrect: null,
    triedLetters: [], // array of normalized Spanish alphabet chars
    justOpenedIndices: [],
    lastLetterBanner: null, // { type: 'hit' | 'miss' | 'wrong_word', text: string }
    wordSolved: false,
    showSolvedWordTranslation: false,
    // Interactive Spanish -> Armenian translation toggles for current view
    showQuestionHy: false,
    showTopicHy: false,
    showInstructionHy: false,
    shownOptionHy: {}, // { 0: true, 1: true, ... }
  };
}

function loadSavedState() {
  const defaults = {
    activePartIndex: 0,
    muted: false,
    showGrammar: false,
    grammarShownHy: {},
    parts: GAME_PARTS.map(() => createInitialPartState()),
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.parts) || parsed.parts.length !== GAME_PARTS.length) {
      return defaults;
    }
    const mergedParts = defaults.parts.map((def, idx) => {
      const saved = parsed.parts[idx] || {};
      const phase = saved.phase === 'SPINNING' ? 'SPIN' : (saved.phase || 'SPIN');
      return {
        ...def,
        ...saved,
        phase,
        justOpenedIndices: [],
        shownOptionHy: saved.shownOptionHy && typeof saved.shownOptionHy === 'object' ? saved.shownOptionHy : {},
      };
    });
    return {
      ...defaults,
      activePartIndex: Number.isInteger(parsed.activePartIndex) && parsed.activePartIndex >= 0 && parsed.activePartIndex < GAME_PARTS.length
        ? parsed.activePartIndex
        : 0,
      muted: Boolean(parsed.muted),
      showGrammar: Boolean(parsed.showGrammar),
      grammarShownHy: parsed.grammarShownHy || {},
      parts: mergedParts,
    };
  } catch {
    return defaults;
  }
}

const state = loadSavedState();
sound.muted = state.muted;

// Transient UI states (not persisted)
const ui = {
  wheelAngle: 0,
  spinRafId: null,
  showAnswersModal: false,
  answersRevealed: false,
  answersShownHy: {}, // key: `${partId}_${qId}` or `${partId}_${qId}_opt`
  showSolveWordModal: false,
  solveWordError: '',
  solveWordValue: '',
};

function saveState() {
  try {
    const toSave = {
      activePartIndex: state.activePartIndex,
      muted: state.muted,
      showGrammar: state.showGrammar,
      grammarShownHy: state.grammarShownHy,
      parts: state.parts.map((p) => ({
        ...p,
        phase: p.phase === 'SPINNING' ? 'SPIN' : p.phase,
        justOpenedIndices: [],
      })),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // Ignore storage quota errors
  }
}

function getActivePart() {
  return GAME_PARTS[state.activePartIndex];
}

function getActivePartState() {
  return state.parts[state.activePartIndex];
}

function getCurrentQuestion() {
  const part = getActivePart();
  const ps = getActivePartState();
  const idx = ps.questionIndex % part.questions.length;
  return part.questions[idx];
}

function getWordChars(word) {
  return Array.from(word);
}

function isCharRevealed(ch, ps) {
  if (ps.wordSolved) return true;
  return ps.triedLetters.includes(normalizeChar(ch));
}

function countRevealedChars(word, ps) {
  return getWordChars(word).filter((ch) => isCharRevealed(ch, ps)).length;
}

function isEntireWordRevealed(word, ps) {
  return countRevealedChars(word, ps) === getWordChars(word).length;
}

function isLetterInWord(letter, word) {
  const norm = normalizeChar(letter);
  return getWordChars(word).some((ch) => normalizeChar(ch) === norm);
}

// Determine which sector is at the top pointer (-PI / 2) for a given wheel rotation angle
function getSectorAtTop(angleRad) {
  const count = WHEEL_SECTORS.length;
  const slice = (Math.PI * 2) / count;
  const pointerAngle = -Math.PI / 2;
  let relative = (pointerAngle - angleRad) % (Math.PI * 2);
  if (relative < 0) relative += Math.PI * 2;
  const index = Math.floor(relative / slice) % count;
  return { index, sector: WHEEL_SECTORS[index] };
}

// Draw crisp high-DPI Wheel of Fortune ("Барабан") on Canvas
function drawWheel(canvas, angleRad) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const size = 320;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const outerR = size / 2 - 8;
  const wheelR = outerR - 12;
  const count = WHEEL_SECTORS.length;
  const slice = (Math.PI * 2) / count;

  // Outer drop shadow ring (warm vibrant orange bezel)
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  const rimGrad = ctx.createLinearGradient(0, 0, size, size);
  rimGrad.addColorStop(0, '#FDBA74');
  rimGrad.addColorStop(0.5, '#EA580C');
  rimGrad.addColorStop(1, '#FB923C');
  ctx.fillStyle = rimGrad;
  ctx.fill();

  // Inner dark forest rim separator
  ctx.beginPath();
  ctx.arc(cx, cy, wheelR + 3, 0, Math.PI * 2);
  ctx.fillStyle = '#07241B';
  ctx.fill();

  // Draw sectors
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  for (let i = 0; i < count; i++) {
    const startA = i * slice;
    const endA = startA + slice;
    const sec = WHEEL_SECTORS[i];

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, wheelR, startA, endA);
    ctx.closePath();
    ctx.fillStyle = sec.bg;
    ctx.fill();

    // Subtle sector radial border
    ctx.strokeStyle = 'rgba(253, 186, 116, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Sector text
    ctx.save();
    ctx.rotate(startA + slice / 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = sec.text;
    ctx.font = sec.label.length > 4
      ? '700 12px "Plus Jakarta Sans", sans-serif'
      : '700 15px "JetBrains Mono", monospace';
    ctx.fillText(sec.label, wheelR - 14, 0);
    ctx.restore();
  }

  // Warm citrus pegs around wheel perimeter (at every sector boundary)
  for (let i = 0; i < count; i++) {
    const pegA = i * slice;
    const px = Math.cos(pegA) * (wheelR - 2);
    const py = Math.sin(pegA) * (wheelR - 2);
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFEDD5';
    ctx.fill();
    ctx.strokeStyle = '#9A3412';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  ctx.restore();

  // Outer bezel decorative studs (24 lights/rivets)
  const studCount = 24;
  for (let i = 0; i < studCount; i++) {
    const a = (i / studCount) * Math.PI * 2;
    const sx = cx + Math.cos(a) * (outerR - 6);
    const sy = cy + Math.sin(a) * (outerR - 6);
    ctx.beginPath();
    ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#FFF7ED' : '#7C2D12';
    ctx.fill();
  }

  // Center Hub Cap
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  const hubGrad = ctx.createRadialGradient(cx - 8, cy - 8, 4, cx, cy, 34);
  hubGrad.addColorStop(0, '#FED7AA');
  hubGrad.addColorStop(0.55, '#F97316');
  hubGrad.addColorStop(1, '#9A3412');
  ctx.fillStyle = hubGrad;
  ctx.fill();
  ctx.strokeStyle = '#07241B';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.fillStyle = '#0A2E22';
  ctx.fill();

  ctx.fillStyle = '#FDBA74';
  ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('КРУТИТЬ', cx, cy);

  ctx.restore();
}

function spinWheel() {
  const ps = getActivePartState();
  if (ps.phase !== 'SPIN') return;

  ps.phase = 'SPINNING';
  ps.lastLetterBanner = null;
  ps.justOpenedIndices = [];
  render();

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reducedMotion ? 450 : 3000;
  const startAngle = ui.wheelAngle;
  const extraRotations = reducedMotion ? 2 : 5 + Math.floor(Math.random() * 3);
  const randomOffset = Math.random() * Math.PI * 2;
  const targetAngle = startAngle + extraRotations * Math.PI * 2 + randomOffset;
  const startTime = performance.now();

  let lastSectorIdx = getSectorAtTop(startAngle).index;

  function step(now) {
    const elapsed = now - startTime;
    const t = Math.min(elapsed / duration, 1);
    // Quintic ease-out for crisp realistic wheel deceleration
    const eased = 1 - Math.pow(1 - t, 4.2);
    ui.wheelAngle = startAngle + (targetAngle - startAngle) * eased;

    const canvas = document.getElementById('wheel-canvas');
    drawWheel(canvas, ui.wheelAngle);

    const { index } = getSectorAtTop(ui.wheelAngle);
    if (index !== lastSectorIdx) {
      lastSectorIdx = index;
      sound.playTick();
      const pointer = document.getElementById('wheel-pointer');
      if (pointer) {
        pointer.classList.add('tick');
        setTimeout(() => pointer.classList.remove('tick'), 75);
      }
    }

    if (t < 1) {
      ui.spinRafId = requestAnimationFrame(step);
    } else {
      ui.spinRafId = null;
      ui.wheelAngle = ui.wheelAngle % (Math.PI * 2);
      const { sector } = getSectorAtTop(ui.wheelAngle);
      ps.currentSector = sector;
      ps.phase = 'QUIZ';
      ps.selectedOption = null;
      ps.lastAnswerCorrect = null;
      ps.showQuestionHy = false;
      ps.showTopicHy = false;
      ps.shownOptionHy = {};
      saveState();
      render();
    }
  }

  if (ui.spinRafId) cancelAnimationFrame(ui.spinRafId);
  ui.spinRafId = requestAnimationFrame(step);
}

function submitAnswer() {
  const ps = getActivePartState();
  if (ps.phase !== 'QUIZ' || ps.selectedOption === null) return;

  const q = getCurrentQuestion();
  const isCorrect = ps.selectedOption === q.correct;
  ps.answeredCount += 1;
  ps.lastAnswerCorrect = isCorrect;

  if (isCorrect) {
    ps.correctCount += 1;
    ps.phase = 'PICK_LETTER';
    sound.playCorrect();
  } else {
    ps.phase = 'WRONG_FEEDBACK';
    sound.playWrong();
  }

  saveState();
  render();
}

function advanceQuestionIndex(ps, part) {
  ps.questionIndex += 1;
  if (ps.questionIndex >= part.questions.length) {
    ps.questionIndex = 0;
    ps.cycle += 1;
  }
}

function continueAfterWrong() {
  const part = getActivePart();
  const ps = getActivePartState();
  if (ps.phase !== 'WRONG_FEEDBACK') return;

  advanceQuestionIndex(ps, part);
  ps.phase = 'SPIN';
  ps.currentSector = null;
  ps.selectedOption = null;
  ps.lastAnswerCorrect = null;
  ps.showQuestionHy = false;
  ps.shownOptionHy = {};
  ps.lastLetterBanner = {
    type: 'continue',
    text: 'Продолжаем игру! Крутите барабан для следующего вопроса.',
  };
  saveState();
  render();
}

function pickLetter(letter) {
  const part = getActivePart();
  const ps = getActivePartState();
  if (ps.phase !== 'PICK_LETTER') return;

  const norm = normalizeChar(letter);
  if (ps.triedLetters.includes(norm)) return;

  ps.triedLetters.push(norm);
  const wordChars = getWordChars(part.secretWord);
  const matchedIndices = [];
  wordChars.forEach((ch, idx) => {
    if (normalizeChar(ch) === norm) {
      matchedIndices.push(idx);
    }
  });

  if (matchedIndices.length > 0) {
    ps.justOpenedIndices = matchedIndices;
    const sec = ps.currentSector;
    let deltaText = '';
    if (sec && sec.type === 'double') {
      const gained = ps.score > 0 ? ps.score : 500;
      ps.score += gained;
      deltaText = `×2 (+${gained} очк.)`;
    } else {
      const base = sec ? sec.value : 200;
      const gained = base * matchedIndices.length;
      ps.score += gained;
      deltaText = `+${gained} очк.`;
    }

    const openedDisplay = matchedIndices.map((i) => wordChars[i].toUpperCase()).join(', ');

    if (isEntireWordRevealed(part.secretWord, ps)) {
      ps.wordSolved = true;
      ps.phase = 'ROUND_WON';
      ps.lastLetterBanner = {
        type: 'hit',
        text: `Слово «${part.secretWord.toUpperCase()}» разгадано! ${deltaText}`,
      };
      sound.playVictory();
    } else {
      advanceQuestionIndex(ps, part);
      ps.phase = 'SPIN';
      ps.currentSector = null;
      ps.selectedOption = null;
      ps.lastAnswerCorrect = null;
      ps.showQuestionHy = false;
      ps.shownOptionHy = {};
      ps.lastLetterBanner = {
        type: 'hit',
        text: `Есть буква «${openedDisplay}» (${matchedIndices.length} шт.) · ${deltaText}. Крутите барабан!`,
      };
      sound.playLetterHit(matchedIndices.length);
    }
  } else {
    ps.justOpenedIndices = [];
    advanceQuestionIndex(ps, part);
    ps.phase = 'SPIN';
    ps.currentSector = null;
    ps.selectedOption = null;
    ps.lastAnswerCorrect = null;
    ps.showQuestionHy = false;
    ps.shownOptionHy = {};
    ps.lastLetterBanner = {
      type: 'miss',
      text: `Буквы «${letter}» нет в слове — крутите барабан и продолжайте играть!`,
    };
    sound.playLetterMiss();
  }

  saveState();
  render();
}

function handleSolveWholeWordSubmit(guess) {
  const part = getActivePart();
  const ps = getActivePartState();
  const cleanGuess = normalizeWord(guess);
  if (!cleanGuess) {
    ui.solveWordError = 'Введите слово латинскими буквами.';
    render();
    return;
  }

  if (cleanGuess === normalizeWord(part.secretWord)) {
    const remaining = getWordChars(part.secretWord).length - countRevealedChars(part.secretWord, ps);
    const bonus = Math.max(remaining, 1) * 300;
    ps.score += bonus;
    ps.wordSolved = true;
    ps.phase = 'ROUND_WON';
    ps.justOpenedIndices = getWordChars(part.secretWord).map((_, i) => i);
    ps.lastLetterBanner = {
      type: 'hit',
      text: `Вы назвали слово целиком! Бонус +${bonus} очк.`,
    };
    ui.showSolveWordModal = false;
    ui.solveWordError = '';
    ui.solveWordValue = '';
    sound.playVictory();
    saveState();
    render();
  } else {
    ui.solveWordError = `Слово «${guess.trim().toUpperCase()}» не подходит. Продолжайте игру!`;
    sound.playWrong();
    render();
  }
}

function switchPart(idx) {
  if (idx < 0 || idx >= GAME_PARTS.length) return;
  if (ui.spinRafId) {
    cancelAnimationFrame(ui.spinRafId);
    ui.spinRafId = null;
  }
  const prevPs = getActivePartState();
  if (prevPs.phase === 'SPINNING') prevPs.phase = 'SPIN';

  state.activePartIndex = idx;
  ui.showAnswersModal = false;
  ui.answersRevealed = false;
  ui.showSolveWordModal = false;
  saveState();
  render();
}

function resetCurrentPart() {
  if (ui.spinRafId) {
    cancelAnimationFrame(ui.spinRafId);
    ui.spinRafId = null;
  }
  state.parts[state.activePartIndex] = createInitialPartState();
  ui.showSolveWordModal = false;
  ui.solveWordError = '';
  saveState();
  render();
}

function formatSentenceWithBlank(sentence, filledVerb, stateClass) {
  const parts = sentence.split('_____');
  if (parts.length !== 2) return escapeHtml(sentence);
  if (filledVerb) {
    return `${escapeHtml(parts[0])}<span class="inline-block px-2 py-0.5 mx-0.5 rounded font-bold ${stateClass}">${escapeHtml(filledVerb)}</span>${escapeHtml(parts[1])}`;
  }
  return `${escapeHtml(parts[0])}<span class="inline-block min-w-[76px] border-b-2 border-slate-400 mx-1 align-baseline">&nbsp;</span>${escapeHtml(parts[1])}`;
}

function renderTopBar() {
  return `
    <header class="sticky top-0 z-30 bg-[#07241b]/95 backdrop-blur-md border-b border-orange-400/25">
      <div class="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
        <a href="#top" data-action="scroll-top" class="font-display text-lg sm:text-xl font-bold tracking-tight text-orange-300 whitespace-nowrap shrink-0">
          Поле чудес · Español
        </a>

        <nav class="flex items-center gap-4 sm:gap-7 text-sm font-medium" aria-label="Части игры">
          ${GAME_PARTS.map((part, idx) => {
            const ps = state.parts[idx];
            const active = idx === state.activePartIndex;
            return `
              <button
                type="button"
                data-action="switch-part"
                data-part-index="${idx}"
                class="relative py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-orange-300 font-semibold'
                    : 'text-emerald-100/80 hover:text-white'
                }"
              >
                Часть ${part.id}${ps.wordSolved ? ' ✓' : ''}
                ${active ? '<span class="absolute left-0 right-0 bottom-0 h-0.5 bg-orange-400 rounded-full"></span>' : ''}
              </button>
            `;
          }).join('')}
        </nav>

        <div class="shrink-0">
          <button
            type="button"
            data-action="open-answers"
            class="px-4 py-2 text-xs sm:text-sm font-semibold text-[#07241b] bg-orange-400 hover:bg-orange-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ответы · Պատասխաններ
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderWordBoard(part, ps) {
  const chars = getWordChars(part.secretWord);
  const revealedCount = countRevealedChars(part.secretWord, ps);
  const totalCount = chars.length;

  return `
    <section class="bg-[#0d3428] border border-orange-400/25 rounded-2xl p-5 sm:p-6 shadow-xl">
      <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-emerald-700/60">
        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-emerald-100/85">
          <span class="font-semibold text-white">Часть ${part.id} из ${GAME_PARTS.length}</span>
          <span aria-hidden="true" class="text-emerald-500/70">·</span>
          <span class="font-mono-num">Вопрос ${Math.min(ps.questionIndex + 1, part.questions.length)} / ${part.questions.length}</span>
          <span aria-hidden="true" class="text-emerald-500/70">·</span>
          <span class="font-mono-num text-orange-300 font-semibold">Очки: ${ps.score}</span>
          <span aria-hidden="true" class="text-emerald-500/70">·</span>
          <span class="font-mono-num">Открыто букв: ${revealedCount} / ${totalCount}</span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          ${!ps.wordSolved ? `
            <button
              type="button"
              data-action="open-solve-modal"
              class="px-3 py-1.5 text-xs font-medium text-orange-200 bg-orange-500/15 hover:bg-orange-500/25 border border-orange-400/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Назвать слово целиком
            </button>
          ` : ''}
          <button
            type="button"
            data-action="toggle-grammar"
            class="px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              state.showGrammar
                ? 'bg-orange-400 text-[#07241b] border-orange-300 font-semibold'
                : 'text-emerald-100 bg-emerald-950/60 hover:bg-emerald-900/80 border-emerald-700/70'
            }"
          >
            Времена · Ժամանակաձևեր
          </button>
          <button
            type="button"
            data-action="toggle-mute"
            class="px-3 py-1.5 text-xs font-medium text-emerald-100 bg-emerald-950/60 hover:bg-emerald-900/80 border border-emerald-700/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            ${state.muted ? 'Звук выкл.' : 'Звук вкл.'}
          </button>
          <button
            type="button"
            data-action="reset-part"
            class="px-3 py-1.5 text-xs font-medium text-emerald-200/80 hover:text-white bg-emerald-950/45 hover:bg-emerald-900/70 border border-emerald-800/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Сбросить
          </button>
        </div>
      </div>

      ${state.showGrammar ? renderGrammarStrip() : ''}

      <div class="pt-5 pb-2 flex flex-col items-center">
        <p class="text-xs sm:text-sm text-emerald-100/80 mb-4 text-center">
          ${
            ps.wordSolved
              ? 'Слово разгадано! Нажмите на слово, чтобы открыть перевод на армянский.'
              : 'Загаданное испанское слово (без подсказок) · Ответьте верно на вопрос и выберите букву из алфавита'
          }
        </p>

        <div
          class="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 ${ps.wordSolved ? 'cursor-pointer' : ''}"
          ${ps.wordSolved ? 'data-action="toggle-solved-word-hy" role="button" tabindex="0" title="Нажмите для перевода на армянский"' : ''}
          aria-label="Табло загаданного слова"
        >
          ${chars.map((ch, idx) => {
            const revealed = isCharRevealed(ch, ps);
            const justOpened = ps.justOpenedIndices.includes(idx);
            return `
              <div class="word-tile-wrap">
                <div class="word-tile ${revealed ? 'is-revealed' : ''} ${justOpened ? 'just-opened' : ''}">
                  <div class="word-tile-face word-tile-back">
                    <span class="font-mono-num text-xs text-orange-300/55 select-none">${idx + 1}</span>
                  </div>
                  <div class="word-tile-face word-tile-front">
                    <span class="font-display text-2xl sm:text-3xl font-bold tracking-wide select-none">
                      ${escapeHtml(ch.toUpperCase())}
                    </span>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        ${
          ps.wordSolved && ps.showSolvedWordTranslation
            ? `
              <div class="mt-4 px-4 py-2 rounded-lg bg-orange-500/18 border border-orange-400/40 text-orange-100 text-sm font-armenian animate-reveal">
                <span class="font-semibold text-orange-300">${escapeHtml(part.secretWord)}</span> — ${escapeHtml(part.secretWordHy)}
              </div>
            `
            : ps.wordSolved
              ? `
                <button
                  type="button"
                  data-action="toggle-solved-word-hy"
                  class="mt-3 text-xs text-orange-300 hover:text-orange-200 es-underline-light cursor-pointer"
                >
                  Показать перевод слова «${escapeHtml(part.secretWord)}» на армянский
                </button>
              `
              : ''
        }

        ${
          ps.lastLetterBanner
            ? `
              <div class="mt-4 px-4 py-2.5 rounded-lg text-sm font-medium text-center max-w-2xl animate-reveal ${
                ps.lastLetterBanner.type === 'hit'
                  ? 'bg-emerald-500/20 text-emerald-100 border border-emerald-400/45'
                  : ps.lastLetterBanner.type === 'miss'
                    ? 'bg-orange-500/20 text-orange-100 border border-orange-400/45'
                    : 'bg-emerald-950/80 text-emerald-100 border border-emerald-700/70'
              }">
                ${ps.lastLetterBanner.type === 'hit' ? '✓ ' : ps.lastLetterBanner.type === 'miss' ? '✕ ' : ''}${escapeHtml(ps.lastLetterBanner.text)}
              </div>
            `
            : ''
        }
      </div>
    </section>
  `;
}

function renderGrammarStrip() {
  return `
    <div class="mt-4 p-4 rounded-xl bg-[#09271e] border border-emerald-700/70 animate-reveal">
      <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 class="text-sm font-semibold text-orange-300">
          Los tiempos del pasado — Անցյալ ժամանակաձևեր
        </h2>
        <span class="text-xs text-emerald-200/70">
          Нажмите на испанский пример, чтобы открыть перевод на армянский
        </span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        ${GRAMMAR_REFERENCE.map((item, idx) => {
          const shown = Boolean(state.grammarShownHy[idx]);
          return `
            <button
              type="button"
              data-action="toggle-grammar-hy"
              data-grammar-idx="${idx}"
              class="text-left p-3 rounded-lg bg-[#113d30] hover:bg-[#164d3d] border border-emerald-700/70 transition-colors cursor-pointer"
            >
              <div class="text-xs font-medium text-emerald-200/85">${escapeHtml(item.tense)}</div>
              <div class="mt-1 text-base font-semibold text-orange-300 es-underline-light">
                ${escapeHtml(item.es)}
              </div>
              ${
                shown
                  ? `
                    <div class="mt-1.5 text-sm font-medium text-emerald-200 font-armenian animate-reveal">
                      ${escapeHtml(item.hy)}
                    </div>
                    <div class="mt-1 text-xs text-emerald-100/70 font-armenian leading-snug">
                      ${escapeHtml(item.usage)}
                    </div>
                  `
                  : `<div class="mt-1.5 text-xs text-emerald-200/60 font-armenian">Կտտացրու՝ թարգմանելու համար</div>`
              }
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderWheelAndAlphabet(part, ps) {
  const canSpin = ps.phase === 'SPIN';
  const canPickLetter = ps.phase === 'PICK_LETTER';

  let sectorSummary = 'Нажмите «Крутить барабан», чтобы начать ход';
  if (ps.phase === 'SPINNING') {
    sectorSummary = 'Барабан вращается…';
  } else if (ps.currentSector) {
    if (ps.currentSector.type === 'double') {
      sectorSummary = 'Сектор ×2 — удвоение очков за открытую букву';
    } else if (ps.currentSector.type === 'bonus') {
      sectorSummary = 'Сектор БОНУС — 500 очков за каждую открытую букву';
    } else {
      sectorSummary = `Сектор ${ps.currentSector.value} очков за каждую открытую букву`;
    }
  } else if (ps.phase === 'ROUND_WON') {
    sectorSummary = 'Раунд завершён! Вы можете перейти к следующей части.';
  }

  return `
    <div class="flex flex-col gap-5">
      <!-- Wheel Panel -->
      <section class="bg-[#0d3428] border border-orange-400/25 rounded-2xl p-5 flex flex-col items-center">
        <div class="w-full flex items-center justify-between gap-2 mb-3">
          <h2 class="text-sm font-semibold text-emerald-50">Барабан · Թմբուկ</h2>
          <span class="text-xs font-mono-num text-orange-300">
            ${
              ps.currentSector
                ? `На барабане: ${escapeHtml(ps.currentSector.label)}`
                : ps.phase === 'SPINNING'
                  ? 'Вращается…'
                  : 'Готов к запуску'
            }
          </span>
        </div>

        <div class="relative flex items-center justify-center my-1">
          <!-- Top Pointer -->
          <div
            id="wheel-pointer"
            class="wheel-pointer absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 pointer-events-none"
            aria-hidden="true"
          >
            <svg width="28" height="32" viewBox="0 0 28 32" fill="none">
              <path d="M14 30L3 7C2.2 5.3 3.4 3 5.4 3H22.6C24.6 3 25.8 5.3 25 7L14 30Z" fill="#FB923C" stroke="#07241B" stroke-width="2.5"/>
              <circle cx="14" cy="9" r="3" fill="#07241B"/>
            </svg>
          </div>

          <canvas
            id="wheel-canvas"
            width="320"
            height="320"
            data-action="spin-wheel"
            class="w-[270px] h-[270px] sm:w-[300px] sm:h-[300px] rounded-full ${canSpin ? 'cursor-pointer' : 'cursor-default'}"
            aria-label="Игровой барабан Поле чудес"
          ></canvas>
        </div>

        <p class="mt-3 text-xs sm:text-sm text-emerald-100/80 text-center min-h-[20px]">
          ${escapeHtml(sectorSummary)}
        </p>

        <button
          type="button"
          data-action="spin-wheel"
          ${canSpin ? '' : 'disabled'}
          class="mt-4 w-full py-3 px-5 rounded-xl font-semibold text-sm sm:text-base transition-colors whitespace-nowrap cursor-pointer ${
            canSpin
              ? 'bg-orange-400 hover:bg-orange-300 text-[#07241b] shadow-lg shadow-orange-500/20'
              : 'bg-emerald-950/70 text-emerald-300/55 border border-emerald-800/80 cursor-not-allowed'
          }"
        >
          ${
            ps.phase === 'SPINNING'
              ? 'Барабан крутится…'
              : ps.phase === 'QUIZ'
                ? 'Сначала ответьте на вопрос →'
                : ps.phase === 'PICK_LETTER'
                  ? 'Выберите букву ниже ↓'
                  : ps.phase === 'WRONG_FEEDBACK'
                    ? 'Нажмите «Продолжить играть» →'
                    : ps.phase === 'ROUND_WON'
                      ? 'Слово разгадано!'
                      : 'Крутить барабан · Պտտել թմբուկը'
          }
        </button>
      </section>

      <!-- Spanish Alphabet Panel -->
      <section class="rounded-2xl p-5 border transition-colors ${
        canPickLetter
          ? 'bg-[#124233] border-orange-400 shadow-lg shadow-orange-500/15'
          : 'bg-[#0d3428] border-emerald-800/80'
      }">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 class="text-sm font-semibold ${canPickLetter ? 'text-orange-300' : 'text-emerald-50'}">
            Испанский алфавит · Իսպաներեն այբուբեն
          </h2>
          <span class="text-xs font-medium ${canPickLetter ? 'text-emerald-300' : 'text-emerald-200/60'}">
            ${
              canPickLetter
                ? '✓ Активен — выберите букву!'
                : 'Откроется после верного ответа'
            }
          </span>
        </div>

        <div class="grid grid-cols-7 sm:grid-cols-9 gap-1.5 sm:gap-2">
          ${SPANISH_ALPHABET.map((letter) => {
            const norm = normalizeChar(letter);
            const tried = ps.triedLetters.includes(norm);
            const inWord = tried && isLetterInWord(letter, part.secretWord);
            const disabled = !canPickLetter || tried;

            let btnStyle = 'bg-[#144a39] text-emerald-50 border-emerald-700/70';
            let statusMark = '';
            if (tried && inWord) {
              btnStyle = 'bg-emerald-500/25 text-emerald-100 border-emerald-400/65';
              statusMark = '<span class="text-[10px] leading-none block text-emerald-300">✓</span>';
            } else if (tried && !inWord) {
              btnStyle = 'bg-[#082219] text-emerald-500/50 border-emerald-900 line-through';
              statusMark = '<span class="text-[10px] leading-none block text-orange-400/65">✕</span>';
            } else if (canPickLetter) {
              btnStyle = 'bg-orange-400/18 hover:bg-orange-400 text-orange-100 hover:text-[#07241b] border-orange-400/65 cursor-pointer font-bold';
            } else {
              btnStyle = 'bg-[#103b2d] text-emerald-200/55 border-emerald-800/70 opacity-70 cursor-not-allowed';
            }

            return `
              <button
                type="button"
                data-action="pick-letter"
                data-letter="${letter}"
                ${disabled ? 'disabled' : ''}
                class="alpha-key flex flex-col items-center justify-center rounded-lg border text-sm sm:text-base font-semibold ${btnStyle}"
                aria-label="Буква ${letter}${tried ? (inWord ? ' — открыта' : ' — отсутствует') : ''}"
              >
                <span>${letter}</span>
                ${statusMark}
              </button>
            `;
          }).join('')}
        </div>
      </section>
    </div>
  `;
}

function renderQuizStage(part, ps) {
  // Victory Screen inside the main right stage
  if (ps.phase === 'ROUND_WON') {
    const nextIdx = state.activePartIndex + 1;
    const hasNext = nextIdx < GAME_PARTS.length;
    const accuracy = ps.answeredCount > 0 ? Math.round((ps.correctCount / ps.answeredCount) * 100) : 100;

    return `
      <section class="bg-white text-emerald-950 rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col justify-between border border-orange-200/70">
        <div>
          <div class="text-xs font-semibold text-emerald-700 mb-2">
            ✓ Раунд пройден · Փուլն ավարտված է
          </div>
          <h2 class="font-display text-2xl sm:text-3xl font-bold text-emerald-950">
            Поздравляем! Слово «${escapeHtml(part.secretWord.toUpperCase())}» разгадано
          </h2>
          <p class="mt-2 text-sm sm:text-base text-emerald-900/70 font-armenian">
            Շնորհավորում ենք։ Դուք գուշակեցիք «${escapeHtml(part.secretWord)}» բառը։
          </p>

          <button
            type="button"
            data-action="toggle-solved-word-hy"
            class="mt-5 w-full text-left p-4 rounded-xl bg-orange-50/70 hover:bg-orange-50 border border-orange-200 transition-colors cursor-pointer"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-lg font-bold text-emerald-950 es-underline">${escapeHtml(part.secretWord)}</span>
              <span class="text-xs font-medium text-orange-700 font-armenian">
                ${ps.showSolvedWordTranslation ? 'Թաքցնել թարգմանությունը' : 'Կտտացրու՝ թարգմանելու համար'}
              </span>
            </div>
            ${
              ps.showSolvedWordTranslation
                ? `<div class="mt-2 text-base font-medium text-emerald-900 font-armenian animate-reveal">${escapeHtml(part.secretWordHy)}</div>`
                : ''
            }
          </button>

          <div class="mt-6 grid grid-cols-3 gap-3 pt-5 border-t border-emerald-100">
            <div>
              <div class="text-xs text-emerald-800/70">Очки за часть</div>
              <div class="mt-1 text-2xl font-bold font-mono-num text-orange-600">${ps.score}</div>
            </div>
            <div>
              <div class="text-xs text-emerald-800/70">Верных ответов</div>
              <div class="mt-1 text-2xl font-bold font-mono-num text-emerald-700">${ps.correctCount} / ${ps.answeredCount}</div>
            </div>
            <div>
              <div class="text-xs text-emerald-800/70">Точность</div>
              <div class="mt-1 text-2xl font-bold font-mono-num text-emerald-950">${accuracy}%</div>
            </div>
          </div>
        </div>

        <div class="mt-8 flex flex-wrap items-center gap-3">
          ${
            hasNext
              ? `
                <button
                  type="button"
                  data-action="switch-part"
                  data-part-index="${nextIdx}"
                  class="px-5 py-3 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                >
                  Перейти к Части ${GAME_PARTS[nextIdx].id} →
                </button>
              `
              : ''
          }
          <button
            type="button"
            data-action="reset-part"
            class="px-5 py-3 text-sm font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
          >
            Сыграть Часть ${part.id} снова
          </button>
          <button
            type="button"
            data-action="open-answers"
            class="px-5 py-3 text-sm font-semibold text-orange-900 bg-orange-100 hover:bg-orange-200 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
          >
            Смотреть все ответы
          </button>
        </div>
      </section>
    `;
  }

  const q = getCurrentQuestion();
  const isWaitingSpin = ps.phase === 'SPIN' || ps.phase === 'SPINNING';
  const isLocked = ps.phase === 'PICK_LETTER' || ps.phase === 'WRONG_FEEDBACK';

  // Determine if blank should display selected or correct verb
  let filledVerb = '';
  let filledClass = '';
  if (ps.phase === 'PICK_LETTER') {
    filledVerb = q.options[q.correct].es;
    filledClass = 'bg-emerald-100 text-emerald-900 border border-emerald-300';
  } else if (ps.phase === 'WRONG_FEEDBACK') {
    filledVerb = q.options[q.correct].es;
    filledClass = 'bg-emerald-100 text-emerald-900 border border-emerald-300';
  } else if (ps.phase === 'QUIZ' && ps.selectedOption !== null) {
    filledVerb = q.options[ps.selectedOption].es;
    filledClass = 'bg-orange-100 text-orange-950 border border-orange-300';
  }

  return `
    <section class="bg-white text-emerald-950 rounded-2xl p-5 sm:p-7 shadow-xl flex flex-col justify-between border border-orange-200/60">
      <div>
        <!-- Quiz Meta Header -->
        <div class="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-emerald-100">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <button
              type="button"
              data-action="toggle-topic-hy"
              class="font-semibold text-emerald-950 es-underline hover:text-orange-700 cursor-pointer"
              title="Нажмите для перевода темы на армянский"
            >
              ${escapeHtml(q.topicEs)}
            </button>
            ${
              ps.showTopicHy
                ? `<span class="text-orange-700 font-medium font-armenian animate-reveal">— ${escapeHtml(q.topicHy)}</span>`
                : ''
            }
            <span aria-hidden="true" class="text-emerald-200">·</span>
            <span class="text-emerald-800/70 font-mono-num">Вопрос ${q.id} / ${part.questions.length}${ps.cycle > 1 ? ` (круг ${ps.cycle})` : ''}</span>
          </div>

          <button
            type="button"
            data-action="toggle-instruction-hy"
            class="text-xs text-emerald-800/70 hover:text-orange-700 es-underline cursor-pointer text-right"
            title="Нажмите для перевода инструкции"
          >
            ${escapeHtml(part.instructionEs)}
          </button>
        </div>

        ${
          ps.showInstructionHy
            ? `<p class="mt-2 text-xs text-orange-800 font-armenian text-right animate-reveal">${escapeHtml(part.instructionHy)}</p>`
            : ''
        }

        ${
          isWaitingSpin
            ? `
              <div class="py-10 sm:py-14 flex flex-col items-center justify-center text-center">
                <div class="w-12 h-12 rounded-full bg-orange-100 text-orange-800 flex items-center justify-center font-mono-num font-bold text-lg mb-4">
                  ${q.id}
                </div>
                <h2 class="font-display text-xl sm:text-2xl font-bold text-emerald-950 max-w-md" style="text-wrap: balance;">
                  ${ps.phase === 'SPINNING' ? 'Барабан выбирает сектор…' : 'Крутите барабан, чтобы открыть следующий вопрос'}
                </h2>
                <p class="mt-2 text-sm text-emerald-900/75 max-w-md font-armenian">
                  Պտտեք թմբուկը՝ հարցը բացելու համար։ Ճիշտ պատասխանի դեպքում կարող եք ընտրել տառ այբուբենից։
                </p>
                <p class="mt-4 text-xs text-emerald-800/65 max-w-md">
                  Подсказка по интерфейсу: во время вопроса нажимайте на любой испанский текст (вопрос или варианты), чтобы открыть перевод на армянский.
                </p>
                ${
                  ps.phase === 'SPIN'
                    ? `
                      <button
                        type="button"
                        data-action="spin-wheel"
                        class="mt-6 px-6 py-3 text-sm font-semibold text-[#07241b] bg-orange-400 hover:bg-orange-300 rounded-xl transition-colors whitespace-nowrap cursor-pointer shadow-sm"
                      >
                        Крутить барабан · Պտտել թմբուկը
                      </button>
                    `
                    : ''
                }
              </div>
            `
            : `
              <!-- Active Question Box (Click Spanish -> Reveal Armenian) -->
              <div class="mt-5">
                <div
                  data-action="toggle-question-hy"
                  role="button"
                  tabindex="0"
                  class="es-translatable p-4 sm:p-5 rounded-xl bg-emerald-50/55 hover:bg-orange-50/60 border border-emerald-200/80"
                  aria-expanded="${ps.showQuestionHy ? 'true' : 'false'}"
                >
                  <div class="flex items-start justify-between gap-3">
                    <p class="text-lg sm:text-xl font-semibold text-emerald-950 leading-relaxed">
                      <span class="font-mono-num text-emerald-700/60 mr-1.5">${q.id}.</span>
                      <span class="es-underline">${formatSentenceWithBlank(q.es, filledVerb, filledClass)}</span>
                    </p>
                    <span class="shrink-0 mt-1 text-xs font-semibold text-orange-700 font-armenian select-none">
                      ${ps.showQuestionHy ? 'Թաքցնել' : 'ՀԱՅ ▾'}
                    </span>
                  </div>

                  ${
                    ps.showQuestionHy
                      ? `
                        <p class="mt-3 pt-3 border-t border-emerald-200/80 text-base text-emerald-900 font-medium font-armenian leading-relaxed animate-reveal">
                          ${escapeHtml(q.hy)}
                        </p>
                      `
                      : `
                        <p class="mt-2 text-xs text-emerald-800/65">
                          Нажмите на испанский вопрос для перевода на армянский · Կտտացրու՝ թարգմանելու համար
                        </p>
                      `
                  }
                </div>

                <!-- 4 Options (Click Spanish option -> opens Armenian translation & selects) -->
                <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Варианты ответа">
                  ${q.options.map((opt, idx) => {
                    const isSelected = ps.selectedOption === idx;
                    const isRightOpt = idx === q.correct;
                    const showOptHy = Boolean(ps.shownOptionHy[idx]);

                    let cardClasses = 'bg-white border-emerald-200/80 hover:border-orange-400 hover:bg-orange-50/35';
                    let keyClasses = 'bg-emerald-100/80 text-emerald-900';
                    let statusBadge = '';

                    if (isLocked) {
                      if (isRightOpt) {
                        cardClasses = 'bg-emerald-50 border-emerald-600';
                        keyClasses = 'bg-emerald-700 text-white';
                        statusBadge = '<span class="text-xs font-semibold text-emerald-800 whitespace-nowrap">✓ Верно</span>';
                      } else if (isSelected && !isRightOpt) {
                        cardClasses = 'bg-rose-50 border-rose-400';
                        keyClasses = 'bg-rose-600 text-white';
                        statusBadge = '<span class="text-xs font-semibold text-rose-700 whitespace-nowrap">✕ Неверно</span>';
                      } else {
                        cardClasses = 'bg-emerald-50/35 border-emerald-100 opacity-80';
                      }
                    } else if (isSelected) {
                      cardClasses = 'bg-orange-50/85 border-orange-500 ring-1 ring-orange-500/25';
                      keyClasses = 'bg-orange-500 text-white';
                    }

                    return `
                      <div
                        data-action="click-option"
                        data-option-idx="${idx}"
                        role="button"
                        tabindex="0"
                        class="es-translatable rounded-xl border p-3.5 sm:p-4 text-left flex flex-col justify-between ${cardClasses}"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex items-center gap-2.5 min-w-0">
                            <span class="w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold font-mono-num shrink-0 ${keyClasses}">
                              ${opt.key}
                            </span>
                            <span class="text-base font-semibold text-emerald-950 es-underline truncate">
                              ${escapeHtml(opt.es)}
                            </span>
                          </div>
                          <div class="flex items-center gap-1.5 shrink-0">
                            ${statusBadge}
                            <button
                              type="button"
                              data-action="toggle-option-hy"
                              data-option-idx="${idx}"
                              class="px-2 py-1 text-[11px] font-semibold text-orange-700 hover:bg-orange-100 rounded font-armenian cursor-pointer"
                              title="Перевод варианта на армянский"
                            >
                              ${showOptHy ? 'ՀԱՅ ▴' : 'ՀԱՅ ▾'}
                            </button>
                          </div>
                        </div>

                        ${
                          showOptHy
                            ? `
                              <div class="mt-2.5 pt-2 border-t border-emerald-100 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 animate-reveal">
                                <span class="text-sm font-medium text-emerald-900 font-armenian">${escapeHtml(opt.hy)}</span>
                                <span class="text-[11px] text-orange-700/80">${escapeHtml(opt.tense)}</span>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `
        }
      </div>

      <!-- Bottom Action & Feedback Footer inside Quiz Stage -->
      ${
        !isWaitingSpin
          ? `
            <div class="mt-6 pt-4 border-t border-emerald-100">
              ${
                ps.phase === 'QUIZ'
                  ? `
                    <div class="flex flex-wrap items-center justify-between gap-3">
                      <span class="text-xs text-emerald-800/70">
                        Клик по варианту открывает его перевод на армянский и выбирает ответ
                      </span>
                      <button
                        type="button"
                        data-action="submit-answer"
                        ${ps.selectedOption === null ? 'disabled' : ''}
                        class="px-6 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                          ps.selectedOption !== null
                            ? 'bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer'
                            : 'bg-emerald-100 text-emerald-400 cursor-not-allowed'
                        }"
                      >
                        Проверить ответ · Ստուգել
                      </button>
                    </div>
                  `
                  : ps.phase === 'PICK_LETTER'
                    ? `
                      <div class="p-4 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-3 animate-reveal">
                        <div>
                          <div class="text-sm font-bold text-emerald-900">
                            ✓ Верно! (${escapeHtml(q.tense)})
                          </div>
                          <p class="mt-0.5 text-sm text-emerald-800">
                            Теперь выберите любую букву в испанском алфавите слева.
                            <span class="font-armenian"> Ճիշտ է։ Ընտրեք տառ այբուբենից։</span>
                          </p>
                        </div>
                      </div>
                    `
                    : ps.phase === 'WRONG_FEEDBACK'
                      ? `
                        <div class="p-4 rounded-xl bg-orange-50 border border-orange-300 flex flex-wrap items-center justify-between gap-4 animate-reveal">
                          <div class="min-w-0">
                            <div class="text-sm font-bold text-orange-950">
                              ✕ Неверно · Правильный ответ: ${q.options[q.correct].key}) ${escapeHtml(q.options[q.correct].es)}
                            </div>
                            <p class="mt-0.5 text-xs sm:text-sm text-orange-900/85 font-armenian">
                              ${escapeHtml(q.options[q.correct].hy)} (${escapeHtml(q.tense)}) — տառ ընտրելու հնարավորությունը բաց է թողնվում։
                            </p>
                          </div>
                          <button
                            type="button"
                            data-action="continue-after-wrong"
                            class="px-5 py-2.5 rounded-xl text-sm font-semibold bg-emerald-800 hover:bg-emerald-900 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Продолжить играть · Շարունակել →
                          </button>
                        </div>
                      `
                      : ''
              }
            </div>
          `
          : ''
      }
    </section>
  `;
}

function renderAnswersModal(part) {
  if (!ui.showAnswersModal) return '';

  // Group questions by topic
  const groups = [];
  part.questions.forEach((q) => {
    let grp = groups.find((g) => g.topicEs === q.topicEs);
    if (!grp) {
      grp = { topicEs: q.topicEs, topicHy: q.topicHy, items: [] };
      groups.push(grp);
    }
    grp.items.push(q);
  });

  return `
    <div class="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4" data-action="close-answers-backdrop">
      <div class="bg-white text-emerald-950 rounded-2xl max-w-3xl w-full max-h-[86vh] flex flex-col shadow-2xl overflow-hidden animate-reveal">
        <div class="px-6 py-4 border-b border-emerald-100 flex items-center justify-between gap-4">
          <div>
            <h2 class="text-lg font-bold text-emerald-950">
              Respuestas — Ճիշտ պատասխաններ (Часть ${part.id})
            </h2>
            <p class="text-xs text-emerald-800/70 font-armenian mt-0.5">
              Սեղմի՛ր կոճակը՝ ճիշտ պատասխանները տեսնելու համար։ Нажмите на испанскую фразу для перевода.
            </p>
          </div>
          <button
            type="button"
            data-action="close-answers"
            class="px-3 py-1.5 text-sm font-semibold text-emerald-800 hover:text-emerald-950 hover:bg-emerald-50 rounded-lg cursor-pointer"
          >
            Закрыть ✕
          </button>
        </div>

        <div class="px-6 py-3 bg-orange-50/60 border-b border-orange-100 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            data-action="toggle-answers-revealed"
            class="px-4 py-2 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              ui.answersRevealed
                ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                : 'bg-emerald-800 text-white hover:bg-emerald-900'
            }"
          >
            ${ui.answersRevealed ? 'Скрыть ответы · Թաքցնել' : 'Mostrar · Ցույց տալ պատասխանները'}
          </button>
          <span class="text-xs text-emerald-800/75">
            Всего вопросов в части: ${part.questions.length}
          </span>
        </div>

        <div class="p-6 overflow-y-auto space-y-6">
          ${
            !ui.answersRevealed
              ? `
                <div class="py-10 text-center">
                  <p class="text-base font-medium text-emerald-900 font-armenian">
                    Սեղմի՛ր «Mostrar» կոճակը՝ ճիշտ պատասխանները տեսնելու համար։
                  </p>
                  <p class="mt-1 text-sm text-emerald-800/70">
                    Нажмите кнопку «Mostrar» выше, чтобы открыть список правильных ответов для Части ${part.id}.
                  </p>
                </div>
              `
              : groups.map((grp) => `
                  <div>
                    <h3 class="text-sm font-bold text-emerald-950 pb-2 border-b border-emerald-100 mb-3">
                      ${escapeHtml(grp.topicEs)} — <span class="font-armenian font-semibold text-orange-700">${escapeHtml(grp.topicHy)}</span>
                    </h3>
                    <div class="space-y-2.5">
                      ${grp.items.map((q) => {
                        const ans = q.options[q.correct];
                        const key = `${part.id}_${q.id}`;
                        const showHy = Boolean(ui.answersShownHy[key]);
                        return `
                          <div
                            data-action="toggle-answer-row-hy"
                            data-answer-key="${key}"
                            role="button"
                            tabindex="0"
                            class="es-translatable p-3 rounded-xl bg-emerald-50/45 hover:bg-orange-50/60 border border-emerald-200/70"
                          >
                            <div class="flex flex-wrap items-baseline justify-between gap-2">
                              <div class="text-sm text-emerald-950">
                                <span class="font-mono-num font-bold text-emerald-700/65 mr-1">${q.id}.</span>
                                <span class="es-underline">${formatSentenceWithBlank(q.es, ans.es, 'bg-emerald-100 text-emerald-900')}</span>
                              </div>
                              <span class="text-xs font-semibold text-emerald-800 whitespace-nowrap">
                                ${ans.key}) ${escapeHtml(ans.es)}
                              </span>
                            </div>
                            ${
                              showHy
                                ? `
                                  <div class="mt-2 pt-2 border-t border-emerald-200/70 text-xs sm:text-sm text-emerald-900 font-armenian flex flex-wrap justify-between gap-2 animate-reveal">
                                    <span>${escapeHtml(q.hy)}</span>
                                    <span class="font-semibold text-orange-700">${escapeHtml(ans.hy)} (${escapeHtml(q.tense)})</span>
                                  </div>
                                `
                                : `<div class="mt-1 text-[11px] text-emerald-700/70">Нажмите для перевода на армянский · ${escapeHtml(q.tense)}</div>`
                            }
                          </div>
                        `;
                      }).join('')}
                    </div>
                  </div>
                `).join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderSolveWordModal(part) {
  if (!ui.showSolveWordModal) return '';
  const wordLen = getWordChars(part.secretWord).length;

  return `
    <div class="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4" data-action="close-solve-backdrop">
      <div class="bg-white text-emerald-950 rounded-2xl max-w-md w-full p-6 shadow-2xl animate-reveal">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h2 class="text-lg font-bold text-emerald-950">Назвать слово целиком</h2>
          <button
            type="button"
            data-action="close-solve-modal"
            class="px-2.5 py-1 text-sm text-emerald-700 hover:text-emerald-950 rounded-lg cursor-pointer"
          >
            ✕
          </button>
        </div>
        <p class="text-sm text-emerald-900/75 mb-4">
          Введите загаданное испанское слово из <span class="font-mono-num font-semibold text-orange-700">${wordLen}</span> букв (можно без ударения).
        </p>
        <form id="solve-word-form" class="space-y-3">
          <input
            id="solve-word-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            value="${escapeHtml(ui.solveWordValue)}"
            placeholder="Например, слово из ${wordLen} букв..."
            class="w-full px-4 py-3 text-base font-mono-num uppercase tracking-wider text-emerald-950 bg-emerald-50/50 border border-emerald-300 rounded-xl focus:border-orange-500 outline-none"
          />
          ${
            ui.solveWordError
              ? `<p class="text-xs font-medium text-rose-600">${escapeHtml(ui.solveWordError)}</p>`
              : ''
          }
          <div class="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              data-action="close-solve-modal"
              class="px-4 py-2.5 text-sm font-medium text-emerald-800 hover:bg-emerald-50 rounded-xl cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              class="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-xl cursor-pointer"
            >
              Проверить слово
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  const part = getActivePart();
  const ps = getActivePartState();

  root.innerHTML = `
    <div id="top" class="min-h-screen flex flex-col">
      ${renderTopBar()}

      <main class="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5 sm:space-y-6">
        ${renderWordBoard(part, ps)}

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          <div class="lg:col-span-5">
            ${renderWheelAndAlphabet(part, ps)}
          </div>
          <div class="lg:col-span-7">
            ${renderQuizStage(part, ps)}
          </div>
        </div>
      </main>

      <footer class="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-5 text-xs text-emerald-200/70 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-800/70">
        <span>Los tiempos del pasado — Անցյալ ժամանակաձևեր</span>
        <span>${escapeHtml(part.themesEs)} · <span class="font-armenian">${escapeHtml(part.themesHy)}</span></span>
      </footer>
    </div>

    ${renderAnswersModal(part)}
    ${renderSolveWordModal(part)}
  `;

  // Redraw wheel on fresh canvas node
  const canvas = document.getElementById('wheel-canvas');
  drawWheel(canvas, ui.wheelAngle);

  // Focus solve input if modal opened
  if (ui.showSolveWordModal) {
    const input = document.getElementById('solve-word-input');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
}

// Delegated event handling (clean pure JS, zero memory leaks on re-render)
function bindEvents() {
  const root = document.getElementById('app');
  if (!root) return;

  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;

    const action = target.dataset.action;
    const ps = getActivePartState();

    switch (action) {
      case 'scroll-top':
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;

      case 'switch-part': {
        const idx = Number(target.dataset.partIndex);
        switchPart(idx);
        break;
      }

      case 'spin-wheel':
        spinWheel();
        break;

      case 'pick-letter': {
        const letter = target.dataset.letter;
        if (letter) pickLetter(letter);
        break;
      }

      case 'toggle-question-hy':
        ps.showQuestionHy = !ps.showQuestionHy;
        saveState();
        render();
        break;

      case 'toggle-topic-hy':
        ps.showTopicHy = !ps.showTopicHy;
        saveState();
        render();
        break;

      case 'toggle-instruction-hy':
        ps.showInstructionHy = !ps.showInstructionHy;
        saveState();
        render();
        break;

      case 'toggle-option-hy': {
        e.stopPropagation();
        const optIdx = Number(target.dataset.optionIdx);
        ps.shownOptionHy[optIdx] = !ps.shownOptionHy[optIdx];
        saveState();
        render();
        break;
      }

      case 'click-option': {
        const optIdx = Number(target.dataset.optionIdx);
        if (ps.phase === 'QUIZ') {
          ps.selectedOption = optIdx;
          // Clicking Spanish option text opens its Armenian translation while selecting
          ps.shownOptionHy[optIdx] = true;
        } else {
          // After submitting, clicking an option toggles its Armenian translation for study
          ps.shownOptionHy[optIdx] = !ps.shownOptionHy[optIdx];
        }
        saveState();
        render();
        break;
      }

      case 'submit-answer':
        submitAnswer();
        break;

      case 'continue-after-wrong':
        continueAfterWrong();
        break;

      case 'toggle-grammar':
        state.showGrammar = !state.showGrammar;
        saveState();
        render();
        break;

      case 'toggle-grammar-hy': {
        const gIdx = Number(target.dataset.grammarIdx);
        state.grammarShownHy[gIdx] = !state.grammarShownHy[gIdx];
        saveState();
        render();
        break;
      }

      case 'toggle-mute':
        state.muted = !state.muted;
        sound.muted = state.muted;
        saveState();
        render();
        break;

      case 'reset-part':
        resetCurrentPart();
        break;

      case 'toggle-solved-word-hy':
        if (ps.wordSolved) {
          ps.showSolvedWordTranslation = !ps.showSolvedWordTranslation;
          saveState();
          render();
        }
        break;

      case 'open-answers':
        ui.showAnswersModal = true;
        render();
        break;

      case 'close-answers':
        ui.showAnswersModal = false;
        render();
        break;

      case 'close-answers-backdrop':
        if (e.target === target) {
          ui.showAnswersModal = false;
          render();
        }
        break;

      case 'toggle-answers-revealed':
        ui.answersRevealed = !ui.answersRevealed;
        render();
        break;

      case 'toggle-answer-row-hy': {
        const key = target.dataset.answerKey;
        if (key) {
          ui.answersShownHy[key] = !ui.answersShownHy[key];
          render();
        }
        break;
      }

      case 'open-solve-modal':
        ui.showSolveWordModal = true;
        ui.solveWordError = '';
        ui.solveWordValue = '';
        render();
        break;

      case 'close-solve-modal':
        ui.showSolveWordModal = false;
        ui.solveWordError = '';
        render();
        break;

      case 'close-solve-backdrop':
        if (e.target === target) {
          ui.showSolveWordModal = false;
          ui.solveWordError = '';
          render();
        }
        break;

      default:
        break;
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target && e.target.id === 'solve-word-form') {
      e.preventDefault();
      const input = document.getElementById('solve-word-input');
      ui.solveWordValue = input ? input.value : '';
      handleSolveWholeWordSubmit(ui.solveWordValue);
    }
  });

  root.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'solve-word-input') {
      ui.solveWordValue = e.target.value;
    }
  });

  // Keyboard support: Escape closes modals, Enter submits selected answer, Space spins when idle
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (ui.showAnswersModal || ui.showSolveWordModal) {
        ui.showAnswersModal = false;
        ui.showSolveWordModal = false;
        render();
      }
      return;
    }

    if (ui.showAnswersModal || ui.showSolveWordModal) return;

    const ps = getActivePartState();
    if (e.key === 'Enter' && ps.phase === 'QUIZ' && ps.selectedOption !== null) {
      e.preventDefault();
      submitAnswer();
    } else if (e.key === 'Enter' && ps.phase === 'WRONG_FEEDBACK') {
      e.preventDefault();
      continueAfterWrong();
    }
  });
}

bindEvents();
render();

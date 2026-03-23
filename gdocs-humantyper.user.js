// ==UserScript==
// @name         GDocs HumanTyper
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  Simulate realistic human-like typing in Google Docs with typos, revisions, fatigue & natural rhythm
// @author       You
// @license      MIT
// @match        https://docs.google.com/document/*
// @grant        GM_xmlhttpRequest
// @connect      api.datamuse.com
// ==/UserScript==

(function() {
'use strict';

if (navigator.locks) {
  try {
    navigator.locks.request('typing-sim-alive', function() {
      return new Promise(function() {});
    });
  } catch (e) {}
}

var _timer = {
  delay: function(ms) {
    return new Promise(function(resolve) {
      setTimeout(resolve, Math.max(0, ms));
    });
  }
};

var profiles = {
  average: {
    baseIKI: 238.66, ikiSD: 111.60, rolloverRatio: 0.25,
    errorRate: 0.0117, errorCorrectionRange: 3,
    errorCorrectionChance: 0.8
  },
  fast: {
    baseIKI: 180, ikiSD: 90, rolloverRatio: 0.3,
    errorRate: 0.02, errorCorrectionRange: 12,
    errorCorrectionChance: 0.55
  },
  slow: {
    baseIKI: 400, ikiSD: 150, rolloverRatio: 0.2,
    errorRate: 0.015, errorCorrectionRange: 20,
    errorCorrectionChance: 0.7
  }
};

var neighbors = {
  'q':['w','a'], 'w':['q','e','s'], 'e':['w','r','d'],
  'r':['e','t','f'], 't':['r','y','g'], 'y':['t','u','h'],
  'u':['y','i','j'], 'i':['u','o','k'], 'o':['i','p','l'],
  'a':['q','s','z'], 's':['w','a','d','x'], 'd':['e','s','f','c'],
  'f':['r','d','g','v'], 'g':['t','f','h','b'], 'h':['y','g','j','n'],
  'j':['u','h','k','m'], 'k':['i','j','l'], 'l':['o','k'],
  'z':['a','x'], 'x':['s','z','c'], 'c':['d','x','v'],
  'v':['f','c','b'], 'b':['g','v','n'], 'n':['h','b','m'],
  'm':['j','n']
};

var leftKeys = new Set('qwertasdfgzxcvb'.split(''));
var rightKeys = new Set('yuiophjklnm'.split(''));
var currentSim = null;

var fastDigraphs = new Set([
  'th','he','in','er','an','re','on','at','en','nd',
  'ti','es','or','te','of','ed','is','it','al','ar',
  'st','to','nt','ng','se','ha','as','ou','io','le',
  've','co','me','de','hi','ri','ro','ic','ne','ea',
  'ra','ce','li','ch','ll','be','ma','si','om','ur'
]);

var burstWords = new Set([
  'the','and','is','are','was','were','have','has','had',
  'that','this','with','from','they','been','will','would',
  'could','should','their','there','what','when','which',
  'but','not','you','all','can','her','one','our','out',
  'for','its','his','how','man','new','now','old','see',
  'way','may','day','too','any'
]);

var synCache = {};
var synPending = {};

function fetchSynonym(word) {
  var key = word.toLowerCase().replace(/[^a-z]/g, '');
  if (key.length < 4) return Promise.resolve(null);
  if (synCache[key] !== undefined) return Promise.resolve(synCache[key]);
  if (synPending[key]) return synPending[key];
  synPending[key] = new Promise(function(resolve) {
    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url: 'https://api.datamuse.com/words?rel_syn=' + encodeURIComponent(key) + '&max=8',
        onload: function(res) {
          try {
            var data = JSON.parse(res.responseText);
            var candidates = [];
            for (var d = 0; d < data.length; d++) {
              var w = data[d].word;
              if (w !== key && w.indexOf(' ') < 0 && w.length >= 3) {
                candidates.push(w);
              }
            }
            synCache[key] = candidates.length > 0 ? candidates : null;
          } catch (e) {
            synCache[key] = null;
          }
          delete synPending[key];
          resolve(synCache[key]);
        },
        onerror: function() {
          synCache[key] = null;
          delete synPending[key];
          resolve(null);
        },
        ontimeout: function() {
          synCache[key] = null;
          delete synPending[key];
          resolve(null);
        },
        timeout: 5000
      });
    } catch (e) {
      synCache[key] = null;
      resolve(null);
    }
  });
  return synPending[key];
}

function gr(m, s) {
  var u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return m + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function getHand(k) {
  if (leftKeys.has(k.toLowerCase())) return 'left';
  if (rightKeys.has(k.toLowerCase())) return 'right';
  return 'x';
}

function getCurrentWord(text, pos) {
  var start = pos;
  while (start > 0 && text[start - 1] !== ' ' && text[start - 1] !== '\n') {
    start--;
  }
  var end = pos;
  while (end < text.length && text[end] !== ' ' && text[end] !== '\n') {
    end++;
  }
  return text.slice(start, end).toLowerCase().replace(/[^a-z]/g, '');
}

function addCSS() {
  if (document.querySelector('#typing-sim-styles')) return;
  var s = document.createElement('style');
  s.id = 'typing-sim-styles';
  var css = '';
  css += '#typing-blocker{position:absolute;background:transparent;z-index:9999;display:none;cursor:not-allowed;pointer-events:none}';
  css += '.typing-blocker-active{pointer-events:auto !important;background:rgba(255,255,255,0.1) !important}';
  css += '.typing-simulator-button-active{background:#ef4444 !important;color:white !important;opacity:1 !important;box-shadow:0 2px 12px rgba(239,68,68,0.4) !important}';
  css += '#typing-simulator-panel{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#fff;padding:0;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.18);z-index:10000;width:440px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;display:none;overflow:hidden}';
  css += '.ts-header{background:linear-gradient(135deg,#4285f4,#5b9cf4);color:#fff;padding:18px 24px;position:relative}';
  css += '.ts-header h3{margin:0;font-size:17px;font-weight:600;letter-spacing:0.3px}';
  css += '.ts-header p{margin:6px 0 0;font-size:12px;opacity:0.85;font-weight:400}';
  css += '.ts-close{position:absolute;right:16px;top:16px;cursor:pointer;font-size:18px;color:#fff;opacity:0.8;width:24px;height:24px;display:flex;align-items:center;justify-content:center;border-radius:50%;transition:all 0.15s}';
  css += '.ts-close:hover{opacity:1;background:rgba(255,255,255,0.2)}';
  css += '.ts-body{padding:20px 24px}';
  css += '.ts-section{margin-bottom:16px}';
  css += '.ts-section-title{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.8px;color:#6b7280;margin-bottom:8px}';
  css += '.ts-select{width:100%;padding:10px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:14px;color:#1f2937;background:#f9fafb;outline:none;cursor:pointer;transition:border-color 0.15s}';
  css += '.ts-select:focus{border-color:#4285f4}';
  css += '.ts-textarea{width:100%;padding:12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:14px;color:#1f2937;background:#f9fafb;outline:none;resize:vertical;font-family:inherit;line-height:1.5;transition:border-color 0.15s;box-sizing:border-box}';
  css += '.ts-textarea:focus{border-color:#4285f4}';
  css += '.ts-textarea::placeholder{color:#9ca3af}';
  css += '.ts-info{display:flex;justify-content:space-between;align-items:center;margin-top:8px}';
  css += '.ts-estimate{font-size:12px;color:#6b7280}';
  css += '.ts-charcount{font-size:12px;color:#9ca3af}';
  css += '.ts-btn{width:100%;padding:12px;border:none;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer;transition:all 0.15s;letter-spacing:0.3px}';
  css += '.ts-btn-primary{background:#4285f4;color:#fff}';
  css += '.ts-btn-primary:hover{background:#3b78e7;box-shadow:0 2px 8px rgba(66,133,244,0.3)}';
  css += '.ts-toggle-row{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#f9fafb;border-radius:8px;cursor:pointer;transition:background 0.15s}';
  css += '.ts-toggle-row:hover{background:#f3f4f6}';
  css += '.ts-toggle-label{font-size:13px;color:#374151;font-weight:500}';
  css += '.ts-toggle-desc{font-size:11px;color:#9ca3af;margin-top:2px}';
  css += '.ts-switch{position:relative;width:36px;height:20px;flex-shrink:0}';
  css += '.ts-switch input{opacity:0;width:0;height:0}';
  css += '.ts-switch-slider{position:absolute;cursor:pointer;inset:0;background:#d1d5db;border-radius:20px;transition:0.2s}';
  css += '.ts-switch-slider:before{content:"";position:absolute;height:16px;width:16px;left:2px;bottom:2px;background:#fff;border-radius:50%;transition:0.2s}';
  css += '.ts-switch input:checked+.ts-switch-slider{background:#4285f4}';
  css += '.ts-switch input:checked+.ts-switch-slider:before{transform:translateX(16px)}';
  css += '.ts-adv-grid{display:none;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}';
  css += '.ts-adv-grid.visible{display:grid}';
  css += '.ts-param{display:flex;flex-direction:column}';
  css += '.ts-param label{font-size:11px;color:#6b7280;margin-bottom:4px;font-weight:500}';
  css += '.ts-param input{padding:8px 10px;border:1.5px solid #e5e7eb;border-radius:6px;font-size:13px;color:#1f2937;background:#f9fafb;outline:none;width:100%;box-sizing:border-box;transition:border-color 0.15s}';
  css += '.ts-param input:focus{border-color:#4285f4}';
  css += '.ts-features{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}';
  css += '.ts-tag{font-size:10px;padding:3px 8px;background:#eff6ff;color:#3b82f6;border-radius:10px;font-weight:500}';
  s.textContent = css;
  document.head.appendChild(s);
}

function createBlocker() {
  if (document.querySelector('#typing-blocker')) return;
  var b = document.createElement('div');
  b.id = 'typing-blocker';
  document.body.appendChild(b);
}

function updateEst() {
  var t = document.querySelector('#ts-text');
  if (!t) return;
  var adv = document.querySelector('#ts-adv-toggle');
  var sel = document.querySelector('#ts-profile');
  var base = (adv && adv.checked)
    ? parseFloat(document.querySelector('#p-baseIKI').value)
    : profiles[sel.value].baseIKI;
  var len = t.value.length;
  var sec = Math.round((len * base) / 1000);
  var m = Math.floor(sec / 60);
  var rs = sec % 60;
  var est = document.querySelector('#ts-estimate');
  if (est) est.textContent = m + 'm ' + rs + 's';
  var cc = document.querySelector('#ts-charcount');
  if (cc) cc.textContent = len + ' chars';
}

async function dispatchKey(win, doc, type, init) {
  var opts = Object.assign({}, init, {
    bubbles: true,
    cancelable: true,
    composed: true
  });
  var e = new win.KeyboardEvent(type, opts);
  Object.defineProperties(e, {
    keyCode: { value: init.keyCode },
    which: { value: init.which }
  });
  doc.dispatchEvent(e);
}

async function simKey(win, doc, timing) {
  var c = timing.key;
  if (c === '\n') {
    var e = {
      key: 'Enter', code: 'Enter',
      keyCode: 13, which: 13,
      timeStamp: Date.now()
    };
    await dispatchKey(win, doc, 'keydown', e);
    await _timer.delay(20);
    await dispatchKey(win, doc, 'keypress', e);
    await _timer.delay(10);
    await dispatchKey(win, doc, 'keyup', e);
    return;
  }
  var up = c !== c.toLowerCase();
  var code = 'Key' + c.toUpperCase();
  var kc = c.charCodeAt(0);
  var b = {
    key: c, code: code,
    keyCode: kc, which: kc,
    shiftKey: up, timeStamp: Date.now()
  };
  if (up) {
    var shiftDown = Object.assign({}, b, {
      key: 'Shift', keyCode: 16
    });
    await dispatchKey(win, doc, 'keydown', shiftDown);
  }
  await dispatchKey(win, doc, 'keydown', b);
  var holdTime = timing.keyupTime - timing.keydownTime;
  await _timer.delay(Math.min(30, holdTime));
  await dispatchKey(win, doc, 'keypress', b);
  await _timer.delay(20);
  await dispatchKey(win, doc, 'keyup', b);
  if (up) {
    var shiftUp = Object.assign({}, b, {
      key: 'Shift', keyCode: 16
    });
    await dispatchKey(win, doc, 'keyup', shiftUp);
  }
}

async function simBS(win, doc, cfg) {
  var e = {
    key: 'Backspace', code: 'Backspace',
    keyCode: 8, which: 8,
    timeStamp: Date.now()
  };
  await dispatchKey(win, doc, 'keydown', e);
  await _timer.delay(30);
  await dispatchKey(win, doc, 'keyup', e);
  await _timer.delay(gr(cfg.baseIKI, cfg.ikiSD));
}

function getContextIKI(cfg, ch, lastKey, text, i, progress) {
  var base = cfg.baseIKI;
  var sd = cfg.ikiSD;
  var prev = i > 0 ? text[i - 1] : '';

  // Inverted-U curve: warmup (slow) → peak (fast) → fatigue (slow)
  var warmupFade = progress < 0.15 ? (1 - progress / 0.15) : 0;
  var fatigueMul = 1 + warmupFade * 0.2 + Math.max(0, progress - 0.4) * 0.65;
  var fatigueSdMul = 1 + Math.max(0, progress - 0.3) * 0.4;

  // Random "re-reading" pause: 3% chance, 1-4 seconds
  if (i > 20 && Math.random() < 0.03) {
    return gr(2000, 800) * fatigueMul;
  }

  // Paragraph break (double newline) → long organizing pause
  if (ch === '\n' && prev === '\n') {
    return Math.max(200, gr(base * 4, sd * 1.5) * fatigueMul);
  }

  // Word boundary
  if (ch === ' ' || ch === '\n' || ch === '\t') {
    var wordPause = gr(base * 1.8, sd * 1.5 * fatigueSdMul);
    // 15% chance of longer thinking pause
    if (Math.random() < 0.15) {
      wordPause += gr(base * 2.5, sd);
    }
    return Math.max(80, wordPause * fatigueMul);
  }

  // After sentence-ending punctuation
  if ('.!?'.indexOf(prev) >= 0) {
    return Math.max(120, gr(base * 2.8, sd * 1.2) * fatigueMul);
  }
  if (',;:'.indexOf(prev) >= 0) {
    return Math.max(100, gr(base * 1.6, sd) * fatigueMul);
  }

  // First letter of word (after space)
  if (prev === ' ' || prev === '\n' || prev === '\t') {
    // Burst: common short words are typed very fast
    var word = getCurrentWord(text, i);
    if (burstWords.has(word)) {
      return Math.max(40, gr(base * 0.45, sd * 0.3) * fatigueMul);
    }
    return Math.max(70, gr(base * 1.15, sd * 0.8) * fatigueMul);
  }

  // Mid-word
  var digraph = (lastKey ? lastKey + ch : '').toLowerCase();
  var intraWord = gr(base * 0.65, sd * 0.5 * fatigueSdMul);
  if (fastDigraphs.has(digraph)) {
    intraWord *= 0.75;
  }

  // Burst words: even faster mid-word
  var curWord = getCurrentWord(text, i);
  if (burstWords.has(curWord)) {
    intraWord *= 0.7;
  }

  if (lastKey && ch.toLowerCase() === lastKey.toLowerCase()) {
    intraWord += gr(50, 15);
  }
  if (lastKey && getHand(lastKey) !== getHand(ch)) {
    intraWord -= gr(20, 8);
  }

  return Math.max(45, intraWord * fatigueMul);
}

// Dispatch a special key (arrows, Home, End, etc.) with modifiers
async function simSpecialKey(win, doc, key, code, keyCode, mods) {
  var evt = Object.assign({
    key: key, code: code,
    keyCode: keyCode, which: keyCode,
    timeStamp: Date.now()
  }, mods || {});
  await dispatchKey(win, doc, 'keydown', evt);
  await _timer.delay(gr(25, 8));
  await dispatchKey(win, doc, 'keyup', evt);
  await _timer.delay(gr(35, 12));
}

// Build word map from typed text: [{start, end, word}, ...]
function buildWordMap(text, upTo) {
  var words = [];
  var s = 0;
  while (s < upTo) {
    while (s < upTo && ' \n\t'.indexOf(text[s]) >= 0) s++;
    if (s >= upTo) break;
    var e = s;
    while (e < upTo && ' \n\t'.indexOf(text[e]) < 0) e++;
    var w = text.slice(s, e);
    if (w.length >= 3) {
      words.push({ start: s, end: e, word: w });
    }
    s = e;
  }
  return words;
}

// Word suffix mutations: things a student might change when revising
var suffixMutations = [
  { from: 'ed', to: 'ing' },
  { from: 'ing', to: 'ed' },
  { from: 's', to: '' },
  { from: '', to: 's' },
  { from: '', to: 'ed' },
  { from: '', to: 'ing' }
];

// Choose a random return-to-end navigation strategy
async function navToEnd(win, doc, cfg, typedLen, curWordIdx, totalWords) {
  var strategy = Math.floor(Math.random() * 4);
  var base = cfg.baseIKI;

  if (strategy === 0) {
    // Strategy A: Ctrl+End (direct jump)
    await simSpecialKey(win, doc, 'End', 'End', 35, { ctrlKey: true });
    await _timer.delay(gr(400, 150));

  } else if (strategy === 1) {
    // Strategy B: Down arrow spam + End key
    var downs = Math.floor(Math.random() * 8) + 3;
    for (var d = 0; d < downs; d++) {
      await simSpecialKey(win, doc, 'ArrowDown', 'ArrowDown', 40, {});
      if (Math.random() < 0.2) await _timer.delay(gr(100, 40));
    }
    await simSpecialKey(win, doc, 'End', 'End', 35, { ctrlKey: true });
    await _timer.delay(gr(300, 100));

  } else if (strategy === 2) {
    // Strategy C: Ctrl+Right word-by-word to the end (scanning)
    var wordsToEnd = totalWords - curWordIdx;
    var jumps = Math.min(wordsToEnd, 50);
    for (var w = 0; w < jumps; w++) {
      await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
        ctrlKey: true
      });
      // Occasionally pause while scanning
      if (Math.random() < 0.15) await _timer.delay(gr(200, 80));
    }
    // Then End to make sure we're at the very end
    await simSpecialKey(win, doc, 'End', 'End', 35, { ctrlKey: true });
    await _timer.delay(gr(300, 100));

  } else {
    // Strategy D: Page Down a few times + Ctrl+End
    var pages = Math.floor(Math.random() * 3) + 1;
    for (var p = 0; p < pages; p++) {
      await simSpecialKey(win, doc, 'PageDown', 'PageDown', 34, {});
      await _timer.delay(gr(400, 150));
    }
    await simSpecialKey(win, doc, 'End', 'End', 35, { ctrlKey: true });
    await _timer.delay(gr(300, 100));
  }
}

// Choose a random navigate-to-target strategy
async function navToTarget(win, doc, cfg, typedText, targetWord) {
  var strategy = Math.floor(Math.random() * 3);

  // Count words to target
  var wordsBeforeTarget = 0;
  var pos = 0;
  while (pos < targetWord.start) {
    while (pos < targetWord.start && ' \n\t'.indexOf(typedText[pos]) >= 0) pos++;
    if (pos >= targetWord.start) break;
    while (pos < typedText.length && ' \n\t'.indexOf(typedText[pos]) < 0) pos++;
    wordsBeforeTarget++;
  }

  // Count lines to target
  var linesBeforeTarget = 0;
  for (var li = 0; li < targetWord.start; li++) {
    if (typedText[li] === '\n') linesBeforeTarget++;
  }

  if (strategy === 0) {
    // Strategy A: Ctrl+Home then Ctrl+Right by words
    await simSpecialKey(win, doc, 'Home', 'Home', 36, { ctrlKey: true });
    await _timer.delay(gr(300, 100));
    for (var w = 0; w < wordsBeforeTarget; w++) {
      await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
        ctrlKey: true
      });
      if (Math.random() < 0.25) await _timer.delay(gr(120, 50));
    }

  } else if (strategy === 1) {
    // Strategy B: Ctrl+Home then Down arrows + Right arrows
    await simSpecialKey(win, doc, 'Home', 'Home', 36, { ctrlKey: true });
    await _timer.delay(gr(250, 80));
    for (var dl = 0; dl < linesBeforeTarget; dl++) {
      await simSpecialKey(win, doc, 'ArrowDown', 'ArrowDown', 40, {});
      if (Math.random() < 0.2) await _timer.delay(gr(150, 60));
    }
    // Move within line by words
    var wordsInLine = Math.floor(Math.random() * 5) + 1;
    for (var wr = 0; wr < wordsInLine; wr++) {
      await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
        ctrlKey: true
      });
    }

  } else {
    // Strategy C: Up arrows from current position (scrolling back)
    var ups = Math.floor(Math.random() * 12) + 4;
    for (var u = 0; u < ups; u++) {
      await simSpecialKey(win, doc, 'ArrowUp', 'ArrowUp', 38, {});
      if (Math.random() < 0.3) await _timer.delay(gr(200, 80));
    }
    // Land somewhere, then move by words to fine-tune
    var nudge = Math.floor(Math.random() * 6);
    for (var n = 0; n < nudge; n++) {
      await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
        ctrlKey: true
      });
    }
  }

  return wordsBeforeTarget;
}

// Generate a wrong suffix attempt for a word
function getWrongSuffix(word) {
  var lower = word.toLowerCase();
  var candidates = [];
  for (var m = 0; m < suffixMutations.length; m++) {
    var mut = suffixMutations[m];
    if (mut.from === '' && lower.length >= 3) {
      candidates.push(word + mut.to);
    } else if (mut.from.length > 0 && lower.length > mut.from.length
               && lower.slice(-mut.from.length) === mut.from) {
      candidates.push(word.slice(0, -mut.from.length) + mut.to);
    }
  }
  if (candidates.length === 0) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

// Type a word character by character
async function typeWord(win, doc, cfg, word) {
  for (var c = 0; c < word.length; c++) {
    var iki = gr(cfg.baseIKI * 0.7, cfg.ikiSD * 0.4);
    await _timer.delay(Math.max(50, iki));
    await simKey(win, doc, {
      key: word[c],
      keydownTime: Date.now(),
      keyupTime: Date.now() + gr(100, 20)
    });
  }
}

// Main back-revision: navigate back, edit a word, return
async function simBackRevision(win, doc, cfg, typedText, targetWord) {
  // 1. Pause to "re-read"
  await _timer.delay(gr(2000, 600));

  // 2. Navigate to target (random strategy)
  var wordIdx = await navToTarget(win, doc, cfg, typedText, targetWord);

  // 3. Pause — "found the spot"
  await _timer.delay(gr(800, 300));

  // 4. Select the word: Ctrl+Shift+Right
  await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
    ctrlKey: true, shiftKey: true
  });
  await _timer.delay(gr(400, 150));

  // 5. Decide what to do with the selected word
  var correctWord = targetWord.word;
  var isLongWord = correctWord.length >= 7;
  var useCopyPaste = isLongWord && Math.random() < 0.12;
  var doWrongFirst = Math.random() < 0.12;
  var wrongWord = doWrongFirst ? getWrongSuffix(correctWord) : null;

  if (useCopyPaste) {
    // Ctrl+C the selection, delete, Ctrl+V paste back (same word)
    await simSpecialKey(win, doc, 'c', 'KeyC', 67, { ctrlKey: true });
    await _timer.delay(gr(200, 60));
    var bsEvt = {
      key: 'Backspace', code: 'Backspace',
      keyCode: 8, which: 8, timeStamp: Date.now()
    };
    await dispatchKey(win, doc, 'keydown', bsEvt);
    await _timer.delay(30);
    await dispatchKey(win, doc, 'keyup', bsEvt);
    await _timer.delay(gr(600, 200));
    await simSpecialKey(win, doc, 'v', 'KeyV', 86, { ctrlKey: true });
    await _timer.delay(gr(300, 100));

  } else if (wrongWord) {
    // Type the wrong version first, pause, then delete and fix
    await typeWord(win, doc, cfg, wrongWord);
    // Pause — "hmm that's not right"
    await _timer.delay(gr(1200, 400));
    // Select the wrong word
    await simSpecialKey(win, doc, 'ArrowRight', 'ArrowRight', 39, {
      ctrlKey: true, shiftKey: true
    });
    // Hmm, select left instead since cursor is at end of word
    for (var bk = 0; bk < wrongWord.length; bk++) {
      await simSpecialKey(win, doc, 'ArrowLeft', 'ArrowLeft', 37, {
        shiftKey: true
      });
    }
    await _timer.delay(gr(300, 100));
    // Type the correct word (replaces selection)
    await typeWord(win, doc, cfg, correctWord);

  } else {
    // Just retype the correct word directly
    await typeWord(win, doc, cfg, correctWord);
  }

  // 6. Pause — "check the edit"
  await _timer.delay(gr(1000, 400));

  // 7. Return to end (random strategy)
  var totalWords = buildWordMap(typedText, typedText.length).length;
  await navToEnd(win, doc, cfg, typedText.length, wordIdx, totalWords);
}

// Inline revision: delete-and-retype the last word at cursor position
async function simInlineRevision(win, doc, cfg, text, pos) {
  var wlen = 0;
  var p = pos;
  while (p > 0 && text[p - 1] !== ' ' && text[p - 1] !== '\n') {
    p--;
    wlen++;
  }
  if (wlen < 3 || wlen > 10) return;

  var word = text.slice(pos - wlen, pos);
  var doWrongFirst = Math.random() < 0.12;
  var wrongWord = doWrongFirst ? getWrongSuffix(word) : null;

  // Pause to re-read
  await _timer.delay(gr(1500, 500));

  // Select backward by characters (Shift+Left)
  for (var s = 0; s < wlen; s++) {
    await simSpecialKey(win, doc, 'ArrowLeft', 'ArrowLeft', 37, {
      shiftKey: true
    });
  }

  // Delete selection
  var delEvt = {
    key: 'Backspace', code: 'Backspace',
    keyCode: 8, which: 8, timeStamp: Date.now()
  };
  await dispatchKey(win, doc, 'keydown', delEvt);
  await _timer.delay(30);
  await dispatchKey(win, doc, 'keyup', delEvt);

  // Think about rewriting
  await _timer.delay(gr(1200, 400));

  if (wrongWord) {
    // Type wrong version first
    await typeWord(win, doc, cfg, wrongWord);
    // Pause — "hmm that's wrong"
    await _timer.delay(gr(1200, 400));
    // Select backward to delete the wrong word
    for (var bk = 0; bk < wrongWord.length; bk++) {
      await simSpecialKey(win, doc, 'ArrowLeft', 'ArrowLeft', 37, {
        shiftKey: true
      });
    }
    await _timer.delay(gr(300, 100));
    // Type the correct word (replaces selection)
    await typeWord(win, doc, cfg, word);
  } else {
    // Re-type the correct word directly
    await typeWord(win, doc, cfg, word);
  }
}

// Phrase rewrite: type synonym version of upcoming words, delete, retype correct
async function simPhraseRewrite(win, doc, cfg, text, pos) {
  // Collect next 2-4 words
  var wordCount = 2 + Math.floor(Math.random() * 3);
  var end = pos;
  var wc = 0;
  while (end < text.length && wc < wordCount) {
    if (text[end] === ' ' || text[end] === '\n') wc++;
    end++;
  }
  var phrase = text.slice(pos, end);
  var words = phrase.split(/(\s+)/);
  // Try to swap one word with its synonym via API
  var swapped = false;
  var altWords = [];
  for (var w = 0; w < words.length; w++) {
    var clean = words[w].toLowerCase().replace(/[^a-z]/g, '');
    if (!swapped && clean.length >= 4) {
      var candidates = await fetchSynonym(clean);
      if (candidates && candidates.length > 0) {
        var syn = candidates[Math.floor(Math.random() * candidates.length)];
        if (words[w][0] === words[w][0].toUpperCase()) {
          syn = syn[0].toUpperCase() + syn.slice(1);
        }
        var trail = words[w].replace(/^[a-zA-Z]+/, '');
        altWords.push(syn + trail);
        swapped = true;
      } else {
        altWords.push(words[w]);
      }
    } else {
      altWords.push(words[w]);
    }
  }
  if (!swapped) return -1;
  var altPhrase = altWords.join('');

  // Type the wrong version
  await typeWord(win, doc, cfg, altPhrase);
  // Pause — "hmm, that's not quite right"
  await _timer.delay(gr(1800, 600));
  // Select backward and delete
  for (var d = 0; d < altPhrase.length; d++) {
    await simSpecialKey(win, doc, 'ArrowLeft', 'ArrowLeft', 37, {
      shiftKey: true
    });
  }
  await _timer.delay(gr(200, 80));
  var bsEvt = {
    key: 'Backspace', code: 'Backspace',
    keyCode: 8, which: 8, timeStamp: Date.now()
  };
  await dispatchKey(win, doc, 'keydown', bsEvt);
  await _timer.delay(30);
  await dispatchKey(win, doc, 'keyup', bsEvt);
  // Pause — "ok let me rephrase"
  await _timer.delay(gr(1000, 400));
  return end - pos;
}

// Hesitation delete: type 1-2 words at sentence start, delete, retype
async function simHesitationDelete(win, doc, cfg, text, pos) {
  var end = pos;
  var wc = 0;
  var target = 1 + Math.floor(Math.random() * 2);
  while (end < text.length && wc < target) {
    if (text[end] === ' ') wc++;
    end++;
  }
  if (end - pos < 3) return;
  var chunk = text.slice(pos, end);
  // Type the chunk
  await typeWord(win, doc, cfg, chunk);
  // Pause — "no wait..."
  await _timer.delay(gr(1500, 500));
  // Delete with Ctrl+Z (50%) or Backspace (50%)
  if (Math.random() < 0.5) {
    // Ctrl+Z: one undo per character is too many, use select+delete
    for (var s = 0; s < chunk.length; s++) {
      await simSpecialKey(win, doc, 'ArrowLeft', 'ArrowLeft', 37, {
        shiftKey: true
      });
    }
    var bsEvt = {
      key: 'Backspace', code: 'Backspace',
      keyCode: 8, which: 8, timeStamp: Date.now()
    };
    await dispatchKey(win, doc, 'keydown', bsEvt);
    await _timer.delay(30);
    await dispatchKey(win, doc, 'keyup', bsEvt);
  } else {
    for (var b = 0; b < chunk.length; b++) {
      await simBS(win, doc, cfg);
    }
  }
  // Pause — "ok, let me think again"
  await _timer.delay(gr(2000, 700));
}

// Scroll up to re-read earlier text, then return (no edits)
async function simScrollReread(win, doc, cfg, typedText) {
  await _timer.delay(gr(1500, 500));
  var totalLines = 0;
  for (var li = 0; li < typedText.length; li++) {
    if (typedText[li] === '\n') totalLines++;
  }
  if (totalLines < 3) return;
  var scrollLines = Math.floor(Math.random() * Math.min(totalLines, 12)) + 2;
  var usePageUp = scrollLines > 6 && Math.random() < 0.4;
  if (usePageUp) {
    var pages = Math.ceil(scrollLines / 6);
    for (var pg = 0; pg < pages; pg++) {
      await simSpecialKey(win, doc, 'PageUp', 'PageUp', 33, {});
      await _timer.delay(gr(300, 100));
    }
  } else {
    for (var u = 0; u < scrollLines; u++) {
      await simSpecialKey(win, doc, 'ArrowUp', 'ArrowUp', 38, {});
      if (Math.random() < 0.3) await _timer.delay(gr(150, 60));
    }
  }
  // Read for 2-4 seconds
  await _timer.delay(gr(3000, 800));
  // Return to end
  await simSpecialKey(win, doc, 'End', 'End', 35, { ctrlKey: true });
  await _timer.delay(gr(500, 200));
}

// Ctrl+Z undo (repeat n times)
async function simCtrlZ(win, doc, n) {
  for (var z = 0; z < n; z++) {
    await simSpecialKey(win, doc, 'z', 'KeyZ', 90, { ctrlKey: true });
    await _timer.delay(gr(80, 30));
  }
}

async function typeText(frame, text, cfg) {
  var win = frame.contentWindow;
  var doc = win.document;
  var skip = -1;
  var typed = '';
  var lastKey = null;
  var lastKT = 0;
  var prevKD = Date.now();
  var totalLen = text.length;
  var charsSinceRevision = 0;
  var burstChars = 0;
  var delayedTypo = null;
  currentSim = { typing: true };

  for (var i = 0; i < text.length; i++) {
    if (!currentSim.typing) break;
    var ch = text[i];
    var now = lastKT || Date.now();
    var progress = totalLen > 0 ? i / totalLen : 0;

    // Error rate follows same inverted-U (fewer errors at peak)
    var warmupErr = progress < 0.15 ? (1 - progress / 0.15) : 0;
    var curErrorRate = cfg.errorRate * (1 + warmupErr * 0.3
      + Math.max(0, progress - 0.4) * 0.8);

    // === THINK-BURST: long pause at sentence end, then burst ===
    if (burstChars <= 0 && ch === ' ' && i > 0
        && '.!?'.indexOf(text[i - 1]) >= 0 && Math.random() < 0.35) {
      await _timer.delay(gr(3500, 1200));
      burstChars = 40 + Math.floor(Math.random() * 50);
      prevKD = Date.now();
      lastKT = Date.now();
    }

    // === PHRASE REWRITE: type synonym version, delete, retype correct ===
    if (ch === ' ' && i > 50 && charsSinceRevision > 60
        && Math.random() < 0.03) {
      var prLen = await simPhraseRewrite(win, doc, cfg, text, i + 1);
      if (prLen > 0) {
        charsSinceRevision = 0;
        prevKD = Date.now();
        lastKT = Date.now();
      }
    }

    // === HESITATION DELETE: type start of sentence, delete, retype ===
    if (i > 30 && ch !== ' ' && i > 0
        && (text[i - 1] === '.' || text[i - 1] === '\n')
        && Math.random() < 0.04) {
      await simHesitationDelete(win, doc, cfg, text, i);
      charsSinceRevision = 0;
      prevKD = Date.now();
      lastKT = Date.now();
    }

    // === BACK REVISION: go back to earlier text and edit ===
    if (i > 200 && ch === ' ' && charsSinceRevision > 80
        && i > 0 && '.!?'.indexOf(text[i - 1]) >= 0
        && Math.random() < 0.035) {
      var wordMap = buildWordMap(text, i - 20);
      if (wordMap.length > 5) {
        var pickRange = Math.floor(wordMap.length * 0.7);
        var pick = wordMap[Math.floor(Math.random() * pickRange)];
        await simBackRevision(win, doc, cfg, text.slice(0, i), pick);
        charsSinceRevision = 0;
        prevKD = Date.now();
        lastKT = Date.now();
      }
    }

    // === SCROLL RE-READ: scroll up to read, no edits ===
    if (i > 300 && ch === ' ' && charsSinceRevision > 100
        && i > 0 && '.!?'.indexOf(text[i - 1]) >= 0
        && Math.random() < 0.015) {
      await simScrollReread(win, doc, cfg, text.slice(0, i));
      charsSinceRevision = 0;
      prevKD = Date.now();
      lastKT = Date.now();
    }

    // === INLINE REVISION: delete-and-retype the last word ===
    if (ch === ' ' && charsSinceRevision > 40 && Math.random() < 0.06) {
      await simInlineRevision(win, doc, cfg, text, i);
      charsSinceRevision = 0;
      prevKD = Date.now();
      lastKT = Date.now();
    }

    // === MICRO-BREAK: pause for 3-8 seconds every ~150-300 chars ===
    if (charsSinceRevision > 150 + Math.random() * 150) {
      if (ch === ' ' || ch === '.' || ch === '\n') {
        await _timer.delay(gr(5000, 1500));
        charsSinceRevision = 0;
        prevKD = Date.now();
        lastKT = Date.now();
      }
    }

    var iki = getContextIKI(cfg, ch, lastKey, text, i, progress);
    // Burst mode: type 30% faster after a thinking pause
    if (burstChars > 0) {
      iki *= 0.7;
      burstChars--;
    }

    var rollover = Math.random() < cfg.rolloverRatio && lastKT;
    var kdt = rollover ? lastKT - 30 : now + iki;
    var kut = kdt + gr(116.25, 23.88);
    var isTypo = false;
    var outKey = ch;

    if (i >= skip && Math.random() < curErrorRate) {
      var nb = neighbors[ch.toLowerCase()];
      if (nb) {
        outKey = nb[Math.floor(Math.random() * nb.length)];
        isTypo = true;
      }
    }

    var gap = kdt - prevKD;
    await _timer.delay(Math.max(10, gap));
    prevKD = kdt;
    lastKT = kdt;
    lastKey = ch;
    charsSinceRevision++;

    if (isTypo) {
      typed += outKey;
      await simKey(win, doc, {
        key: outKey,
        keydownTime: kdt,
        keyupTime: kut
      });
      if (Math.random() < cfg.errorCorrectionChance) {
        // Delayed notice: 30% chance to type 1-2 more chars before correcting
        if (Math.random() < 0.3 && i + 2 < text.length) {
          var extra = 1 + Math.floor(Math.random() * 2);
          for (var ex = 0; ex < extra && i + 1 < text.length; ex++) {
            i++;
            var nch = text[i];
            var nIki = gr(cfg.baseIKI * 0.7, cfg.ikiSD * 0.4);
            await _timer.delay(Math.max(40, nIki));
            typed += nch;
            await simKey(win, doc, {
              key: nch,
              keydownTime: Date.now(),
              keyupTime: Date.now() + gr(100, 20)
            });
          }
          // Pause — "wait, something's wrong"
          await _timer.delay(gr(600, 200));
          // Delete all (typo + extra chars)
          var totalDel = extra + 1;
          // 15% use Ctrl+Z instead of Backspace
          if (Math.random() < 0.15) {
            await simCtrlZ(win, doc, totalDel);
            for (var dz = 0; dz < totalDel; dz++) {
              typed = typed.slice(0, -1);
            }
          } else {
            for (var bd = 0; bd < totalDel; bd++) {
              typed = typed.slice(0, -1);
              await simBS(win, doc, cfg);
            }
          }
          i -= totalDel;
          skip = i + totalDel + 1;
          prevKD = Date.now();
        } else {
          // Immediate correction (original behavior)
          var maxDel = cfg.errorCorrectionRange;
          var cnt = Math.min(
            typed.length,
            Math.floor(Math.random() * maxDel) + 1
          );
          // 15% use Ctrl+Z instead of Backspace
          if (Math.random() < 0.15) {
            await simCtrlZ(win, doc, cnt);
            for (var cz = 0; cz < cnt; cz++) {
              typed = typed.slice(0, -1);
            }
          } else {
            for (var j = 0; j < cnt; j++) {
              typed = typed.slice(0, -1);
              await simBS(win, doc, cfg);
            }
          }
          i -= cnt;
          skip = i + cnt + 1;
          prevKD = Date.now();
        }
      }
    } else {
      typed += outKey;
      await simKey(win, doc, {
        key: outKey,
        keydownTime: kdt,
        keyupTime: kut
      });
    }
  }
  currentSim = null;
}

async function startTyping() {
  var ta = document.querySelector('#ts-text');
  var text = ta.value;
  if (!text) return alert('Please enter text to type.');

  var panel = document.querySelector('#typing-simulator-panel');
  panel.style.display = 'none';

  var blocker = document.querySelector('#typing-blocker');
  var btn = document.querySelector('#type-simulator-button');
  var editor = document.querySelector('.docs-editor-container');

  if (editor) {
    var r = editor.getBoundingClientRect();
    blocker.style.top = r.top + 'px';
    blocker.style.left = r.left + 'px';
    blocker.style.width = r.width + 'px';
    blocker.style.height = r.height + 'px';
    blocker.style.display = 'block';
  }

  blocker.classList.add('typing-blocker-active');
  btn.classList.add('typing-simulator-button-active');
  btn.textContent = 'Stop';

  var adv = document.querySelector('#ts-adv-toggle');
  var cfg;
  if (adv && adv.checked) {
    var gv = function(id) {
      return document.querySelector('#' + id).value;
    };
    cfg = {
      baseIKI: parseFloat(gv('p-baseIKI')),
      ikiSD: parseFloat(gv('p-ikiSD')),
      rolloverRatio: parseFloat(gv('p-rolloverRatio')),
      errorRate: parseFloat(gv('p-errorRate')),
      errorCorrectionRange: parseInt(gv('p-errorCorrectionRange')),
      errorCorrectionChance: parseFloat(gv('p-errorCorrectionChance'))
    };
  } else {
    var sel = document.querySelector('#ts-profile');
    cfg = profiles[sel.value];
  }

  var frame = document.querySelector('.docs-texteventtarget-iframe');
  var parsed = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  try {
    await typeText(frame, parsed, cfg);
  } finally {
    blocker.style.display = 'none';
    btn.classList.remove('typing-simulator-button-active');
    btn.textContent = 'Type';
    currentSim = null;
  }
}

function createUI() {
  if (document.querySelector('#type-simulator-button')) return;
  addCSS();
  createBlocker();

  // Floating button
  var btn = document.createElement('div');
  btn.id = 'type-simulator-button';
  btn.textContent = 'Type';
  btn.style.position = 'fixed';
  btn.style.bottom = '24px';
  btn.style.left = '24px';
  btn.style.zIndex = '10001';
  btn.style.background = 'linear-gradient(135deg,#4285f4,#5b9cf4)';
  btn.style.color = '#fff';
  btn.style.padding = '10px 20px';
  btn.style.borderRadius = '24px';
  btn.style.cursor = 'pointer';
  btn.style.fontFamily = '-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif';
  btn.style.fontSize = '13px';
  btn.style.fontWeight = '600';
  btn.style.boxShadow = '0 4px 14px rgba(66,133,244,0.35)';
  btn.style.userSelect = 'none';
  btn.style.letterSpacing = '0.5px';
  btn.style.transition = 'all 0.2s';
  document.body.appendChild(btn);

  // Panel
  var panel = document.createElement('div');
  panel.id = 'typing-simulator-panel';

  // Header
  var header = document.createElement('div');
  header.className = 'ts-header';
  var h3 = document.createElement('h3');
  h3.textContent = 'Typing Simulator';
  header.appendChild(h3);
  var subtitle = document.createElement('p');
  subtitle.textContent = 'Human-like typing with revisions, fatigue & natural rhythm';
  header.appendChild(subtitle);
  var closeb = document.createElement('span');
  closeb.className = 'ts-close';
  closeb.textContent = 'X';
  closeb.onclick = function() { panel.style.display = 'none'; };
  header.appendChild(closeb);
  panel.appendChild(header);

  // Body
  var body = document.createElement('div');
  body.className = 'ts-body';

  // Profile section
  var sec1 = document.createElement('div');
  sec1.className = 'ts-section';
  var st1 = document.createElement('div');
  st1.className = 'ts-section-title';
  st1.textContent = 'Typing Profile';
  sec1.appendChild(st1);
  var sel = document.createElement('select');
  sel.id = 'ts-profile';
  sel.className = 'ts-select';
  var oo = [
    ['average', 'Average  ~52 WPM  /  Balanced errors'],
    ['fast', 'Fast  ~75 WPM  /  More errors, less correction'],
    ['slow', 'Slow  ~25 WPM  /  Careful, few errors']
  ];
  for (var i = 0; i < oo.length; i++) {
    var o = document.createElement('option');
    o.value = oo[i][0];
    o.textContent = oo[i][1];
    sel.appendChild(o);
  }
  sec1.appendChild(sel);

  // Feature tags
  var feats = document.createElement('div');
  feats.className = 'ts-features';
  var tags = [
    'Warmup Curve', 'Think-Burst', 'Word Bursts',
    'Digraph Speed', 'Delayed Typo Fix', 'Ctrl+Z Undo',
    'Phrase Rewrite', 'Hesitation Delete',
    'Back Revisions', 'Scroll Re-read', 'Inline Edits', 'Micro-breaks'
  ];
  for (var ti = 0; ti < tags.length; ti++) {
    var tag = document.createElement('span');
    tag.className = 'ts-tag';
    tag.textContent = tags[ti];
    feats.appendChild(tag);
  }
  sec1.appendChild(feats);
  body.appendChild(sec1);

  // Advanced toggle
  var sec2 = document.createElement('div');
  sec2.className = 'ts-section';
  var toggleRow = document.createElement('div');
  toggleRow.className = 'ts-toggle-row';
  var toggleLeft = document.createElement('div');
  var tl1 = document.createElement('div');
  tl1.className = 'ts-toggle-label';
  tl1.textContent = 'Advanced Parameters';
  toggleLeft.appendChild(tl1);
  var tl2 = document.createElement('div');
  tl2.className = 'ts-toggle-desc';
  tl2.textContent = 'Fine-tune timing, errors & correction behavior';
  toggleLeft.appendChild(tl2);
  toggleRow.appendChild(toggleLeft);
  var sw = document.createElement('label');
  sw.className = 'ts-switch';
  var ac = document.createElement('input');
  ac.type = 'checkbox';
  ac.id = 'ts-adv-toggle';
  sw.appendChild(ac);
  var slider = document.createElement('span');
  slider.className = 'ts-switch-slider';
  sw.appendChild(slider);
  toggleRow.appendChild(sw);
  sec2.appendChild(toggleRow);

  // Advanced grid
  var advGrid = document.createElement('div');
  advGrid.className = 'ts-adv-grid';
  advGrid.id = 'ts-adv-grid';
  var pp = [
    ['Base Delay (ms)', 'p-baseIKI', '238.66', 'Avg gap between keys'],
    ['Variation', 'p-ikiSD', '111.60', 'Timing randomness (std dev)'],
    ['Error Rate', 'p-errorRate', '0.0117', 'Typo probability per key'],
    ['Key Overlap', 'p-rolloverRatio', '0.25', 'Next key before release'],
    ['Fix Range', 'p-errorCorrectionRange', '3', 'Backspaces per correction'],
    ['Fix Chance', 'p-errorCorrectionChance', '0.8', 'Probability of fixing typo']
  ];
  for (var j = 0; j < pp.length; j++) {
    var param = document.createElement('div');
    param.className = 'ts-param';
    var plb = document.createElement('label');
    plb.textContent = pp[j][0];
    plb.title = pp[j][3];
    param.appendChild(plb);
    var inp = document.createElement('input');
    inp.id = pp[j][1];
    inp.type = 'number';
    inp.step = 'any';
    inp.value = pp[j][2];
    inp.title = pp[j][3];
    param.appendChild(inp);
    advGrid.appendChild(param);
  }
  sec2.appendChild(advGrid);
  body.appendChild(sec2);

  // Text input section
  var sec3 = document.createElement('div');
  sec3.className = 'ts-section';
  var st3 = document.createElement('div');
  st3.className = 'ts-section-title';
  st3.textContent = 'Text Content';
  sec3.appendChild(st3);
  var ta = document.createElement('textarea');
  ta.id = 'ts-text';
  ta.className = 'ts-textarea';
  ta.rows = 5;
  ta.placeholder = 'Paste or type your text here...\nUse \\n for newline, \\t for tab.';
  sec3.appendChild(ta);
  var info = document.createElement('div');
  info.className = 'ts-info';
  var est = document.createElement('span');
  est.className = 'ts-estimate';
  est.id = 'ts-estimate';
  est.textContent = '0m 0s';
  info.appendChild(est);
  var cc = document.createElement('span');
  cc.className = 'ts-charcount';
  cc.id = 'ts-charcount';
  cc.textContent = '0 chars';
  info.appendChild(cc);
  sec3.appendChild(info);
  body.appendChild(sec3);

  // Start button
  var sb = document.createElement('button');
  sb.id = 'ts-start';
  sb.className = 'ts-btn ts-btn-primary';
  sb.textContent = 'Start Typing';
  body.appendChild(sb);

  panel.appendChild(body);
  document.body.appendChild(panel);

  // Events
  btn.onclick = function() {
    if (currentSim && currentSim.typing) {
      currentSim.typing = false;
      var bl = document.querySelector('#typing-blocker');
      bl.style.display = 'none';
      btn.classList.remove('typing-simulator-button-active');
      btn.textContent = 'Type';
      currentSim = null;
    } else {
      panel.style.display = 'block';
    }
  };

  toggleRow.onclick = function(e) {
    if (sw.contains(e.target)) return;
    ac.checked = !ac.checked;
    advGrid.classList.toggle('visible', ac.checked);
    updateEst();
  };

  ac.onchange = function() {
    advGrid.classList.toggle('visible', ac.checked);
    updateEst();
  };

  ta.oninput = updateEst;
  sel.onchange = updateEst;
  sb.onclick = startTyping;
}

function bootUI() {
  var titlebar = document.querySelector('.docs-titlebar-buttons');
  var existing = document.querySelector('#type-simulator-button');
  if (titlebar && !existing) {
    createUI();
  }
}

var _w = setInterval(function() {
  if (document.querySelector('.docs-titlebar-buttons')) {
    clearInterval(_w);
    createUI();
    var obs = new MutationObserver(function() {
      bootUI();
    });
    obs.observe(document.body, {
      childList: true,
      subtree: true
    });
    setInterval(bootUI, 2000);
  }
}, 500);

})();

'use strict';

const one = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));

function selectGroup(buttons, panels, initial = 0) {
  function choose(index) {
    buttons.forEach((button, k) => {
      button.setAttribute('aria-pressed', String(k === index));
      panels[k].hidden = k !== index;
    });
  }
  buttons.forEach((button, k) => button.addEventListener('click', () => choose(k)));
  choose(initial);
  return choose;
}

const stories = all('.stories button');
const anchors = stories.map(b => '#story-' + b.dataset.idx);
const chooseStory = selectGroup(stories, anchors.map(one));
selectGroup(all('.modes button'), all('.cmd'));
function openStory() {
  const index = anchors.indexOf(location.hash);
  if (index >= 0) chooseStory(index);
}
openStory();
addEventListener('hashchange', openStory);
stories.forEach((button, index) => button.addEventListener('click', () => {
  history.replaceState(null, '', anchors[index]);
  keepPosition();
}));
one('#sound-story').addEventListener('click', event => {
  event.preventDefault();
  const index = anchors.indexOf('#story-1');
  chooseStory(index);
  if (location.hash !== '#story-1') history.pushState(null, '', '#story-1');
  keepPosition();
  one('#try').scrollIntoView();
  stories[index].focus({preventScroll:true});
});

for (const panel of all('.scene')) {
  let changed = false;
  const button = panel.querySelector('.switch');
  button.addEventListener('click', () => {
    changed = !changed;
    const key = changed ? 'next' : 'first';
    panel.querySelectorAll('[data-first]').forEach(element => {
      const target = element === button ? button.querySelector('span') : element;
      target.textContent = element.dataset[key];
      if (target.hasAttribute('data-result')) target.lang = changed ? document.documentElement.lang : 'zh-Hant';
    });
  });
}

const mast = one('.mast');
const menu = one('.menu');
function toggle(open) {
  mast.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
  if (open) one('nav a').focus();
}
menu.addEventListener('click', () => toggle(!mast.classList.contains('open')));
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) toggle(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mast.classList.contains('open')) {
    toggle(false);
    menu.focus();
  }
});
mast.addEventListener('focusout', event => {
  if (!mast.contains(event.relatedTarget)) toggle(false);
});

const language = one('.language');
const alternate = language.href;
function keepPosition() {
  language.href = alternate + (['#try','#start','#architecture','#faq',...anchors].includes(location.hash) ? location.hash : '');
}
keepPosition();
addEventListener('hashchange', keepPosition);

const report = one('#copy-report');
let clearReport;
for (const button of all('.copy')) {
  button.addEventListener('click', async () => {
    const code = button.previousElementSibling;
    clearTimeout(clearReport);
    try {
      await navigator.clipboard.writeText(code.textContent);
      report.textContent = report.dataset.done;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      report.textContent = report.dataset.fail;
    }
    clearReport = setTimeout(() => { report.textContent = ''; }, 3500);
  });
}

// Two short porcelain strikes, synthesized only on an explicit gesture.
let audio, finish;
const listen = one('#listen');
const art = one('.art');
listen.addEventListener('click', async () => {
  if (art.classList.contains('playing')) return;
  art.classList.remove('arrival');
  void art.offsetWidth;
  art.classList.add('playing');
  clearTimeout(finish);
  finish = setTimeout(() => art.classList.remove('playing'), 2700);
  try {
    audio ??= new AudioContext();
    await audio.resume();
    const now = audio.currentTime + 0.02;
    for (const offset of [0, 0.31]) {
      const start = now + offset;
      for (const [hz, level, decay] of [[936,0.105,0.39],[2013,0.054,0.21],[3372,0.027,0.13],[602,0.03,0.06]]) {
        const wave = audio.createOscillator();
        const volume = audio.createGain();
        wave.frequency.value = hz * (offset ? 1.018 : 1);
        volume.gain.setValueAtTime(0, start);
        volume.gain.linearRampToValueAtTime(level, start + 0.003);
        volume.gain.exponentialRampToValueAtTime(0.0001, start + decay);
        wave.connect(volume).connect(audio.destination);
        wave.start(start);
        wave.stop(start + decay + 0.01);
      }
    }
    one('#listen span').textContent = listen.dataset.replay;
    one('#audio-report').textContent = '';
  } catch {
    one('#audio-report').textContent = listen.dataset.failure;
  }
});

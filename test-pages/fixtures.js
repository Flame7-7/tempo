const counter = document.querySelector('#counter');
const canvas = document.querySelector('#ball');
const drawing = canvas.getContext('2d');
const race = document.querySelector('#race');
let ticks = 0;
let frames = 0;
let x = 20;
let direction = 1;
let request = 0;

setInterval(() => { counter.value = String(++ticks); }, 100);

function draw(timestamp) {
  frames++;
  x += direction * 3;
  if (x >= 300 || x <= 20) direction *= -1;
  drawing.clearRect(0, 0, canvas.width, canvas.height);
  drawing.fillStyle = '#bef264';
  drawing.beginPath();
  drawing.arc(x, 50, 12, 0, Math.PI * 2);
  drawing.fill();
  canvas.dataset.x = String(x);
  canvas.dataset.frames = String(frames);
  canvas.dataset.timestamp = String(timestamp);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

document.querySelector('#start-race').addEventListener('click', () => {
  const staleId = ++request;
  const currentId = ++request;
  race.value = 'Loading';
  setTimeout(showResponse, 60, currentId, 'New response');
  // An old request completes late and overwrites the newer response.
  setTimeout((id, value) => {
    race.dataset.request = String(id);
    race.value = value;
  }, 90, staleId, 'Stale response');
});

function showResponse(id, value) {
  if (id === request) race.value = value;
}

document.querySelector('#transition').addEventListener('click', () => {
  document.querySelector('#transitioning').classList.toggle('moving');
});

for (const [id, path, options] of [
  ['worker', './worker.js', undefined],
  ['module-worker', './module-worker.js', { type: 'module' }],
]) {
  const output = document.getElementById(id);
  const worker = new Worker(path, options);
  worker.addEventListener('message', ({ data }) => {
    if (data.type === 'echo') output.dataset.echo = data.value;
    else {
      output.value = String(data.count);
      output.dataset.now = String(data.now);
    }
  });
  worker.addEventListener('error', () => { output.value = 'Unavailable'; });
  worker.postMessage('hello');
}

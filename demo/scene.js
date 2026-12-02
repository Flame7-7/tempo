const canvas = document.querySelector('canvas');
const brush = canvas.getContext('2d');
const ticks = document.querySelector('#ticks');
let count = 0;

setInterval(() => { ticks.value = String(++count); }, 100);

let initial;
function draw(now) {
  initial ??= now;
  const phase = (now - initial) / 480;
  brush.clearRect(0, 0, canvas.width, canvas.height);
  brush.strokeStyle = '#394e44';
  brush.lineWidth = 1;
  for (let i = 28; i < canvas.width; i += 24) {
    brush.beginPath();
    brush.moveTo(i, 12);
    brush.lineTo(i, 103);
    brush.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const x = 180 + Math.sin(phase - i * 0.17) * 141;
    const y = 57 + Math.cos((phase - i * 0.17) * 1.7) * 31;
    brush.fillStyle = 'rgba(174, 235, 197, ' + (1 - i * 0.15) + ')';
    brush.beginPath();
    brush.arc(x, y, 11 - i, 0, Math.PI * 2);
    brush.fill();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

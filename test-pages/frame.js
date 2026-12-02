const output = document.querySelector('#frame-counter');
let count = 0;
setInterval(() => { output.value = String(++count); }, 100);

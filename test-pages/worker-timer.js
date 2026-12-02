let count = 0;
setInterval(() => postMessage({ count: ++count, now: Date.now() }), 100);
addEventListener('message', ({ data }) => postMessage({ type: 'echo', value: data }));

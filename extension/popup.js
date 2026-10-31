const api = globalThis.browser ?? chrome;
const open = path => api.tabs.create({ url: api.runtime.getURL(path) }).then(() => window.close());
document.getElementById('insights').onclick = () => open('insights.html');
document.getElementById('puzzles').onclick = () => open('puzzles.html');
document.getElementById('rep').onclick = () => open('repertoire.html');
document.getElementById('clone').onclick = () => open('clone.html');
document.getElementById('analyze').onclick = () => {
  const pgn = document.getElementById('pgn').value.trim();
  if (pgn) open('review.html#' + encodeURIComponent(JSON.stringify({ pgn })));
};

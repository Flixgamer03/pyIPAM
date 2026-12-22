(function () {
  var t = null;
  try { t = localStorage.getItem('ipam.theme'); } catch (e) {}
  try { if (localStorage.getItem('ipam.glass') === '1') document.documentElement.setAttribute('data-glass', ''); } catch (e) {}
  if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
})();

/* ── Menu on small screens ──────────────────────────────── */

(function () {
  var button = document.querySelector('.docs-menu');
  var nav = document.querySelector('.docs-nav');
  if (!button || !nav) return;

  button.addEventListener('click', function () {
    button.setAttribute('aria-expanded', String(nav.classList.toggle('is-open')));
  });
})();

/* ── Mark the section being read in "On this page" ──────── */

(function () {
  var links = Array.from(document.querySelectorAll('.docs-toc a'));
  if (links.length === 0) return;

  var headings = links.map(function (link) {
    return document.getElementById(link.getAttribute('href').slice(1));
  });

  function update() {
    var current = 0;
    headings.forEach(function (heading, i) {
      if (heading.getBoundingClientRect().top < 120) current = i;
    });
    links.forEach(function (link, i) {
      link.classList.toggle('is-active', i === current);
    });
  }

  document.addEventListener('scroll', update, { passive: true });
  update();
})();

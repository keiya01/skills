const toc = document.querySelector('.toc');
const narrow = () => innerWidth <= 1000;
if (toc) {
  if (narrow()) toc.open = false;
  toc.addEventListener('click', (e) => { if (e.target.closest('a') && narrow()) toc.open = false; });
  const links = [...toc.querySelectorAll('a')].map((a) => [a, document.getElementById(a.hash.slice(1))]);
  // 今読んでいる見出しを目次で示す
  let queued = 0;
  const follow = () => {
    queued = 0;
    let now = links[0][0];
    for (const [a, target] of links) if (target.getBoundingClientRect().top < Math.min(240, innerHeight * 0.3)) now = a;
    if (now.classList.contains('on')) return;
    for (const [a] of links) a.classList.toggle('on', a === now);
    for (const s of toc.querySelectorAll('.sub')) s.classList.toggle('show', s.contains(now) || s.previousElementSibling === now);
    const r = now.getBoundingClientRect();
    if (!narrow() && (r.top < 0 || r.bottom > innerHeight)) toc.scrollTop += r.top - innerHeight / 2;
  };
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(follow); }, { passive: true });
  follow();
}
// 閉じている全ソースの中へ移るときは、先に開く
const jump = () => {
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const box = target?.closest('details.source');
  if (!box) return;
  box.open = true;
  target.scrollIntoView({ block: target === box ? 'start' : 'center', inline: 'start' });
};
addEventListener('hashchange', jump);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#L-"], a[href^="#f-"]');
  if (a && a.hash === location.hash) { e.preventDefault(); jump(); }
});
jump();

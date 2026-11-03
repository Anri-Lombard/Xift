globalThis.Xift = globalThis.Xift || {};

// A rejected post crumbles into grain and falls through the sieve. The grain is
// drawn on a throwaway canvas because a post's text can't be split apart, and the
// post itself is masked in step so the words seem to turn into it. Each function
// returns a cancel callback, and the end state never depends on a frame being
// drawn: reduced motion takes the same paths with no animation.
(() => {
  const SWEEP_MS = 260;
  const SWEEP_CURVE = 1.15;
  const RESIZE_MS = 200;
  const ARC_MS = 240;
  const SETTLE_MS = 220;
  const RING_MS = 180;
  const SHED_MS = 300;
  const GRAVITY = 1900;
  const AMBER = '#e2a64f';
  const MAX_GRAINS = 700;
  const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ink = () => getComputedStyle(document.documentElement).getPropertyValue('--xift-ink') || 'currentColor';
  const easeOutCubic = (t) => 1 - (1 - t) ** 3;
  const random = (low, high) => low + Math.random() * (high - low);

  function grainsFor(article) {
    const box = article.getBoundingClientRect();
    const grains = [];
    const add = (x, y, size, alpha) => {
      if (y < 0 || y > innerHeight) return;
      grains.push({
        x,
        y,
        depth: (y - box.top) / box.height,
        size,
        alpha,
        drift: random(-35, 35),
        lift: random(-70, 10),
        weight: random(0.45, 1.3),
        delay: random(0, 50),
        life: random(0.3, 0.55),
      });
    };

    const body = article.querySelector('div[dir="auto"]');
    const lines = [];
    if (body) {
      const range = document.createRange();
      range.selectNodeContents(body);
      lines.push(...range.getClientRects());
    }
    const width = lines.reduce((sum, line) => sum + line.width, 0);
    const spacing = Math.max(3.2, width / MAX_GRAINS);
    for (const line of lines) {
      for (let i = 0; i < line.width / spacing; i++) {
        add(random(line.left, line.right), random(line.top, line.bottom), random(1, 2.4), random(0.7, 1));
      }
    }
    // The rest of the post (avatar, name, media) goes too, more thinly.
    const rest = Math.min(300, (box.width * box.height) / 600);
    for (let i = 0; i < rest; i++) {
      add(random(box.left, box.right), random(box.top, box.bottom), random(1, 2), random(0.25, 0.5));
    }
    return { box, grains, lastLine: lines[lines.length - 1] };
  }

  function makeLayer(box) {
    const left = Math.max(0, box.left - 40);
    const top = Math.max(0, box.top - 60);
    const width = Math.min(innerWidth, box.right + 40) - left;
    const height = Math.min(innerHeight, box.bottom + 180) - top;
    const scale = devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.className = 'xift-grain';
    canvas.width = width * scale;
    canvas.height = height * scale;
    Object.assign(canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    document.documentElement.append(canvas);
    const context = canvas.getContext('2d');
    const scrollStart = scrollY;
    return {
      canvas,
      context,
      begin() {
        context.setTransform(scale, 0, 0, scale, -left * scale, (-top + scrollStart - scrollY) * scale);
        context.clearRect(left, top - height, width, height * 3);
      },
    };
  }

  function drawAmber(context, x, y) {
    context.globalAlpha = 1;
    context.fillStyle = AMBER;
    context.beginPath();
    context.arc(x, y, 3, 0, Math.PI * 2);
    context.fill();
  }

  // Animates height and padding together, since a box can't shrink below its padding.
  function resize(element, opening) {
    const style = getComputedStyle(element);
    const open = { minHeight: '0px', height: `${element.offsetHeight}px`, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, opacity: 1 };
    const shut = { minHeight: '0px', height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
    element.style.overflow = 'hidden';
    element.style.boxSizing = 'border-box';
    return element.animate(opening ? [shut, open] : [open, shut], { duration: RESIZE_MS, easing: EASE_OUT, fill: 'both' });
  }

  function release(element, animation) {
    animation?.cancel();
    element.style.overflow = '';
    element.style.boxSizing = '';
    element.style.maskImage = '';
  }

  function loop(frame) {
    const start = performance.now();
    let handle = requestAnimationFrame(function tick(now) {
      if (frame(now - start)) handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }

  // The row lands under the pointer that clicked Slop, so its buttons ignore the
  // pointer until it moves. Otherwise a double click undoes the first click.
  function holdUntilPointerMoves(row) {
    row.dataset.xiftFresh = '';
    const moved = (event) => {
      if (!event.movementX && !event.movementY) return;
      delete row.dataset.xiftFresh;
      removeEventListener('pointermove', moved, true);
    };
    addEventListener('pointermove', moved, true);
  }

  // The button leaves the post before the mask reaches it, shedding its specks.
  Xift.shedPill = (pill) => {
    if (calm()) return;
    const box = pill.getBoundingClientRect();
    Object.assign(pill.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, right: 'auto' });
    pill.classList.add('xift-mark-shed');
    pill.tabIndex = -1;
    document.documentElement.append(pill);
    setTimeout(() => pill.remove(), SHED_MS);
  };

  Xift.siftOut = (article, row, done, onRowShown) => {
    const dot = row?.querySelector('.xift-dot');
    const reveal = () => {
      if (!row) return;
      row.hidden = false;
      holdUntilPointerMoves(row);
      onRowShown?.();
    };
    if (calm()) {
      reveal();
      dot?.classList.remove('xift-dot-waiting');
      row?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      done();
      return () => {};
    }

    // The post stays clickable while it falls, and a click on it would open it.
    const parent = article.parentElement;
    const swallow = (event) => {
      if (!article.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    parent.addEventListener('click', swallow, true);

    const { box, grains, lastLine } = grainsFor(article);
    const layer = makeLayer(box);
    const colour = ink();
    const amberStart = lastLine
      ? { x: random(lastLine.left, lastLine.right), y: lastLine.top + lastLine.height / 2 }
      : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    amberStart.depth = (amberStart.y - box.top) / box.height;
    let amberDone = !dot;
    let arcFrom = null;
    let collapsing = null;
    let rowOpening = null;

    const cleanup = () => {
      layer.canvas.remove();
      parent.removeEventListener('click', swallow, true);
      release(article, collapsing);
      if (row) release(row, rowOpening);
    };
    const released = (depth) => SWEEP_MS * depth ** (1 / SWEEP_CURVE);

    const stop = loop((t) => {
      const progress = Math.min(1, (t / SWEEP_MS) ** SWEEP_CURVE);
      const edge = progress * 116;
      article.style.maskImage = `linear-gradient(to bottom, transparent ${edge - 16}%, black ${edge}%)`;

      if (t >= SWEEP_MS && !collapsing) {
        collapsing = resize(article, false);
        if (row) {
          reveal();
          rowOpening = resize(row, true);
        }
      }

      layer.begin();
      const { context } = layer;
      context.fillStyle = colour;
      let alive = t < SWEEP_MS;
      for (const g of grains) {
        const age = (t - released(g.depth) - g.delay) / 1000;
        if (age < 0 || age > g.life) continue;
        alive = true;
        const fade = age / g.life;
        context.globalAlpha = g.alpha * (1 - fade * fade);
        context.fillRect(g.x + g.drift * age, g.y + g.lift * age + (GRAVITY * g.weight * age * age) / 2, g.size, g.size);
      }

      // One amber grain falls with the rest, then hops up into the note's dot.
      if (!amberDone) {
        alive = true;
        const age = (t - released(amberStart.depth)) / 1000;
        const x = amberStart.x;
        const y = amberStart.y + (GRAVITY * 0.35 * Math.max(0, age) ** 2) / 2;
        if (t < SWEEP_MS) {
          if (age >= 0) drawAmber(context, x, y);
        } else {
          arcFrom = arcFrom || { x, y, t };
          const u = Math.min(1, (t - arcFrom.t) / ARC_MS);
          const target = dot.getBoundingClientRect();
          const toX = target.left + target.width / 2;
          const toY = target.top + target.height / 2;
          const rise = Math.max(30, (arcFrom.y - toY) * 0.3);
          drawAmber(
            context,
            arcFrom.x + (toX - arcFrom.x) * u,
            arcFrom.y + (toY - arcFrom.y) * u - rise * Math.sin(Math.PI * u)
          );
          if (u === 1) {
            amberDone = true;
            dot.classList.remove('xift-dot-waiting');
            dot.classList.add('xift-dot-caught');
          }
        }
      }

      if (alive || (collapsing && collapsing.playState === 'running') || (rowOpening && rowOpening.playState === 'running')) return true;
      done();
      cleanup();
      return false;
    });

    return () => {
      stop();
      cleanup();
    };
  };

  Xift.siftIn = (article, row, done) => {
    if (calm()) {
      article.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      done();
      return () => {};
    }
    const dot = row?.querySelector('.xift-dot');
    const { box, grains, lastLine } = grainsFor(article);
    const layer = makeLayer(box);
    const colour = ink();
    const opening = resize(article, true);
    article.animate([{ transform: 'translateY(8px)' }, { transform: 'none' }], { duration: SWEEP_MS + SETTLE_MS, easing: EASE_OUT });
    const origin = dot?.getBoundingClientRect();
    const firstLine = lastLine ? { x: lastLine.left + lastLine.width / 2, y: box.top + 24 } : { x: box.left + box.width / 2, y: box.top + 24 };
    dot?.classList.add('xift-dot-waiting');

    const cleanup = () => {
      layer.canvas.remove();
      release(article, opening);
    };
    const total = SWEEP_MS + SETTLE_MS;

    const stop = loop((t) => {
      const progress = Math.min(1, t / SWEEP_MS);
      const edge = progress * 116 - 16;
      article.style.maskImage = `linear-gradient(to bottom, black ${edge}%, transparent ${edge + 16}%)`;

      layer.begin();
      const { context } = layer;
      context.fillStyle = colour;
      for (const g of grains) {
        const u = Math.min(1, Math.max(0, (t - g.depth * SWEEP_MS * 0.8) / SETTLE_MS));
        if (u === 0 || u === 1) continue;
        const eased = easeOutCubic(u);
        context.globalAlpha = g.alpha * Math.sin(Math.PI * u);
        context.fillRect(g.x + g.drift * (1 - eased), g.y + (40 + g.lift * -1) * (1 - eased), g.size, g.size);
      }
      if (origin && t < ARC_MS) {
        const u = t / ARC_MS;
        const fromX = origin.left + origin.width / 2;
        const fromY = origin.top + origin.height / 2;
        drawAmber(context, fromX + (firstLine.x - fromX) * u, fromY + (firstLine.y - fromY) * u - 34 * Math.sin(Math.PI * u));
      } else if (origin && t < ARC_MS + RING_MS) {
        // The grain lands with a small ring, which is the sign the post was kept.
        const u = (t - ARC_MS) / RING_MS;
        context.globalAlpha = 1 - u;
        context.strokeStyle = AMBER;
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(firstLine.x, firstLine.y, 3 + 13 * easeOutCubic(u), 0, Math.PI * 2);
        context.stroke();
      }
      if (t < total) return true;
      done();
      cleanup();
      return false;
    });

    return () => {
      stop();
      cleanup();
    };
  };

  Xift.peek = (article, done) => {
    if (calm()) {
      done();
      return () => {};
    }
    const opening = resize(article, true);
    opening.finished.then(() => {
      release(article, opening);
      done();
    }, () => {});
    return () => release(article, opening);
  };

  Xift.closeRow = (row) => {
    if (calm()) {
      row.remove();
      return;
    }
    resize(row, false).finished.then(() => row.remove(), () => {});
  };
})();

// LABYRINTH // Neon Depths — input: keyboard, mouse and touch, one contract.
// The shell registers callbacks once; this module translates raw events into
// game intents (step, dash, hint, pause...) and tracks which keys are held so
// movement answers at once and never sticks. Mouse play is click-to-walk: a
// click names a cell, the shell paths there. Touch is swipe plus the dpad.

const KEY_DIRECTIONS = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
};

export function createInput(canvas, callbacks, cellFromPoint) {
  const heldKeys = new Set();
  let heldDirection = null;
  let dashHeld = false;
  let touchStart = null;

  function refreshHeldDirection() {
    heldDirection = heldKeys.size > 0 ? KEY_DIRECTIONS[[...heldKeys].pop()] : null;
  }

  addEventListener('keydown', (event) => {
    if (KEY_DIRECTIONS[event.code]) {
      event.preventDefault();
      heldKeys.add(event.code);
      refreshHeldDirection();
      callbacks.onStep(...KEY_DIRECTIONS[event.code]);
    }
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') dashHeld = true;
    if (event.code === 'KeyH') callbacks.onHint();
    if (event.code === 'KeyT') callbacks.onToggleCoach();
    if (event.code === 'KeyV') callbacks.onToggleContrast();
    if (event.code === 'KeyN') callbacks.onToggleMotion();
    if (event.code === 'KeyB') callbacks.onToggleBreadcrumbs();
    if (event.code === 'KeyM') callbacks.onToggleMute();
    if (event.code === 'KeyP' || event.code === 'Escape') callbacks.onTogglePause();
    if (event.code === 'KeyR') callbacks.onRestart();
    if (event.code === 'Enter' || event.code === 'Space') callbacks.onConfirm();
  });

  addEventListener('keyup', (event) => {
    heldKeys.delete(event.code);
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') dashHeld = false;
    refreshHeldDirection();
  });

  // Mouse: click (or tap) a cell and the runner walks the shortest route
  // there; any movement key takes control back instantly.
  canvas.addEventListener('pointerdown', (event) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const cell = cellFromPoint((event.clientX - rect.left) * scaleX, (event.clientY - rect.top) * scaleY);
    if (cell) callbacks.onWalkTo(cell[0], cell[1]);
  });

  canvas.addEventListener('touchstart', (event) => {
    touchStart = [event.touches[0].clientX, event.touches[0].clientY];
  }, { passive: true });

  canvas.addEventListener('touchend', (event) => {
    if (!touchStart) return;
    const dx = event.changedTouches[0].clientX - touchStart[0];
    const dy = event.changedTouches[0].clientY - touchStart[1];
    if (Math.abs(dx) > 24 || Math.abs(dy) > 24) {
      const horizontal = Math.abs(dx) > Math.abs(dy);
      callbacks.onStep(horizontal ? Math.sign(dx) : 0, horizontal ? 0 : Math.sign(dy));
    }
    touchStart = null;
  }, { passive: true });

  // The dpad repeats while held, so touch play chains steps like a held
  // key instead of demanding a tap per cell.
  document.querySelectorAll('#dpad button[data-dir]').forEach((button) => {
    const [dx, dy] = button.dataset.dir.split(',').map(Number);
    let repeatTimer = null;
    const stop = () => {
      if (repeatTimer) clearInterval(repeatTimer);
      repeatTimer = null;
    };
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      callbacks.onStep(dx, dy);
      stop();
      repeatTimer = setInterval(() => callbacks.onStep(dx, dy), 150);
    });
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointerleave', stop);
    button.addEventListener('pointercancel', stop);
  });

  const dashButton = document.getElementById('dashBtn');
  if (dashButton) {
    dashButton.addEventListener('click', () => {
      dashHeld = true;
      callbacks.onDashTap();
      setTimeout(() => { dashHeld = false; }, 350);
    });
  }

  return {
    heldDirection: () => heldDirection,
    dashHeld: () => dashHeld,
  };
}

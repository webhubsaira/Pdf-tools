/**
 * Mark the document as JavaScript-capable before first paint.
 *
 * The reveal animations in `css/motion.css` hide `[data-reveal]` elements, but only under
 * `.js-reveal`. If the class were added from the main bundle the page would flash, and if it
 * were added by an inline script the Content-Security-Policy would need a hash or
 * `'unsafe-inline'`. A tiny same-origin file keeps both problems away.
 */
document.documentElement.classList.add('js-reveal');

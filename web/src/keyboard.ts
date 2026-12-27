import { useEffect, useRef, type RefObject } from 'react';

/** Fits the app into the space the phone's keyboard leaves free. styles.css uses --height, and hides the nav while `typing` is set. */
const root = document.documentElement, KEYBOARD = 150;   // a keyboard is always taller than this, and the browser's address bar never is

export function fitKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  let width = 0, full = 0;   // the tallest the screen has been at this width, so without a keyboard
  const fit = () => {
    if (view.scale > 1.01) return;   // zoomed in with two fingers, which also makes the view smaller
    if (view.width !== width) { width = view.width; full = 0; }
    full = Math.max(full, view.height);
    const box = document.activeElement, typing = box instanceof HTMLInputElement && full - view.height > KEYBOARD;
    root.classList.toggle('typing', typing);
    if (typing) root.style.setProperty('--height', `${view.height}px`); else root.style.removeProperty('--height');
    if (typing && box.closest('.composer')) window.scrollTo(0, 0);   // iPhones move the page up by themselves
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  fit();
}

/** Keeps the newest message of a list in view when the keyboard or the emojis take some of the space. Not while the fan has scrolled up to read. */
export function useNewest(list: RefObject<HTMLUListElement | null>) {
  const atEnd = useRef(true), toEnd = () => { const page = list.current?.closest('.page'); page?.scrollTo(0, page.scrollHeight); };
  useEffect(() => {
    const page = list.current!.closest('.page')!, scrolled = () => { atEnd.current = page.scrollHeight - page.scrollTop - page.clientHeight < 80; };
    const resized = new ResizeObserver(() => { if (atEnd.current && list.current?.childElementCount) toEnd(); });
    page.addEventListener('scroll', scrolled);
    resized.observe(page);
    return () => { page.removeEventListener('scroll', scrolled); resized.disconnect(); };
  }, []);
  return { atEnd, toEnd };
}

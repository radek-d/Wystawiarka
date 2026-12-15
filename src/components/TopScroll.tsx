'use client';
// Poziomy pasek przewijania także nad szeroką tabelą (zsynchronizowany z dolnym), żeby nie trzeba było zjeżdżać na dół listy.
import { useEffect, useRef, useState } from 'react';

export function TopScroll({ children }: { children: React.ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.scrollWidth > el.clientWidth ? el.scrollWidth : 0));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => { if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft; };
  return (
    <>
      {width > 0 && (
        <div ref={top} aria-hidden className="overflow-x-auto" onScroll={() => sync(top.current, body.current)}>
          <div style={{ width, height: 1 }} />
        </div>
      )}
      <div ref={body} className="relative overflow-x-auto" onScroll={() => sync(body.current, top.current)}>{children}</div>
    </>
  );
}

import React, { useEffect, useRef, useState } from 'react';

// Render visible codes locally. The preview, printable stand and payment QR
// no longer wait for a third-party image request.
export function useQrCode(value) {
  const [code, setCode] = useState(null);
  useEffect(() => {
    if (!value) return;
    let cancelled = false;
    import('qrcode').then(async ({ default: qr }) => {
      if (cancelled) return;
      const src = await qr.toDataURL(value, { margin: 4, scale: 10 });
      if (!cancelled) setCode({ value, src });
    }).catch(err => console.error('QR generation failed', err));
    return () => { cancelled = true; };
  }, [value]);
  return code?.value === value ? code.src : undefined;
}

export default function QrImage({ value, alt, className, eager = false }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(eager);
  const src = useQrCode(visible ? value : null);
  useEffect(() => {
    if (visible) return;
    if (!window.IntersectionObserver) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '150px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  return <img ref={ref} src={src} alt={src ? alt : ''} className={className} decoding="async" />;
}

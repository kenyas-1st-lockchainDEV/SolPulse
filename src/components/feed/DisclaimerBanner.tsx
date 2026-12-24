import React from 'react';

export default function DisclaimerBanner() {
  return (
    <aside
      className="hidden max-w-md rounded-full border border-white/10 bg-black/85 px-3 py-1.5 text-center text-[10px] leading-tight text-white/55 backdrop-blur-md md:block"
      aria-label="Information disclaimer"
    >
      Informational only · Not financial advice
    </aside>
  );
}
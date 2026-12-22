import type { SVGProps } from "react";

/** The Whiskerfile mark: a file with cat ears, the right one folded like a page corner. Matches public/icon.svg. */
export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="40 41 432 432" aria-hidden {...props}>
      <path
        fill="none"
        stroke="#e9d5ff"
        strokeWidth="12"
        strokeLinecap="round"
        d="M150 318 62 300M150 344H58M150 370 62 388M362 318 450 300M362 344H454M362 370 450 388"
      />
      <path
        fill="#a855f7"
        stroke="#a855f7"
        strokeWidth="28"
        strokeLinejoin="round"
        d="M138 96 214 170H298L374 96V374a44 44 0 0 1-44 44H182a44 44 0 0 1-44-44Z"
      />
      <path fill="#f3e8ff" stroke="#f3e8ff" strokeWidth="14" strokeLinejoin="round" d="M374 96V170H298Z" />
      <path fill="#fb7185" stroke="#fb7185" strokeWidth="10" strokeLinejoin="round" d="M158 136 192 170H158Z" />
      <ellipse cx="204" cy="278" rx="20" ry="26" fill="#0f1011" />
      <ellipse cx="308" cy="278" rx="20" ry="26" fill="#0f1011" />
      <circle cx="211" cy="268" r="8" fill="#fff" />
      <circle cx="315" cy="268" r="8" fill="#fff" />
      <path d="M242 318h28l-14 14Z" fill="#fb7185" stroke="#fb7185" strokeWidth="8" strokeLinejoin="round" />
      <path
        d="M228 348q14 16 28 0q14 16 28 0"
        fill="none"
        stroke="#0f1011"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

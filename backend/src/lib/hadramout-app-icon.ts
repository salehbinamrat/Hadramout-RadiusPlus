// A single source for the Android launchers, Flutter fallback and panel builds.
// Two Hadrami tower houses form the H. Android masks the adaptive foreground.
export function hadramoutIconSvg(foreground = false): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 100 100">
    ${foreground ? '' : '<rect width="100" height="100" rx="21" fill="white"/>'}
    <g transform="${foreground ? 'translate(8 8) scale(.84)' : ''}">
      <path fill="#800020" d="M14 87L18 34H24V38H30V34H36L37 57H63L64 34H70V38H76V34H82L86 87H64L63 69H37L36 87Z"/>
      <path fill="white" d="M18 42H36V45H17.5ZM64 42H82L82.5 45H64Z
        M24 55V52A3 3 0 0 1 30 52V55ZM70 55V52A3 3 0 0 1 76 52V55Z
        M24 77V71A3 3 0 0 1 30 71V77ZM70 77V71A3 3 0 0 1 76 71V77Z"/>
      <g stroke="#C17B22" stroke-width="6" fill="none" stroke-linecap="round">
        <path d="M25 21Q50 0 75 21M36 29Q50 17 64 29"/>
      </g>
      <circle cx="50" cy="40" r="5" fill="#C17B22"/>
    </g>
  </svg>`;
}

export async function hadramoutAppIcon(size: number, foreground = false): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp(Buffer.from(hadramoutIconSvg(foreground))).resize(size, size).png().toBuffer();
}

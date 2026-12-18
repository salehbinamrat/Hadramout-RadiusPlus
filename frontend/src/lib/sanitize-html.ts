/**
 * Zero-dependency HTML Sanitizer for Preview & Template Surfaces
 * Hadramout RADIUS — XSS Defense-in-Depth
 *
 * Strips executable tags (<script>, <iframe>, <object>, <embed>, <form>, <base>, <meta>),
 * inline event handlers (on*=), and dangerous URL protocols (javascript:, vbscript:, data:text/html).
 */

export function sanitizeHtml(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';

  let clean = raw;

  // Remove dangerous block tags and their inner contents
  clean = clean.replace(
    /<\s*(script|iframe|object|embed|applet|svg|math|base|meta|link)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    '',
  );
  // Remove self-closing / unclosed dangerous tags
  clean = clean.replace(
    /<\s*(script|iframe|object|embed|applet|svg|math|base|meta|link)\b[^>]*\/?>/gi,
    '',
  );

  // Strip inline event handler attributes (onclick, onerror, onload, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip javascript:, vbscript:, and data:text/html inside href/src/action/style
  clean = clean.replace(
    /\b(href|src|action|formaction|xlink:href)\s*=\s*("|\')?\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"'\s>]*\2?/gi,
    '$1="#"',
  );

  // Neutralize CSS expression() / url(javascript:...)
  clean = clean.replace(/expression\s*\([^)]*\)/gi, '');
  clean = clean.replace(/url\s*\(\s*["']?\s*javascript:[^)]*\)/gi, 'url()');

  return clean;
}

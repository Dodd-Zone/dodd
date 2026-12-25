// P1, coloured left edges (gates/README.md). A left border, a shadow that is only a strip at the left, a gradient that begins with one,
// or a bar drawn with ::before or ::after counts, in any colour but the separator ones. None is allowed, also not on the selected row (D66).
import postcss from 'postcss';

const LENGTH = /^-?(\d*\.)?\d+([a-z]+|%)?$|^(thin|medium|thick)$|^calc\(|^var\(--[\w-]*(width|space|-bar)[\w-]*\)$/;
const STYLE = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/;
const isZero = (value) => /^0(\.0+)?([a-z]+|%)?$/.test(value);
/** A length that cannot be a colour. A var() can be either, so its place in the shadow decides. */
const isMeasure = (value) => /^-?(\d*\.)?\d+([a-z]+)?$|^calc\(/.test(value);
/** As wide as a separator. */
const isThin = (value) => /^(1px|thin|var\(--dodd-border-width\))$/.test(value);

/** As wide as a bar: at most 6px, or a token for one. */
const isNarrow = (value) => !isZero(value) && /^[0-6](\.\d+)?px$|^var\(--dodd-(border-[\w-]+|space-xs)\)$|^calc\(var\(--dodd-border-width\) \* [\d.]+\)$|^calc\([\d.]+ \* var\(--dodd-border-width\)\)$/.test(value);

/** Split on a separator that is not inside brackets. */
function split(value, separator) {
  const parts = [''];
  let depth = 0;
  for (const char of value) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth === 0 && separator.test(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The colour the rule's other declarations give its left border; the later one wins. */
function leftColour(siblings) {
  let colour = 'currentcolor';
  for (const { prop, value } of siblings) {
    const tokens = split(value, /\s/);
    if (prop === 'border' || prop === 'border-left' || prop === 'border-inline-start') {
      colour = tokens.find((token) => !LENGTH.test(token) && !STYLE.test(token)) ?? colour;
    }
    // top right bottom left: the fourth value, or the second when there is no fourth.
    if (prop === 'border-color') colour = tokens[3] ?? tokens[1] ?? tokens[0];
  }
  return colour;
}

/** The colour of a gradient that begins at the left with a strip of at most 6px. */
function strip(layer) {
  const [, inside] = split(layer, /\s/).map((part) => /^(?:repeating-)?linear-gradient\((.*)\)$/s.exec(part)).find(Boolean) ?? [];
  const [way, first, second] = split(inside ?? '', /,/);
  if (!/^(to right|90deg)$/.test(way ?? '') || !first) return [];
  const [colour, ...stops] = split(first, /\s/);
  const ends = [...stops, ...split(second ?? '', /\s/).slice(1)].filter((stop) => !isZero(stop));
  return isNarrow(ends[0] ?? '') ? [colour] : [];
}

/** The colours of the left bars one declaration draws. */
function bars(prop, value, siblings) {
  if (prop === 'border-left-color' || prop === 'border-inline-start-color') return [value];
  if (prop === 'border-left-width' || prop === 'border-inline-start-width') {
    // A left colour in the same rule is reported by itself.
    if (isZero(value) || isThin(value) || siblings.some((other) => /^border-(left|inline-start)-color$/.test(other.prop))) return [];
    return [leftColour(siblings)];
  }
  if (prop === 'border-width') {
    const sides = split(value, /\s/);
    const left = sides[3] ?? sides[1] ?? sides[0];
    // The same on every side is a frame, and a left colour in the same rule is reported by itself.
    if (siblings.some((other) => /^border-(left|inline-start)-color$/.test(other.prop))) return [];
    return isZero(left) || isThin(left) || sides.every((side) => side === left) ? [] : [leftColour(siblings)];
  }
  if (prop === 'background' || prop === 'background-image') return split(value, /,/).flatMap(strip);
  if (prop === 'border-left' || prop === 'border-inline-start' || prop === 'border-inline') {
    const tokens = split(value, /\s/);
    const width = tokens.find((token) => LENGTH.test(token)) ?? 'medium';
    const style = tokens.find((token) => STYLE.test(token));
    if (isZero(width) || (prop === 'border-inline' && isThin(width)) || style === 'none' || style === 'hidden') return [];
    return [tokens.find((token) => !LENGTH.test(token) && !STYLE.test(token)) ?? 'currentcolor'];
  }
  if (prop !== 'box-shadow') return [];
  return split(value, /,/).flatMap((layer) => {
    const tokens = split(layer, /\s/);
    const inset = tokens.includes('inset');
    const parts = tokens.filter((token) => token !== 'inset');
    // The colour ends the layer, or starts it; everything else is x, y, blur and spread.
    const colourAt = !isMeasure(parts.at(-1) ?? '0') ? parts.length - 1 : !isMeasure(parts[0]) && !LENGTH.test(parts[0]) ? 0 : -1;
    const [x, ...rest] = parts.filter((_, at) => at !== colourAt);
    if (x === undefined || isZero(x) || /^(-|calc\(-)/.test(x) === inset || !rest.every(isZero)) return [];
    return [parts[colourAt] ?? 'currentcolor'];
  });
}

/** The bar a ::before or ::after rule draws down the left edge or just before it, as its colour: at most 6px wide, and as high as its box. */
function drawnBar(siblings) {
  const last = (...props) => siblings.findLast(({ prop }) => props.includes(prop));
  const sides = split(last('inset')?.value ?? '', /\s/);
  const left = last('left', 'inset-inline-start')?.value ?? split(last('inset-inline')?.value ?? '', /\s/)[0] ?? sides[3] ?? sides[1] ?? sides[0];
  const width = last('width', 'inline-size')?.value ?? '';
  const fill = last('background', 'background-color');
  const high = sides.length || last('inset-block') || (last('top', 'inset-block-start') && last('bottom', 'inset-block-end')) || last('height', 'block-size')?.value === '100%';
  // Just before the edge: by no more than a bar is wide. A line further out belongs to something else.
  const before = left?.startsWith('-') ? left.slice(1) : /^calc\(-1 \* (.+)\)$/.exec(left ?? '')?.[1];
  const atEdge = left !== undefined && (isZero(left) || isNarrow(before ?? ''));
  return fill && high && isNarrow(width) && atEdge ? { decl: fill, colour: fill.value } : null;
}

/** A selector without what `:not(...)` excludes. */
const bare = (selector) => selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '');

/** The coloured left edges of one stylesheet. */
export function colouredEdges(css, file, rules) {
  const problems = [];
  const add = (decl, selectors) => problems.push({
    file,
    rule: 'coloured-edge',
    line: decl.source.start.line,
    message: `coloured left edge (${decl.prop}: ${decl.value}); none is allowed (D66): fill the whole row or block, or say it with a glyph`,
    // Reported apart: an edge that marks a row as selected or active, the case the hand audit counted.
    onRow: selectors.some((selector) => /\[(data|aria)-(selected|active|current)|\.(selected|active)(?![\w-])/.test(selector)),
  });
  const sheet = postcss.parse(css, { from: file });
  sheet.walkRules(/::?(before|after)/, (rule) => {
    const bar = drawnBar(rule.nodes.filter((node) => node.type === 'decl'));
    if (bar && !rules.neutral.includes(bar.colour)) add(bar.decl, rule.selectors.map(bare));
  });
  sheet.walkDecls((decl) => {
    const selectors = (decl.parent?.selectors ?? []).map(bare);
    const siblings = (decl.parent?.nodes ?? []).filter((node) => node.type === 'decl');
    for (const colour of bars(decl.prop.toLowerCase(), decl.value, siblings)) if (!rules.neutral.includes(colour)) add(decl, selectors);
  });
  return problems;
}

/** The same edge written as an inline style in code. */
export function inlineEdges(text, file) {
  return text.split('\n').flatMap((line, index) =>
    /\bborder(Left|InlineStart)(Color)?\s*:|\bboxShadow\s*:[^,}]*\binset\b/.test(line)
      ? [{ file, rule: 'coloured-edge', line: index + 1, message: 'left edge as an inline style; use a stylesheet so it can be checked' }]
      : [],
  );
}
